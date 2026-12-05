// Phase 1 "Start": Not this, energy, if-then cues, warmth and streak freezes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggest, dayKey, inCueWindow, timeLabel, warmth, passed, PASS_MS } from '../src/renderer/scoring.mjs';
import { streakInfo, doneToday, startStreakInfo, startDays, startStreakText } from '../src/renderer/pulse.mjs';

const DAY = 86400000;
const NOW = new Date('2026-12-02T21:30:00').getTime();
const ago = (d) => NOW - d * DAY;
const sections = [{ id: 1, name: 'Work' }, { id: 2, name: 'Personal' }, { id: 3, name: 'Music' }];
const item = (id, sectionId, lastDays, extra = {}) => ({
  id, sectionId, title: `item ${id}`, kind: 'project', priority: 0, createdAt: ago(40),
  lastTouched: lastDays == null ? null : ago(lastDays), doneAt: null, snoozedUntil: null, ...extra,
});

test('Not this hides a suggestion for a few hours, then lets it back', () => {
  const items = [item(1, 3, 9, { lastSkipped: NOW - 10 * 60000 }), item(2, 1, 3)];
  assert.equal(suggest(items, sections, NOW)[0].item.id, 2);
  assert.equal(passed(items[0], NOW + PASS_MS), false);
  assert.equal(suggest(items, sections, NOW + PASS_MS)[0].item.id, 1);
});

test('low energy prefers items with a ready first step and small one-offs', () => {
  const big = item(1, 3, 10);                              // stalest, but no first step
  const ready = item(2, 2, 6, { nextStep: 'Open the doc' });
  assert.equal(suggest([big, ready], sections, NOW)[0].item.id, 1);
  const low = suggest([big, ready], sections, NOW, { energy: 'low' });
  assert.equal(low[0].item.id, 2);
  assert.match(low[0].reason, /Low energy/);
});

test('an item inside its cue window goes to the top with a reason', () => {
  const cued = item(1, 1, 1, { cue: 'after the dog walk', cueTime: '21:00' });
  const stale = item(2, 3, 12);
  const [top] = suggest([cued, stale], sections, NOW);
  assert.equal(top.item.id, 1);
  assert.equal(top.reason, "It's 9 pm: the time you picked for this (after the dog walk).");
  assert.equal(inCueWindow(cued, new Date('2026-12-02T20:59:00').getTime()), false);
  assert.equal(inCueWindow(cued, new Date('2026-12-03T00:01:00').getTime()), false);
});

test('timeLabel and warmth', () => {
  assert.equal(timeLabel('21:30'), '9:30 pm');
  assert.equal(timeLabel('00:00'), '12 am');
  assert.equal(timeLabel('12:05'), '12:05 pm');
  assert.equal(warmth(item(1, 1, 0), NOW), 0);
  assert.equal(warmth(item(1, 1, 30), NOW), 1);
  assert.ok(Math.abs(warmth(item(1, 1, 7), NOW) - 1 / 3) < 1e-9);
});

const k = (d) => dayKey(ago(d));
const touched = (days) => [{ id: 1, recentDays: days.map(k), kind: 'project' }];

test('streak freezes are earned every 7 active days and cover a missed day', () => {
  // 7 active days (14..8 days ago), a gap 7 days ago, then active again 6..1 days ago.
  const days = [14, 13, 12, 11, 10, 9, 8, 6, 5, 4, 3, 2, 1];
  const st = streakInfo(touched(days), NOW);
  assert.equal(st.days, 13, 'the gap is covered, the run continues');
  assert.deepEqual(st.frozen, [k(7)]);
  assert.equal(st.freezes, 0, 'earned one, spent one');
});

test('without a freeze, a missed day still resets the run', () => {
  const st = streakInfo(touched([5, 4, 2, 1]), NOW);
  assert.equal(st.days, 2);
  assert.deepEqual(st.frozen, []);
});

test('today counts once it has a move, and an empty today breaks nothing', () => {
  assert.equal(streakInfo(touched([2, 1, 0]), NOW).days, 3);
  assert.equal(streakInfo(touched([2, 1]), NOW).days, 2);
});

test('doneToday lists what was touched today', () => {
  const items = [{ id: 1, recentDays: [k(0)], lastTouched: NOW }, { id: 2, recentDays: [k(1)] }];
  assert.deepEqual(doneToday(items, NOW).map((i) => i.id), [1]);
});

test('the starting streak counts Starts on personal things only, with the same freezes', () => {
  const items = [item(1, 1, null), item(2, 2, null), item(3, 3, null), item(4, 4, null)];
  const secs = [...sections, { id: 4, name: 'Inbox' }];
  const on = (id, days) => days.map((d) => ({ itemId: id, day: dayKey(ago(d)) }));
  // Work every day; music 3, 2 and 1 days ago; something in the Inbox today.
  const starts = [...on(1, [0, 1, 2, 3, 4, 5]), ...on(3, [3, 2, 1]), ...on(4, [0])];
  assert.deepEqual([...startDays(starts, items, secs)].sort(), [3, 2, 1].map((d) => dayKey(ago(d))).sort(), 'work and the Inbox never count');
  const st = startStreakInfo(starts, items, secs, NOW);
  assert.equal(st.days, 3);
  assert.equal(st.today, false, 'today is still open, and that breaks nothing');
  assert.equal(startStreakText(st), '3 days of starting');
  const today = startStreakInfo([...starts, ...on(2, [0])], items, secs, NOW);
  assert.equal(today.days, 4);
  assert.equal(today.today, true);
  assert.equal(startStreakText({ days: 1 }), '1 day of starting');
  assert.equal(startStreakText({ days: 0 }), null, 'nothing to show before the first start');
  // Eight days in a row earn a freeze, which then covers a missed day.
  const run = on(2, [10, 9, 8, 7, 6, 5, 4, 3, 1]);
  const frz = startStreakInfo(run, items, secs, NOW);
  assert.equal(frz.days, 9);
  assert.deepEqual(frz.frozen, [dayKey(ago(2))]);
});
