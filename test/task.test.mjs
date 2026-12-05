import test from 'node:test';
import assert from 'node:assert/strict';
import { dueDate, dueLabel, toDueValue, timeShort, linkName } from '../src/renderer/task.mjs';

const NOW = new Date(2026, 11, 3, 14, 0).getTime(); // Thu Dec 3 2026, 2 PM

test('a due value reads back as a local date and time', () => {
  const d = dueDate('2026-12-07T06:00');
  assert.equal(d.getDay(), 1);
  assert.equal(d.getHours(), 6);
  assert.equal(toDueValue(d), '2026-12-07T06:00');
  assert.equal(dueDate('Monday'), null);
  assert.equal(dueDate(null), null);
});

test('times read the short way', () => {
  assert.equal(timeShort(new Date(2026, 0, 1, 6, 0)), '6 AM');
  assert.equal(timeShort(new Date(2026, 0, 1, 18, 30)), '6:30 PM');
  assert.equal(timeShort(new Date(2026, 0, 1, 0, 5)), '12:05 AM');
});

test('the collapsed card says when, and how urgent', () => {
  assert.deepEqual(pick(dueLabel('2026-12-03T17:00', NOW)), ['Today 5 PM', 'soon']);
  assert.deepEqual(pick(dueLabel('2026-12-03T09:00', NOW)), ['from today 9 AM', 'overdue']);
  assert.deepEqual(pick(dueLabel('2026-12-04T09:00', NOW)), ['Tomorrow 9 AM', 'soon']);
  assert.deepEqual(pick(dueLabel('2026-12-02T12:00', NOW)), ['from yesterday 12 PM', 'overdue']);
  assert.deepEqual(pick(dueLabel('2026-12-07T06:00', NOW)), ['Mon 6 AM', 'week']);
  assert.deepEqual(pick(dueLabel('2026-12-20T06:00', NOW)), ['Dec 20', 'later']);
  assert.deepEqual(pick(dueLabel('2027-01-20T06:00', NOW)), ['Jan 20, 2027', 'later']);
  assert.equal(dueLabel(null, NOW), null);
});
const pick = (l) => [l.text, l.state];

test('Start names what it opens', () => {
  assert.equal(linkName('https://www.notion.so/song'), 'notion.so');
  assert.equal(linkName('C:\\Music\\EP\\song 2.als'), 'song 2.als');
  assert.equal(linkName('/Users/james/Music/EP/'), 'EP');
  assert.equal(linkName(''), '');
});

test('due reminders: once, inside the lead time, never for a finished or passed card', async () => {
  const { remindersDue, reminderCopy } = await import('../src/renderer/task.mjs');
  const now = new Date(2026, 11, 3, 16, 40).getTime();
  const items = [
    { id: 1, title: 'Fix flaky test', due: '2026-12-03T17:00', work: 'https://github.com/x' },
    { id: 2, title: 'Later', due: '2026-12-03T18:00' },
    { id: 3, title: 'Done', due: '2026-12-03T17:00', doneAt: 1 },
    { id: 4, title: 'Passed', due: '2026-12-03T16:00' },
    { id: 5, title: 'No date' },
  ];
  assert.deepEqual(remindersDue(items, now, 30).map((i) => i.id), [1]);
  assert.deepEqual(remindersDue(items, now, 0), [], 'off');
  assert.deepEqual(remindersDue(items, now, 30, new Set(['1|2026-12-03T17:00'])), [], 'sent once');
  assert.deepEqual(remindersDue(items, now, 60, new Set(['1|2026-12-03T17:00'])).map((i) => i.id), []);
  assert.deepEqual(remindersDue(items, now + 25 * 60000, 60).map((i) => i.id), [2], 'each card comes up in its own time');
  assert.deepEqual(reminderCopy(items[0], now), { title: 'Fix flaky test: due at 5 PM', body: 'In 20 min. Start opens github.com.' });
});
