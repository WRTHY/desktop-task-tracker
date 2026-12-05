const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase, SYNC_ID_TABLES } = require('../src/main/db');

const find = (db, id) => db.snapshot().items.find((i) => i.id === id);
const mine = (db) => db.snapshot().items.filter((i) => i.title !== 'Record a MM');
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-')), 'tracker.sqlite');

test('new database starts with default sections and survives reopening', async () => {
  const file = tmpFile();
  const db = await openDatabase(file);
  const { sections } = db.snapshot();
  assert.deepEqual(sections.map((s) => s.name), ['Work', 'Personal', 'Music']);
  const id = db.addItem({ sectionId: sections[2].id, title: 'Finish chorus', priority: 1 });
  db.touch(id);
  db.close();

  const again = await openDatabase(file);
  const snap = again.snapshot();
  assert.equal(snap.sections.length, 3, 'migrations do not re-seed');
  const it = snap.items.find((i) => i.id === id);
  assert.equal(it.title, 'Finish chorus');
  assert.equal(it.priority, 1);
  assert.ok(it.lastTouched > 0);
  assert.equal(it.touches30, 1);
  again.close();
});

test('touching a one-off task completes it; untouch restores it', async () => {
  const db = await openDatabase(tmpFile());
  const sec = db.snapshot().sections[0].id;
  const id = db.addItem({ sectionId: sec, title: 'Reply to vendor', kind: 'task' });
  db.touch(id);
  assert.ok(find(db, id).doneAt);
  db.untouchToday(id);
  const it = find(db, id);
  assert.equal(it.doneAt, null);
  assert.equal(it.lastTouched, null);
});

test('delete and restore keeps touch history', async () => {
  let t = new Date('2026-11-20T10:00:00').getTime();
  const db = await openDatabase(tmpFile(), { now: () => t });
  const sec = db.snapshot().sections[0].id;
  const id = db.addItem({ sectionId: sec, title: 'Q4 plan' });
  db.touch(id);
  t += 3 * 86400000;
  db.touch(id);
  const item = find(db, id);
  const touches = db.touchesFor(id);
  db.deleteItem(id);
  assert.equal(find(db, id), undefined);
  db.restoreItem(item, touches);
  assert.equal(db.touchesFor(id).length, 2);
  assert.equal(find(db, id).lastTouched, t);
});

test('deleting a section removes its items', async () => {
  const db = await openDatabase(tmpFile());
  const sec = db.addSection('Garden');
  db.addItem({ sectionId: sec, title: 'Plant bulbs' });
  db.deleteSection(sec);
  assert.equal(mine(db).length, 0);
  assert.throws(() => db.addSection('  '), /empty/);
});

test('updateItem only touches allowed fields', async () => {
  const db = await openDatabase(tmpFile());
  const [a, b] = db.snapshot().sections;
  const id = db.addItem({ sectionId: a.id, title: 'x' });
  db.updateItem(id, { title: 'y', sectionId: b.id, bogus: 1 });
  const it = find(db, id);
  assert.equal(it.title, 'y');
  assert.equal(it.sectionId, b.id);
});

test('a project keeps the work Start opens, cleaned, and Undo after delete brings it back', async () => {
  const db = await openDatabase(tmpFile());
  const [a] = db.snapshot().sections;
  const id = db.addItem({ sectionId: a.id, title: 'Finish the song' });
  db.updateItem(id, { work: '  "C:\\Music\\song.als"  ' });
  assert.equal(find(db, id).work, 'C:\\Music\\song.als');
  const item = find(db, id);
  db.deleteItem(id);
  db.restoreItem(item, [], []);
  assert.equal(find(db, id).work, 'C:\\Music\\song.als');
  db.updateItem(id, { work: '   ' });
  assert.equal(find(db, id).work, null);
});

