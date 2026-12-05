// Electron main process: one small window, a tray icon, and the local database.

const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, shell, Notification, globalShortcut, screen, nativeTheme, safeStorage, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { openDatabase, localDay } = require('./db');
const { readWorkbookFile } = require('./importer');
const { FocusTimer } = require('./timer');
const { createUpdates, fetchLatestTag, isNewer, RELEASES_URL } = require('./updater');
const ai = require('./ai');
const { paintDot, DOT_COLORS } = require('./traydot');
const os = require('os');
const crypto = require('crypto');
const { createSync, isFresh, clearForJoin } = require('./sync');
const { createArt } = require('./art');

// Pure logic shared with the window (ES modules), loaded once the app is ready.
let R = null; // rhythm.mjs
let S = null; // scoring.mjs
let M = null; // momentum.mjs
let T = null; // task.mjs: due-time reminders

const VERSION = app.getVersion();
const IS_MAC = process.platform === 'darwin';

// The app was called Task Tracker before it became Nudge. Pin the data folder so a rename never
// strands anyone's database: use whichever existing folder already holds it, else the original name.
(function pinDataFolder() {
  // NUDGE_DATA_DIR points the app at another folder: the end-to-end tests give each test its own.
  if (process.env.NUDGE_DATA_DIR) { app.setPath('userData', path.resolve(process.env.NUDGE_DATA_DIR)); return; }
  const appData = app.getPath('appData');
  const candidates = ['desktop-task-tracker', 'Task Tracker', 'Nudge'].map((n) => path.join(appData, n));
  const found = candidates.find((d) => fs.existsSync(path.join(d, 'tracker.sqlite')));
  app.setPath('userData', found || candidates[0]);
})();
// The portable .exe unpacks to a temp folder; this is the real file the user double-clicked.
const PORTABLE_EXE = process.env.PORTABLE_EXECUTABLE_FILE || null;
const exePath = () => PORTABLE_EXE || process.execPath;
const baseTip = () => `Nudge ${VERSION}${trayTip}`;

let win = null;
let sessionId = null; // the focus session being timed, in the database
let aiKeys = null;
let tray = null;
let db = null;
let art = null; // public-domain paintings for the focus screen (art.js)
let quitting = false;

// Broadcast to every open window (the main window, and later the strip).
function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
}

const timer = new FocusTimer({
  onChange: (t) => {
    broadcast('timer', t);
    if (tray) tray.setToolTip(t && !t.finished ? `Nudge · ${t.kind === 'break' ? 'Break' : t.title} · ${Math.ceil(t.remainingMs / 60000)} min left` : baseTip());
  },
  onFinish: (t) => {
    if (Notification.isSupported()) {
      const brk = t.kind === 'break';
      const n = new Notification({
        title: brk ? "Break's over" : `${t.minutes} minutes done. That counts.`,
        body: brk ? `Round ${t.round + 1} of ${t.title} is ready when you are.` : `${t.title}: ${readSettings().pomodoro ? 'take your break, or keep going.' : "keep going or stop here, either way it's a win."}`,
        icon: ICON, silent: true,
      });
      n.on('click', () => { if (win) { win.show(); win.focus(); } });
      n.show();
    }
    if (win && !win.isFocused()) win.flashFrame(true);
  },
});
// The e2e tests end a session or a break without waiting for it (see e2e/specs/pomodoro.spec.ts).
if (process.env.NODE_ENV === 'test') globalThis.nudgeTimer = timer;

const ICON = path.join(__dirname, '..', '..', 'build', 'icon.png');
const TRAY_ICON = path.join(__dirname, '..', '..', 'build', 'tray.png');
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

// Settings the window may change directly, each with a check. Anything else goes through its own IPC call.
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v));
const WINDOW_SETTINGS = {
  focusMinutes: (v) => [5, 10, 25].includes(v),
  dueReminder: (v) => [0, 10, 30, 60].includes(v),
  launch: (v) => typeof v === 'boolean',
  projectTime: isTime,
  windDown: (v) => typeof v === 'boolean',
  windDownTime: isTime,
  reviewDay: (v) => v === 0 || v === 1,
  nudgeStyle: (v) => ['off', 'gentle', 'firm', 'auto'].includes(v),
  celebrations: (v) => typeof v === 'boolean',
  learning: (v) => typeof v === 'boolean',
  checkIn: (v) => typeof v === 'boolean',
  novelty: (v) => typeof v === 'boolean',
  accent: (v) => ['violet', 'sunset', 'ocean', 'forest', 'midnight'].includes(v),
  playlist: (v) => v === '' || (M ? M.isPlaylistUrl(v) : false),
  strip: (v) => typeof v === 'boolean',
  showEnergy: (v) => typeof v === 'boolean',
  showGuess: (v) => typeof v === 'boolean',
  pomodoro: (v) => typeof v === 'boolean',
  artFocus: (v) => typeof v === 'boolean',
  onboarded: (v) => typeof v === 'boolean',
};

