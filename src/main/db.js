// Local SQLite database, stored as a single file on disk.
// Uses sql.js (SQLite compiled to WebAssembly), so there is nothing native to build on Windows.

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

/** Tables whose rows have a local number id; sync gives each row a global id (gid) too. */
const SYNC_ID_TABLES_V14 = ['sections', 'templates', 'items', 'metrics', 'rewards', 'sessions', 'touches', 'entries', 'skips', 'earned', 'nudges', 'stuck', 'steps', 'goals'];
const SYNC_ID_TABLES = [...SYNC_ID_TABLES_V14, 'aims']; // aims (17) is born with its gid

const MIGRATIONS = [
  `CREATE TABLE sections (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL UNIQUE,
     position INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE items (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     kind TEXT NOT NULL DEFAULT 'project' CHECK (kind IN ('project','task')),
     priority INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     done_at INTEGER,
     snoozed_until TEXT
   );
   CREATE TABLE touches (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
     day TEXT NOT NULL,
     at INTEGER NOT NULL
   );
   CREATE INDEX touches_item ON touches(item_id, at);`,
  // 2: measurements (miles, weight, lifts...) and a weekly journal
  `CREATE TABLE metrics (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL UNIQUE,
     unit TEXT NOT NULL DEFAULT '',
     kind TEXT NOT NULL DEFAULT 'sum' CHECK (kind IN ('sum','latest','best')),
     goal REAL,
     goal_dir TEXT NOT NULL DEFAULT 'up' CHECK (goal_dir IN ('up','down')),
     grp TEXT,
     grp_goal REAL,
     item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
     position INTEGER NOT NULL DEFAULT 0,
     archived INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE entries (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     metric_id INTEGER NOT NULL REFERENCES metrics(id) ON DELETE CASCADE,
     day TEXT NOT NULL,
     value REAL NOT NULL,
     note TEXT,
     source TEXT,
     at INTEGER NOT NULL
   );
   CREATE INDEX entries_metric_day ON entries(metric_id, day);
   CREATE TABLE journal (
     week TEXT PRIMARY KEY,
     events TEXT NOT NULL DEFAULT '',
     milestone TEXT NOT NULL DEFAULT '',
     source TEXT
   );`,
  // 3: recurring items. repeat_days holds weekdays as "0".."6" (Sunday = 0), comma separated.
  `ALTER TABLE items ADD COLUMN repeat_days TEXT;`,
  // 4: the next tiny step for a project, shown with the suggestion so starting takes no thinking
  `ALTER TABLE items ADD COLUMN next_step TEXT;`,
  // 5: manual order inside a section, set by drag and drop. NULL means "stalest first".
  `ALTER TABLE items ADD COLUMN position INTEGER;`,
  // 6: Phase 1 "Start". Skips ("Not this"), a daily energy level, focus sessions (with an optional
  // guess of how long it'll take), and an if-then cue on items ("after dinner", optionally at 21:00).
  `CREATE TABLE skips (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
     day TEXT NOT NULL,
     at INTEGER NOT NULL,
     energy TEXT
   );
   CREATE INDEX skips_item ON skips(item_id, at);
   CREATE TABLE energy (
     day TEXT PRIMARY KEY,
     level TEXT NOT NULL CHECK (level IN ('low','ok','high')),
     at INTEGER NOT NULL
   );
   CREATE TABLE sessions (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
     started_at INTEGER NOT NULL,
     ended_at INTEGER,
     planned_min INTEGER NOT NULL,
     guess_min INTEGER,
     energy TEXT
   );
   ALTER TABLE items ADD COLUMN cue TEXT;
   ALTER TABLE items ADD COLUMN cue_time TEXT;`,
  // 7: Phase 2 "Rhythm". A reward menu and what you earned, a line on how a session felt, evening
  // moments done (launch, wind-down, weekly review), nudges sent (for the gentle vs firm experiment),
  // answers to "what's in the way?", weekly focus projects and parked projects.
  `CREATE TABLE rewards (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     label TEXT NOT NULL,
     size TEXT NOT NULL CHECK (size IN ('small','medium','big')),
     position INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE earned (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     reward_id INTEGER REFERENCES rewards(id) ON DELETE SET NULL,
     label TEXT NOT NULL,
     size TEXT NOT NULL,
     session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
     day TEXT NOT NULL,
     earned_at INTEGER NOT NULL,
     enjoyed_at INTEGER
   );
   CREATE TABLE moments (
     kind TEXT NOT NULL,
     day TEXT NOT NULL,
     at INTEGER NOT NULL,
     PRIMARY KEY (kind, day)
   );
   CREATE TABLE nudges (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL,
     style TEXT NOT NULL,
     item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
     day TEXT NOT NULL,
     sent_at INTEGER NOT NULL,
     started_at INTEGER
   );
   CREATE TABLE stuck (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
     reason TEXT NOT NULL,
     at INTEGER NOT NULL
   );
   ALTER TABLE sessions ADD COLUMN felt TEXT;
   ALTER TABLE items ADD COLUMN focus_week TEXT;
   ALTER TABLE items ADD COLUMN parked INTEGER NOT NULL DEFAULT 0;`,
  // 8: Phase 3 "Momentum". Projects split into small steps (some of them milestones), badges you've
  // unlocked, what you meant to do in a session (for the AI check-in), and a "play music" flag on items.
  `CREATE TABLE steps (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     milestone INTEGER NOT NULL DEFAULT 0,
     position INTEGER NOT NULL DEFAULT 0,
     done_at INTEGER,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX steps_item ON steps(item_id, position);
   CREATE TABLE unlocks (
     key TEXT PRIMARY KEY,
     at INTEGER NOT NULL
   );
   ALTER TABLE sessions ADD COLUMN intent TEXT;
   ALTER TABLE items ADD COLUMN music INTEGER NOT NULL DEFAULT 0;`,
  // 9: Phase 4 "Horizon". Dated life goals tied to a measurement, a group of them, or a project; and
  // social stats, which are measurements marked with the platform they come from.
  `CREATE TABLE goals (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     title TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('metric','group','project')),
     metric_id INTEGER REFERENCES metrics(id) ON DELETE CASCADE,
     grp TEXT,
     item_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
     target REAL,
     dir TEXT NOT NULL DEFAULT 'up' CHECK (dir IN ('up','down')),
     starts TEXT NOT NULL,
     due TEXT NOT NULL,
     done_at INTEGER,
     created_at INTEGER NOT NULL
   );
   ALTER TABLE metrics ADD COLUMN social TEXT;`,
  // 10: the work a project opens when you start it: a file, a folder or a web link.
  `ALTER TABLE items ADD COLUMN work TEXT;`,
  // 11: templates. Type a trigger word in the add box ("review QA-1423", "mix") to make a task or a
  // project with its steps; a template with repeat days makes its project on those days by itself.
  `CREATE TABLE templates (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     trigger TEXT NOT NULL UNIQUE,
     title TEXT NOT NULL,
     section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
     kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task','project')),
     steps TEXT,
     repeat_days TEXT,
     tickets INTEGER NOT NULL DEFAULT 0,
     last_made TEXT,
     created_at INTEGER NOT NULL
   );`,
  // 12: which template made an item, so Progress can count this week's ticket reviews.
  `ALTER TABLE items ADD COLUMN template_id INTEGER;`,
  // 13: the New / Ongoing / Finished meter on each card. stage is what you picked ('new' or
  // 'ongoing'; finished is done_at) and stage_at when, so working on a "new" item later still moves it on.
  `ALTER TABLE items ADD COLUMN stage TEXT; ALTER TABLE items ADD COLUMN stage_at INTEGER;`,
  // 14: sync between PCs (see sync.js). Rows with a local number id get a global id that is the same on
  // every PC; sync_state is what this PC knows of every row everywhere, sync_shadow what it last saw here.
  `${SYNC_ID_TABLES_V14.map((t) => `ALTER TABLE ${t} ADD COLUMN gid TEXT; CREATE UNIQUE INDEX ${t}_gid ON ${t}(gid);`).join('\n')}
   CREATE TABLE sync_state (tbl TEXT NOT NULL, gid TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (tbl, gid));
   CREATE TABLE sync_shadow (tbl TEXT NOT NULL, gid TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (tbl, gid));
   CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT);`,
  // 15: the simple task card (2026-12-03): a free-text description and a due date and time, stored as
  // local "YYYY-MM-DDTHH:MM" so it reads the same on every PC.
  `ALTER TABLE items ADD COLUMN description TEXT; ALTER TABLE items ADD COLUMN due TEXT;`,
  // 16: Mix Monday, the way it really goes (2026-12-03): it's out at 6:00 AM Monday, and getting
  // there is download the music, record the mix, edit it, then render and upload the video. The
  // data change is in the upgrade step below; this keeps the version count honest.
  `SELECT 1;`,
  // 17: north stars and the brainstorm (2026-12-03). An aim is a goal ("Release a 4-song EP") that
  // cards break down, or a loose idea waiting to become one. A card can belong to one goal
  // (items.aim_id, a plain column: deleteAim clears it).
  `CREATE TABLE aims (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL DEFAULT 'goal' CHECK (kind IN ('goal','idea')),
     title TEXT NOT NULL,
     notes TEXT,
     target TEXT,
     position INTEGER NOT NULL DEFAULT 0,
     done_at INTEGER,
     created_at INTEGER NOT NULL,
     gid TEXT
   );
   CREATE UNIQUE INDEX aims_gid ON aims(gid);
   ALTER TABLE items ADD COLUMN aim_id INTEGER;`,
];

