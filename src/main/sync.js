// Sync between PCs through a folder they all share (OneDrive, Dropbox, Google Drive, a NAS...).
//
// Nothing goes to a server of ours. Each PC writes one file of its own into <folder>/devices/, so the
// cloud drive never sees two PCs writing the same file, and reads everyone else's. A file holds the
// whole picture as that PC knows it: every row of every table, each field stamped with when it last
// changed. Merging keeps the newest value per field, so editing a title on one PC and ticking it done on
// another (both offline) keeps both. Deleting wins over edits. The format is plain JSON keyed by
// global ids, so a phone app could read and write it later too.
//
// One pass (sync()):
//   1. scan:  compare each local row with what this PC last saw of it (the shadow) and stamp what changed
//   2. merge: fold in other PCs' files (newest stamp wins, field by field)
//   3. apply: write the merged result into the local tables
//   4. scan again, to pick up what applying caused (a cascade delete, a merged duplicate section)
//   5. write this PC's file

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SYNC_ID_TABLES } = require('./db');

const FORMAT = 1;
const FOLDER_NAME = 'Nudge Sync';

/**
 * The tables that sync, parents before children. key: the natural key for tables without a number id.
 * fks: column -> table it points at. unique: a column two PCs might both fill the same way (two
 * "Gym" sections made offline); those rows are merged into one instead of clashing.
 */
const TABLES = [
  { name: 'sections', unique: 'name' },
  { name: 'templates', fks: { section_id: 'sections' }, unique: 'trigger' },
  { name: 'aims' },
  { name: 'items', fks: { section_id: 'sections', template_id: 'templates', aim_id: 'aims' } },
  { name: 'metrics', fks: { item_id: 'items' }, unique: 'name' },
  { name: 'rewards' },
  { name: 'sessions', fks: { item_id: 'items' } },
  { name: 'touches', fks: { item_id: 'items' } },
  { name: 'starts', fks: { item_id: 'items' } },
  { name: 'entries', fks: { metric_id: 'metrics' } },
  { name: 'skips', fks: { item_id: 'items' } },
  { name: 'earned', fks: { reward_id: 'rewards', session_id: 'sessions' } },
  { name: 'nudges', fks: { item_id: 'items' } },
  { name: 'stuck', fks: { item_id: 'items' } },
  { name: 'steps', fks: { item_id: 'items' } },
  { name: 'goals', fks: { metric_id: 'metrics', item_id: 'items' } },
  { name: 'journal', key: ['week'] },
  { name: 'energy', key: ['day'] },
  { name: 'moments', key: ['kind', 'day'] },
  { name: 'unlocks', key: ['key'] },
];
for (const t of TABLES) if (!t.key && !SYNC_ID_TABLES.includes(t.name)) throw new Error(`sync: ${t.name} has no gid column`);

const same = (a, b) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const newer = (a, b) => (a || '') > (b || ''); // stamps compare as strings, see stamp()

/** Merge two copies of a row: the newest stamp wins for each field; a delete sticks. */
function mergeRow(a, b) {
  if (!a) return b;
  if (!b) return a;
  const out = { f: { ...a.f }, t: { ...a.t }, d: newer(b.d, a.d) ? b.d : a.d || null };
  for (const c of Object.keys(b.t || {})) {
    if (!(c in out.t) || newer(b.t[c], out.t[c])) { out.f[c] = b.f[c] ?? null; out.t[c] = b.t[c]; }
  }
  return out;
}
const rowEqual = (a, b) => same(a.d || null, b.d || null) && same(a.t, b.t) && same(a.f, b.f);

/** The folder Nudge keeps its files in, inside the folder the person picked. */
function syncDir(picked) {
  return path.basename(picked).toLowerCase() === FOLDER_NAME.toLowerCase() ? picked : path.join(picked, FOLDER_NAME);
}

/**
 * Sync for one database. deviceId must be unique per PC (and stable); deviceName is shown to the person.
 */
