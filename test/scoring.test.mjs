import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggest, daysSince, dayKey, freshness, parseQuickAdd, sectionQuiet } from '../src/renderer/scoring.mjs';

const DAY = 86400000;
const NOW = new Date('2026-12-01T15:00:00').getTime();
const ago = (d) => NOW - d * DAY;
const sections = [{ id: 1, name: 'Work' }, { id: 2, name: 'Personal' }, { id: 3, name: 'Music' }];
const item = (id, sectionId, lastDays, extra = {}) => ({
  id, sectionId, title: `item ${id}`, kind: 'project', priority: 0,
  createdAt: ago(40), lastTouched: lastDays == null ? null : ago(lastDays), doneAt: null, snoozedUntil: null, ...extra,
});

test('daysSince counts calendar days, not 24h blocks', () => {
  assert.equal(daysSince(new Date('2026-11-30T23:59:00').getTime(), new Date('2026-12-01T00:01:00').getTime()), 1);
  assert.equal(daysSince(NOW - 3600000, NOW), 0);
  assert.equal(daysSince(null, NOW), null);
});

test('a neglected passion project beats a slightly stale work item', () => {
  const items = [item(1, 1, 1), item(2, 1, 2), item(3, 3, 9)];
  assert.equal(suggest(items, sections, NOW)[0].item.id, 3);
});

test('a quiet section pulls its items up even if the item itself is newer', () => {
  // Work item idle 5 days but Work was touched today; Personal item idle 4 days and Personal quiet 4 days.
  const items = [item(1, 1, 5), item(2, 1, 0), item(3, 2, 4)];
  assert.equal(suggest(items, sections, NOW)[0].item.id, 3);
});

test('priority gives a boost', () => {
  const items = [item(1, 1, 3), item(2, 2, 3, { priority: 1 })];
  assert.equal(suggest(items, sections, NOW)[0].item.id, 2);
});

test('items touched today, snoozed today or done are skipped', () => {
  const items = [
    item(1, 1, 0),
    item(2, 2, 10, { snoozedUntil: dayKey(NOW) }),
    item(3, 3, 10, { kind: 'task', doneAt: ago(1) }),
    item(4, 3, 2),
  ];
  const s = suggest(items, sections, NOW);
  assert.deepEqual(s.map((x) => x.item.id), [4]);
});

test('yesterday snooze does not hide an item today', () => {
  const items = [item(1, 1, 5, { snoozedUntil: dayKey(ago(1)) })];
  assert.equal(suggest(items, sections, NOW).length, 1);
});

test('never-touched items rank by age since they were added', () => {
  const items = [item(1, 1, null, { createdAt: ago(2) }), item(2, 1, null, { createdAt: ago(20) })];
  assert.equal(suggest(items, sections, NOW)[0].item.id, 2);
});

test('section quiet is capped so a dead section cannot swamp everything', () => {
  const q = sectionQuiet([item(1, 1, 300)], sections, NOW);
  assert.equal(q[1], 30);
  assert.equal(q[2], null);
});

test('reasons read naturally', () => {
  const [top] = suggest([item(1, 3, 9), item(2, 1, 0)], sections, NOW);
  assert.equal(top.reason, 'Nothing in Music for 9 days.');
  const [fresh] = suggest([item(5, 1, null, { createdAt: ago(1) })], sections, NOW);
  assert.equal(fresh.reason, 'Added yesterday, not started yet.');
});

test('freshness bands', () => {
  assert.equal(freshness(item(1, 1, null), NOW), 'new');
  assert.equal(freshness(item(1, 1, 0), NOW), 'fresh');
  assert.equal(freshness(item(1, 1, 3), NOW), 'ok');
  assert.equal(freshness(item(1, 1, 6), NOW), 'slipping');
  assert.equal(freshness(item(1, 1, 12), NOW), 'stale');
});

test('quick add: trailing ! marks priority', () => {
  assert.deepEqual(parseQuickAdd('  Finish chorus !! '), { title: 'Finish chorus', priority: true });
  assert.deepEqual(parseQuickAdd('Call the bank'), { title: 'Call the bank', priority: false });
  assert.equal(parseQuickAdd('  ! '), null);
});

import { routineStatus, checklist, repeatLabel } from '../src/renderer/scoring.mjs';

