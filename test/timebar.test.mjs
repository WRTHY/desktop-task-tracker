// The evening time bar: project time until wind-down as a shrinking shape, with this evening's sessions on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eveningBar, durationLabel } from '../src/renderer/timebar.mjs';

const at = (s) => new Date(s).getTime();
const MIN = 60000;
const ON = { projectTime: '21:00', windDown: true, windDownTime: '23:30' };
const session = (start, minutes) => ({ startedAt: at(start), endedAt: at(start) + minutes * MIN });

test('durations read like people say them', () => {
  assert.equal(durationLabel(45), '45 min');
  assert.equal(durationLabel(60), '1 h');
  assert.equal(durationLabel(160), '2 h 40 min');
  assert.equal(durationLabel(0), '0 min');
  assert.equal(durationLabel(-5), '0 min');
});

test('shows only during project time, up to wind-down', () => {
  assert.equal(eveningBar({ now: at('2026-12-02T20:59:00'), settings: ON }), null);
  assert.ok(eveningBar({ now: at('2026-12-02T21:00:00'), settings: ON }));
  assert.ok(eveningBar({ now: at('2026-12-02T23:29:00'), settings: ON }));
  assert.equal(eveningBar({ now: at('2026-12-02T23:30:00'), settings: ON }), null);
  assert.equal(eveningBar({ now: at('2026-12-02T14:00:00'), settings: ON }), null);
});

test('uses the defaults (21:00 to 23:30) when nothing is set', () => {
  const bar = eveningBar({ now: at('2026-12-02T22:15:00'), settings: {} });
  assert.equal(bar.leftMin, 75);
  assert.equal(bar.label, '1 h 15 min until wind-down');
});

test('off when wind-down or the bar itself is switched off', () => {
  const now = at('2026-12-02T22:00:00');
  assert.equal(eveningBar({ now, settings: { ...ON, windDown: false } }), null);
  assert.equal(eveningBar({ now, settings: { ...ON, timeBar: false } }), null);
  assert.ok(eveningBar({ now, settings: { ...ON, timeBar: true } }));
});

test('the part ahead shrinks from full to empty', () => {
  const start = eveningBar({ now: at('2026-12-02T21:00:00'), settings: ON });
  assert.equal(start.left, 1);
  assert.equal(start.leftMin, 150);
  assert.equal(start.label, '2 h 30 min until wind-down');
  const mid = eveningBar({ now: at('2026-12-02T22:15:00'), settings: ON });
  assert.equal(mid.left, 0.5);
  const late = eveningBar({ now: at('2026-12-02T23:29:30'), settings: ON });
  assert.equal(late.leftMin, 1); // rounds up: never says 0 while there's time
  assert.ok(late.left > 0 && late.left < 0.01);
});

test('a wind-down after midnight still belongs to the same evening', () => {
  const s = { projectTime: '22:00', windDown: true, windDownTime: '01:00' };
  const before = eveningBar({ now: at('2026-12-02T23:00:00'), settings: s });
  assert.equal(before.leftMin, 120);
  const after = eveningBar({ now: at('2026-12-03T00:30:00'), settings: s });
  assert.equal(after.leftMin, 30);
  assert.equal(after.start, at('2026-12-02T22:00:00'));
  assert.equal(eveningBar({ now: at('2026-12-03T01:00:00'), settings: s }), null);
});

test('a wind-down before project time means no bar', () => {
  assert.equal(eveningBar({ now: at('2026-12-02T21:30:00'), settings: { projectTime: '22:00', windDown: true, windDownTime: '21:00' } }), null);
});

test("this evening's finished sessions sit on the bar as blocks", () => {
  const now = at('2026-12-02T22:15:00');
  const sessions = [
    session('2026-12-02T21:30:00', 25), // a pomodoro round
    session('2026-12-02T21:00:00', 15),
    session('2026-12-02T14:00:00', 25), // this afternoon: not tonight
    session('2026-12-01T21:30:00', 25), // last night
    { startedAt: at('2026-12-02T22:10:00'), endedAt: null }, // still running
  ];
  const bar = eveningBar({ now, settings: ON, sessions });
  assert.equal(bar.blocks.length, 2);
  assert.deepEqual(bar.blocks[0], { from: 0, to: 0.1 });
  assert.equal(bar.blocks[1].from, 0.2);
  assert.ok(Math.abs(bar.blocks[1].to - 55 / 150) < 1e-9);
  assert.equal(bar.focusMin, 40);
});

test('a session that began before project time is clipped to the evening', () => {
  const bar = eveningBar({ now: at('2026-12-02T22:00:00'), settings: ON, sessions: [session('2026-12-02T20:50:00', 20)] });
  assert.deepEqual(bar.blocks, [{ from: 0, to: 10 / 150 }]);
  assert.equal(bar.focusMin, 10);
});