test('logging a measurement linked to a project counts as working on it', async () => {
  let t = new Date('2026-12-01T09:00:00').getTime();
  const db = await openDatabase(tmpFile(), { now: () => t });
  const sec = db.snapshot().sections[1].id;
  const item = db.addItem({ sectionId: sec, title: 'Half marathon' });
  const m = db.addMetric({ name: 'Running', unit: 'mi', kind: 'sum', goal: 10, itemId: item });
  db.logEntry(m, 3, '2026-12-01');
  db.logEntry(m, 2, '2026-12-01');
  db.logEntry(m, 4, '2026-11-28');
  assert.equal(db.touchesFor(item).length, 2, 'one touch per day');
  assert.equal(find(db, item).lastTouched, t);
  const life = db.lifeSnapshot();
  assert.equal(life.entries.length, 3);
  assert.equal(life.touchDays.length, 2);
  assert.throws(() => db.logEntry(m, 'abc'), /number/);
  db.deleteItem(item);
  assert.equal(db.lifeSnapshot().metrics[0].itemId, null, 'unlinked, not deleted');
});

test('a version 1 database upgrades in place', async () => {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const old = new SQL.Database();
  old.exec(`CREATE TABLE sections (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'project', priority INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, done_at INTEGER, snoozed_until TEXT);
    CREATE TABLE touches (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, day TEXT NOT NULL, at INTEGER NOT NULL);
    INSERT INTO sections (name, position, created_at) VALUES ('Music', 0, 1);
    INSERT INTO items (section_id, title, created_at) VALUES (1, 'Mix Monday', 1);
    PRAGMA user_version = 1;`);
  const file = tmpFile();
  fs.writeFileSync(file, Buffer.from(old.export()));
  const db = await openDatabase(file);
  assert.equal(db.snapshot().items[0].title, 'Mix Monday');
  assert.equal(db.snapshot().sections.length, 1, 'no default sections added on upgrade');
  const mm = db.snapshot().items.find((i) => i.title === 'Record a MM');
  assert.equal(mm.repeatDays, '1', 'Record a MM every Monday, in the existing Music section');
  assert.equal(mm.sectionId, 1);
  db.addMetric({ name: 'Mixes', kind: 'sum' });
  assert.equal(db.lifeSnapshot().metrics.length, 1);
});

test('recurring items: weekday lists are cleaned and a repeat is never a one-off', async () => {
  const db = await openDatabase(tmpFile());
  const sec = db.snapshot().sections[0].id;
  const mm = db.snapshot().items.find((i) => i.title === 'Record a MM');
  assert.equal(mm.repeatDays, '1');
  const id = db.addItem({ sectionId: sec, title: 'Stretch', kind: 'task', repeatDays: [5, 1, 1, 9] });
  let it = find(db, id);
  assert.equal(it.repeatDays, '1,5');
  assert.equal(it.kind, 'project');
  db.touch(id);
  assert.equal(find(db, id).doneAt, null, 'ticking a repeat does not finish it');
  assert.equal(find(db, id).recentDays.length, 1);
  db.updateItem(id, { repeatDays: '' });
  assert.equal(find(db, id).repeatDays, null);
  // reopening does not add a second Record a MM
  db.close();
});

test('next tiny step is saved, trimmed, cleared and survives delete/restore', async () => {
  const db = await openDatabase(tmpFile());
  const sec = db.snapshot().sections[2].id;
  const id = db.addItem({ sectionId: sec, title: 'Finish chorus' });
  db.updateItem(id, { nextStep: '  Open the session  ' });
  assert.equal(find(db, id).nextStep, 'Open the session');
  const item = find(db, id);
  db.deleteItem(id);
  db.restoreItem(item, []);
  assert.equal(find(db, id).nextStep, 'Open the session');
  db.updateItem(id, { nextStep: '   ' });
  assert.equal(find(db, id).nextStep, null);
});

test('quick capture goes to Inbox, or to a #section', async () => {
  const db = await openDatabase(tmpFile());
  const a = db.capture('Email the venue about speakers!');
  assert.equal(a.section, 'Inbox');
  const snap = db.snapshot();
  assert.equal(snap.sections[0].name, 'Inbox', 'Inbox is created at the top');
  assert.equal(find(db, a.id).priority, 1);
  assert.equal(find(db, a.id).title, 'Email the venue about speakers');
  const b = db.capture('#mus  Try a new chord on the bridge');
  assert.equal(b.section, 'Music');
  assert.equal(find(db, b.id).title, 'Try a new chord on the bridge');
  const c = db.capture('#nope keep the tag');
  assert.equal(c.section, 'Inbox');
  assert.equal(find(db, c.id).title, '#nope keep the tag');
  assert.equal(db.snapshot().sections.filter((s) => s.name === 'Inbox').length, 1);
  assert.throws(() => db.capture('   '), /Nothing/);
});

