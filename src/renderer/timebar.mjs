// The evening time bar: project time drawn as a shape, so the time left until wind-down is a picture,
// not a number to work out. Pure logic plus a small DOM drawer, shared by Today and the strip.
//
// It shows from project time until wind-down (both from Settings > Evenings), only when wind-down is on.
// Finished focus sessions from this evening sit on the bar as filled blocks. No colours that alarm,
// and nothing that pops up: it just quietly shrinks.

import { rhythmSettings, eveningDay, EVENING_ENDS_HOUR } from './rhythm.mjs';

const toMin = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  const at = h * 60 + m;
  return at < EVENING_ENDS_HOUR * 60 ? at + 24 * 60 : at; // 00:30 is after midnight, still this evening
};

/** "2 h 40 min", "45 min", "3 h". */
export function durationLabel(min) {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} min`;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/**
 * Where tonight stands, or null outside project time (or when wind-down or the bar is off).
 * `left` is 1 while the bar is full and shrinks to 0 at wind-down. `blocks` are this evening's
 * finished focus sessions as { from, to } fractions of the evening.
 */
export function eveningBar({ now = Date.now(), settings = {}, sessions = [] } = {}) {
  const s = rhythmSettings(settings);
  if (settings.timeBar === false || !s.windDown) return null;
  const [y, mo, d] = eveningDay(now).split('-').map(Number);
  // new Date() rolls minutes past midnight into the next day, and keeps local time across DST.
  const start = new Date(y, mo - 1, d, 0, toMin(s.projectTime)).getTime();
  const end = new Date(y, mo - 1, d, 0, toMin(s.windDownTime)).getTime();
  if (end <= start || now < start || now >= end) return null;
  const span = end - start;
  const frac = (t) => Math.min(1, Math.max(0, (t - start) / span));
  const done = sessions.filter((x) => x.endedAt && x.endedAt > start && x.startedAt < Math.min(end, now));
  const blocks = done
    .map((x) => ({ from: frac(x.startedAt), to: frac(Math.min(x.endedAt, now)) }))
    .sort((a, b) => a.from - b.from);
  const focusMin = Math.round(done.reduce((a, x) => a + (Math.min(x.endedAt, end) - Math.max(x.startedAt, start)), 0) / 60000);
  const leftMin = Math.ceil((end - now) / 60000);
  return {
    start, end, leftMin, focusMin, blocks,
    left: (end - now) / span,
    label: `${durationLabel(leftMin)} until wind-down`,
  };
}

const pct = (f) => `${(f * 100).toFixed(2)}%`;

/**
 * Draw the bar into `track`: the evening still ahead as a fill that shrinks from the left, and the
 * session blocks. Positions go through CSSOM, since the page's CSP blocks inline style attributes.
 */
export function drawBar(track, bar) {
  const doc = track.ownerDocument;
  const span = (cls) => { const el = doc.createElement('span'); el.className = cls; return el; };
  const ahead = span('tb-left');
  ahead.style.left = pct(1 - bar.left);
  const blocks = bar.blocks.map((b) => {
    const el = span('tb-block');
    el.dataset.testid = 'time-bar-block';
    el.style.left = pct(b.from);
    el.style.width = pct(Math.max(0.004, b.to - b.from));
    return el;
  });
  track.replaceChildren(ahead, ...blocks);
}
