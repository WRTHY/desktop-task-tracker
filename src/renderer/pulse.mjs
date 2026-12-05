// Numbers for the at-a-glance dashboard under Up next: streak, this week's coverage,
// section health and the momentum chart. Pure functions so they can be tested.
import { dayKey, daysSince, sectionQuiet, isRecurring } from './scoring.mjs';
import { isWorkSection } from './rhythm.mjs';

const DAY = 86400000;

/** Items moved on each of the last `n` days, oldest first. */
export function dailyMoves(items, n = 14, now = Date.now()) {
  const out = [];
  for (let k = n - 1; k >= 0; k--) {
    const key = dayKey(now - k * DAY);
    out.push(items.filter((i) => (i.recentDays || []).includes(key)).length);
  }
  return out;
}

/** Days in a row with at least one thing moved. Today counts if it has a move; an empty today doesn't break it yet. */
export function streak(items, now = Date.now()) {
  const days = new Set(items.flatMap((i) => i.recentDays || []));
  let k = days.has(dayKey(now)) ? 0 : 1;
  let n = 0;
  while (days.has(dayKey(now - k * DAY))) { n++; k++; }
  return n;
}

/** Streak freezes: one is earned for every 7 active days in a run, and up to this many are banked. */
export const FREEZE_EVERY = 7;
export const FREEZE_MAX = 2;

/**
 * Streak with Duolingo-style freezes. Walks every day from the first one with a move up to
 * yesterday: an active day extends the run (and every 7th earns a freeze); a day with nothing
 * moved spends a freeze if one is banked, otherwise the run resets. Today counts once it has a move
 * and never breaks anything while it's still going.
 * Returns { days, freezes, frozen: [YYYY-MM-DD...], earnIn } where earnIn is active days until the next freeze.
 */
export function streakInfo(items, now = Date.now()) {
  return runInfo(new Set(items.flatMap((i) => i.recentDays || [])), now);
}

/** The streak walk behind streakInfo, for any set of active days (YYYY-MM-DD). */
function runInfo(active, now) {
  const today = dayKey(now);
  const sorted = [...active].filter((d) => d < today).sort();
  let days = 0, freezes = 0, sinceEarn = 0;
  let frozen = [];
  if (sorted.length) {
    const start = new Date(`${sorted[0]}T12:00:00`);
    for (let d = new Date(start); dayKey(d.getTime()) < today; d.setDate(d.getDate() + 1)) {
      const key = dayKey(d.getTime());
      if (active.has(key)) {
        days++; sinceEarn++;
        if (sinceEarn >= FREEZE_EVERY) { sinceEarn = 0; freezes = Math.min(FREEZE_MAX, freezes + 1); }
      } else if (days > 0 && freezes > 0) {
        freezes--; frozen.push(key);
      } else {
        days = 0; sinceEarn = 0; frozen = [];
      }
    }
  }
  if (active.has(today)) {
    days++; sinceEarn++;
    if (sinceEarn >= FREEZE_EVERY) { sinceEarn = 0; freezes = Math.min(FREEZE_MAX, freezes + 1); }
  }
  return { days, freezes, frozen, earnIn: FREEZE_EVERY - sinceEarn };
}

/**
 * Days you pressed Start on something personal: anything outside a work section and the Inbox.
 * `starts` is [{ itemId, day }] (see the snapshot). Starting is the hard part, so it's what this counts.
 */
export function startDays(starts = [], items = [], sections = []) {
  const secById = new Map(sections.map((s) => [s.id, s]));
  const personal = new Set(items.filter((i) => {
    const sec = secById.get(i.sectionId);
    return sec && sec.name !== 'Inbox' && !isWorkSection(sec);
  }).map((i) => i.id));
  return new Set(starts.filter((s) => personal.has(s.itemId)).map((s) => s.day));
}

/**
 * The starting streak: days in a row with a Start on something personal, with the same freezes as
 * the streak (one every 7 days, up to 2). Adds `today`: whether today already counts.
 */
export function startStreakInfo(starts, items, sections, now = Date.now()) {
  const active = startDays(starts, items, sections);
  return { ...runInfo(active, now), today: active.has(dayKey(now)) };
}

/** The line Today and the strip show for the starting streak, or null before the first start. */
export function startStreakText(info) {
  if (!info || !info.days) return null;
  return `${info.days} ${info.days === 1 ? 'day' : 'days'} of starting`;
}