test('drag and drop: reorder, move between sections, reset, and section order', async () => {
  const db = await openDatabase(tmpFile());
  const [work, personal] = db.snapshot().sections;
  const a = db.addItem({ sectionId: work.id, title: 'A' });
  const b = db.addItem({ sectionId: work.id, title: 'B' });
  const c = db.addItem({ sectionId: personal.id, title: 'C' });
  assert.equal(find(db, a).position, null, 'new items have no manual slot');

  db.reorderItems(work.id, [b, c, a]); // C dragged in from Personal, between B and A
  assert.deepEqual([b, c, a].map((id) => [find(db, id).sectionId, find(db, id).position]),
    [[work.id, 0], [work.id, 1], [work.id, 2]]);

  db.updateItem(c, { sectionId: personal.id }); // moved with the file chips / edit form
  assert.equal(find(db, c).position, null, 'moving section clears the manual slot');
  db.updateItem(a, { title: 'A2' });
  assert.equal(find(db, a).position, 2, 'other edits keep it');

  db.clearOrder(work.id);
  assert.equal(find(db, a).position, null);
  assert.equal(find(db, b).position, null);

  const ids = db.snapshot().sections.map((s) => s.id).reverse();
  db.reorderSections(ids);
  assert.deepEqual(db.snapshot().sections.map((s) => s.id), ids);
  assert.throws(() => db.reorderItems(9999, [a]), /No such section/);
});

test('Phase 1: skips, energy, sessions and if-then cues', async () => {
  let t = new Date('2026-12-02T21:00:00').getTime();
  const db = await openDatabase(tmpFile(), { now: () => t });
  const sec = db.snapshot().sections[2].id;
  const id = db.addItem({ sectionId: sec, title: 'Finish chorus' });

  const skipId = db.skip(id);
  assert.equal(find(db, id).lastSkipped, t);
  assert.equal(find(db, id).skips14, 1);
  db.unskip(skipId);
  assert.equal(find(db, id).lastSkipped, null);

  assert.equal(db.snapshot().energy, null);
  db.setEnergy('low');
  assert.equal(db.snapshot().energy, 'low');
  assert.throws(() => db.setEnergy('sleepy'), /low, ok or high/);
  db.setEnergy(null);
  assert.equal(db.snapshot().energy, null);

  const sid = db.startSession(id, 10, 30);
  t += 23 * 60000;
  const done = db.endSession(sid);
  assert.equal(done.workedMin, 23);
  assert.equal(done.guessMin, 30);
  assert.equal(db.snapshot().sessions[0].guessMin, 30);

  db.updateItem(id, { cue: '  after the dog walk ', cueTime: '9:30' });
  assert.equal(find(db, id).cue, 'after the dog walk');
  assert.equal(find(db, id).cueTime, '09:30');
  db.updateItem(id, { cueTime: '25:00' });
  assert.equal(find(db, id).cueTime, null);
  db.updateItem(id, { cueTime: '21:23' });
  assert.deepEqual(db.cuesDue('21:23').map((x) => x.id), [id]);
  db.touch(id);
  assert.deepEqual(db.cuesDue('21:23'), [], 'no reminder once you have started today');
  db.close();
});