// 2026-12-01 is a Tuesday.
const mm = (recentDays, extra = {}) => ({ id: 9, sectionId: 3, title: 'Record a MM', kind: 'project', repeatDays: '1', createdAt: new Date('2026-09-01T12:00:00').getTime(), doneAt: null, recentDays, ...extra });

test('routine: Monday not done yet shows as late on Tuesday', () => {
  const s = routineStatus(mm(['2026-11-23']), NOW);
  assert.equal(s.due, '2026-11-30');
  assert.equal(s.late, true);
  assert.equal(s.done, false);
  assert.equal(s.streak, 1, 'last week still counts toward the streak');
});

test('routine: recording on Tuesday still ticks Monday', () => {
  const s = routineStatus(mm(['2026-11-16', '2026-11-23', '2026-12-01']), NOW);
  assert.equal(s.done, true);
  assert.equal(s.streak, 3);
});

test('routine: a missed week breaks the streak; history and rate', () => {
  const s = routineStatus(mm(['2026-11-09', '2026-11-30']), NOW);
  assert.equal(s.streak, 1);
  assert.equal(s.history.at(-1).done, true);
  assert.equal(s.history.at(-2).done, false);
  assert.ok(s.rate > 0 && s.rate < 1);
});

test('checklist shows due and late routines, not suggestions', () => {
  const daily = mm([], { id: 10, title: 'Stretch', repeatDays: '0,1,2,3,4,5,6' });
  const sunday = mm([], { id: 11, title: 'Plan week', repeatDays: '0' }); // last due Sunday, open -> late
  const list = checklist([mm(['2026-11-30']), daily, sunday], NOW).map((x) => x.item.title);
  assert.deepEqual(list.sort(), ['Plan week', 'Stretch'], 'Monday’s mix was done, so it is off the list until next Monday');
  assert.equal(suggest([mm([]), item(1, 1, 3)], sections, NOW).length, 1, 'routines are left out of Up next');
  assert.equal(repeatLabel(mm([])), 'Every Mon');
  assert.equal(repeatLabel(daily), 'Every day');
});

test('a routine added mid-week is not late for a day before it existed', () => {
  const tue = new Date('2026-12-01T12:00:00').getTime(); // a Tuesday
  const fri = { repeatDays: '5', createdAt: tue, recentDays: [] };
  const st = routineStatus(fri, tue);
  assert.equal(st.late, false);
  assert.equal(st.dueToday, false);
  const older = { ...fri, createdAt: tue - 10 * 86400000 };
  assert.equal(routineStatus(older, tue).late, true, 'one that existed last Friday is late');
});

test('Up next follows due dates: overdue first, then soonest, then the usual stalest-first', async () => {
  const { suggest, dueBoost } = await import('../src/renderer/scoring.mjs');
  const now = new Date(2026, 11, 3, 14, 0).getTime();
  const old = now - 40 * 86400000;
  const items = [
    { id: 1, title: 'Stale project', sectionId: 1, kind: 'project', createdAt: old, lastTouched: old },
    { id: 2, title: 'Due tonight', sectionId: 1, kind: 'task', createdAt: now - 86400000, due: '2026-12-03T21:00' },
    { id: 3, title: 'Overdue', sectionId: 1, kind: 'task', createdAt: now - 86400000, due: '2026-12-02T12:00' },
    { id: 4, title: 'Due next month', sectionId: 1, kind: 'task', createdAt: now - 86400000, due: '2027-01-03T12:00' },
    { id: 5, title: 'Due in two days', sectionId: 1, kind: 'task', createdAt: now - 86400000, due: '2026-12-05T12:00' },
  ];
  const ranked = suggest(items, [{ id: 1, name: 'Work' }], now).map((x) => x.item.title);
  assert.equal(ranked[0], 'Overdue');
  assert.equal(ranked[1], 'Due tonight');
  assert.ok(ranked.indexOf('Due in two days') < ranked.indexOf('Due next month'));
  assert.equal(dueBoost(items[3], now), 0, 'a far-off date changes nothing');
  const why = suggest(items, [{ id: 1, name: 'Work' }], now);
  assert.equal(why[0].reason, "Carried over from yesterday 12 PM. Still here when you're ready.");
  assert.equal(why[1].reason, 'Due today 9 PM.');
});