/** What got done today: items touched today, finished one-offs included. */
export function doneToday(items, now = Date.now()) {
  const today = dayKey(now);
  return items.filter((i) => (i.recentDays || []).includes(today))
    .sort((a, b) => (a.lastTouched ?? 0) - (b.lastTouched ?? 0));
}

/** Share of live projects and tasks touched in the last 7 days. */
export function weekCoverage(items, now = Date.now()) {
  const live = items.filter((i) => !i.doneAt && !isRecurring(i));
  const moved = live.filter((i) => { const d = daysSince(i.lastTouched, now); return d != null && d < 7; }).length;
  return { moved, total: live.length, pct: live.length ? Math.round((moved / live.length) * 100) : 0 };
}

/** One row per section: how long it's been quiet, as a status for a coloured dot. */
export function sectionHealth(items, sections, now = Date.now()) {
  const quiet = sectionQuiet(items, sections, now);
  return sections.filter((s) => s.name !== 'Inbox').map((s) => {
    const d = quiet[s.id];
    const status = d == null ? 'empty' : d === 0 ? 'fresh' : d < 4 ? 'ok' : d < 8 ? 'slipping' : 'stale';
    const text = d == null ? 'Empty' : d === 0 ? 'Active today' : d === 1 ? 'Quiet 1 day' : `Quiet ${d} days`;
    return { id: s.id, name: s.name, days: d, status, text };
  });
}

/** SVG path data for a smooth area + line over `values`, in a w × h box. */
export function areaPaths(values, w = 280, h = 64, pad = 4) {
  const top = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => [i * step, h - pad - (v / top) * (h - pad * 2)]);
  let line = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const cx = (x0 + x1) / 2;
    line += ` C${cx.toFixed(1)},${y0.toFixed(1)} ${cx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return { line, area: `${line} L${w},${h} L0,${h} Z`, last: pts[pts.length - 1] };
}

export function greeting(now = new Date()) {
  const h = now.getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/* ---------- the "This week" glance on Today ---------- */

const monday = (now) => {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
};

/**
 * This week Monday to Sunday: things moved each day, plus the total so far against last week up
 * to the same weekday, so a Tuesday is never compared with a whole week.
 * Returns { days: [{ day, n, today, future }], total, last, delta }.
 */
export function weekBars(items, now = Date.now()) {
  const start = monday(now);
  const today = dayKey(now);
  const perDay = new Map();
  for (const i of items) for (const d of i.recentDays || []) perDay.set(d, (perDay.get(d) || 0) + 1);
  const days = Array.from({ length: 7 }, (_, k) => {
    const day = dayKey(start + k * DAY);
    return { day, n: perDay.get(day) || 0, today: day === today, future: day > today };
  });
  const total = days.reduce((a, d) => a + (d.future ? 0 : d.n), 0);
  let last = 0;
  for (let k = 0; k < 7; k++) {
    const thisDay = dayKey(start + k * DAY);
    if (thisDay > today) break;
    last += perDay.get(dayKey(start + (k - 7) * DAY)) || 0;
  }
  return { days, total, last, delta: total - last };
}

/**
 * Per section, the days it had something moved in each of the last `weeks` weeks (Monday-based,
 * oldest first, this week last). Routines count: a section is alive when anything in it moves.
 * Returns [{ id, name, weeks: [0..7], thisWeek }] in section order, without the Inbox.
 */
export function sectionMomentum(items, sections, weeks = 8, now = Date.now()) {
  const start = monday(now);
  const firsts = Array.from({ length: weeks }, (_, k) => dayKey(start - (weeks - 1 - k) * 7 * DAY));
  const weekIndex = (day) => {
    for (let k = weeks - 1; k >= 0; k--) if (day >= firsts[k]) return k;
    return -1;
  };
  return sections.filter((s) => s.name !== 'Inbox').map((s) => {
    const days = new Set(items.filter((i) => i.sectionId === s.id).flatMap((i) => i.recentDays || []));
    const counts = Array(weeks).fill(0);
    for (const d of days) { const k = weekIndex(d); if (k >= 0) counts[k]++; }
    return { id: s.id, name: s.name, weeks: counts, thisWeek: counts[weeks - 1] };
  });
}