test('Phase 2: rewards, moments, felt notes, nudges, stuck, focus and parking', async () => {
  let t = new Date('2026-12-02T21:00:00').getTime();
  const db = await openDatabase(tmpFile(), { now: () => t });
  const id = db.addItem({ sectionId: db.snapshot().sections[2].id, title: 'Finish the song' });

  // A starter reward menu exists, and can be edited.
  const menu = db.snapshot().rhythm.rewards;
  assert.deepEqual(menu.map((r) => r.size), ['small', 'small', 'medium', 'big']);
  const drink = db.addReward('A Spindrift', 'small');
  db.updateReward(drink, { label: 'A cold Spindrift' });
  assert.throws(() => db.addReward('', 'small'), /Name the reward/);
  assert.throws(() => db.updateReward(drink, { size: 'huge' }), /small, medium or big/);
  for (const r of menu) db.deleteReward(r.id);

  // 9 minutes earns nothing, 12 earns a small one, 26 a medium one, and crossing an hour a big one (once a day).
  const run = (min) => { const sid = db.startSession(id, 10); t += min * 60000; return db.endSession(sid); };
  assert.deepEqual(run(9).earned, []);
  assert.deepEqual(run(12).earned.map((e) => e.label), ['A cold Spindrift']);
  db.addReward('A game session', 'big');
  const long = run(40);
  assert.deepEqual(long.earned.map((e) => e.size), ['small', 'big'], 'no medium on the menu: falls back to small; 61 min today: big');
  assert.deepEqual(run(30).earned.map((e) => e.size), ['small'], 'only one big reward a day');
  const earned = db.snapshot().rhythm.earned;
  assert.equal(earned.length, 4);
  db.enjoyReward(earned[0].id);
  assert.ok(db.snapshot().rhythm.earned.find((e) => e.id === earned[0].id).enjoyedAt);
  assert.equal(db.endSession(long.id).earned.length, 0, 'ending twice earns nothing more');

  // How it felt.
  db.setFelt(long.id, '  So glad I started  ');
  assert.equal(db.snapshot().sessions.find((s) => s.id === long.id).felt, 'So glad I started');

  // Evening moments.
  db.markMoment('launch', '2026-12-02');
  db.markMoment('launch', '2026-12-02');
  assert.equal(db.momentDone('launch', '2026-12-02'), true);
  assert.equal(db.snapshot().rhythm.moments.length, 1);
  db.unmarkMoment('launch', '2026-12-02');
  assert.equal(db.momentDone('launch', '2026-12-02'), false);
  assert.throws(() => db.markMoment('party', '2026-12-02'), /Unknown moment/);

  // Nudges: a session started within the hour credits the nudge.
  const nid = db.logNudge('launch', 'firm', id, '2026-12-02');
  assert.equal(db.nudgeSent('launch', '2026-12-02'), true);
  t += 20 * 60000;
  db.startSession(id, 5);
  const n = db.snapshot().rhythm.nudges.find((x) => x.id === nid);
  assert.equal(n.style, 'firm');
  assert.ok(n.startedAt);

  // Stuck: answer recorded, "Not now" snoozes.
  db.markStuck(id, 'notnow', '2026-12-05');
  assert.ok(find(db, id).lastStuck);
  assert.equal(find(db, id).snoozedUntil, '2026-12-05');
  assert.throws(() => db.markStuck(id, 'meh'), /Unknown reason/);

  // Focus week and parking.
  db.updateItem(id, { focusWeek: '2026-11-30', parked: true });
  assert.equal(find(db, id).focusWeek, '2026-11-30');
  assert.equal(find(db, id).parked, 1);
  db.updateItem(id, { focusWeek: 'soon', parked: 0 });
  assert.equal(find(db, id).focusWeek, null);
  assert.equal(find(db, id).parked, 0);

  const backup = db.exportJson();
  assert.ok(Array.isArray(backup.rewards) && Array.isArray(backup.nudges) && Array.isArray(backup.moments));
  db.close();
});

/* ---------- templates ---------- */

test('starter template: a ticket review; the weekly mix lives on the Monday routine', async () => {
  const db = await openDatabase(tmpFile());
  const t = db.templates();
  assert.deepEqual(t.map((x) => x.trigger), ['review']);
  const review = t[0];
  assert.equal(review.kind, 'task');
  assert.equal(review.tickets, true);
  assert.equal(db.snapshot().sections.find((s) => s.id === review.sectionId).name, 'Work');
  const mm = db.snapshot().items.find((i) => i.title === 'Record a MM');
  assert.equal(mm.nextStep, 'Download music');
  assert.deepEqual(db.snapshot().steps.filter((s) => s.itemId === mm.id).map((s) => s.title), ['Download music', 'Record mix', 'Edit mix', 'Render and upload video']);
  assert.equal(mm.cueTime, '06:00', 'it goes out at 6:00 AM Monday');
});

