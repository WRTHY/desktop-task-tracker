// Pure logic for "what should I pick up next". No DOM, no database: easy to test.

import { dueDate, dueLabel } from './task.mjs';

const DAY_MS = 86400000;

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Whole calendar days between ts and now (0 = today). null when ts is empty. */
export function daysSince(ts, now = Date.now()) {
  if (ts == null) return null;
  const a = new Date(ts); a.setHours(0, 0, 0, 0);
  const b = new Date(now); b.setHours(0, 0, 0, 0);
  return Math.round((b - a) / DAY_MS);
}

export const WEIGHTS = {
  section: 0.6,   // how much a quiet section pulls its items up
  priority: 4,    // flat boost, in "days", for priority items
  sectionCap: 30, // a long-dead section shouldn't drown everything else
  cue: 50,        // inside its if-then window, a cued item goes to the top
  lowStep: 6,     // low energy: items with a ready first step are easier to start
  lowTask: 3,     // low energy: small one-offs too
  focus: 15,      // one of this week's (up to three) focus projects, picked in the weekly review
  overdue: 120,   // past its due date: first, ahead of everything but the clock-cued
  dueDay: 80,     // due within a day: sooner ranks higher (up to +24 more)
  dueSoon: 30,    // due within three days
};

/**
 * What a due date adds: overdue cards first, then whatever is due soonest. Cards due later than
 * three days, or with no date, keep the usual "stalest first" order. (Up next follows due dates.)
 */
export function dueBoost(item, now = Date.now()) {
  const d = dueDate(item.due);
  if (!d) return 0;
  const hours = (d.getTime() - now) / 3600000;
  if (hours < 0) return WEIGHTS.overdue;
  if (hours < 24) return WEIGHTS.dueDay + (24 - hours);
  if (hours < 72) return WEIGHTS.dueSoon;
  return 0;
}

/** "Not now" hides a suggestion for this long, then it can come back. */
export const PASS_MS = 3 * 60 * 60 * 1000;
/** How long after its cue time an item stays boosted. */
export const CUE_WINDOW_MIN = 180;

/** Items still in play (one-off tasks drop out once done). */
export function active(items) {
  return items.filter((i) => !i.doneAt);
}

/** Days since anything in each section was touched (or created, if never touched). */
export function sectionQuiet(items, sections, now = Date.now()) {
  const out = {};
  for (const s of sections) {
    const stamps = active(items)
      .filter((i) => i.sectionId === s.id)
      .map((i) => i.lastTouched ?? i.createdAt);
    out[s.id] = stamps.length
      ? Math.min(WEIGHTS.sectionCap, daysSince(Math.max(...stamps), now))
      : null;
  }
  return out;
}

export function idleDays(item, now = Date.now()) {
  const d = daysSince(item.lastTouched, now);
  return d ?? daysSince(item.createdAt, now) + 1;
}

export function score(item, quiet, now = Date.now(), { energy = null, learned = null } = {}) {
  const own = idleDays(item, now);
  const sec = quiet[item.sectionId] ?? own;
  let s = own + WEIGHTS.section * sec + (item.priority ? WEIGHTS.priority : 0);
  if (energy === 'low') {
    if (item.nextStep) s += WEIGHTS.lowStep;
    else if (item.kind !== 'task') s *= 0.5; // a big project with no first move is the worst pick on a tired night
    if (item.kind === 'task') s += WEIGHTS.lowTask;
  }
  if (energy === 'high' && item.kind !== 'task' && item.priority) s += WEIGHTS.priority; // charged: go for the big ones
  if (inCueWindow(item, now)) s += WEIGHTS.cue;
  if (isFocus(item, now)) s += WEIGHTS.focus;
  s += dueBoost(item, now);
  if (learned) s += learned(item).boost; // what your history says about this time of day and energy
  return s;
}

/** Minutes since midnight for "21:30". */
const minutesOf = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };

/** Is it now between the item's cue time and a few hours after? */
export function inCueWindow(item, now = Date.now()) {
  if (!item.cueTime) return false;
  const d = new Date(now);
  const mins = d.getHours() * 60 + d.getMinutes();
  const from = minutesOf(item.cueTime);
  return mins >= from && mins < from + CUE_WINDOW_MIN;
}

/** Picked as a focus project in this week's review? A Sunday review counts from that evening. */
export function isFocus(item, now = Date.now()) {
  if (!item.focusWeek) return false;
  const d = new Date(now); d.setHours(12, 0, 0, 0);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1); // Sunday: next week's picks already apply
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return item.focusWeek === dayKey(d.getTime());
}

/** Hidden until a later day ("Not today" from the Not now toast, or "Not now" on the stuck card)? */
export const snoozed = (item, now = Date.now()) => !!item.snoozedUntil && item.snoozedUntil >= dayKey(now);

/** Passed on with "Not now" recently? */
export const passed = (item, now = Date.now()) => item.lastSkipped != null && now - item.lastSkipped < PASS_MS;