function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  try { fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2)); } catch { /* not fatal */ }
  return next;
}

/* ---------- theme: System / Light / Dark ---------- */

const THEMES = ['system', 'light', 'dark'];
const currentTheme = () => (THEMES.includes(readSettings().theme) ? readSettings().theme : 'system');
const isDark = () => { const t = currentTheme(); return t === 'dark' || (t === 'system' && nativeTheme.shouldUseDarkColors); };

// Each window's preload pins <html data-theme>; nativeTheme covers native bits (scrollbars, title bar).
function setTheme(t) {
  const theme = THEMES.includes(t) ? t : 'system';
  writeSettings({ theme });
  nativeTheme.themeSource = theme;
  broadcast('theme', theme);
  if (win) win.setBackgroundColor(isDark() ? '#16171d' : '#f8f1e1');
  rebuildTray();
  return theme;
}

function wasmPath() {
  // In a packaged app the .wasm is unpacked next to app.asar.
  const p = require.resolve('sql.js/dist/sql-wasm.wasm');
  return p.replace('app.asar', 'app.asar.unpacked');
}

function createWindow() {
  const s = readSettings();
  const b = s.bounds || {};
  win = new BrowserWindow({
    width: b.width || 420,
    height: b.height || 720,
    x: b.x, y: b.y,
    minWidth: 340,
    minHeight: 420,
    alwaysOnTop: !!s.alwaysOnTop,
    title: 'Nudge',
    icon: ICON,
    backgroundColor: isDark() ? '#16171d' : '#f8f1e1',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());

  const saveBounds = () => { if (!win.isMinimized()) writeSettings({ bounds: win.getBounds() }); };
  win.on('resized', saveBounds);
  win.on('moved', saveBounds);

  // Closing hides to the tray, so the tracker stays one click away.
  win.on('close', (e) => {
    if (!quitting && readSettings().closeToTray !== false) { e.preventDefault(); win.hide(); }
  });

  // Open external links in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Re-render when the window comes back (days may have rolled over).
  win.on('show', () => win.webContents.send('refresh'));
  win.on('focus', () => { runSync(); win.webContents.send('refresh'); win.flashFrame(false); });
}

function toggleWindow() {
  if (!win) return;
  if (win.isVisible() && win.isFocused()) win.hide();
  else { win.show(); win.focus(); }
}

/* ---------- quick capture: a one-line box from anywhere ---------- */

let captureWin = null;
let captureKey = null;
const CAPTURE_KEYS = ['CommandOrControl+Shift+Space', 'CommandOrControl+Alt+Space', 'CommandOrControl+Alt+N'];

function showCapture() {
  if (!captureWin || captureWin.isDestroyed()) {
    captureWin = new BrowserWindow({
      width: 560, height: 132, frame: false, resizable: false, movable: true, skipTaskbar: true,
      alwaysOnTop: true, show: false, transparent: true, backgroundColor: '#00000000', title: 'Quick capture',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    captureWin.setAlwaysOnTop(true, 'pop-up-menu');
    captureWin.loadFile(path.join(__dirname, '..', 'renderer', 'capture.html'));
    captureWin.on('blur', () => captureWin.hide());
  }
  // Open on the screen the mouse is on, a little above centre.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const [w, h] = captureWin.getSize();
  captureWin.setPosition(Math.round(workArea.x + (workArea.width - w) / 2), Math.round(workArea.y + workArea.height * 0.22 - h / 2));
  const reveal = () => { captureWin.show(); captureWin.focus(); captureWin.webContents.send('capture:open'); };
  if (captureWin.webContents.isLoading()) captureWin.webContents.once('did-finish-load', reveal); else reveal();
}

function registerCaptureKey() {
  const wanted = readSettings().captureShortcut;
  for (const key of [wanted, ...CAPTURE_KEYS].filter(Boolean)) {
    try { if (globalShortcut.register(key, showCapture)) { captureKey = key; return key; } } catch { /* invalid accelerator */ }
  }
  return null;
}
const keyLabel = (k) => (k || '').replace('CommandOrControl', IS_MAC ? 'Cmd' : 'Ctrl').replace('Alt', IS_MAC ? 'Option' : 'Alt').replace(/\+/g, ' + ');

/* ---------- the strip: one slim always-on-top bar with the next pick ---------- */

let stripWin = null;

function createStrip() {
  if (stripWin && !stripWin.isDestroyed()) return stripWin;
  const { workArea } = screen.getPrimaryDisplay();
  const saved = readSettings().stripBounds;
  const W = 380, H = 46;
  stripWin = new BrowserWindow({
    width: W, height: H,
    x: saved ? saved.x : workArea.x + workArea.width - W - 16,
    y: saved ? saved.y : workArea.y + 12,
    frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, transparent: true,
    backgroundColor: '#00000000', focusable: true, show: false, title: 'Next up',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Above normal windows and most full-screen apps, so it can't get buried.
  stripWin.setAlwaysOnTop(true, 'screen-saver');
  stripWin.setVisibleOnAllWorkspaces(true);
  stripWin.loadFile(path.join(__dirname, '..', 'renderer', 'strip.html'));
  stripWin.once('ready-to-show', () => stripWin.showInactive());
  stripWin.on('moved', () => writeSettings({ stripBounds: stripWin.getBounds() }));
  stripWin.on('closed', () => { stripWin = null; });
  return stripWin;
}

function setStrip(on) {
  writeSettings({ strip: on });
  if (on) createStrip();
  else if (stripWin) stripWin.close();
  rebuildTray(); // keep the tray's checkbox in step when Settings switches it
}

let trayBase = null; // the plain 16 px tray icon, before any warmth dot
let trayTip = '';   // extra tooltip text from the warmth dot

function createTray() {
  trayBase = nativeImage.createFromPath(TRAY_ICON).resize({ width: 16, height: 16, quality: 'best' });
  tray = new Tray(trayBase);
  tray.setToolTip(baseTip());
  const build = () => Menu.buildFromTemplate([
    { label: 'Show / hide', click: toggleWindow },
    { label: captureKey ? `Quick capture    ${keyLabel(captureKey)}` : 'Quick capture', click: showCapture },
    { label: 'Show next-up strip', type: 'checkbox', checked: readSettings().strip !== false, click: (m) => setStrip(m.checked) },
    { label: 'Theme', submenu: THEMES.map((t) => ({ label: t[0].toUpperCase() + t.slice(1), type: 'radio', checked: currentTheme() === t, click: () => setTheme(t) })) },
    { label: 'Keep on top', type: 'checkbox', checked: !!readSettings().alwaysOnTop,
      click: (m) => { writeSettings({ alwaysOnTop: m.checked }); win.setAlwaysOnTop(m.checked); win.webContents.send('refresh'); } },
    { label: IS_MAC ? 'Open at login' : 'Start with Windows', type: 'checkbox', checked: startsWithWindows(),
      click: (m) => setStartWithWindows(m.checked) },
    { type: 'separator' },
    { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: `Version ${VERSION}`, enabled: false },
    updateMenuItem(),
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(build());
  tray.on('click', toggleWindow);
  tray.on('right-click', () => tray.setContextMenu(build()));
  rebuildTray = () => tray.setContextMenu(build());
}
let rebuildTray = () => {};

/* ---------- start with Windows ---------- */

// Always register the exe that is running now, so a newer install (or the portable file
// rather than its temp copy) is what starts at login.
function setStartWithWindows(on) {
  writeSettings({ startWithWindows: on });
  app.setLoginItemSettings({ openAtLogin: on, path: exePath() });
}
function startsWithWindows() {
  const s = readSettings().startWithWindows;
  return s != null ? s : app.getLoginItemSettings().openAtLogin;
}

/* ---------- updates ---------- */

const updates = createUpdates({
  version: VERSION,
  // The Mac build isn't signed (that needs a paid Apple account), so like the portable .exe it checks and links.
  mode: !app.isPackaged ? 'off' : PORTABLE_EXE || IS_MAC ? 'manual' : 'auto',
  loadUpdater: () => require('electron-updater').autoUpdater,
  fetchLatest: () => fetchLatestTag((url, opts) => require('electron').net.fetch(url, opts)),
  onChange: (s) => {
    broadcast('update', s);
    rebuildTray();
    if (s.status === 'ready' && !notifiedUpdate) {
      notifiedUpdate = true;
      if (Notification.isSupported()) {
        const n = new Notification({ title: `Nudge ${s.next} is ready`, body: 'Restart the app to update. Your data stays where it is.', icon: ICON });
        n.on('click', installUpdate);
        n.show();
      }
    }
  },
});
let notifiedUpdate = false;

function installUpdate() {
  const s = updates.get();
  if (s.status === 'available') { shell.openExternal(RELEASES_URL); return false; }
  return updates.install(() => { quitting = true; timer.stop(); });
}

function updateMenuItem() {
  const s = updates.get();
  if (s.status === 'ready') return { label: `Restart to update to ${s.next}`, click: installUpdate };
  if (s.status === 'available') return { label: `Download ${s.next}…`, click: installUpdate };
  if (s.status === 'downloading') return { label: `Downloading ${s.next}… ${s.percent || 0}%`, enabled: false };
  if (s.status === 'off') return { label: 'Updates: running from source', enabled: false };
  return { label: s.status === 'checking' ? 'Checking for updates…' : 'Check for updates', enabled: s.status !== 'checking', click: () => updates.check() };
}

/* ---------- nudges: if-then cues, the evening launch and the wind-down ----------
   Every nudge is a quiet notification, never sent during a focus session, and each one is logged
   with its style (gentle or firm) so the two can be compared. Nudges can be switched off. */

const hhmm = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const showMain = () => { if (win) { win.show(); win.focus(); } };

function notify({ title, body }) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON, silent: true });
  n.on('click', showMain);
  n.show();
}

function todaysStyle(now = Date.now()) {
  return R ? R.nudgeStyleFor(R.rhythmSettings(readSettings()).nudgeStyle, R.eveningDay(now)) : 'gentle';
}

function checkCues() {
  if (!db || timer.get()) return; // never interrupt a focus session
  const style = todaysStyle();
  if (!style) return;
  for (const it of db.cuesDue(hhmm())) {
    notify(R ? R.nudgeCopy('cue', style, { title: it.title, step: it.nextStep, cue: it.cue }) : { title: `Time for ${it.title}`, body: '' });
    db.logNudge('cue', style, it.id, R ? R.eveningDay() : localDay(Date.now()));
  }
}

/**
 * A quiet heads-up before a card is due (Settings → General → Due reminders, 30 minutes by default).
 * Held while a focus session runs: it goes out when the session ends, if the card isn't due yet.
 */
const reminded = new Set();
function checkDue() {
  if (!db || !T || timer.get()) return;
  const lead = readSettings().dueReminder ?? T.REMIND_DEFAULT;
  const now = Date.now();
  for (const it of T.remindersDue(db.snapshot().items, now, lead, reminded)) {
    reminded.add(`${it.id}|${it.due}`);
    notify(T.reminderCopy(it, now));
  }
}

// Seconds of no keyboard or mouse input before we treat the PC as unattended and hold the evening nudge.
const AWAY_SECONDS = 120;

/** Project time and wind-down: once an evening, when you're at the PC and not mid-session. */
function checkEvening() {
  if (!db || !R || !S || timer.get()) return;
  const now = Date.now();
  const settings = R.rhythmSettings(readSettings());
  const day = R.eveningDay(now);
  const card = R.eveningCard({ now, settings, moments: db.rhythm().moments, focusing: false });
  if (!card || db.nudgeSent(card, day)) return;
  const style = R.nudgeStyleFor(settings.nudgeStyle, day);
  if (!style) return;
  // Wait until you're back: a nudge into an empty room is wasted, and coming back is a natural start.
  try { if (powerMonitor.getSystemIdleTime() > AWAY_SECONDS) return; } catch { /* not available: carry on */ }
  let item = null;
  if (card === 'launch') {
    const snap = db.snapshot();
    const inbox = snap.sections.find((x) => x.name === 'Inbox');
    const items = inbox ? snap.items.filter((i) => i.sectionId !== inbox.id) : snap.items;
    const pick = R.launchPick(S.suggest(items, snap.sections, now, M.suggestOptions(snap, readSettings(), now)), snap.sections);
    item = pick ? pick.item : null;
  }
  db.logNudge(card, style, item ? item.id : null, day);
  notify(R.nudgeCopy(card, style, { title: item ? item.title : '', step: item ? item.nextStep : '' }));
  // Bring the window up without stealing focus from whatever you're doing.
  if (win && !win.isVisible()) win.showInactive();
  broadcast('refresh');
}

/** The tray icon gets a dot that warms up as your personal projects go quiet. */
function updateTrayDot() {
  if (!tray || !db || !R || !trayBase) return;
  const snap = db.snapshot();
  const w = R.trayWarmth(snap.items, snap.sections);
  const { width, height } = trayBase.getSize();
  const img = w.level
    ? nativeImage.createFromBitmap(paintDot(trayBase.toBitmap(), width, height, DOT_COLORS[w.level]), { width, height })
    : trayBase;
  tray.setImage(img);
  trayTip = w.level && w.item ? ` · ${w.item.title} quiet ${w.days} days` : '';
  if (!timer.get()) tray.setToolTip(baseTip());
}

/** Weekly templates make their project on the day, once; a routine's steps reopen when it's due again. */
function makeDueTemplates() {
  try {
    if (!db) return;
    const made = db.makeDueTemplates().length + db.resetRoutineSteps().length;
    if (made) broadcast('refresh');
  } catch (e) { console.error('templates', e); }
}

function tick() {
  runSync(); // first, so a project another PC already made today isn't made twice
  try { makeDueTemplates(); checkCues(); checkDue(); checkEvening(); updateTrayDot(); } catch (e) { console.error('tick', e); }
}
function scheduleTicks() {
  // Line up with the top of each minute, then check once a minute.
  setTimeout(() => { tick(); setInterval(tick, 60 * 1000); }, (60 - new Date().getSeconds()) * 1000 + 500);
  // Coming back to the PC after a break is a good moment for the evening launch.
  try { powerMonitor.on('unlock-screen', () => setTimeout(tick, 2000)); powerMonitor.on('resume', () => setTimeout(tick, 5000)); } catch { /* fine */ }
}

function scheduleUpdateChecks() {
  if (updates.get().mode === 'off') return;
  setTimeout(() => updates.check(), 15 * 1000);
  setInterval(() => updates.check(), 4 * 60 * 60 * 1000);
}

/* ---------- sync between PCs, through a folder they share (OneDrive, Dropbox...) ---------- */

let syncer = null;
let syncWatch = null;
let syncTimer = null;
let syncError = null;
let syncing = false;

/** This PC's sync id. Made once; a copied settings file on another PC (different name) gets its own. */
function syncDevice() {
  const host = os.hostname();
  const cur = readSettings().syncDevice;
  if (cur && cur.id && cur.host === host) return cur;
  const next = { id: crypto.randomUUID(), host };
  writeSettings({ syncDevice: next });
  return next;
}

function syncStatus() {
  const folder = readSettings().syncFolder || null;
  if (!syncer) return { on: false, folder, error: syncError };
  const last = syncer.last;
  const schema = db._sql.one('PRAGMA user_version').user_version;
  const devices = (last ? last.devices : syncer.otherDevices()).map((d) => ({ name: d.name, updatedAt: d.updatedAt, newer: d.schema > schema }));
  return { on: true, folder, dir: syncer.dir, name: os.hostname(), lastAt: last ? last.at : null, devices, error: syncError };
}

/** One pass. Quiet unless something arrived from another PC or it failed. */
function runSync() {
  if (!syncer || syncing) return;
  syncing = true;
  try {
    const r = syncer.sync();
    syncError = null;
    if (r.applied) { broadcast('refresh'); updateTrayDot(); }
  } catch (e) {
    syncError = `Couldn't sync: ${e.message}`;
    console.error('sync', e);
  } finally { syncing = false; }
  broadcast('sync', syncStatus());
}
/** After a change here: wait for a quiet moment, then sync. */
function syncSoon(ms = 2500) {
  if (!syncer) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, ms);
}

function startSync(folder) {
  stopSync();
  const dev = syncDevice();
  syncer = createSync(db, { folder, deviceId: dev.id, deviceName: os.hostname(), log: (m) => console.warn(m) });
  fs.mkdirSync(syncer.devicesDir, { recursive: true });
  // The cloud drive drops other PCs' files in here: pick them up soon after.
  try { syncWatch = fs.watch(syncer.devicesDir, () => syncSoon(1500)); } catch { /* the minute tick still syncs */ }
  return syncer;
}
function stopSync() {
  clearTimeout(syncTimer);
  if (syncWatch) { try { syncWatch.close(); } catch { /* gone */ } syncWatch = null; }
  syncer = null;
}

/** Keep a copy of the database before sync changes it wholesale. */
function backupDatabase(tag) {
  const dir = path.join(app.getPath('userData'), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `tracker-${tag}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.sqlite`);
  if (db.file && fs.existsSync(db.file)) fs.copyFileSync(db.file, file);
  return file;
}

/** Where a cloud drive lives on this PC, to open the folder picker there. OneDrive first: it's on every Windows PC. */
function cloudFolder() {
  if (!IS_MAC) return process.env.OneDrive || process.env.OneDriveConsumer || null;
  // On a Mac, OneDrive, Dropbox and Google Drive all live under ~/Library/CloudStorage.
  const dir = path.join(os.homedir(), 'Library', 'CloudStorage');
  try {
    const names = fs.readdirSync(dir).filter((n) => !n.startsWith('.'));
    const pick = names.find((n) => n.startsWith('OneDrive')) || names[0];
    return pick ? path.join(dir, pick) : dir;
  } catch { return null; }
}

/** Settings > Data > Choose sync folder. Returns the status, or null if cancelled. */
async function chooseSyncFolder() {
  const start = readSettings().syncFolder || cloudFolder() || app.getPath('documents');
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Pick a folder your PCs share (OneDrive, Dropbox...)',
    defaultPath: start,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths || !filePaths[0]) return null;
  const folder = filePaths[0];
  const s = startSync(folder);
  const others = s.otherDevices().filter((d) => d.id !== syncDevice().id);
  if (others.length) {
    const names = others.map((d) => d.name).join(', ');
    let replace = isFresh(db);
    if (!replace) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'Join sync',
        message: `${names} already sync${others.length === 1 ? 's' : ''} through this folder. How should this PC join?`,
        detail: 'Merge keeps everything from this PC and the others. Use the synced copy swaps what is on this PC for what the others have (a backup of this PC is saved first).',
        buttons: ['Merge both', 'Use the synced copy', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      });
      if (response === 2) { stopSync(); return syncStatus(); }
      replace = response === 1;
    }
    if (replace) { backupDatabase('before-sync'); clearForJoin(db); }
  }
  writeSettings({ syncFolder: folder });
  runSync();
  broadcast('refresh');
  return syncStatus();
}