test('upgrading folds the starter mix template into the routine, keeping its history', async () => {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  // A 0.15 database: the routine with a streak, and the starter "mix" template.
  const file = tmpFile();
  const first = await openDatabase(file);
  const mm = first.snapshot().items.find((i) => i.title === 'Record a MM');
  first.touch(mm.id);
  first.close();
  const old = new SQL.Database(fs.readFileSync(file));
  old.run('DELETE FROM steps');
  old.run("UPDATE items SET next_step = NULL");
  old.run(`INSERT INTO templates (trigger, title, section_id, kind, steps, tickets, created_at) VALUES ('mix', 'Mix Monday · {date}', NULL, 'project', 'Record', 0, 1)`);
  old.run(`INSERT INTO templates (trigger, title, section_id, kind, steps, tickets, created_at) VALUES ('gig', 'Gig {}', NULL, 'project', NULL, 0, 1)`);
  old.run('ALTER TABLE items DROP COLUMN template_id');
  old.run('ALTER TABLE items DROP COLUMN stage');
  old.run('ALTER TABLE items DROP COLUMN stage_at');
  old.run('ALTER TABLE items DROP COLUMN description');
  old.run('ALTER TABLE items DROP COLUMN due');
  old.run('ALTER TABLE items DROP COLUMN aim_id');
  old.run('ALTER TABLE goals DROP COLUMN aim_id');
  old.run('DROP TABLE aims');
  for (const t of SYNC_ID_TABLES.filter((x) => x !== 'aims')) { old.run(`DROP INDEX ${t}_gid`); old.run(`ALTER TABLE ${t} DROP COLUMN gid`); }
  old.run('DROP TABLE sync_state; DROP TABLE sync_shadow; DROP TABLE sync_meta;');
  old.run('PRAGMA user_version = 11');
  fs.writeFileSync(file, Buffer.from(old.export()));
  const db = await openDatabase(file);
  assert.deepEqual(db.templates().map((x) => x.trigger), ['gig', 'review'], 'your own templates stay');
  const after = db.snapshot().items.find((i) => i.id === mm.id);
  assert.equal(after.recentDays.length, 1, 'the routine keeps its history');
  assert.equal(after.nextStep, 'Download music');
  assert.equal(db.snapshot().steps.filter((s) => s.itemId === mm.id).length, 4);
});

test("a routine's steps reopen when it's due again, not before", async () => {
  let clock = new Date('2026-12-07T09:00:00').getTime(); // a Monday
  const db = await openDatabase(tmpFile(), { now: () => clock });
  const mm = db.snapshot().items.find((i) => i.title === 'Record a MM');
  const steps = () => db.snapshot().steps.filter((s) => s.itemId === mm.id);
  db.toggleStep(steps()[0].id, true);
  clock += 2 * 86400000; // Wednesday
  db.toggleStep(steps()[1].id, true);
  assert.equal(find(db, mm.id).nextStep, 'Edit mix');
  assert.deepEqual(db.resetRoutineSteps(clock), [], 'same week: nothing reopens');
  clock = new Date('2026-12-14T08:00:00').getTime(); // next Monday
  assert.deepEqual(db.resetRoutineSteps(clock), [mm.id]);
  assert.equal(steps().filter((s) => s.doneAt != null).length, 0);
  assert.equal(find(db, mm.id).nextStep, 'Download music');
  assert.deepEqual(db.resetRoutineSteps(clock + 3600000), [], 'once per week');
});

test('using a template fills {} and {date}, files it, adds its steps, and remembers where it came from', async () => {
  const db = await openDatabase(tmpFile());
  const review = db.templates().find((x) => x.trigger === 'review');
  const a = find(db, db.useTemplate(review.id, 'QA-1423'));
  assert.equal(a.title, 'Review QA-1423');
  assert.equal(a.kind, 'task');
  assert.equal(a.templateId, review.id);
  const mix = db.addTemplate({ trigger: 'mix', title: 'Mix · {date}', kind: 'project', steps: 'Record\nMix down' });
  const monday = new Date('2026-12-07T09:00:00').getTime();
  const id = db.useTemplate(mix, '', monday);
  const b = find(db, id);
  assert.equal(b.title, 'Mix · Dec 7');
  assert.equal(b.kind, 'project');
  assert.equal(b.nextStep, 'Record');
  assert.deepEqual(db.snapshot().steps.filter((s) => s.itemId === id).map((s) => s.title), ['Record', 'Mix down']);
  // No {} in the title: what you typed goes on the end.
  const plain = db.addTemplate({ trigger: 'Stand up!', title: 'Standup notes', kind: 'task' });
  assert.equal(db.templates().find((x) => x.id === plain).trigger, 'standup');
  assert.equal(find(db, db.useTemplate(plain, 'Tue')).title, 'Standup notes Tue');
  assert.throws(() => db.useTemplate(review.id, '  '), /needs something after it/);
  // Several at once, in one go.
  const ids = db.useTemplate(review.id, ['QA-1', 'QA-2']);
  assert.deepEqual(ids.map((x) => find(db, x).title), ['Review QA-1', 'Review QA-2']);
});