/** The weekly mix's steps, in order, and when it comes out. */
const MIX_STEPS = ['Download music', 'Record mix', 'Edit mix', 'Render and upload video'];
const OLD_MIX_STEPS = ['Record', 'Mix down', 'Master', 'Release'];
const MIX_TIME = '06:00';

/** Starter reward menu, so the idea is visible from day one. Rename or delete them in Evenings & rewards. */
const DEFAULT_REWARDS = [['A cold drink', 'small'], ['A snack', 'small'], ['A short walk', 'medium'], ['A game session', 'big']];
const SIZES = ['small', 'medium', 'big'];
const MOMENTS = ['launch', 'winddown', 'review'];
const STUCK = ['big', 'unclear', 'boring', 'notnow', 'dismissed'];
/** Minutes of focus that earn each reward size (see EARN in rhythm.mjs). */
const EARN = { small: 10, medium: 25, bigDay: 60 };

const ENERGY = ['low', 'ok', 'high'];
/** "21:00" style time, or null. */
const cleanTime = (v) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
};

const DEFAULT_SECTIONS = ['Work', 'Personal', 'Music'];
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''));
/** Social platforms a measurement can come from. "other" covers anything else. */
const SOCIAL = ['instagram', 'tiktok', 'youtube', 'x', 'spotify', 'soundcloud', 'other'];

/** Monday of the week containing YYYY-MM-DD, as YYYY-MM-DD. */
function weekOf(day) {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDay(d.getTime());
}

function localDay(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "1,3" style weekday list (Sunday = 0), sorted and de-duplicated, or null. Accepts an array too. */
const cleanDays = (v) => {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(','))
    .map((x) => String(x).trim()).filter((x) => x !== '').map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  return list.length ? [...new Set(list)].sort((a, b) => a - b).join(',') : null;
};
const numOrNull = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const strOrNull = (v) => { const t = String(v ?? '').trim(); return t ? t.slice(0, 200) : null; };
/** A project's work: a web link or a path. Quotes from "Copy as path" are dropped. */
/** A due date and time as local "YYYY-MM-DDTHH:MM" (a bare day gets 09:00), or null. */
const cleanDue = (v) => {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(String(v ?? '').trim());
  if (!m) return null;
  if (m[2] != null && (Number(m[2]) > 23 || Number(m[3]) > 59)) return null;
  return `${m[1]}T${m[2] != null ? `${m[2].padStart(2, '0')}:${m[3]}` : '09:00'}`;
};
const cleanDescription = (v) => { const t = String(v ?? '').replace(/\r\n/g, '\n').trim(); return t ? t.slice(0, 4000) : null; };
const cleanWork = (v) => { const t = String(v ?? '').trim().replace(/^"(.*)"$/, '$1').trim(); return t ? t.slice(0, 500) : null; };

/** A template's trigger: one lowercase word, letters, digits and dashes. */
const cleanTrigger = (v) => {
  const t = String(v ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  if (!t) throw new Error('Give the template a short word to type, like "review"');
  return t;
};
/** Steps, one per line: trimmed, blanks dropped. */
const cleanSteps = (v) => {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(/\r?\n/)).map((x) => String(x).trim().slice(0, 140)).filter(Boolean).slice(0, 20);
  return list.length ? list.join('\n') : null;
};
/** A ticket number as trackers write it: QA-1423, ENG-7. Same as TICKET in src/renderer/templates.mjs. */
const TICKET = /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/;
/** "QA-1, QA-2 QA-3" as a list of ticket numbers (repeats dropped), or null if anything else is in it. */
function ticketList(text) {
  const toks = String(text ?? '').split(/[\s,;]+/).filter(Boolean);
  return toks.length && toks.every((t) => TICKET.test(t)) ? [...new Set(toks)] : null;
}
/** Fill a template title: {} is what you typed after the trigger, {date} is the day it's for ("Dec 7"). */
function fillTemplate(title, arg, ts) {
  const date = new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  let out = String(title).replace(/\{date\}/g, date);
  const a = String(arg ?? '').trim();
  out = out.includes('{}') ? out.replace(/\{\}/g, a) : a ? `${out} ${a}` : out;
  return out.replace(/\s+/g, ' ').trim().slice(0, 140);
}

/** Validate a goal's fields. Throws a readable error. */
function cleanGoal(g, full) {
  const title = String(g.title || '').trim().slice(0, 80);
  if (!title) throw new Error('Name the goal');
  const kind = ['metric', 'group', 'project'].includes(g.kind) ? g.kind : null;
  if (!kind) throw new Error('Pick what the goal tracks');
  if (!isDay(g.due)) throw new Error('Pick a date for the goal');
  const starts = isDay(g.starts) ? g.starts : localDay(Date.now());
  if (g.due < starts) throw new Error('The date has to be after the start');
  const target = g.target === '' || g.target == null ? null : Number(g.target);
  if (kind !== 'project' && !Number.isFinite(target)) throw new Error('Give the goal a number to reach');
  const out = { title, kind, starts, due: g.due, target: kind === 'project' ? null : target, dir: g.dir === 'down' ? 'down' : 'up', metricId: null, grp: null, itemId: null };
  if (kind === 'metric') { out.metricId = Number(g.metricId) || null; if (!out.metricId) throw new Error('Pick a measurement'); }
  if (kind === 'group') { out.grp = String(g.grp || '').trim().slice(0, 40) || null; if (!out.grp) throw new Error('Pick a group'); }
  if (kind === 'project') { out.itemId = Number(g.itemId) || null; if (!out.itemId) throw new Error('Pick a project'); }
  void full;
  return out;
}