// IPC: every database call from the window goes through here.
/** Music pairing: an item marked "play music" opens your playlist when its session starts. */
function openPlaylist(itemId, force = false) {
  const url = String(readSettings().playlist || '');
  if (!M || !M.isPlaylistUrl(url)) return false;
  if (!force) {
    const item = db.snapshot().items.find((i) => i.id === itemId);
    if (!item || !item.music) return false;
  }
  shell.openExternal(url).catch(() => {});
  return true;
}

/** Start opens the project's work: a web link in the browser, a file or folder in its app. */
function openWork(itemId) {
  const item = db.snapshot().items.find((i) => i.id === itemId);
  const work = item && item.work;
  if (!work) return false;
  if (/^https?:\/\//i.test(work)) { shell.openExternal(work).catch(() => {}); return true; }
  if (!fs.existsSync(work)) return false;
  shell.openPath(work).catch(() => {});
  return true;
}

function registerIpc() {
  // After any change, tell the other windows (the strip, the main window) to refresh.
  const READS = new Set(['app:info', 'app:setTheme', 'update:check', 'update:install', 'db:snapshot', 'db:lifeSnapshot', 'db:touchesFor', 'app:settings', 'timer:get', 'capture:key', 'strip:openMain', 'capture:show', 'capture:close', 'strip:hide', 'ai:status', 'ai:breakDown', 'ai:checkIn', 'ai:review', 'app:openPlaylist', 'sync:status', 'sync:choose', 'sync:now', 'sync:stop']);
  const handle = (name, fn) => ipcMain.handle(name, async (e, ...args) => {
    const res = await fn(...args);
    if (!READS.has(name)) {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && w.webContents !== e.sender) w.webContents.send('refresh');
      updateTrayDot();
      syncSoon();
    }
    return res;
  });
  handle('db:snapshot', () => db.snapshot());
  handle('db:addSection', (name) => db.addSection(name));
  handle('db:renameSection', (id, name) => db.renameSection(id, name));
  handle('db:deleteSection', (id) => db.deleteSection(id));
  handle('db:reorderItems', (sectionId, ids) => db.reorderItems(sectionId, ids));
  handle('db:clearOrder', (sectionId) => db.clearOrder(sectionId));
  handle('db:restorePlacement', (list) => db.restorePlacement(list));
  handle('db:reorderSections', (ids) => db.reorderSections(ids));
  handle('db:addItem', (item) => db.addItem(item));
  handle('db:updateItem', (id, fields) => db.updateItem(id, fields));
  handle('db:deleteItem', (id) => db.deleteItem(id));
  handle('db:restoreItem', (item, touches) => db.restoreItem(item, touches));
  handle('db:touchesFor', (id) => db.touchesFor(id));
  handle('db:touch', (id) => db.touch(id));
  handle('db:untouchToday', (id) => db.untouchToday(id));
  // The square Start button on a task card: Ongoing, plus open its link, file or folder if it has one.
  handle('db:startItem', (id) => ({ ...db.startItem(id), opened: openWork(id) }));
  handle('db:unstartItem', (id, before) => db.unstartItem(id, before));
  handle('db:addAim', (a) => db.addAim(a));
  handle('db:updateAim', (id, f) => db.updateAim(id, f));
  handle('db:deleteAim', (id) => db.deleteAim(id));
  handle('db:restoreAim', (x) => db.restoreAim(x));
  handle('db:lifeSnapshot', () => db.lifeSnapshot());
  handle('db:skip', (id) => db.skip(id));
  handle('db:unskip', (skipId) => db.unskip(skipId));
  handle('db:setEnergy', (level) => db.setEnergy(level));
  handle('db:dump', (lines) => {
    const saved = [];
    for (const line of (Array.isArray(lines) ? lines : []).slice(0, 200)) {
      if (String(line || '').trim()) saved.push(db.capture(line));
    }
    return saved;
  });
  handle('app:setSetting', (key, value) => {
    const ok = WINDOW_SETTINGS[key];
    if (!ok) throw new Error(`Unknown setting ${key}`);
    if (!ok(value)) throw new Error(`That isn't a valid value for ${key}`);
    if (key === 'strip') { setStrip(value); return value; } // opens or closes it and keeps the tray menu in step
    return writeSettings({ [key]: value })[key];
  });
  handle('db:markMoment', (kind, day) => db.markMoment(kind, day));
  handle('db:unmarkMoment', (kind, day) => db.unmarkMoment(kind, day));
  handle('db:addReward', (label, size) => db.addReward(label, size));
  handle('db:updateReward', (id, fields) => db.updateReward(id, fields));
  handle('db:deleteReward', (id) => db.deleteReward(id));
  handle('db:enjoyReward', (id, on) => db.enjoyReward(id, on));
  handle('db:setFelt', (sessionId, text) => db.setFelt(sessionId, text));
  handle('db:markStuck', (itemId, reason, until) => db.markStuck(itemId, reason, until));
  handle('db:addStep', (itemId, title, milestone) => db.addStep(itemId, title, milestone));
  handle('db:updateStep', (id, fields) => db.updateStep(id, fields));
  handle('db:deleteStep', (id) => db.deleteStep(id));
  handle('db:toggleStep', (id, done) => db.toggleStep(id, done));
  handle('db:unlock', (keys) => db.unlock(keys));
  handle('db:addGoal', (g) => db.addGoal(g));
  handle('db:updateGoal', (id, f) => db.updateGoal(id, f));
  handle('db:achieveGoal', (id, done) => db.achieveGoal(id, done));
  handle('db:deleteGoal', (id) => db.deleteGoal(id));
  handle('db:addSocial', (platform, name) => db.addSocial(platform, name));
  handle('db:importSocial', (id, rows) => db.importSocial(id, rows));
  handle('ai:review', (req) => ai.review(req, {
    keys: aiKeys,
    makeClient: (apiKey) => { const A = require('@anthropic-ai/sdk'); return new (A.default || A)({ apiKey }); },
  }));
  handle('db:setIntent', (text) => (sessionId ? db.setIntent(sessionId, text) : null));
  handle('app:openPlaylist', () => openPlaylist(null, true));
  handle('ai:checkIn', (ctx) => ai.checkIn(ctx, {
    keys: aiKeys,
    makeClient: (apiKey) => { const A = require('@anthropic-ai/sdk'); return new (A.default || A)({ apiKey }); },
  }));
  handle('ai:status', () => ({ hasKey: aiKeys.has(), model: ai.MODEL }));
  handle('ai:setKey', (key) => aiKeys.set(key));
  handle('ai:clearKey', () => aiKeys.clear());
  handle('ai:breakDown', (item) => ai.breakDown(item, {
    keys: aiKeys,
    makeClient: (apiKey) => { const A = require('@anthropic-ai/sdk'); return new (A.default || A)({ apiKey }); },
  }));
  handle('db:addMetric', (m) => db.addMetric(m));
  handle('db:updateMetric', (id, f) => db.updateMetric(id, f));
  handle('db:deleteMetric', (id) => db.deleteMetric(id));
  handle('db:logEntry', (id, value, day, note) => db.logEntry(id, value, day, note));
  handle('db:deleteEntry', (id) => db.deleteEntry(id));
  handle('db:setJournal', (week, f) => db.setJournal(week, f));
  handle('db:addTemplate', (t) => db.addTemplate(t));
  handle('db:updateTemplate', (id, f) => db.updateTemplate(id, f));
  handle('db:deleteTemplate', (id) => db.deleteTemplate(id));
  handle('db:useTemplate', (id, arg) => db.useTemplate(id, arg));
  handle('app:pickWork', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'What should Start open?', properties: ['openFile'] });
    return canceled || !filePaths[0] ? null : filePaths[0];
  });
  handle('app:importCalendar', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Import Year Calendar',
      filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return null;
    const parsed = await readWorkbookFile(filePaths[0]);
    if (!parsed.years.length) throw new Error('No sheets named by year (like "2025") with Monday–Sunday columns were found.');
    return { ...db.importData(parsed), years: parsed.years };
  });
  // Starting a timer counts as working on the project today: the win is starting.
  handle('timer:start', (itemId, title, minutes, guessMin, round) => {
    const touchedToday = db.touchesFor(itemId).some((t) => t.day === localDay(Date.now()));
    if (!touchedToday) db.touch(itemId);
    db.logStart(itemId); // the starting streak
    if (sessionId) db.endSession(sessionId);
    // No length given (the strip): 5 minutes on a low-energy day, else your usual length.
    const s = readSettings();
    const fallback = s.pomodoro ? 25 : s.showEnergy && db.snapshot().energy === 'low' ? 5 : s.focusMinutes || 10;
    const mins = Math.max(1, Math.min(120, Math.round(Number(minutes) || fallback)));
    sessionId = db.startSession(itemId, mins, guessMin);
    openPlaylist(itemId);
    openWork(itemId);
    const t = timer.start(itemId, title, mins, { round: Math.max(1, Math.round(Number(round) || 1)) });
    broadcast('refresh');
    return t;
  });
  // Pomodoro: the round's session ends (it counts) and a break runs: 5 minutes, 15 after every fourth round.
  handle('timer:break', () => {
    const cur = timer.get();
    if (!cur || cur.kind === 'break') return cur;
    if (sessionId) { db.endSession(sessionId); sessionId = null; }
    const t = timer.start(cur.itemId, cur.title, cur.round % 4 === 0 ? 15 : 5, { kind: 'break', round: cur.round });
    broadcast('refresh');
    return t;
  });
  handle('timer:extend', (minutes) => timer.extend(minutes || 10));
  // Stopping returns how long you actually worked (and your guess, if you made one).
  handle('timer:stop', () => {
    timer.stop();
    const done = sessionId ? db.endSession(sessionId) : null;
    sessionId = null;
    broadcast('refresh');
    return done;
  });
  handle('timer:get', () => timer.get());
  // The focus screen's painting: from the pool on disk, or null (the window paints its own).
  handle('art:next', () => (art ? art.next() : null));
  handle('capture:save', (text) => {
    const res = db.capture(text);
    broadcast('refresh');
    return res;
  });
  handle('capture:show', () => showCapture());
  handle('strip:openMain', () => { if (win) { win.show(); win.focus(); } });
  handle('strip:hide', () => setStrip(false));
  handle('capture:close', () => { if (captureWin) captureWin.hide(); });
  handle('capture:key', () => keyLabel(captureKey));
  handle('app:settings', () => readSettings());
  handle('sync:status', () => syncStatus());
  handle('sync:choose', () => chooseSyncFolder());
  handle('sync:now', () => { if (!syncer && readSettings().syncFolder) startSync(readSettings().syncFolder); runSync(); return syncStatus(); });
  handle('sync:stop', () => { stopSync(); syncError = null; writeSettings({ syncFolder: null }); return syncStatus(); });
  handle('app:info', () => ({ version: VERSION, portable: !!PORTABLE_EXE, update: updates.get() }));
  handle('update:check', () => updates.check());
  handle('update:install', () => installUpdate());
  handle('app:setTheme', (t) => setTheme(t));
  ipcMain.on('theme:get', (e) => { e.returnValue = currentTheme(); });
  handle('app:setAlwaysOnTop', (on) => { writeSettings({ alwaysOnTop: !!on }); win.setAlwaysOnTop(!!on); return !!on; });
  handle('app:exportJson', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Export backup',
      defaultPath: `nudge-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, JSON.stringify(db.exportJson(), null, 2));
    return filePath;
  });
}

/* ---------- one copy at a time, newest wins ---------- */

// Only one copy runs. Opening it again shows the running window, unless the new copy is a
// newer version: then the old one (often hiding in the tray) quits and the new one takes over.
const lockData = { version: VERSION };
let lastSecondInstance = 0;

function start() {
  app.on('second-instance', (_e, _argv, _cwd, data) => {
    if (data && isNewer(data.version, VERSION)) { quitting = true; timer.stop(); app.quit(); return; }
    // A newer copy that lost the lock retries for a few seconds; only surface the window once.
    if (win && Date.now() - lastSecondInstance > 3000) { win.show(); win.focus(); }
    lastSecondInstance = Date.now();
  });
  app.whenReady().then(async () => {
    nativeTheme.themeSource = currentTheme();
    db = await openDatabase(path.join(app.getPath('userData'), 'tracker.sqlite'), { wasmPath: wasmPath() });
    aiKeys = ai.createKeyStore(app.getPath('userData'), safeStorage);
    if (readSettings().syncFolder) {
      try { startSync(readSettings().syncFolder); runSync(); } catch (e) { syncError = `Couldn't sync: ${e.message}`; }
    }
    makeDueTemplates();
    registerIpc();
    createWindow();
    registerCaptureKey();
    createTray();
    if (readSettings().strip !== false) createStrip();
    if (readSettings().startWithWindows) app.setLoginItemSettings({ openAtLogin: true, path: exePath() });
    scheduleUpdateChecks();
    // Tests stay offline unless they point the museum API somewhere on purpose.
    art = createArt({ dir: app.getPath('userData'), fetch: (url, opts) => require('electron').net.fetch(url, opts), offline: process.env.NODE_ENV === 'test' });
    if (readSettings().artFocus !== false) setTimeout(() => art.fill(), 20 * 1000);
    [R, S, M, T] = await Promise.all([import('../renderer/rhythm.mjs'), import('../renderer/scoring.mjs'), import('../renderer/momentum.mjs'), import('../renderer/task.mjs')]);
    updateTrayDot();
    scheduleTicks();
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('before-quit', () => { quitting = true; if (sessionId && db) { db.endSession(sessionId); sessionId = null; } runSync(); });
  app.on('window-all-closed', () => { /* stay in the tray */ });
  // Mac: clicking the Dock icon brings the window back.
  app.on('activate', () => { if (win) { win.show(); win.focus(); } });
}

// An older copy that was asked to step aside needs a moment to close; keep asking for ~5s.
async function waitForLock() {
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (app.requestSingleInstanceLock(lockData)) return true;
  }
  return false;
}

if (app.requestSingleInstanceLock(lockData)) start();
else waitForLock().then((ok) => (ok ? start() : app.quit()));