test('quick capture understands template words and ticket numbers', async () => {
  const db = await openDatabase(tmpFile());
  const one = db.capture('QA-1423');
  assert.equal(one.title, 'Review QA-1423');
  assert.equal(one.section, 'Work');
  assert.equal(one.template, 'review');
  const many = db.capture('review QA-1, QA-2 QA-2 QA-3');
  assert.deepEqual(many.titles, ['Review QA-1', 'Review QA-2', 'Review QA-3']);
  assert.equal(db.capture('review').section, 'Inbox', 'a bare word is just a note');
  assert.equal(db.capture('#work QA-9').title, 'QA-9', 'a #section tag files it as typed');
  assert.equal(db.capture('Email the venue').section, 'Inbox');
});

test('a repeating template makes its project once on its days', async () => {
  const db = await openDatabase(tmpFile());
  const mix = db.addTemplate({ trigger: 'mix', title: 'Mix · {date}', kind: 'project', repeatDays: [1] });
  const monday = new Date('2026-12-07T09:00:00').getTime();
  assert.deepEqual(db.makeDueTemplates(monday - 86400000), []); // Sunday: nothing
  const made = db.makeDueTemplates(monday);
  assert.equal(made.length, 1);
  assert.equal(find(db, made[0]).templateId, mix);
  assert.deepEqual(db.makeDueTemplates(monday + 3600000), []); // later the same Monday: already made
  assert.equal(db.makeDueTemplates(monday + 7 * 86400000).length, 1); // next Monday
});

test('template triggers are one clean word, unique; only one template takes bare ticket numbers', async () => {
  const db = await openDatabase(tmpFile());
  assert.throws(() => db.addTemplate({ trigger: 'Review', title: 'x' }), /already a template/);
  assert.throws(() => db.addTemplate({ trigger: '!!', title: 'x' }), /short word/);
  const bug = db.addTemplate({ trigger: 'bug', title: 'Retest {}', tickets: true });
  assert.deepEqual(db.templates().filter((t) => t.tickets).map((t) => t.id), [bug]);
  db.deleteTemplate(bug);
  assert.equal(db.templates().some((t) => t.trigger === 'bug'), false);
});

test('the meter: stage and when it was set are saved, cleaned, and survive delete/restore', async () => {
  const db = await openDatabase(tmpFile());
  const sec = db.snapshot().sections[0].id;
  const id = db.addItem({ sectionId: sec, title: 'Website' });
  db.updateItem(id, { stage: 'ongoing', stageAt: 123 });
  assert.equal(find(db, id).stage, 'ongoing');
  assert.equal(find(db, id).stageAt, 123);
  db.updateItem(id, { stage: 'bogus' });
  assert.equal(find(db, id).stage, null);
  db.updateItem(id, { stage: 'new', stageAt: 456 });
  const item = find(db, id);
  db.deleteItem(id);
  db.restoreItem(item, [], []);
  assert.equal(find(db, id).stage, 'new');
  assert.equal(find(db, id).stageAt, 456);
});

test('a task card keeps a description and a due date and time', async () => {
  const db = await openDatabase(tmpFile());
  const s = db.snapshot().sections[0].id;
  const id = db.addItem({ sectionId: s, title: 'Mix Monday', kind: 'task' });
  db.updateItem(id, { description: '  Download, record, edit, upload.\r\n  ', due: '2026-12-07T6:00' });
  assert.equal(find(db, id).description, 'Download, record, edit, upload.');
  assert.equal(find(db, id).due, '2026-12-07T06:00');
  db.updateItem(id, { due: '2026-12-08' });
  assert.equal(find(db, id).due, '2026-12-08T09:00', 'a bare day gets a morning time');
  db.updateItem(id, { due: 'whenever', description: '   ' });
  assert.equal(find(db, id).due, null);
  assert.equal(find(db, id).description, null);
  db.updateItem(id, { due: '2026-12-08T25:00' });
  assert.equal(find(db, id).due, null, 'an impossible time is dropped');
});