async function openDatabase(file, { wasmPath, now = () => Date.now() } = {}) {
  const SQL = await initSqlJs(wasmPath ? { locateFile: () => wasmPath } : undefined);
  const exists = file && fs.existsSync(file);
  const db = exists ? new SQL.Database(fs.readFileSync(file)) : new SQL.Database();
  db.run('PRAGMA foreign_keys = ON;');

  const all = (sql, params = []) => {
    const st = db.prepare(sql);
    st.bind(params);
    const rows = [];
    while (st.step()) rows.push(st.getAsObject());
    st.free();
    return rows;
  };
  const one = (sql, params) => all(sql, params)[0];
  const run = (sql, params = []) => db.run(sql, params);

  // Writes go to a temp file first, then replace the real one, so a crash can't leave half a database.
  const persist = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(db.export()));
    fs.renameSync(tmp, file);
  };
  const tx = (fn) => {
    run('BEGIN');
    try { const r = fn(); run('COMMIT'); persist(); return r; }
    catch (e) { run('ROLLBACK'); throw e; }
  };

  // migrations
  const version = one('PRAGMA user_version').user_version;
  if (version < MIGRATIONS.length) {
    tx(() => {
      for (let v = version; v < MIGRATIONS.length; v++) db.exec(MIGRATIONS[v]);
      run(`PRAGMA user_version = ${MIGRATIONS.length}`);
      if (version === 0) {
        DEFAULT_SECTIONS.forEach((name, i) =>
          run('INSERT INTO sections (name, position, created_at) VALUES (?, ?, ?)', [name, i, now()]));
      }
      if (version < 7) {
        DEFAULT_REWARDS.forEach(([label, size], i) =>
          run('INSERT INTO rewards (label, size, position, created_at) VALUES (?, ?, ?, ?)', [label, size, i, now()]));
      }
      if (version < 11) {
        // A starter template: a ticket review (one-off, in Work). The weekly mix lives on its routine (see 12).
        const sec = (name) => one('SELECT id FROM sections WHERE name = ?', [name])?.id
          ?? one("SELECT id FROM sections WHERE name <> 'Inbox' ORDER BY position, id")?.id ?? null;
        run(`INSERT OR IGNORE INTO templates (trigger, title, section_id, kind, steps, repeat_days, tickets, created_at)
             VALUES ('review', 'Review {}', ?, 'task', NULL, NULL, 1, ?)`, [sec('Work'), now()]);
      }
      if (version < 3) {
        // The first recurring item: record a Mix Monday every Monday.
        let music = one("SELECT id FROM sections WHERE name = 'Music'");
        if (!music) {
          const pos = one('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM sections').p;
          run("INSERT INTO sections (name, position, created_at) VALUES ('Music', ?, ?)", [pos, now()]);
          music = { id: one('SELECT last_insert_rowid() AS id').id };
        }
        if (!one("SELECT id FROM items WHERE title = 'Record a MM'")) {
          run("INSERT INTO items (section_id, title, kind, created_at, repeat_days) VALUES (?, 'Record a MM', 'project', ?, '1')", [music.id, now()]);
        }
      }
      if (version < 12) {
        // One weekly mix: the Monday routine carries the mix steps (they reopen each week), so the
        // starter "mix" template, which would make a second project, goes.
        run("DELETE FROM templates WHERE trigger = 'mix' AND title = 'Mix Monday · {date}'");
        const mm = one("SELECT id FROM items WHERE title = 'Record a MM' AND repeat_days IS NOT NULL AND done_at IS NULL");
        if (mm && !one('SELECT 1 AS x FROM steps WHERE item_id = ?', [mm.id])) {
          ['Record', 'Mix down', 'Master', 'Release'].forEach((st, i) =>
            run('INSERT INTO steps (item_id, title, milestone, position, created_at) VALUES (?, ?, 0, ?, ?)', [mm.id, st, i, now()]));
          run("UPDATE items SET next_step = 'Record' WHERE id = ? AND next_step IS NULL", [mm.id]);
        }
      }
      if (version < 14) {
        // The starter rows every install makes get the same global id everywhere, so two PCs that
        // each have their own history merge them instead of ending up with two of each.
        const seed = (tbl, id, g) => { if (id != null && !one(`SELECT 1 AS x FROM ${tbl} WHERE gid = ?`, [g])) run(`UPDATE ${tbl} SET gid = ? WHERE id = ?`, [g, id]); };
        for (const name of DEFAULT_SECTIONS) seed('sections', one('SELECT id FROM sections WHERE name = ?', [name])?.id, `seed:section:${name.toLowerCase()}`);
        for (const [label] of DEFAULT_REWARDS) seed('rewards', one('SELECT id FROM rewards WHERE label = ? ORDER BY id', [label])?.id, `seed:reward:${label.toLowerCase()}`);
        seed('templates', one("SELECT id FROM templates WHERE trigger = 'review'")?.id, 'seed:template:review');
        const mm = one("SELECT id FROM items WHERE title = 'Record a MM' AND repeat_days IS NOT NULL ORDER BY id");
        if (mm) {
          seed('items', mm.id, 'seed:item:record-a-mm');
          for (const st of all('SELECT id, title FROM steps WHERE item_id = ?', [mm.id])) seed('steps', st.id, `seed:item:record-a-mm:${st.title.toLowerCase()}`);
        }
      }
      if (version < 16) {
        // The Monday mix gets its real steps and its 6:00 AM release time. Only the starter steps
        // are swapped: steps you've changed yourself stay as they are.
        const mm = one("SELECT id, next_step AS nextStep, cue_time AS cueTime FROM items WHERE title = 'Record a MM' AND repeat_days IS NOT NULL AND done_at IS NULL ORDER BY id");
        if (mm) {
          const steps = all('SELECT id, title FROM steps WHERE item_id = ? ORDER BY position, id', [mm.id]);
          if (steps.map((x) => x.title).join('|') === OLD_MIX_STEPS.join('|')) {
            run('DELETE FROM steps WHERE item_id = ?', [mm.id]);
            MIX_STEPS.forEach((st, i) => {
              run('INSERT INTO steps (item_id, title, milestone, position, created_at, gid) VALUES (?, ?, 0, ?, ?, ?)',
                [mm.id, st, i, now(), `seed:item:record-a-mm:${st.toLowerCase()}`]);
            });
            if (!mm.nextStep || OLD_MIX_STEPS.includes(mm.nextStep)) run('UPDATE items SET next_step = ? WHERE id = ?', [MIX_STEPS[0], mm.id]);
          }
          if (!mm.cueTime) run('UPDATE items SET cue_time = ? WHERE id = ?', [MIX_TIME, mm.id]);
        }
      }
    });
  }

  const lastId = () => one('SELECT last_insert_rowid() AS id').id;

  /**
   * Give every number target a goal on the Goals page (one goal system). Targets made before
   * migration 18, or synced in from a PC on an older Nudge, have none yet. The new goal takes the
   * target's name, date and achieved state; a project target's project becomes one of its cards.
   * A target that has synced already makes its goal with an id derived from its own, so two PCs
   * doing this at once end up with one goal, not two.
   */
  const adoptTargets = () => {
    // One goal system (2026-12-05): a number target ("Run 300 miles", "1000 lb club") belongs to a
    // goal on the Goals page (goals.aim_id), so a goal can be cards, a number, or both. Added by
    // checking for the column rather than as a numbered migration, so it can't clash with one.
    if (!all('PRAGMA table_info(goals)').some((c) => c.name === 'aim_id')) { db.exec('ALTER TABLE goals ADD COLUMN aim_id INTEGER;'); persist(); }
    const orphans = all('SELECT id, title, kind, item_id AS itemId, due, done_at AS doneAt, created_at AS createdAt, gid FROM goals WHERE aim_id IS NULL OR aim_id NOT IN (SELECT id FROM aims) ORDER BY id');
    if (!orphans.length) return;
    tx(() => {
      for (const g of orphans) {
        const aimGid = g.gid ? `${g.gid}:aim` : null;
        let aimId = aimGid ? one('SELECT id FROM aims WHERE gid = ?', [aimGid])?.id : null;
        if (!aimId) {
          const pos = one("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM aims WHERE kind = 'goal'").p;
          run("INSERT INTO aims (kind, title, target, position, done_at, created_at, gid) VALUES ('goal', ?, ?, ?, ?, ?, ?)",
            [g.title, isDay(g.due) ? g.due : null, pos, g.doneAt ?? null, g.createdAt ?? now(), aimGid]);
          aimId = lastId();
        }
        run('UPDATE goals SET aim_id = ? WHERE id = ?', [aimId, g.id]);
        if (g.kind === 'project' && g.itemId) run('UPDATE items SET aim_id = ? WHERE id = ? AND aim_id IS NULL', [aimId, g.itemId]);
      }
    });
  };
  adoptTargets();

  /** Pick a reward of this size (or the next size down), rotating so the same one doesn't always come up. */
  const pickReward = (size, exact = false) => {
    for (const sz of exact ? [size] : SIZES.slice(0, SIZES.indexOf(size) + 1).reverse()) {
      const r = one(`SELECT r.id, r.label, r.size FROM rewards r
                     LEFT JOIN (SELECT reward_id, MAX(earned_at) AS last FROM earned GROUP BY reward_id) e ON e.reward_id = r.id
                     WHERE r.size = ? ORDER BY COALESCE(e.last, 0), r.position, r.id LIMIT 1`, [sz]);
      if (r) return r;
    }
    return null;
  };
  /** Inside a transaction: record what this session earned. */
  const earnFor = (sessionId, workedMin, at) => {
    const day = localDay(at);
    const want = [];
    if (workedMin >= EARN.medium) want.push('medium');
    else if (workedMin >= EARN.small) want.push('small');
    const dayStart = new Date(`${day}T00:00:00`).getTime();
    const total = all('SELECT started_at, ended_at FROM sessions WHERE ended_at IS NOT NULL AND started_at >= ?', [dayStart])
      .reduce((a, x) => a + Math.round((x.ended_at - x.started_at) / 60000), 0);
    const bigToday = one("SELECT 1 AS x FROM earned WHERE day = ? AND size = 'big'", [day]);
    if (total >= EARN.bigDay && !bigToday) want.push('big');
    const out = [];
    for (const size of want) {
      const r = pickReward(size, size === 'big'); // a big day earns a big reward or nothing extra
      if (!r) continue;
      run('INSERT INTO earned (reward_id, label, size, session_id, day, earned_at) VALUES (?, ?, ?, ?, ?, ?)', [r.id, r.label, r.size, sessionId, day, at]);
      out.push({ id: lastId(), rewardId: r.id, label: r.label, size: r.size });
    }
    return out;
  };

  // Inside a transaction: the item, its steps (the first becomes "Start with"), and the day it was made.
  function makeFromTemplate(id, arg, at) {
    const t = one('SELECT * FROM templates WHERE id = ?', [id]);
    if (!t) throw new Error('That template is gone');
    if (t.title.includes('{}') && !String(arg ?? '').trim()) throw new Error(`"${t.trigger}" needs something after it, like a ticket number`);
    const title = fillTemplate(t.title, arg, at);
    const sectionId = (t.section_id && one('SELECT id FROM sections WHERE id = ?', [t.section_id])?.id)
      ?? one("SELECT id FROM sections WHERE name <> 'Inbox' ORDER BY position, id")?.id;
    if (!sectionId) throw new Error('Add a section first');
    run('INSERT INTO items (section_id, title, kind, priority, created_at, template_id) VALUES (?, ?, ?, 0, ?, ?)', [sectionId, title, t.kind, at, id]);
    const itemId = lastId();
    const steps = t.steps ? t.steps.split('\n').filter(Boolean) : [];
    steps.forEach((st, i) => run('INSERT INTO steps (item_id, title, milestone, position, created_at) VALUES (?, ?, 0, ?, ?)', [itemId, st, i, at]));
    if (steps.length) run('UPDATE items SET next_step = ? WHERE id = ?', [steps[0], itemId]);
    if (t.repeat_days) run('UPDATE templates SET last_made = ? WHERE id = ?', [localDay(at), id]);
    return itemId;
  }

  const api = {
    snapshot() {
      const sections = all('SELECT id, name, position FROM sections ORDER BY position, created_at, gid, id'); // ties (two PCs adding offline) sort the same everywhere
      const items = all(`
        SELECT i.id, i.section_id AS sectionId, i.title, i.kind, i.priority,
               i.created_at AS createdAt, i.done_at AS doneAt, i.snoozed_until AS snoozedUntil,
               i.repeat_days AS repeatDays, i.next_step AS nextStep, i.position,
               i.cue, i.cue_time AS cueTime, i.focus_week AS focusWeek, i.parked, i.music, i.work, i.template_id AS templateId, i.stage, i.stage_at AS stageAt, i.description, i.due, i.aim_id AS aimId,
               (SELECT MAX(at) FROM skips k WHERE k.item_id = i.id) AS lastSkipped,
               (SELECT MAX(at) FROM stuck k WHERE k.item_id = i.id) AS lastStuck,
               (SELECT COUNT(*) FROM skips k WHERE k.item_id = i.id AND k.at > ?) AS skips14,
               (SELECT GROUP_CONCAT(day) FROM (SELECT DISTINCT day FROM touches t WHERE t.item_id = i.id AND t.at > ? ORDER BY day)) AS recentDays,
               (SELECT MAX(at) FROM touches t WHERE t.item_id = i.id) AS lastTouched,
               (SELECT COUNT(DISTINCT day) FROM touches t WHERE t.item_id = i.id AND t.at > ?) AS touches30
        FROM items i ORDER BY i.id`, [now() - 14 * 86400000, now() - 200 * 86400000, now() - 30 * 86400000]);
      for (const it of items) it.recentDays = it.recentDays ? it.recentDays.split(',') : [];
      const today = localDay(now());
      const energy = one('SELECT level FROM energy WHERE day = ?', [today])?.level || null;
      const sessions = all(`SELECT id, item_id AS itemId, started_at AS startedAt, ended_at AS endedAt,
                                   planned_min AS plannedMin, guess_min AS guessMin, energy, felt, intent
                            FROM sessions WHERE ended_at IS NOT NULL AND started_at > ? ORDER BY started_at DESC LIMIT 300`, [now() - 60 * 86400000]);
      const steps = all(`SELECT id, item_id AS itemId, title, milestone, position, done_at AS doneAt
                         FROM steps ORDER BY item_id, position, id`);
      const aims = all(`SELECT id, kind, title, notes, target, position, done_at AS doneAt, created_at AS createdAt
                        FROM aims ORDER BY kind, done_at IS NOT NULL, position, created_at, gid, id`);
      return { sections, items, energy, sessions, steps, aims, templates: api.templates(), rhythm: api.rhythm(), momentum: api.momentum() };
    },

    /* ---------- Phase 3: momentum ---------- */

    /** What the insights, learned suggestions and badges need: when things moved, skips, energy, unlocks. */
    momentum() {
      const since = now() - 120 * 86400000;
      return {
        touches: all(`SELECT t.item_id AS itemId, i.section_id AS sectionId, t.day, t.at
                      FROM touches t JOIN items i ON i.id = t.item_id WHERE t.at > ? ORDER BY t.at`, [since]),
        skips: all('SELECT item_id AS itemId, day, at, energy FROM skips WHERE at > ? ORDER BY at', [since]),
        energy: all('SELECT day, level FROM energy WHERE day >= ? ORDER BY day', [localDay(since)]),
        unlocks: all('SELECT key, at FROM unlocks ORDER BY at'),
        totals: {
          sessions: one('SELECT COUNT(*) AS n FROM sessions WHERE ended_at IS NOT NULL').n,
          lateSessions: all('SELECT started_at AS s FROM sessions WHERE ended_at IS NOT NULL')
            .filter((x) => { const h = new Date(x.s).getHours(); return h >= 22 || h < 4; }).length,
          milestones: one('SELECT COUNT(*) AS n FROM steps WHERE milestone = 1 AND done_at IS NOT NULL').n,
          steps: one('SELECT COUNT(*) AS n FROM steps WHERE done_at IS NOT NULL').n,
          reviews: one("SELECT COUNT(*) AS n FROM moments WHERE kind = 'review'").n,
          bestDayMin: Math.max(0, ...Object.values(all('SELECT started_at AS s, ended_at AS e FROM sessions WHERE ended_at IS NOT NULL')
            .reduce((m, x) => { const d = localDay(x.s); m[d] = (m[d] || 0) + Math.round((x.e - x.s) / 60000); return m; }, {}))),
        },
      };
    },

    /** Add a step to a project. The first open step becomes its "start with" step if it has none. */
    /* ---------- templates ---------- */
    templates() {
      return all(`SELECT id, trigger, title, section_id AS sectionId, kind, steps, repeat_days AS repeatDays,
                         tickets, last_made AS lastMade FROM templates ORDER BY trigger`)
        .map((t) => ({ ...t, tickets: !!t.tickets, steps: t.steps ? t.steps.split('\n') : [] }));
    },
    addTemplate(t = {}) {
      const trigger = cleanTrigger(t.trigger);
      const title = String(t.title ?? '').trim().slice(0, 140);
      if (!title) throw new Error('Give the template a title');
      return tx(() => {
        if (one('SELECT id FROM templates WHERE trigger = ?', [trigger])) throw new Error(`"${trigger}" is already a template`);
        if (t.tickets) run('UPDATE templates SET tickets = 0');
        run(`INSERT INTO templates (trigger, title, section_id, kind, steps, repeat_days, tickets, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [trigger, title, numOrNull(t.sectionId), t.kind === 'project' ? 'project' : 'task', cleanSteps(t.steps), cleanDays(t.repeatDays), t.tickets ? 1 : 0, now()]);
        return lastId();
      });
    },
    updateTemplate(id, f = {}) {
      const sets = [], vals = [];
      if ('trigger' in f) {
        const trigger = cleanTrigger(f.trigger);
        if (one('SELECT id FROM templates WHERE trigger = ? AND id <> ?', [trigger, id])) throw new Error(`"${trigger}" is already a template`);
        sets.push('trigger = ?'); vals.push(trigger);
      }
      if ('title' in f) {
        const title = String(f.title ?? '').trim().slice(0, 140);
        if (!title) throw new Error('Give the template a title');
        sets.push('title = ?'); vals.push(title);
      }
      if ('sectionId' in f) { sets.push('section_id = ?'); vals.push(numOrNull(f.sectionId)); }
      if ('kind' in f) { sets.push('kind = ?'); vals.push(f.kind === 'project' ? 'project' : 'task'); }
      if ('steps' in f) { sets.push('steps = ?'); vals.push(cleanSteps(f.steps)); }
      if ('repeatDays' in f) { sets.push('repeat_days = ?'); vals.push(cleanDays(f.repeatDays)); }
      if ('tickets' in f) { sets.push('tickets = ?'); vals.push(f.tickets ? 1 : 0); }
      if (!sets.length) return;
      tx(() => {
        if (f.tickets) run('UPDATE templates SET tickets = 0 WHERE id <> ?', [id]); // one template takes bare ticket numbers
        run(`UPDATE templates SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
      });
    },
    deleteTemplate(id) {
      tx(() => run('DELETE FROM templates WHERE id = ?', [id]));
    },
    /**
     * Make a task or project from a template. `arg` fills {} in the title. Returns the new item's id,
     * or, given a list (several ticket numbers), one item per entry and their ids.
     */
    useTemplate(id, arg = '', at = now()) {
      if (Array.isArray(arg)) return tx(() => arg.slice(0, 50).map((a) => makeFromTemplate(id, a, at)));
      return tx(() => makeFromTemplate(id, arg, at));
    },
    /**
     * What a line of text means as a template: { template, args } or null. "review QA-1" and a bare
     * "QA-1" (or several: "QA-1, QA-2") match; "review" alone throws, since it needs a ticket.
     * Keep in step with matchTemplate in src/renderer/templates.mjs.
     */
    matchTemplate(text) {
      const t = String(text ?? '').trim();
      if (!t || t.startsWith('#') || /\n/.test(t)) return null;
      const list = api.templates();
      const [word, ...rest] = t.split(/\s+/);
      const byWord = list.find((x) => x.trigger === word.toLowerCase());
      if (byWord) {
        const arg = rest.join(' ');
        if (byWord.title.includes('{}') && !arg) throw new Error(`"${byWord.trigger}" needs something after it, like a ticket number`);
        const many = byWord.title.includes('{}') && rest.length > 1 ? ticketList(arg) : null;
        return { template: byWord, args: many || [arg] };
      }
      const tickets = list.find((x) => x.tickets);
      const many = tickets ? ticketList(t) : null;
      return many ? { template: tickets, args: many } : null;
    },
    /** Steps on a routine reopen each time it's due, so the weekly mix starts again at Record. */
    resetRoutineSteps(at = now()) {
      const today = localDay(at);
      const routines = all(`SELECT i.id, i.repeat_days AS repeatDays FROM items i
                            WHERE i.repeat_days IS NOT NULL AND i.done_at IS NULL
                              AND EXISTS (SELECT 1 FROM steps s WHERE s.item_id = i.id AND s.done_at IS NOT NULL)`);
      const reopened = [];
      for (const r of routines) {
        const days = r.repeatDays.split(',').map(Number);
        let due = null;
        for (let i = 0; i < 7 && !due; i++) {
          const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() - i);
          if (days.includes(d.getDay())) due = localDay(d.getTime());
        }
        if (!due) continue;
        const since = new Date(`${due}T00:00:00`).getTime();
        if (!one('SELECT 1 AS x FROM steps WHERE item_id = ? AND done_at IS NOT NULL AND done_at < ?', [r.id, since])) continue;
        tx(() => {
          run('UPDATE steps SET done_at = NULL WHERE item_id = ? AND done_at < ?', [r.id, since]);
          const next = one('SELECT title FROM steps WHERE item_id = ? AND done_at IS NULL AND milestone = 0 ORDER BY position, id LIMIT 1', [r.id]);
          run('UPDATE items SET next_step = ? WHERE id = ?', [next ? next.title : null, r.id]);
        });
        reopened.push(r.id);
      }
      return reopened;
    },
    /** Templates with repeat days make their project once on each of those days. Returns the new ids. */
    makeDueTemplates(at = now()) {
      const day = localDay(at);
      const wd = new Date(at).getDay();
      const due = all('SELECT id, repeat_days AS repeatDays, last_made AS lastMade FROM templates WHERE repeat_days IS NOT NULL')
        .filter((t) => t.lastMade !== day && t.repeatDays.split(',').map(Number).includes(wd));
      if (!due.length) return [];
      return tx(() => due.map((t) => {
        const id = makeFromTemplate(t.id, '', at);
        // Every PC makes the same project from the same template on the same day: give it one global id,
        // so syncing merges the copies instead of doubling them.
        const tg = one('SELECT gid FROM templates WHERE id = ?', [t.id])?.gid;
        if (tg) {
          const g = `tpl:${tg}:${day}`;
          if (!one('SELECT id FROM items WHERE gid = ?', [g])) {
            run('UPDATE items SET gid = ? WHERE id = ?', [g, id]);
            all('SELECT id FROM steps WHERE item_id = ? ORDER BY position, id', [id]).forEach((st, i) => run('UPDATE steps SET gid = ? WHERE id = ?', [`${g}:${i}`, st.id]));
          }
        }
        return id;
      }));
    },

    addStep(itemId, title, milestone = false) {
      title = String(title || '').trim().slice(0, 140);
      if (!title) throw new Error('Name the step');
      return tx(() => {
        const pos = one('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM steps WHERE item_id = ?', [itemId]).p;
        run('INSERT INTO steps (item_id, title, milestone, position, created_at) VALUES (?, ?, ?, ?, ?)', [itemId, title, milestone ? 1 : 0, pos, now()]);
        const id = lastId();
        if (!milestone) run('UPDATE items SET next_step = ? WHERE id = ? AND next_step IS NULL', [title, itemId]);
        return id;
      });
    },
    updateStep(id, fields) {
      const sets = [], vals = [];
      if ('title' in fields) {
        const t = String(fields.title || '').trim().slice(0, 140);
        if (!t) throw new Error('Name the step');
        sets.push('title = ?'); vals.push(t);
      }
      if ('milestone' in fields) { sets.push('milestone = ?'); vals.push(fields.milestone ? 1 : 0); }
      if (sets.length) tx(() => run(`UPDATE steps SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]));
    },
    deleteStep(id) {
      tx(() => run('DELETE FROM steps WHERE id = ?', [id]));
    },
    /**
     * Tick a step (or untick it). Ticking counts as working on the project today, moves its
     * "start with" step on to the next open one, and a milestone goes into this week's journal.
     * Returns { milestone, itemTitle, done, left } so the window can celebrate.
     */
    toggleStep(id, done = true) {
      const st = one('SELECT s.id, s.item_id AS itemId, s.title, s.milestone, s.done_at AS doneAt, i.title AS itemTitle, i.next_step AS nextStep FROM steps s JOIN items i ON i.id = s.item_id WHERE s.id = ?', [id]);
      if (!st) throw new Error('No such step');
      return tx(() => {
        const t = now();
        const day = localDay(t);
        if (!done) {
          run('UPDATE steps SET done_at = NULL WHERE id = ?', [id]);
        } else if (st.doneAt == null) {
          run('UPDATE steps SET done_at = ? WHERE id = ?', [t, id]);
          if (!one('SELECT 1 AS x FROM touches WHERE item_id = ? AND day = ?', [st.itemId, day])) {
            run('INSERT INTO touches (item_id, day, at) VALUES (?, ?, ?)', [st.itemId, day, t]);
          }
          if (st.milestone) {
            const week = weekOf(day);
            run('INSERT OR IGNORE INTO journal (week) VALUES (?)', [week]);
            const cur = one('SELECT milestone FROM journal WHERE week = ?', [week]).milestone || '';
            const line = `${st.title} (${st.itemTitle})`;
            run('UPDATE journal SET milestone = ?, source = NULL WHERE week = ?', [(cur ? `${cur}\n${line}` : line).slice(0, 500), week]);
          }
          if (st.nextStep == null || st.nextStep === st.title) {
            const next = one('SELECT title FROM steps WHERE item_id = ? AND done_at IS NULL AND milestone = 0 ORDER BY position, id LIMIT 1', [st.itemId]);
            run('UPDATE items SET next_step = ? WHERE id = ?', [next ? next.title : null, st.itemId]);
          }
        }
        const left = one('SELECT COUNT(*) AS n FROM steps WHERE item_id = ? AND done_at IS NULL', [st.itemId]).n;
        return { milestone: !!st.milestone, itemTitle: st.itemTitle, title: st.title, done: !!done, left };
      });
    },

    /** Record badges the first time they're earned. Returns the keys that are new. */
    unlock(keys) {
      const fresh = [];
      const list = (Array.isArray(keys) ? keys : []).map(String).filter((k) => /^[a-z0-9-]{1,40}$/.test(k));
      if (!list.length) return fresh;
      tx(() => {
        for (const k of list) {
          if (one('SELECT 1 AS x FROM unlocks WHERE key = ?', [k])) continue;
          run('INSERT INTO unlocks (key, at) VALUES (?, ?)', [k, now()]);
          fresh.push(k);
        }
      });
      return fresh;
    },

    /** What you meant to get done in a session, said at the start check-in. */
    setIntent(sessionId, text) {
      const t = String(text ?? '').trim().slice(0, 140);
      tx(() => run('UPDATE sessions SET intent = ? WHERE id = ?', [t || null, sessionId]));
    },

    /* ---------- Phase 2: rhythm ---------- */

    /** Everything the evening cards, rewards and the weekly review need. */
    rhythm() {
      const since = now() - 60 * 86400000;
      return {
        moments: all('SELECT kind, day, at FROM moments WHERE at > ? ORDER BY at', [since]),
        rewards: all('SELECT id, label, size, position FROM rewards ORDER BY position, id'),
        // What you've earned and not enjoyed yet (from the last two days), plus anything earned today.
        earned: all(`SELECT id, reward_id AS rewardId, label, size, session_id AS sessionId, day, earned_at AS earnedAt, enjoyed_at AS enjoyedAt
                     FROM earned WHERE (enjoyed_at IS NULL AND earned_at > ?) OR day = ? ORDER BY earned_at`, [now() - 2 * 86400000, localDay(now())]),
        nudges: all(`SELECT id, kind, style, item_id AS itemId, day, sent_at AS sentAt, started_at AS startedAt
                     FROM nudges WHERE sent_at > ? ORDER BY sent_at`, [since]),
      };
    },

    /** Mark an evening moment done (or dismissed) for a day: 'launch', 'winddown', or 'review' (day = the week's Monday). */
    markMoment(kind, day) {
      if (!MOMENTS.includes(kind)) throw new Error(`Unknown moment ${kind}`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new Error('Day must be YYYY-MM-DD');
      tx(() => run('INSERT OR IGNORE INTO moments (kind, day, at) VALUES (?, ?, ?)', [kind, day, now()]));
    },
    unmarkMoment(kind, day) {
      tx(() => run('DELETE FROM moments WHERE kind = ? AND day = ?', [kind, day]));
    },
    momentDone(kind, day) {
      return !!one('SELECT 1 AS x FROM moments WHERE kind = ? AND day = ?', [kind, day]);
    },

    addReward(label, size = 'small') {
      label = String(label || '').trim().slice(0, 60);
      if (!label) throw new Error('Name the reward');
      if (!SIZES.includes(size)) throw new Error('Size must be small, medium or big');
      return tx(() => {
        const pos = one('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM rewards').p;
        run('INSERT INTO rewards (label, size, position, created_at) VALUES (?, ?, ?, ?)', [label, size, pos, now()]);
        return lastId();
      });
    },
    updateReward(id, fields) {
      const sets = [], vals = [];
      if ('label' in fields) {
        const l = String(fields.label || '').trim().slice(0, 60);
        if (!l) throw new Error('Name the reward');
        sets.push('label = ?'); vals.push(l);
      }
      if ('size' in fields) {
        if (!SIZES.includes(fields.size)) throw new Error('Size must be small, medium or big');
        sets.push('size = ?'); vals.push(fields.size);
      }
      if (sets.length) tx(() => run(`UPDATE rewards SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]));
    },
    deleteReward(id) {
      tx(() => run('DELETE FROM rewards WHERE id = ?', [id]));
    },
    /** Tick off an earned reward as enjoyed (or undo that). */
    enjoyReward(earnedId, enjoyed = true) {
      tx(() => run('UPDATE earned SET enjoyed_at = ? WHERE id = ?', [enjoyed ? now() : null, earnedId]));
    },

    /** One line on how a session felt. Shown back next time, as a reminder that it's worth starting. */
    setFelt(sessionId, text) {
      const t = String(text ?? '').trim().slice(0, 140);
      tx(() => run('UPDATE sessions SET felt = ? WHERE id = ?', [t || null, sessionId]));
    },

    /** Log a nudge that was sent. A focus session started within the hour counts as it working. */
    logNudge(kind, style, itemId, day) {
      return tx(() => {
        run('INSERT INTO nudges (kind, style, item_id, day, sent_at) VALUES (?, ?, ?, ?, ?)',
          [String(kind), style === 'firm' ? 'firm' : 'gentle', itemId ?? null, String(day), now()]);
        return lastId();
      });
    },
    nudgeSent(kind, day) {
      return !!one('SELECT 1 AS x FROM nudges WHERE kind = ? AND day = ?', [kind, day]);
    },

    /** "What's in the way?" answered for an item. "Not now" also hides it for a few days. */
    markStuck(itemId, reason, snoozeUntil = null) {
      if (!STUCK.includes(reason)) throw new Error(`Unknown reason ${reason}`);
      tx(() => {
        run('INSERT INTO stuck (item_id, reason, at) VALUES (?, ?, ?)', [itemId, reason, now()]);
        if (snoozeUntil) run('UPDATE items SET snoozed_until = ? WHERE id = ?', [String(snoozeUntil), itemId]);
      });
    },

    addSection(name) {
      name = String(name || '').trim().slice(0, 40);
      if (!name) throw new Error('Section name is empty');
      return tx(() => {
        const pos = one('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM sections').p;
        run('INSERT INTO sections (name, position, created_at) VALUES (?, ?, ?)', [name, pos, now()]);
        return lastId();
      });
    },
    renameSection(id, name) {
      name = String(name || '').trim().slice(0, 40);
      if (!name) throw new Error('Section name is empty');
      tx(() => run('UPDATE sections SET name = ? WHERE id = ?', [name, id]));
    },
    deleteSection(id) {
      tx(() => run('DELETE FROM sections WHERE id = ?', [id]));
    },

    /* ---------- aims: goals and the brainstorm ---------- */

    addAim({ kind = 'goal', title, notes = null, target = null } = {}) {
      title = String(title || '').trim().slice(0, 140);
      if (!title) throw new Error('Title is empty');
      return tx(() => {
        const k = kind === 'idea' ? 'idea' : 'goal';
        const pos = one('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM aims WHERE kind = ?', [k]).p;
        run('INSERT INTO aims (kind, title, notes, target, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [k, title, cleanDescription(notes), isDay(target) ? target : null, pos, now()]);
        return lastId();
      });
    },
    updateAim(id, f = {}) {
      const sets = [], vals = [];
      if ('title' in f) { const t = String(f.title || '').trim().slice(0, 140); if (t) { sets.push('title = ?'); vals.push(t); } }
      if ('notes' in f) { sets.push('notes = ?'); vals.push(cleanDescription(f.notes)); }
      if ('target' in f) { sets.push('target = ?'); vals.push(isDay(f.target) ? f.target : null); }
      if ('kind' in f) { sets.push('kind = ?'); vals.push(f.kind === 'idea' ? 'idea' : 'goal'); }
      if ('doneAt' in f) { sets.push('done_at = ?'); vals.push(numOrNull(f.doneAt)); }
      if (!sets.length) return;
      tx(() => {
        run(`UPDATE aims SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
        // A goal's numbers share its date and its achieved state.
        if ('target' in f && isDay(f.target)) run('UPDATE goals SET due = ?, starts = MIN(starts, ?) WHERE aim_id = ?', [f.target, f.target, id]);
        if ('doneAt' in f) run('UPDATE goals SET done_at = ? WHERE aim_id = ?', [numOrNull(f.doneAt), id]);
      });
    },
    /** Delete a goal or idea. Its cards stay, just no longer under it. Returns what Undo needs. */
    deleteAim(id) {
      return tx(() => {
        const aim = one('SELECT id, kind, title, notes, target, position, done_at AS doneAt, created_at AS createdAt FROM aims WHERE id = ?', [id]);
        const cards = all('SELECT id FROM items WHERE aim_id = ?', [id]).map((r) => r.id);
        // Its numbers go with it (Undo brings them back); its cards stay, just no longer under it.
        const numbers = all('SELECT id, title, kind, metric_id, grp, item_id, target, dir, starts, due, done_at, created_at FROM goals WHERE aim_id = ?', [id]);
        run('DELETE FROM goals WHERE aim_id = ?', [id]);
        run('UPDATE items SET aim_id = NULL WHERE aim_id = ?', [id]);
        run('DELETE FROM aims WHERE id = ?', [id]);
        return { aim, cards, numbers };
      });
    },
    restoreAim({ aim, cards = [], numbers = [] } = {}) {
      if (!aim) return;
      tx(() => {
        run('INSERT INTO aims (id, kind, title, notes, target, position, done_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [aim.id, aim.kind, aim.title, aim.notes ?? null, aim.target ?? null, aim.position ?? 0, aim.doneAt ?? null, aim.createdAt ?? now()]);
        for (const c of cards) run('UPDATE items SET aim_id = ? WHERE id = ?', [aim.id, c]);
        for (const g of numbers) {
          run(`INSERT INTO goals (id, title, kind, metric_id, grp, item_id, target, dir, starts, due, done_at, created_at, aim_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [g.id, g.title, g.kind, g.metric_id, g.grp, g.item_id, g.target, g.dir, g.starts, g.due, g.done_at, g.created_at, aim.id]);
        }
      });
    },

    addItem({ sectionId, title, kind = 'project', priority = 0, repeatDays = null, aimId = null, due = null }) {
      title = String(title || '').trim().slice(0, 140);
      if (!title) throw new Error('Title is empty');
      return tx(() => {
        const rep = cleanDays(repeatDays);
        run('INSERT INTO items (section_id, title, kind, priority, created_at, repeat_days, aim_id, due) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [sectionId, title, kind === 'task' && !rep ? 'task' : 'project', priority ? 1 : 0, now(), rep, numOrNull(aimId), cleanDue(due)]);
        return lastId();
      });
    },
    updateItem(id, fields) {
      const allowed = { title: 'title', sectionId: 'section_id', kind: 'kind', priority: 'priority', snoozedUntil: 'snoozed_until', doneAt: 'done_at', repeatDays: 'repeat_days', nextStep: 'next_step', cue: 'cue', cueTime: 'cue_time', focusWeek: 'focus_week', parked: 'parked', music: 'music', work: 'work', stage: 'stage', stageAt: 'stage_at', description: 'description', due: 'due', aimId: 'aim_id' };
      if ('aimId' in fields) fields = { ...fields, aimId: numOrNull(fields.aimId) };
      if ('description' in fields) fields = { ...fields, description: cleanDescription(fields.description) };
      if ('due' in fields) fields = { ...fields, due: cleanDue(fields.due) };
      if ('stage' in fields) fields = { ...fields, stage: ['new', 'ongoing'].includes(fields.stage) ? fields.stage : null };
      if ('stageAt' in fields) fields = { ...fields, stageAt: numOrNull(fields.stageAt) };
      if ('parked' in fields) fields = { ...fields, parked: fields.parked ? 1 : 0 };
      if ('music' in fields) fields = { ...fields, music: fields.music ? 1 : 0 };
      if ('focusWeek' in fields) fields = { ...fields, focusWeek: /^\d{4}-\d{2}-\d{2}$/.test(String(fields.focusWeek)) ? fields.focusWeek : null };
      if ('cue' in fields) fields = { ...fields, cue: strOrNull(String(fields.cue ?? '').slice(0, 80)) };
      if ('work' in fields) fields = { ...fields, work: cleanWork(fields.work) };
      if ('cueTime' in fields) fields = { ...fields, cueTime: cleanTime(fields.cueTime) };
      if ('nextStep' in fields) {
        const t = String(fields.nextStep ?? '').trim().slice(0, 140);
        fields = { ...fields, nextStep: t || null };
      }
      if ('repeatDays' in fields) {
        fields = { ...fields, repeatDays: cleanDays(fields.repeatDays) };
        if (fields.repeatDays) fields.kind = 'project';
      }
      const sets = [], vals = [];
      for (const [k, col] of Object.entries(allowed)) {
        if (k in fields) { sets.push(`${col} = ?`); vals.push(fields[k]); }
      }
      if (!sets.length) return;
      // Moving to another section drops the manual slot; it lands at the top there.
      if ('sectionId' in fields) sets.push('position = NULL');
      tx(() => run(`UPDATE items SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]));
    },

    /** Drag and drop: put these items, in this order, into a section (moving any that came from elsewhere). */
    reorderItems(sectionId, ids) {
      if (!one('SELECT id FROM sections WHERE id = ?', [sectionId])) throw new Error('No such section');
      tx(() => ids.forEach((id, i) => run('UPDATE items SET section_id = ?, position = ? WHERE id = ?', [sectionId, i, Number(id)])));
    },
    /** Undo for drag and drop: put items back exactly where they were. */
    restorePlacement(list) {
      tx(() => list.forEach((p) => run('UPDATE items SET section_id = ?, position = ? WHERE id = ?', [p.sectionId, p.position ?? null, p.id])));
    },
    /** Back to automatic order (stalest first) for a section. */
    clearOrder(sectionId) {
      tx(() => run('UPDATE items SET position = NULL WHERE section_id = ?', [sectionId]));
    },
    reorderSections(ids) {
      tx(() => ids.forEach((id, i) => run('UPDATE sections SET position = ? WHERE id = ?', [i + 1, Number(id)])));
    },
    deleteItem(id) {
      tx(() => run('DELETE FROM items WHERE id = ?', [id]));
    },
    restoreItem(item, touches, steps) {
      // used by Undo after a delete
      tx(() => {
        run(`INSERT INTO items (id, section_id, title, kind, priority, created_at, done_at, snoozed_until, repeat_days, next_step, cue, cue_time, focus_week, parked, music, work, template_id, stage, stage_at, description, due, aim_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [item.id, item.sectionId, item.title, item.kind, item.priority, item.createdAt, item.doneAt ?? null, item.snoozedUntil ?? null, item.repeatDays ?? null, item.nextStep ?? null, item.cue ?? null, item.cueTime ?? null, item.focusWeek ?? null, item.parked ? 1 : 0, item.music ? 1 : 0, cleanWork(item.work), numOrNull(item.templateId), ['new', 'ongoing'].includes(item.stage) ? item.stage : null, numOrNull(item.stageAt), cleanDescription(item.description), cleanDue(item.due), one('SELECT id FROM aims WHERE id = ?', [numOrNull(item.aimId)])?.id ?? null]);
        for (const t of touches || []) run('INSERT INTO touches (item_id, day, at) VALUES (?, ?, ?)', [item.id, t.day, t.at]);
        for (const st of steps || []) {
          run('INSERT INTO steps (id, item_id, title, milestone, position, done_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [st.id, item.id, String(st.title).slice(0, 140), st.milestone ? 1 : 0, st.position ?? 0, st.doneAt ?? null, now()]);
        }
      });
    },
    touchesFor(id) {
      return all('SELECT day, at FROM touches WHERE item_id = ? ORDER BY at', [id]);
    },

    /** Log work today. One-off tasks are marked done. Returns the touch id (for undo). */
    touch(id) {
      return tx(() => {
        const t = now();
        run('INSERT INTO touches (item_id, day, at) VALUES (?, ?, ?)', [id, localDay(t), t]);
        const touchId = lastId();
        const item = one('SELECT kind FROM items WHERE id = ?', [id]);
        if (item && item.kind === 'task') run('UPDATE items SET done_at = ? WHERE id = ?', [t, id]);
        return touchId;
      });
    },
    /**
     * Start on a task card: it moves to Ongoing and counts as worked on today (without finishing a
     * one-off, which touch() would; a repeating card isn't ticked off either). Returns what to put back for Undo.
     */
    startItem(id) {
      return tx(() => {
        const t = now();
        const before = one('SELECT stage, stage_at AS stageAt, repeat_days AS repeatDays FROM items WHERE id = ?', [id]);
        if (!before) throw new Error('No such task');
        run("UPDATE items SET stage = 'ongoing', stage_at = ? WHERE id = ?", [t, id]);
        let touchId = null;
        // A repeating card is ticked off by hand; starting it only opens its work.
        if (!before.repeatDays && !one('SELECT id FROM touches WHERE item_id = ? AND day = ?', [id, localDay(t)])) {
          run('INSERT INTO touches (item_id, day, at) VALUES (?, ?, ?)', [id, localDay(t), t]);
          touchId = lastId();
        }
        return { stage: before.stage ?? null, stageAt: before.stageAt ?? null, touchId };
      });
    },
    /** Undo for startItem. */
    unstartItem(id, before = {}) {
      tx(() => {
        run('UPDATE items SET stage = ?, stage_at = ? WHERE id = ?', [['new', 'ongoing'].includes(before.stage) ? before.stage : null, numOrNull(before.stageAt), id]);
        if (before.touchId) run('DELETE FROM touches WHERE id = ? AND item_id = ?', [before.touchId, id]);
      });
    },
    /** Remove today's touches (and un-complete a task finished today). */
    untouchToday(id) {
      tx(() => {
        const today = localDay(now());
        run('DELETE FROM touches WHERE item_id = ? AND day = ?', [id, today]);
        run(`UPDATE items SET done_at = NULL WHERE id = ? AND done_at IS NOT NULL AND done_at >= ?`,
          [id, new Date(`${today}T00:00:00`).getTime()]);
      });
    },

    /* ---------- Phase 1: starting ---------- */

    /** "Not this": pass on a suggestion for now. Logged so the app can learn what gets skipped. */
    skip(id) {
      return tx(() => {
        const t = now();
        const energy = one('SELECT level FROM energy WHERE day = ?', [localDay(t)])?.level || null;
        run('INSERT INTO skips (item_id, day, at, energy) VALUES (?, ?, ?, ?)', [id, localDay(t), t, energy]);
        return lastId();
      });
    },
    unskip(skipId) {
      tx(() => run('DELETE FROM skips WHERE id = ?', [skipId]));
    },

    /** Today's energy: 'low', 'ok' or 'high'. null clears it. */
    setEnergy(level) {
      const day = localDay(now());
      if (level == null) { tx(() => run('DELETE FROM energy WHERE day = ?', [day])); return null; }
      if (!ENERGY.includes(level)) throw new Error('Energy must be low, ok or high');
      tx(() => run(`INSERT INTO energy (day, level, at) VALUES (?, ?, ?)
                    ON CONFLICT(day) DO UPDATE SET level = excluded.level, at = excluded.at`, [day, level, now()]));
      return level;
    },
    energyHistory(days = 60) {
      return all('SELECT day, level FROM energy WHERE day >= ? ORDER BY day', [localDay(now() - days * 86400000)]);
    },

    /** A focus session starts. Returns its id. */
    startSession(itemId, plannedMin, guessMin) {
      return tx(() => {
        const t = now();
        const energy = one('SELECT level FROM energy WHERE day = ?', [localDay(t)])?.level || null;
        const guess = Number.isFinite(Number(guessMin)) && Number(guessMin) > 0 ? Math.round(Number(guessMin)) : null;
        run('INSERT INTO sessions (item_id, started_at, planned_min, guess_min, energy) VALUES (?, ?, ?, ?, ?)',
          [itemId ?? null, t, Math.max(1, Math.round(Number(plannedMin) || 10)), guess, energy]);
        const id = lastId();
        // Any nudge in the last hour gets the credit for this start.
        run('UPDATE nudges SET started_at = ? WHERE started_at IS NULL AND sent_at > ?', [t, t - 3600000]);
        return id;
      });
    },
    /**
     * The session ends. Returns it, with how long it actually ran and any rewards it earned:
     * a small one for 10 minutes, a medium one for 25, and a big one the first time a day's focus passes an hour.
     */
    endSession(id) {
      const s = one('SELECT id, item_id, started_at, ended_at, planned_min, guess_min FROM sessions WHERE id = ?', [id]);
      if (!s) return null;
      const end = s.ended_at ?? now();
      const workedMin = Math.max(1, Math.round((end - s.started_at) / 60000));
      let earned = [];
      if (s.ended_at == null) {
        earned = tx(() => {
          run('UPDATE sessions SET ended_at = ? WHERE id = ?', [end, id]);
          return earnFor(s.id, workedMin, end);
        });
      }
      return { id: s.id, itemId: s.item_id, startedAt: s.started_at, endedAt: end, plannedMin: s.planned_min, guessMin: s.guess_min, workedMin, earned };
    },

    /** Items whose if-then cue time is this minute and that haven't been touched today. */
    cuesDue(hhmm) {
      const today = localDay(now());
      return all(`SELECT i.id, i.title, i.next_step AS nextStep, i.cue FROM items i
                  WHERE i.cue_time = ? AND i.done_at IS NULL
                    AND NOT EXISTS (SELECT 1 FROM touches t WHERE t.item_id = i.id AND t.day = ?)`, [hhmm, today]);
    },

    /**
     * Quick capture from the global hotkey. "#music Finish chorus" goes to the section whose name
     * starts with "music"; anything else lands in Inbox (created on first use). A trailing "!" marks priority.
     */
    capture(text) {
      let t = String(text || '').trim();
      if (!t) throw new Error('Nothing to capture');
      // A template word or ticket numbers make what the add box would: "QA-1423" -> "Review QA-1423".
      let m = null;
      try { m = api.matchTemplate(t); } catch { /* "review" on its own is just a note */ }
      if (m) {
        const ids = api.useTemplate(m.template.id, m.args);
        const made = all(`SELECT i.id, i.title, s.name FROM items i JOIN sections s ON s.id = i.section_id WHERE i.id IN (${ids.map(() => '?').join(',')}) ORDER BY i.id`, ids);
        return { id: ids[0], ids, section: made[0].name, title: made[0].title, titles: made.map((x) => x.title), template: m.template.trigger };
      }
      let section = null;
      const tag = /^#(\S+)\s+/.exec(t);
      if (tag) {
        const want = tag[1].toLowerCase();
        section = all('SELECT id, name FROM sections ORDER BY position, id').find((s) => s.name.toLowerCase().startsWith(want));
        if (section) t = t.slice(tag[0].length);
      }
      const priority = /!\s*$/.test(t);
      t = t.replace(/!+\s*$/, '').trim();
      if (!t) throw new Error('Nothing to capture');
      if (!section) section = api.inbox();
      const id = api.addItem({ sectionId: section.id, title: t, priority });
      return { id, section: section.name, title: t };
    },
    /** The Inbox section, created at the top on first use. */
    inbox() {
      const found = one("SELECT id, name FROM sections WHERE name = 'Inbox'");
      if (found) return found;
      tx(() => {
        run('UPDATE sections SET position = position + 1');
        run("INSERT INTO sections (name, position, created_at) VALUES ('Inbox', 0, ?)", [now()]);
      });
      return one("SELECT id, name FROM sections WHERE name = 'Inbox'");
    },

    /* ---------- measurements and journal ---------- */

    lifeSnapshot() {
      const metrics = all(`SELECT id, name, unit, kind, goal, goal_dir AS goalDir, grp, grp_goal AS grpGoal,
                                  item_id AS itemId, position, archived, social
                           FROM metrics ORDER BY position, id`);
      const entries = all('SELECT id, metric_id AS metricId, day, value, note, source FROM entries ORDER BY day, id');
      const journal = all('SELECT week, events, milestone FROM journal ORDER BY week');
      const touchDays = all('SELECT i.section_id AS sectionId, t.day FROM touches t JOIN items i ON i.id = t.item_id');
      const goals = all(`SELECT id, title, kind, metric_id AS metricId, grp, item_id AS itemId, target, dir, starts, due,
                                done_at AS doneAt, created_at AS createdAt, aim_id AS aimId FROM goals ORDER BY due, id`);
      // What moved on each day, by project, for the year view.
      const touched = all(`SELECT t.day, i.id AS itemId, i.title, i.section_id AS sectionId FROM touches t JOIN items i ON i.id = t.item_id
                           GROUP BY t.day, i.id ORDER BY t.day`);
      return { metrics, entries, journal, touchDays, goals, touched };
    },

    /* ---------- Phase 4: horizon ---------- */

    /**
     * A dated goal. kind 'metric' (a measurement reaching a target), 'group' (a group's bests adding
     * up to a target, like the 1000 lb club) or 'project' (a project finished, or all its steps done).
     */
    addGoal(g) {
      const f = cleanGoal(g, true);
      const aimId = one('SELECT id FROM aims WHERE id = ?', [numOrNull(g.aimId)])?.id ?? null;
      const id = tx(() => {
        run(`INSERT INTO goals (title, kind, metric_id, grp, item_id, target, dir, starts, due, created_at, aim_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [f.title, f.kind, f.metricId, f.grp, f.itemId, f.target, f.dir, f.starts, f.due, now(), aimId]);
        return lastId();
      });
      if (!aimId) adoptTargets(); // a number on its own still gets a goal on the Goals page
      return id;
    },
    updateGoal(id, fields) {
      const cur = one('SELECT title, kind, metric_id AS metricId, grp, item_id AS itemId, target, dir, starts, due FROM goals WHERE id = ?', [id]);
      if (!cur) throw new Error('No such goal');
      const f = cleanGoal({ ...cur, ...fields }, true);
      tx(() => run('UPDATE goals SET title = ?, kind = ?, metric_id = ?, grp = ?, item_id = ?, target = ?, dir = ?, starts = ?, due = ? WHERE id = ?',
        [f.title, f.kind, f.metricId, f.grp, f.itemId, f.target, f.dir, f.starts, f.due, id]));
    },
    /** Mark a goal achieved (or not). */
    achieveGoal(id, done = true) {
      tx(() => run('UPDATE goals SET done_at = ? WHERE id = ?', [done ? now() : null, id]));
    },
    deleteGoal(id) {
      tx(() => run('DELETE FROM goals WHERE id = ?', [id]));
    },

    /** A social account to follow: a "latest value" measurement in the Social group, marked with its platform. */
    addSocial(platform, name) {
      const p = SOCIAL.includes(platform) ? platform : 'other';
      const label = String(name || '').trim().slice(0, 40);
      if (!label) throw new Error('Name the account, e.g. Instagram followers');
      if (one('SELECT id FROM metrics WHERE name = ?', [label])) throw new Error(`There is already a measurement called ${label}`);
      return tx(() => {
        const pos = one('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM metrics').p;
        run(`INSERT INTO metrics (name, unit, kind, goal_dir, grp, position, created_at, social) VALUES (?, '', 'latest', 'up', 'Social', ?, ?, ?)`, [label, pos, now(), p]);
        return lastId();
      });
    },
    /**
     * Bring in a history of numbers for a social measurement (from a CSV export): [{ day, value }].
     * One value per day; re-importing replaces what the last import brought in, never what you typed.
     */
    importSocial(metricId, rows) {
      const m = one('SELECT social FROM metrics WHERE id = ?', [metricId]);
      if (!m || !m.social) throw new Error('That is not a social measurement');
      const src = `social:${m.social}`;
      const clean = new Map();
      for (const r of Array.isArray(rows) ? rows.slice(0, 5000) : []) {
        const v = Number(r && r.value);
        if (isDay(r && r.day) && Number.isFinite(v)) clean.set(r.day, v);
      }
      return tx(() => {
        run('DELETE FROM entries WHERE metric_id = ? AND source = ?', [metricId, src]);
        const typed = new Set(all('SELECT day FROM entries WHERE metric_id = ?', [metricId]).map((e) => e.day));
        let n = 0;
        for (const [day, value] of [...clean].sort()) {
          if (typed.has(day)) continue;
          run('INSERT INTO entries (metric_id, day, value, source, at) VALUES (?, ?, ?, ?, ?)', [metricId, day, value, src, now()]);
          n++;
        }
        return n;
      });
    },

    addMetric(m) {
      const name = String(m.name || '').trim().slice(0, 40);
      if (!name) throw new Error('Name is empty');
      return tx(() => {
        const pos = one('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM metrics').p;
        run(`INSERT INTO metrics (name, unit, kind, goal, goal_dir, grp, grp_goal, item_id, position, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [name, String(m.unit || '').slice(0, 12), ['sum', 'latest', 'best'].includes(m.kind) ? m.kind : 'sum',
            numOrNull(m.goal), m.goalDir === 'down' ? 'down' : 'up', strOrNull(m.grp), numOrNull(m.grpGoal),
            m.itemId || null, pos, now()]);
        return lastId();
      });
    },
    updateMetric(id, fields) {
      const map = { name: 'name', unit: 'unit', kind: 'kind', goal: 'goal', goalDir: 'goal_dir', grp: 'grp', grpGoal: 'grp_goal', itemId: 'item_id', archived: 'archived' };
      const sets = [], vals = [];
      for (const [k, col] of Object.entries(map)) {
        if (!(k in fields)) continue;
        let v = fields[k];
        if (k === 'goal' || k === 'grpGoal') v = numOrNull(v);
        if (k === 'grp') v = strOrNull(v);
        if (k === 'itemId') v = v || null;
        sets.push(`${col} = ?`); vals.push(v);
      }
      if (sets.length) tx(() => run(`UPDATE metrics SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]));
    },
    deleteMetric(id) {
      tx(() => run('DELETE FROM metrics WHERE id = ?', [id]));
    },

    /** Log a value. If the measurement is linked to a project, that counts as working on it that day. */
    logEntry(metricId, value, day, note) {
      const v = Number(value);
      if (!Number.isFinite(v)) throw new Error('Not a number');
      day = day || localDay(now());
      return tx(() => {
        run('INSERT INTO entries (metric_id, day, value, note, at) VALUES (?, ?, ?, ?, ?)', [metricId, day, v, strOrNull(note), now()]);
        const id = lastId();
        const m = one('SELECT item_id FROM metrics WHERE id = ?', [metricId]);
        if (m && m.item_id) {
          const had = one('SELECT COUNT(*) AS n FROM touches WHERE item_id = ? AND day = ?', [m.item_id, day]).n;
          if (!had) {
            const at = day === localDay(now()) ? now() : new Date(`${day}T12:00:00`).getTime();
            run('INSERT INTO touches (item_id, day, at) VALUES (?, ?, ?)', [m.item_id, day, at]);
          }
        }
        return id;
      });
    },
    deleteEntry(id) {
      tx(() => run('DELETE FROM entries WHERE id = ?', [id]));
    },

    setJournal(week, fields) {
      tx(() => {
        run('INSERT OR IGNORE INTO journal (week) VALUES (?)', [week]);
        if ('events' in fields) run('UPDATE journal SET events = ?, source = NULL WHERE week = ?', [String(fields.events || '').slice(0, 2000), week]);
        if ('milestone' in fields) run('UPDATE journal SET milestone = ?, source = NULL WHERE week = ?', [String(fields.milestone || '').slice(0, 500), week]);
      });
    },

    /**
     * Bring in data parsed from a spreadsheet. Re-importing replaces what the previous import added
     * (for the same years) and never touches anything typed into the app.
     * data: { metrics: [{name, unit, kind, goal, goalDir, grp, grpGoal}], entries: [{metric, day, value, note}],
     *         journal: [{week, events, milestone}], years: ['2025', ...] }
     */
    importData(data) {
      return tx(() => {
        const ids = {};
        for (const m of data.metrics) {
          const found = one('SELECT id, goal, grp_goal FROM metrics WHERE name = ?', [m.name]);
          if (found) {
            ids[m.name] = found.id;
            if (found.goal == null && m.goal != null) run('UPDATE metrics SET goal = ?, goal_dir = ? WHERE id = ?', [m.goal, m.goalDir || 'up', found.id]);
            if (found.grp_goal == null && m.grpGoal != null) run('UPDATE metrics SET grp = COALESCE(grp, ?), grp_goal = ? WHERE id = ?', [m.grp, m.grpGoal, found.id]);
          } else {
            const pos = one('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM metrics').p;
            run(`INSERT INTO metrics (name, unit, kind, goal, goal_dir, grp, grp_goal, position, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [m.name, m.unit || '', m.kind, numOrNull(m.goal), m.goalDir === 'down' ? 'down' : 'up', strOrNull(m.grp), numOrNull(m.grpGoal), pos, now()]);
            ids[m.name] = lastId();
          }
        }
        for (const y of data.years) run('DELETE FROM entries WHERE source = ?', [`import:${y}`]);
        let n = 0;
        for (const e of data.entries) {
          if (!ids[e.metric]) continue;
          run('INSERT INTO entries (metric_id, day, value, note, source, at) VALUES (?, ?, ?, ?, ?, ?)',
            [ids[e.metric], e.day, e.value, strOrNull(e.note), `import:${e.day.slice(0, 4)}`, now()]);
          n++;
        }
        let j = 0;
        for (const w of data.journal) {
          const cur = one('SELECT source, events, milestone FROM journal WHERE week = ?', [w.week]);
          if (cur && cur.source == null && (cur.events || cur.milestone)) continue; // typed in the app: keep it
          run(`INSERT INTO journal (week, events, milestone, source) VALUES (?, ?, ?, 'import')
               ON CONFLICT(week) DO UPDATE SET events = excluded.events, milestone = excluded.milestone, source = 'import'`,
            [w.week, w.events || '', w.milestone || '']);
          j++;
        }
        return { metrics: Object.keys(ids).length, entries: n, journal: j };
      });
    },

    /** Full JSON export, for backups. */
    exportJson() {
      return {
        version: MIGRATIONS.length,
        exportedAt: new Date(now()).toISOString(),
        sections: all('SELECT * FROM sections'),
        items: all('SELECT * FROM items'),
        touches: all('SELECT * FROM touches'),
        metrics: all('SELECT * FROM metrics'),
        entries: all('SELECT * FROM entries'),
        journal: all('SELECT * FROM journal'),
        skips: all('SELECT * FROM skips'),
        energy: all('SELECT * FROM energy'),
        sessions: all('SELECT * FROM sessions'),
        rewards: all('SELECT * FROM rewards'),
        earned: all('SELECT * FROM earned'),
        moments: all('SELECT * FROM moments'),
        nudges: all('SELECT * FROM nudges'),
        stuck: all('SELECT * FROM stuck'),
        steps: all('SELECT * FROM steps'),
        templates: all('SELECT * FROM templates'),
        unlocks: all('SELECT * FROM unlocks'),
        goals: all('SELECT * FROM goals'),
        aims: all('SELECT * FROM aims'),
      };
    },

    close() { db.close(); },
    file,
    /** Low-level access for the sync engine (sync.js). Not for the window. */
    _sql: { all, one, run, persist },
  };
  return api;
}

module.exports = { openDatabase, localDay, weekOf, SYNC_ID_TABLES };