/** 12-hour label for "21:30": "9:30 pm". */
export function timeLabel(hhmm) {
  if (!hhmm) return '';
  const [h, m] = String(hhmm).split(':').map(Number);
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** 0 (just touched) to 1 (three weeks or more): how warm an item has gone from neglect. */
export function warmth(item, now = Date.now()) {
  const d = idleDays(item, now);
  return Math.max(0, Math.min(1, d / 21));
}

/**
 * Ranked suggestions. Skips anything touched or snoozed today.
 * Returns [{ item, score, reason }] best first.
 */
export function suggest(items, sections, now = Date.now(), opts = {}) {
  const quiet = sectionQuiet(items, sections, now);
  const names = Object.fromEntries(sections.map((s) => [s.id, s.name]));
  return active(items)
    .filter((i) => !i.repeatDays) // routines have their own checklist
    .filter((i) => !i.parked && !snoozed(i, now) && daysSince(i.lastTouched, now) !== 0)
    .filter((i) => !passed(i, now))
    .map((item) => ({ item, score: score(item, quiet, now, opts), reason: reason(item, quiet, names, now, opts) }))
    .sort((a, b) => b.score - a.score || a.item.createdAt - b.item.createdAt);
}

export function reason(item, quiet, names, now = Date.now(), { energy = null, learned = null } = {}) {
  if (inCueWindow(item, now)) return `It's ${timeLabel(item.cueTime)}: the time you picked for this${item.cue ? ` (${item.cue})` : ''}.`;
  const due = dueBoost(item, now) ? dueLabel(item.due, now) : null;
  if (due) return due.state === 'overdue' ? `Carried over ${due.text}. Still here when you're ready.` : `Due ${due.text.replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase())}.`;
  if (isFocus(item, now)) return `One of this week's focus projects.${item.nextStep ? '' : ' Give it a first step.'}`;
  if (energy === 'low' && item.nextStep) return 'Low energy, so here is one with a small first step ready.';
  if (energy === 'low' && item.kind === 'task') return 'Low energy, so here is a small one.';
  const learnt = learned && learned(item).reason;
  if (learnt) return learnt;
  const d = daysSince(item.lastTouched, now);
  const q = quiet[item.sectionId];
  if (d == null) return `Added ${ago(daysSince(item.createdAt, now))}, not started yet.`;
  if (q != null && q >= d && q >= 3) return `Nothing in ${names[item.sectionId] ?? 'this section'} for ${q} days.`;
  return `${item.priority ? 'Priority. ' : ''}Last touched ${ago(d)}.`;
}

export function ago(d) {
  if (d === 0) return 'today';
  if (d === 1) return 'yesterday';
  return `${d} days ago`;
}

/** Colour band for an item's idle time: fresh, ok, slipping, stale. */
export function freshness(item, now = Date.now()) {
  const d = daysSince(item.lastTouched, now);
  if (d == null) return 'new';
  if (d === 0) return 'fresh';
  if (d < 4) return 'ok';
  if (d < 8) return 'slipping';
  return 'stale';
}

/** Parse quick-add text. A trailing "!" marks priority. */
export function parseQuickAdd(text) {
  let t = String(text ?? '').trim();
  const priority = /!\s*$/.test(t);
  t = t.replace(/!+\s*$/, '').trim().slice(0, 140);
  return t ? { title: t, priority } : null;
}

/* ---------- recurring items ---------- */

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Weekdays (Sunday = 0) a recurring item is due on; empty for normal items. */
export function repeatDays(item) {
  return item.repeatDays ? String(item.repeatDays).split(',').map(Number) : [];
}
export const isRecurring = (item) => repeatDays(item).length > 0;

/** "Every Mon", "Mon, Thu", "Every day", "Weekdays". */
export function repeatLabel(item) {
  const d = repeatDays(item);
  if (d.length === 7) return 'Every day';
  if (d.join() === '1,2,3,4,5') return 'Weekdays';
  if (d.length === 1) return `Every ${WEEKDAY_SHORT[d[0]]}`;
  return d.map((x) => WEEKDAY_SHORT[x]).join(', ');
}

const shift = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayKey(d.getTime()); };
const weekday = (day) => new Date(`${day}T12:00:00`).getDay();

/** Due dates on or before `today`, newest first, going back `limit` occurrences. */
export function dueDates(item, today, limit = 12) {
  const days = repeatDays(item);
  if (!days.length) return [];
  const out = [];
  for (let i = 0; out.length < limit && i < 400; i++) {
    const d = shift(today, -i);
    if (d < dayKey(item.createdAt) && out.length) break;
    if (days.includes(weekday(d))) out.push(d);
  }
  return out;
}

/**
 * Was the occurrence due on `due` done? Anything logged from that day up to (not including) the
 * next due day counts, so recording Monday's mix on Tuesday still ticks Monday.
 */
function satisfied(item, due, nextDue, today) {
  const end = nextDue || shift(today, 1);
  return (item.recentDays || []).some((d) => d >= due && d < end);
}

/**
 * Where a recurring item stands today: the latest due date, whether it's done,
 * whether it's late (due earlier and still open), the current streak, and recent history.
 */
export function routineStatus(item, now = Date.now()) {
  const today = dayKey(now);
  const dues = dueDates(item, today, 26);
  if (!dues.length) return null;
  const hist = dues.map((d, i) => ({ due: d, done: satisfied(item, d, i === 0 ? null : dues[i - 1], today) }));
  const current = hist[0];
  const created = dayKey(item.createdAt);
  let streak = 0;
  for (const h of hist.slice(current.done ? 0 : 1)) { if (h.done) streak++; else break; }
  const counted = hist.filter((h) => h.due >= created && (h.done || h.due < today)); // today's open one isn't a miss yet
  return {
    due: current.due,
    done: current.done,
    dueToday: current.due === today,
    // Not late for a day that came before you added it: a new Friday routine waits for Friday.
    late: !current.done && current.due < today && current.due >= created,
    streak,
    history: hist.reverse(),
    rate: counted.length ? counted.filter((h) => h.done).length / counted.length : null,
  };
}

/** Recurring items to show on today's checklist: due today, or still open from an earlier due day. */
export function checklist(items, now = Date.now()) {
  return active(items).filter(isRecurring)
    .map((item) => ({ item, status: routineStatus(item, now) }))
    .filter(({ status }) => status && (status.dueToday || status.late))
    .sort((a, b) => Number(a.status.done) - Number(b.status.done) || (a.status.due < b.status.due ? -1 : 1));
}