test('Start moves a card to Ongoing and logs today without finishing a one-off; undo puts it back', async () => {
  const db = await openDatabase(tmpFile());
  const s = db.snapshot().sections[0].id;
  const id = db.addItem({ sectionId: s, title: 'Fix flaky test', kind: 'task' });
  const before = db.startItem(id);
  const it = find(db, id);
  assert.equal(it.stage, 'ongoing');
  assert.equal(it.doneAt, null, 'starting is not finishing');
  assert.equal(db.touchesFor(id).length, 1);
  assert.equal(db.startItem(id).touchId, null, 'a second start the same day logs nothing new');
  assert.equal(db.touchesFor(id).length, 1);
  db.unstartItem(id, before);
  assert.equal(find(db, id).stage, null);
  assert.equal(db.touchesFor(id).length, 0);
});

test('undoing a delete keeps the description and due date', async () => {
  const db = await openDatabase(tmpFile());
  const s = db.snapshot().sections[0].id;
  const id = db.addItem({ sectionId: s, title: 'EP cover art' });
  db.updateItem(id, { description: 'Square, 3000px', due: '2027-01-15T12:00' });
  const item = find(db, id);
  db.deleteItem(id);
  db.restoreItem(item, [], []);
  assert.equal(find(db, id).description, 'Square, 3000px');
  assert.equal(find(db, id).due, '2027-01-15T12:00');
});

test('upgrading gives the Monday mix its real steps and 6:00 AM, unless you changed the steps', async () => {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const make = async (steps) => {
    const file = tmpFile();
    const first = await openDatabase(file);
    first.close();
    const old = new SQL.Database(fs.readFileSync(file));
    const mm = old.exec("SELECT id FROM items WHERE title = 'Record a MM'")[0].values[0][0];
    old.run('DELETE FROM steps');
    steps.forEach((t, i) => old.run('INSERT INTO steps (item_id, title, milestone, position, created_at) VALUES (?, ?, 0, ?, 1)', [mm, t, i]));
    old.run('UPDATE items SET next_step = ?, cue_time = NULL WHERE id = ?', [steps[0], mm]);
    old.run('ALTER TABLE items DROP COLUMN description');
    old.run('ALTER TABLE items DROP COLUMN due');
    old.run('ALTER TABLE items DROP COLUMN aim_id');
    old.run('ALTER TABLE goals DROP COLUMN aim_id');
    old.run('DROP TABLE aims');
    old.run('PRAGMA user_version = 14');
    fs.writeFileSync(file, Buffer.from(old.export()));
    const db = await openDatabase(file);
    const item = find(db, mm);
    return { item, steps: db.snapshot().steps.filter((s) => s.itemId === mm).map((s) => s.title) };
  };
  const starter = await make(['Record', 'Mix down', 'Master', 'Release']);
  assert.deepEqual(starter.steps, ['Download music', 'Record mix', 'Edit mix', 'Render and upload video']);
  assert.equal(starter.item.nextStep, 'Download music');
  assert.equal(starter.item.cueTime, '06:00');
  const mine = await make(['Dig crates', 'Record']);
  assert.deepEqual(mine.steps, ['Dig crates', 'Record'], 'your own steps stay');
  assert.equal(mine.item.cueTime, '06:00');
});

test('goals: cards break one down; deleting a goal keeps its cards, and undo ties them back', async () => {
  const db = await openDatabase(tmpFile());
  const music = db.snapshot().sections.find((x) => x.name === 'Music').id;
  const ep = db.addAim({ title: 'Release a 4-song EP', target: '2027-06-01', notes: 'Four songs, art, release' });
  const idea = db.addAim({ kind: 'idea', title: 'Live set on Twitch?' });
  const song = db.addItem({ sectionId: music, title: 'Song 1', aimId: ep, due: '2027-01-10T21:00' });
  const art = db.addItem({ sectionId: music, title: 'Cover art', aimId: ep });
  let snap = db.snapshot();
  assert.deepEqual(snap.aims.map((a) => [a.kind, a.title]), [['goal', 'Release a 4-song EP'], ['idea', 'Live set on Twitch?']]);
  assert.equal(snap.aims[0].target, '2027-06-01');
  assert.equal(find(db, song).aimId, ep);
  assert.equal(find(db, song).due, '2027-01-10T21:00');
  db.updateAim(idea, { kind: 'goal', title: 'Play a live set' });
  assert.equal(db.snapshot().aims.find((a) => a.id === idea).kind, 'goal', 'an idea can become a goal');
  const undo = db.deleteAim(ep);
  assert.equal(find(db, art).aimId, null);
  assert.equal(db.snapshot().aims.some((a) => a.id === ep), false);
  db.restoreAim(undo);
  assert.equal(find(db, art).aimId, ep);
  assert.equal(find(db, song).aimId, ep);
  assert.throws(() => db.addAim({ title: '  ' }));
});