function createSync(db, { folder, deviceId, deviceName = '', now = () => Date.now(), log = () => {} }) {
  if (!folder) throw new Error('Pick a folder to sync through');
  if (!/^[A-Za-z0-9-]{4,64}$/.test(String(deviceId))) throw new Error('Bad device id');
  const { all, one, run, persist } = db._sql;
  const dir = syncDir(folder);
  const devicesDir = path.join(dir, 'devices');
  const ownFile = path.join(devicesDir, `${deviceId}.json`);

  // What this PC knows: state[tbl] = Map(gid -> { f: fields, t: stamps, d: deleted stamp }), and
  // shadow[tbl] = Map(gid -> fields as last seen in the local table). Kept in memory, saved in the database.
  const state = {}, shadow = {};
  const dirtyState = new Set(), dirtyShadow = new Set();
  for (const t of TABLES) { state[t.name] = new Map(); shadow[t.name] = new Map(); }
  for (const r of all('SELECT tbl, gid, data FROM sync_state')) if (state[r.tbl]) state[r.tbl].set(r.gid, JSON.parse(r.data));
  for (const r of all('SELECT tbl, gid, data FROM sync_shadow')) if (shadow[r.tbl]) shadow[r.tbl].set(r.gid, JSON.parse(r.data));

  // Stamps: milliseconds (never going backwards, and past anything seen from other PCs) plus the device,
  // so two PCs never make the same stamp and ties have a fixed winner.
  let lastMs = Number(one("SELECT value FROM sync_meta WHERE key = 'clock'")?.value) || 0;
  let clockMoved = false;
  const stamp = () => { lastMs = Math.max(now(), lastMs + 1); clockMoved = true; return `${String(lastMs).padStart(15, '0')}.${deviceId}`; };
  const seeStamp = (s) => { const ms = Number(String(s || '').split('.')[0]); if (ms > lastMs) { lastMs = ms; clockMoved = true; } };

  const setState = (tbl, gid, row) => { state[tbl].set(gid, row); dirtyState.add(`${tbl}\u0000${gid}`); };
  const setShadow = (tbl, gid, f) => { if (f) shadow[tbl].set(gid, f); else shadow[tbl].delete(gid); dirtyShadow.add(`${tbl}\u0000${gid}`); };

  const columnsOf = {};
  for (const t of TABLES) columnsOf[t.name] = all(`PRAGMA table_info(${t.name})`).map((c) => ({ name: c.name, notnull: !!c.notnull }));
  const fieldCols = (t) => columnsOf[t.name].map((c) => c.name).filter((c) => t.key || (c !== 'id' && c !== 'gid'));
  const natGid = (t, row) => t.key.map((k) => String(row[k])).join('|');

  /** Read every local row in portable form: { tbl: Map(gid -> { id, f }) }, giving new rows a gid. */
  function readLocal() {
    const idToGid = {};
    const raw = {};
    for (const t of TABLES) {
      raw[t.name] = all(`SELECT * FROM ${t.name}`);
      if (t.key) continue;
      const m = idToGid[t.name] = new Map();
      for (const r of raw[t.name]) {
        if (!r.gid) { r.gid = crypto.randomUUID(); run(`UPDATE ${t.name} SET gid = ? WHERE id = ?`, [r.gid, r.id]); }
        m.set(r.id, r.gid);
      }
    }
    const local = {};
    for (const t of TABLES) {
      const m = local[t.name] = new Map();
      const cols = fieldCols(t);
      for (const r of raw[t.name]) {
        const f = {};
        for (const c of cols) f[c] = t.fks && c in t.fks && r[c] != null ? idToGid[t.fks[c]].get(r[c]) ?? null : r[c];
        m.set(t.key ? natGid(t, r) : r.gid, { id: r.id, f });
      }
    }
    return { local, idToGid };
  }

  /** 1 and 4: stamp what changed here since the shadow, and record deletes. */
  function scan() {
    const { local } = readLocal();
    for (const t of TABLES) {
      const sh = shadow[t.name], st = state[t.name];
      for (const [gid, { f }] of local[t.name]) {
        const prev = sh.get(gid);
        const cur = st.get(gid);
        if (cur && cur.d && !prev) continue; // deleted elsewhere, not applied here yet
        const base = prev || (cur ? cur.f : null);
        const changed = Object.keys(f).filter((c) => !base || !(c in base) || !same(f[c], base[c]));
        if (changed.length) {
          const s = stamp();
          const row = cur ? { f: { ...cur.f }, t: { ...cur.t }, d: cur.d || null } : { f: {}, t: {}, d: null };
          for (const c of changed) { row.f[c] = f[c]; row.t[c] = s; }
          setState(t.name, gid, row);
        }
        if (!prev || !same(prev, f)) setShadow(t.name, gid, f);
      }
      for (const gid of [...sh.keys()]) {
        if (local[t.name].has(gid)) continue;
        const cur = st.get(gid);
        if (cur && !cur.d) setState(t.name, gid, { ...cur, d: stamp() });
        setShadow(t.name, gid, null);
      }
    }
  }

  /** 2: fold other PCs' files in. Returns their device records. */
  const seenFiles = new Map(); // file -> "mtime:size", so unchanged files aren't re-read
  function merge() {
    const devices = [];
    let names = [];
    try { names = fs.readdirSync(devicesDir).filter((n) => n.endsWith('.json')); } catch { return devices; }
    for (const n of names) {
      const file = path.join(devicesDir, n);
      if (file === ownFile) continue;
      let data;
      try {
        const st = fs.statSync(file);
        const sig = `${st.mtimeMs}:${st.size}`;
        const cached = seenFiles.get(file);
        if (cached && cached.sig === sig) { devices.push(cached.device); continue; }
        data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!data || data.format !== FORMAT || !data.tables) throw new Error('not a Nudge sync file');
        const device = { id: data.device, name: data.name || data.device, updatedAt: data.updatedAt || 0, schema: data.schema || 0 };
        seenFiles.set(file, { sig, device });
        devices.push(device);
      } catch (e) { log(`sync: skipped ${n}: ${e.message}`); continue; } // half-downloaded: next time
      for (const t of TABLES) {
        const rows = data.tables[t.name];
        if (!rows || typeof rows !== 'object') continue;
        for (const [gid, row] of Object.entries(rows)) {
          if (!row || typeof row.f !== 'object' || typeof row.t !== 'object') continue;
          for (const s of Object.values(row.t)) seeStamp(s);
          if (row.d) seeStamp(row.d);
          const cur = state[t.name].get(gid);
          const m = mergeRow(cur, { f: row.f, t: row.t, d: row.d || null });
          if (!cur || !rowEqual(cur, m)) setState(t.name, gid, m);
        }
      }
    }
    return devices;
  }

  /** 3: write the merged state into the local tables. Returns how many rows changed. */
  function apply() {
    let changed = 0;
    const { local, idToGid } = readLocal();
    const gidToId = {};
    for (const [tbl, m] of Object.entries(idToGid)) gidToId[tbl] = new Map([...m].map(([id, g]) => [g, id]));
    const portable = (t, id) => {
      const r = one(`SELECT * FROM ${t.name} WHERE id = ?`, [id]);
      const f = {};
      for (const c of fieldCols(t)) f[c] = t.fks && c in t.fks && r[c] != null ? idToGid[t.fks[c]].get(r[c]) ?? null : r[c];
      return f;
    };

    for (const t of TABLES) {
      const cols = new Set(fieldCols(t));
      const notnull = new Set(columnsOf[t.name].filter((c) => c.notnull).map((c) => c.name));
      for (const [gid, row] of state[t.name]) {
        if (row.d) continue;
        const loc = local[t.name].get(gid);
        const want = Object.keys(row.f).filter((c) => cols.has(c)); // fields a newer Nudge added are kept, not applied
        if (loc && want.every((c) => same(loc.f[c], row.f[c]))) continue;
        // Number ids for the rows this one points at. A parent that hasn't arrived yet: try next time.
        const vals = {};
        let missing = false;
        for (const c of want) {
          const v = row.f[c];
          if (t.fks && c in t.fks && v != null) {
            const id = gidToId[t.fks[c]].get(v);
            if (id != null) vals[c] = id;
            else if (state[t.fks[c]].get(v)?.d && !notnull.has(c)) vals[c] = null; // the parent was deleted
            else { missing = true; break; }
          } else vals[c] = v;
        }
        if (missing) continue;
        try {
          if (t.key) {
            const ks = t.key.map((k) => vals[k]);
            if (ks.some((k) => k == null)) continue;
            if (loc) {
              const sets = want.filter((c) => !t.key.includes(c));
              if (sets.length) run(`UPDATE ${t.name} SET ${sets.map((c) => `${c} = ?`).join(', ')} WHERE ${t.key.map((k) => `${k} = ?`).join(' AND ')}`, [...sets.map((c) => vals[c]), ...ks]);
            } else {
              run(`INSERT OR REPLACE INTO ${t.name} (${want.join(', ')}) VALUES (${want.map(() => '?').join(', ')})`, want.map((c) => vals[c]));
            }
            setShadow(t.name, gid, { ...(loc ? loc.f : {}), ...Object.fromEntries(want.map((c) => [c, row.f[c]])) });
            changed++;
            continue;
          }
          let id = loc ? loc.id : null;
          if (id == null && t.unique && vals[t.unique] != null) {
            // Two PCs made the same section (or measurement, or template word) on their own. Both keep the
            // one with the smaller gid, so they agree without talking; the other one's rows follow it here.
            const clash = one(`SELECT id, gid FROM ${t.name} WHERE ${t.unique} = ?`, [vals[t.unique]]);
            if (clash) {
              if (clash.gid && clash.gid < gid) continue;
              run(`UPDATE ${t.name} SET gid = ? WHERE id = ?`, [gid, clash.id]);
              const old = state[t.name].get(clash.gid);
              if (old && !old.d) setState(t.name, clash.gid, { ...old, d: stamp() });
              setShadow(t.name, clash.gid, null);
              gidToId[t.name].delete(clash.gid);
              gidToId[t.name].set(gid, clash.id);
              idToGid[t.name].set(clash.id, gid);
              id = clash.id;
            }
          }
          if (id != null) {
            const sets = want.filter((c) => !loc || !same(loc.f[c], row.f[c]));
            if (sets.length) run(`UPDATE ${t.name} SET ${sets.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...sets.map((c) => vals[c]), id]);
          } else {
            const cs = [...want, 'gid'];
            run(`INSERT INTO ${t.name} (${cs.join(', ')}) VALUES (${cs.map(() => '?').join(', ')})`, [...want.map((c) => vals[c]), gid]);
            id = one('SELECT last_insert_rowid() AS id').id;
            gidToId[t.name].set(gid, id);
            idToGid[t.name].set(id, gid);
          }
          setShadow(t.name, gid, portable(t, id));
          changed++;
        } catch (e) {
          log(`sync: couldn't apply ${t.name} ${gid}: ${e.message}`);
        }
      }
    }
    // Deletes last, children first, so a row that moved to a merged parent isn't swept away with the old one.
    for (const t of [...TABLES].reverse()) {
      for (const [gid, row] of state[t.name]) {
        if (!row.d) continue;
        const loc = local[t.name].get(gid);
        if (!loc) continue;
        if (t.key) run(`DELETE FROM ${t.name} WHERE ${t.key.map((k) => `${k} = ?`).join(' AND ')}`, t.key.map((k) => loc.f[k]));
        else run(`DELETE FROM ${t.name} WHERE gid = ?`, [gid]);
        setShadow(t.name, gid, null);
        changed++;
      }
    }
    return changed;
  }

  function saveState() {
    for (const k of dirtyState) {
      const [tbl, gid] = k.split('\u0000');
      run('INSERT OR REPLACE INTO sync_state (tbl, gid, data) VALUES (?, ?, ?)', [tbl, gid, JSON.stringify(state[tbl].get(gid))]);
    }
    for (const k of dirtyShadow) {
      const [tbl, gid] = k.split('\u0000');
      const f = shadow[tbl].get(gid);
      if (f) run('INSERT OR REPLACE INTO sync_shadow (tbl, gid, data) VALUES (?, ?, ?)', [tbl, gid, JSON.stringify(f)]);
      else run('DELETE FROM sync_shadow WHERE tbl = ? AND gid = ?', [tbl, gid]);
    }
    if (clockMoved) run("INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('clock', ?)", [String(lastMs)]);
  }

  function writeOwnFile() {
    const tables = {};
    for (const t of TABLES) {
      const o = tables[t.name] = {};
      for (const [gid, row] of state[t.name]) o[gid] = row.d ? { f: row.f, t: row.t, d: row.d } : { f: row.f, t: row.t };
    }
    const schema = one('PRAGMA user_version').user_version;
    const body = JSON.stringify({ format: FORMAT, app: 'Nudge', device: deviceId, name: deviceName, schema, updatedAt: now(), tables });
    fs.mkdirSync(devicesDir, { recursive: true });
    const tmp = `${ownFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, ownFile); // the cloud drive sees one finished file, never half of one
  }

  let lastResult = null;
  /** One full pass. Returns { applied, devices, at }. Throws if the folder can't be written. */
  function sync() {
    fs.mkdirSync(devicesDir, { recursive: true });
    let applied = 0, devices = [];
    run('BEGIN');
    try {
      scan();
      devices = merge();
      // Usually one round. A second one settles knock-on effects, like a section renamed on one PC
      // while the old name was reused on another.
      for (let round = 0; round < 3; round++) {
        const n = apply();
        if (!n) break;
        applied += n;
        scan();
      }
      const wrote = dirtyState.size > 0 || !fs.existsSync(ownFile);
      const touched = wrote || dirtyShadow.size > 0 || clockMoved;
      saveState();
      run('COMMIT');
      if (touched) persist(); // the database first: if the PC dies now, the next pass redoes the file
      if (wrote) writeOwnFile();
    } catch (e) {
      try { run('ROLLBACK'); } catch { /* already closed */ }
      // What's in memory may be ahead of the database now: reload it.
      for (const t of TABLES) { state[t.name].clear(); shadow[t.name].clear(); }
      for (const r of all('SELECT tbl, gid, data FROM sync_state')) if (state[r.tbl]) state[r.tbl].set(r.gid, JSON.parse(r.data));
      for (const r of all('SELECT tbl, gid, data FROM sync_shadow')) if (shadow[r.tbl]) shadow[r.tbl].set(r.gid, JSON.parse(r.data));
      seenFiles.clear();
      throw e;
    } finally {
      dirtyState.clear(); dirtyShadow.clear(); clockMoved = false;
    }
    lastResult = { applied, devices, at: now() };
    return lastResult;
  }

  return {
    sync,
    dir,
    devicesDir,
    ownFile,
    get last() { return lastResult; },
    /** Other PCs that have written to the folder (without syncing). */
    otherDevices() {
      try {
        return fs.readdirSync(devicesDir).filter((n) => n.endsWith('.json') && path.join(devicesDir, n) !== ownFile).map((n) => {
          try { const d = JSON.parse(fs.readFileSync(path.join(devicesDir, n), 'utf8')); return { id: d.device, name: d.name || d.device, updatedAt: d.updatedAt || 0, schema: d.schema || 0 }; } catch { return null; }
        }).filter(Boolean);
      } catch { return []; }
    },
  };
}

/** True when the local database holds nothing the person made: safe to replace with the synced copy. */
function isFresh(db) {
  const { one } = db._sql;
  const n = (sql) => one(sql).n;
  return n('SELECT COUNT(*) AS n FROM touches') === 0 && n('SELECT COUNT(*) AS n FROM sessions') === 0
    && n('SELECT COUNT(*) AS n FROM entries') === 0 && n("SELECT COUNT(*) AS n FROM items WHERE title <> 'Record a MM'") === 0;
}

/**
 * Empty every synced table (and what sync knows), so the next pass takes everything from the folder.
 * Used when a PC joins and the person picks "use the synced copy".
 */
function clearForJoin(db) {
  const { run, persist } = db._sql;
  run('BEGIN');
  try {
    for (const t of [...TABLES].reverse()) run(`DELETE FROM ${t.name}`);
    run('DELETE FROM sync_state'); run('DELETE FROM sync_shadow');
    run('COMMIT');
  } catch (e) { run('ROLLBACK'); throw e; }
  persist();
}

module.exports = { createSync, mergeRow, syncDir, isFresh, clearForJoin, TABLES, FOLDER_NAME, FORMAT };