test('one goal system: a number target always belongs to a goal, which carries its date, achieved state and deletes', async () => {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  // A 0.23 database (no goals.aim_id) with a Target from Progress, made before goals could track numbers.
  const file = tmpFile();
  const first = await openDatabase(file);
  const music = first.snapshot().sections.find((x) => x.name === 'Music').id;
  const ep = first.addItem({ sectionId: music, title: 'EP out' });
  const run = first.addMetric({ name: 'Run', unit: 'mi', kind: 'sum' });
  first.close();
  const old = new SQL.Database(fs.readFileSync(file));
  old.run('ALTER TABLE goals DROP COLUMN aim_id');
  old.run(`INSERT INTO goals (title, kind, metric_id, target, dir, starts, due, created_at, gid) VALUES ('Run 300 miles', 'metric', ?, 300, 'up', '2026-01-01', '2026-12-31', 1, 'g-run')`, [run]);
  old.run(`INSERT INTO goals (title, kind, item_id, dir, starts, due, created_at) VALUES ('EP out', 'project', ?, 'up', '2026-01-01', '2027-03-01', 2)`, [ep]);
  fs.writeFileSync(file, Buffer.from(old.export()));

  const db = await openDatabase(file);
  const aims = db.snapshot().aims;
  const goals = db.lifeSnapshot().goals;
  assert.deepEqual(aims.map((a) => [a.title, a.target]), [['Run 300 miles', '2026-12-31'], ['EP out', '2027-03-01']], 'each target got a goal');
  assert.ok(goals.every((g) => aims.some((a) => a.id === g.aimId)));
  assert.equal(find(db, ep).aimId, aims[1].id, "a project target's project becomes one of the goal's cards");
  assert.equal(db._sql.one('SELECT gid FROM aims WHERE id = ?', [aims[0].id]).gid, 'g-run:aim', 'a synced target makes the same goal on every PC');
  db.close();
  const again = await openDatabase(file);
  assert.equal(again.snapshot().aims.length, 2, 'adopting runs once');

  // A number added on its own still gets a goal; one added to a goal joins it.
  const lone = again.addGoal({ title: 'Bench 225', kind: 'metric', metricId: run, target: 225, starts: '2026-12-01', due: '2027-06-01' });
  const loneAim = again.lifeSnapshot().goals.find((g) => g.id === lone).aimId;
  assert.equal(again.snapshot().aims.find((a) => a.id === loneAim).title, 'Bench 225');
  const aim = again.addAim({ title: 'Get fit', target: '2027-05-01' });
  const num = again.addGoal({ title: 'Get fit', kind: 'metric', metricId: run, target: 100, starts: '2026-12-01', due: '2027-05-01', aimId: aim });
  assert.equal(again.snapshot().aims.length, 4);
  assert.equal(again.lifeSnapshot().goals.find((g) => g.id === num).aimId, aim);

  // The goal's date and achieved state carry to its numbers; deleting takes them, undo brings them back.
  again.updateAim(aim, { target: '2027-08-01' });
  again.updateAim(aim, { doneAt: 5 });
  let g = again.lifeSnapshot().goals.find((x) => x.id === num);
  assert.equal(g.due, '2027-08-01');
  assert.equal(g.doneAt, 5);
  const undo = again.deleteAim(aim);
  assert.equal(again.lifeSnapshot().goals.some((x) => x.id === num), false);
  again.restoreAim(undo);
  g = again.lifeSnapshot().goals.find((x) => x.id === num);
  assert.equal(g.aimId, aim);
  assert.equal(g.target, 100);
});
