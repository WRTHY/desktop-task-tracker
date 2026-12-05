import { suggest, sectionQuiet, daysSince, dayKey, freshness, checklist, isRecurring, repeatLabel, routineStatus, repeatDays, WEEKDAY_SHORT, timeLabel, isFocus } from './scoring.mjs';
import { createLife } from './life.mjs';
import { dailyMoves, streakInfo, startStreakInfo, startStreakText, startDays, doneToday, weekCoverage, sectionHealth, areaPaths, greeting, weekBars, sectionMomentum } from './pulse.mjs';
import { sectionRows, doneRows, rowState, isManual, moveId } from './order.mjs';
import { createSortable } from './sortable.mjs';
import { parseSmart, guessSection, completions, suggestedTasks, parseLog } from './smart.mjs';
import { createRhythm } from './rhythm-ui.mjs';
import { createOnboarding } from './onboarding.mjs';
import { matchTemplate, describeTemplate, templateWeek } from './templates.mjs';
import { createTemplatesUi } from './templates-ui.mjs';
import { isStuck, isWelcomeBack, STUCK_REASONS, NOT_NOW_DAYS, bigDayProgress, roundsDone, lastFelt, isWorkSection } from './rhythm.mjs';
import { createMomentum } from './momentum-ui.mjs';
import { suggestOptions, momentumSettings } from './momentum.mjs';
import { createHorizon } from './horizon-ui.mjs';
import { createGoals } from './goals-ui.mjs';
import { layoutBento, watchBento } from './bento.mjs';
import { createCover } from './cover.mjs';
import { dueLabel, linkName, dueDate, timeShort } from './task.mjs';
import { weekOf, addDays as shiftDay, dayPlan, weekCounts, workoutFor, weighIn, dayTitle, bodyMetrics, BODY } from './week.mjs';

const api = window.tracker;
const $ = (id) => document.getElementById(id);
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
/** The drag handle: six dots. Arrow keys move it too. */
const grip = (label) => `<button type="button" class="grip" data-drag-handle aria-label="${label}" title="Drag to move · or focus and use ↑ ↓"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></button>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = { sections: [], items: [], energy: null, sessions: [], steps: [], rhythm: { moments: [], rewards: [], earned: [], nudges: [] }, momentum: { touches: [], skips: [], energy: [], unlocks: [], totals: {} } };
let settings = {};         // settings.json, as the main process last gave it
let focusMinutes = 10;     // last length you picked for a focus session
let chosenLength = null;   // a length picked on the card wins over the energy default for that start
let guess = null;          // optional guess (minutes) for the next session
let aiReady = false;       // an API key is saved
const aiResult = {};       // item id -> { first, next } | { loading } | { error }
const FOCUS_LENGTHS = [5, 10, 25];
const GUESSES = [[15, '15m'], [30, '30m'], [60, '1h'], [120, '2h+']];
const ENERGY = [['low', 'Low'], ['ok', 'OK'], ['high', 'Charged']];
const opts = () => suggestOptions(state, settings);
/** Low energy defaults to the shortest session; otherwise the last length you used. */
const plainLength = () => (settings.showEnergy && state.energy === 'low' ? 5 : focusMinutes);
const sessionLength = () => (settings.pomodoro ? 25 : plainLength());
/** Plain timer or pomodoro, picked right where you start. The same choice as the Settings switch. */
const timerPickHtml = () => `<div class="seg seg-sm timer-pick" role="radiogroup" aria-label="Timer" data-testid="timer-pick">
    <button type="button" role="radio" data-timer="plain" aria-checked="${!settings.pomodoro}" aria-pressed="${!settings.pomodoro}" title="One session. Add 10 minutes any time.">${plainLength()} min</button>
    <button type="button" role="radio" data-timer="pomo" aria-checked="${!!settings.pomodoro}" aria-pressed="${!!settings.pomodoro}" title="25 minute rounds, a 5 minute break between, 15 after every fourth">Pomodoro</button></div>`;
/** Four dots for the set of four rounds: filled for the ones done. */
const roundDotsHtml = (done) => `<span class="pomo-dots" data-testid="pomo-dots" role="img" aria-label="${done} of 4 rounds done">${[0, 1, 2, 3].map((i) => `<i class="${i < done ? 'on' : ''}"></i>`).join('')}</span>`;
let primed = null; // item id: just Started from its card, so Up next offers a timer for it
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
const cleanErr = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
let openItem = null;
let focus = null; // the running "Start 10 min" timer, from the main process
let askStep = null; // item id: after a win on the suggestion, ask for the next tiny step
let renaming = null;
let addKind = 'project';
let addDays = [new Date().getDay()];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const daysHtml = (sel) => DAY_ORDER.map((d) => `<button type="button" data-day="${d}" aria-pressed="${sel.includes(d)}">${WEEKDAY_SHORT[d]}</button>`).join('');
let undoFn = null;
let toastTimer = 0;

let tab = 'today';
const cover = createCover({
  api,
  root: document.getElementById('cover'),
  getSettings: () => settings,
  heroButton: (f) => document.querySelector(`#next [data-f="${f}"]`)?.click(),
});
const life = createLife({ api, getProjects: () => state, toast: (m) => toast(m), trendsExtra: () => momentum.insightsHtml(), weekExtra: () => horizon.socialHtml() });
const rhythm = createRhythm({
  api, act, toast, load, render, askAi, notInbox: (items) => notInbox(items),
  getState: () => state,
  getSettings: () => settings,
  setSetting: async (key, value) => { settings = { ...settings, [key]: await api.setSetting(key, value) }; },
  sessionLength: () => chosenLength ?? sessionLength(),
  startFocus: (item, mins) => startFocus(item, mins),
  goToday: () => document.querySelector('.tabs [data-tab=today]').click(),
  aiReady: () => aiReady,
  aiHtml: (item) => (aiResult[item.id] ? aiHtml(aiResult[item.id]) : ''),
  clearAi: (item) => { delete aiResult[item.id]; },
  saveStep: (item, text) => act(() => api.updateItem(item.id, { nextStep: text })),
  suggestOpts: () => opts(),
  reviewExtra: () => horizon.reviewHtml(),
  onReviewOpen: () => horizon.resetReview(),
  showSettings: (pane) => showSettings(pane),
});
const momentum = createMomentum({
  api, act, toast, load, render, notInbox: (items) => notInbox(items), cleanErr,
  getState: () => state,
  getSettings: () => settings,
  setSetting: async (key, value) => { settings = { ...settings, [key]: await api.setSetting(key, value) }; },
  aiReady: () => aiReady,
  showSettings: (pane) => showSettings(pane),
});
const horizon = createHorizon({
  api, life, rhythm, act, load, cleanErr, notInbox: (items) => notInbox(items),
  toast: (m, undo) => toast(m, undo),
  getState: () => state,
  aiReady: () => aiReady,
});
const goals = createGoals({
  api, act, toast: (m, undo) => toast(m, undo),
  getState: () => state,
  openCard: (id) => {
    document.querySelector('.tabs [data-tab=today]').click();
    openItem = id;
    render();
    document.querySelector(`#sections .row[data-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  },
});
goals.bind();
const relayoutProgress = watchBento($('view-progress'));
$('view-progress').addEventListener('click', () => setTimeout(relayoutProgress, 0)); // forms and picked days change card heights
let stepEditFor = null; // item id: open the "change first step" box on Up next (after "Too big" without AI)

let selectedDay = dayKey(); // the day picked on the week bar
let metricList = []; // your measurements, so the add box knows "squat 315" is a log, not a task
const START_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
let body = { metrics: [], entries: [] }; // measurements, for the weigh-in and the workout on the day panel

async function load() {
  state = await api.snapshot();
  try { const l = await api.lifeSnapshot(); body = { metrics: l.metrics || [], entries: l.entries || [] }; metricList = body.metrics; } catch { /* keep what we had */ }
  momentum.applyLook();
  // A refresh (window focus, the strip, the 30-minute tick) mid-drag waits until the drop.
  if (sortable.active()) { renderAfterDrag = true; return; }
  render();
  if (tab === 'goals') renderTab();
  else if (tab !== 'today') { await life.load(); renderTab(); }
  momentum.checkBadges();
}

function renderTab() {
  if (tab === 'goals') goals.render();
  if (tab === 'progress') { renderMomentum(); life.renderWeek($('view-week')); horizon.renderYear(); life.renderTrends($('view-trends')); layoutBento($('view-progress')); }
}

document.querySelectorAll('.tabs [data-tab]').forEach((b) => {
  b.onclick = async () => {
    tab = b.dataset.tab;
    document.querySelectorAll('.tabs [data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    $('view-today').hidden = tab !== 'today';
    $('view-progress').hidden = tab !== 'progress';
    $('view-goals').hidden = tab !== 'goals';
    await load();
  };
});

async function act(fn) {
  try { await fn(); } catch (e) { toast(`Couldn't save: ${e.message || e}`); }
  await load();
}

let altFn = null;
/** A short message, with Undo when there's something to undo, and optionally one more action: [label, fn]. */
function toast(msg, undo, alt) {
  undoFn = undo || null;
  altFn = alt ? alt[1] : null;
  $('toastMsg').textContent = msg;
  $('toastUndo').hidden = !undo;
  $('toastAlt').hidden = !alt;
  if (alt) $('toastAlt').textContent = alt[0];
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; undoFn = null; altFn = null; }, 5000);
}
$('toastAlt').onclick = () => { const f = altFn; altFn = null; undoFn = null; $('toast').hidden = true; if (f) f(); };
$('toastUndo').onclick = () => { askStep = null; const f = undoFn; undoFn = null; $('toast').hidden = true; if (f) act(f); };

/* ---------- render ---------- */

function render() {
  // Re-rendering mid-drag would swap out the row being dragged. Anything that renders
  // directly (the timer, AI status) waits for the drop too.
  if (sortable.active()) { renderAfterDrag = true; return; }
  const { sections, items } = state;
  const today = dayKey();
  const moved = items.filter((i) => daysSince(i.lastTouched) === 0).length;
  document.querySelector('.top h1').textContent = greeting();
  // The starting streak lives here on Today (and on the strip); its tile, with freezes, is on Progress.
  $('todayLine').textContent = [
    new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }),
    startStreakText(startInfo()),
    moved ? `${moved} moved today` : 'nothing moved yet',
  ].filter(Boolean).join(' · ');

  const sel = $('addSection');
  const cur = sel.value;
  sel.innerHTML = sections.filter((s) => s.name !== 'Inbox').map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  if (sections.some((s) => String(s.id) === cur)) sel.value = cur;

  const evening = rhythm.render(!!focus);
  renderEnergy();
  // Off unless turned on in Settings; the launch card asks about energy itself.
  $('energy').hidden = !settings.showEnergy || !$('launch').hidden;
  $('next').hidden = evening && !focus && !askStep; // one thing at a time: the evening card, or Up next
  renderNext(sections, items, today);
  cover.update(focus);
  renderPulse(sections, items);
  renderWeekBar(items);
  renderDay(items);
  renderDone(items);
  renderInbox(sections, items);
  renderSections(sections, items);
  renderGlance(sections, items);
}

/** The dashboard under Up next: streak, this week's coverage, section health, momentum chart. */
function renderPulse(sections, items) {
  const listed = notInbox(items);
  const days = dailyMoves(listed, 14);
  const st = streakInfo(listed);
  const run = st.days;
  const frozen = new Set(st.frozen);
  const last7 = Array.from({ length: 7 }, (_, k) => dayKey(Date.now() - (6 - k) * 86400000));
  const week = days.slice(-7);
  const cov = weekCoverage(listed);
  const el = $('pulse');
  el.innerHTML = `
    <div class="tile tile-streak" data-testid="streak">
      <span class="tile-head"><span class="tile-label">Streak</span><span class="freeze" data-testid="streak-freezes" title="Streak freezes cover a day with nothing moved. You earn one every 7 active days (up to 2). Next one in ${st.earnIn} active day${st.earnIn === 1 ? '' : 's'}." aria-label="${st.freezes} streak freezes">${FREEZE_ICON}${st.freezes}</span></span>
      <b>${run}<small>${run === 1 ? ' day' : ' days'}</small></b>
      <span class="segs" data-testid="streak-days" aria-label="Days with something moved, last 7">${week.map((n, i) => `<i class="${n ? 'on' : frozen.has(last7[i]) ? 'frz' : ''}${i === 6 ? ' today' : ''}"${frozen.has(last7[i]) ? ' title="Covered by a streak freeze"' : ''}></i>`).join('')}</span>
    </div>
    ${startTileHtml()}
    <div class="tile tile-ring" data-testid="week-coverage">
      <span class="ring" role="img" aria-label="${cov.pct}% of your projects moved this week"><b>${cov.pct}<small>%</small></b></span>
      <span class="ring-text"><span class="tile-label">This week</span><span class="tile-sub">${cov.moved} of ${cov.total} moved</span></span>
    </div>
    </div>`;
  el.querySelector('.ring').style.setProperty('--p', String(cov.pct));
}

/** The starting streak: days in a row you pressed Start on something outside work. */
function startInfo() {
  return startStreakInfo(state.starts || [], state.items, state.sections);
}

/** Progress's starting-streak tile, beside the streak: the last 7 days, and freezes like the streak's. */
function startTileHtml() {
  const st = startInfo();
  const frozen = new Set(st.frozen);
  const personal = startDays(state.starts || [], state.items, state.sections);
  const last7 = Array.from({ length: 7 }, (_, k) => dayKey(Date.now() - (6 - k) * 86400000));
  return `<div class="tile tile-streak" data-testid="start-streak">
      <span class="tile-head"><span class="tile-label">Starting streak</span><span class="freeze" data-testid="start-streak-freezes" title="Days in a row you pressed Start on something outside work. Freezes work like the streak's: one every 7 days, up to 2." aria-label="${st.freezes} streak freezes">${FREEZE_ICON}${st.freezes}</span></span>
      <b data-testid="start-streak-count">${st.days}<small>${st.days === 1 ? ' day' : ' days'}</small></b>
      <span class="segs" aria-label="Days you started something personal, last 7">${last7.map((d, i) => `<i class="${personal.has(d) ? 'on' : frozen.has(d) ? 'frz' : ''}${i === 6 ? ' today' : ''}"${frozen.has(d) ? ' title="Covered by a streak freeze"' : ''}></i>`).join('')}</span>
    </div>`;
}

/**
 * Pressing Start is the win: the first Start on something personal today gets its own moment,
 * the same minute, not ten minutes later. Returns the toast line, or null.
 */
function startWinLine(wasCounted) {
  if (wasCounted) return null;
  const st = startInfo();
  if (!st.today) return null;
  return `Day ${st.days} of starting. The hard part's done.`;
}

/** Progress: the 14-day momentum chart (it used to sit on Today). */
function renderMomentum() {
  const days = dailyMoves(notInbox(state.items), 14);
  const { line, area, last } = areaPaths(days, 280, 64);
  const total14 = days.reduce((a, b) => a + b, 0);
  const tw = templateWeek(state.items, state.templates);
  $('progressPulse').innerHTML = `${tw ? `
    <div class="tile tile-count" data-testid="template-week">
      <span class="tile-head"><span class="tile-label">${esc(tw.label)}</span><span class="tile-sub">${tw.open ? `${tw.open} still open` : 'All clear'}</span></span>
      <b>${tw.done}<small> done</small></b>
    </div>` : ''}
    <div class="tile tile-chart" data-testid="momentum">
      <span class="tile-head"><span class="tile-label">Momentum</span><span class="tile-sub">${total14} moves · 14 days</span></span>
      <svg class="area" viewBox="0 0 280 64" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s0"/><stop offset="1" class="s1"/></linearGradient></defs>
        <path class="fill" d="${area}"/><path class="stroke" d="${line}"/>
        <circle class="now" cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5"/>
      </svg>
    </div>`;
}

/**
 * Today's glance, under the add box: this week's moves by day against last week, and how each
 * section has moved over the last 8 weeks. Two small charts and nothing to set up.
 */
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function renderGlance(sections, items) {
  const el = $('glance');
  const listed = notInbox(items);
  const wk = weekBars(listed);
  const secs = sectionMomentum(items, sections);
  const any = secs.some((s) => s.weeks.some(Boolean)) || wk.total || wk.last;
  el.hidden = !any;
  if (!any) { el.innerHTML = ''; return; }
  const top = Math.max(1, ...wk.days.map((d) => d.n));
  const dayLabel = (d) => new Date(`${d.day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const vs = wk.delta > 0 ? `${wk.delta} more than last week` : wk.delta < 0 ? `${-wk.delta} fewer than last week` : 'same as last week';
  const sum = `${plural(wk.total, 'move')} so far, ${vs} by now`;
  el.innerHTML = `
    <div class="gl-head"><h3>This week</h3><span class="gl-sum" data-testid="week-total" title="${esc(sum)}"><b>${wk.total}</b> ${wk.total === 1 ? 'move' : 'moves'}${wk.last || wk.total ? ` <span class="gl-vs">${wk.delta > 0 ? '+' : wk.delta < 0 ? '−' : '±'}${Math.abs(wk.delta)} on last week</span>` : ''}</span></div>
    <div class="gl-bars" data-testid="week-bars" role="img" aria-label="${esc(sum)}. ${wk.days.filter((d) => !d.future).map((d, i) => `${DOW[i]} ${d.n}`).join(', ')}">
      ${wk.days.map((d, i) => `<span class="gl-day${d.today ? ' today' : ''}${d.future ? ' future' : ''}" data-n="${d.n}" title="${esc(d.future ? dayLabel(d) : `${dayLabel(d)}: ${plural(d.n, 'move')}`)}">
        <span class="gl-col"><i data-h="${d.future ? 0 : d.n / top}"></i></span><span class="gl-dow">${DOW[i].slice(0, 1)}</span></span>`).join('')}
    </div>
    <div class="gl-secs" data-testid="section-momentum">
      <div class="gl-sec-head"><span>Sections</span><span>8 weeks</span></div>
      ${secs.map((s) => `<div class="gl-sec" data-testid="section-trend" data-id="${s.id}">
        <span class="gl-name">${esc(s.name)}</span>
        <span class="gl-spark" role="img" aria-label="${esc(s.name)}: days active each week, oldest first: ${s.weeks.join(', ')}">${s.weeks.map((n, k) => `<i class="${k === s.weeks.length - 1 ? 'now' : ''}" data-h="${n / 7}" title="${k === s.weeks.length - 1 ? 'This week' : k === s.weeks.length - 2 ? 'Last week' : `${s.weeks.length - 1 - k} weeks ago`}: ${plural(n, 'day')}"></i>`).join('')}</span>
        <span class="gl-days">${s.thisWeek ? plural(s.thisWeek, 'day') : 'not yet'}</span>
      </div>`).join('')}
    </div>`;
  // The CSP blocks inline style attributes, so heights go on through the CSSOM.
  for (const i of el.querySelectorAll('[data-h]')) i.style.setProperty('--h', i.dataset.h);
}

const FREEZE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M4.9 7l14.2 10M4.9 17L19.1 7M9 4l3 2 3-2M9 20l3-2 3 2"/></svg>';

/** Today's energy: three taps, changeable any time. Reshapes what gets suggested. */
function renderEnergy() {
  const el = $('energy');
  el.innerHTML = `<span class="energy-label">How's the tank?</span>
    <div class="seg seg-sm" role="radiogroup" aria-label="Energy today">${ENERGY.map(([v, l]) => `<button type="button" data-energy="${v}" aria-pressed="${state.energy === v}">${l}</button>`).join('')}</div>`;
}
$('energy').addEventListener('click', (e) => {
  const b = e.target.closest('[data-energy]');
  if (!b) return;
  const v = b.dataset.energy === state.energy ? null : b.dataset.energy;
  chosenLength = null;
  act(() => api.setEnergy(v));
  if (v === 'low') toast('Low tank: small steps and 5-minute sessions today. Any start counts.');
});

/** Everything ticked today, as a growing list. A good day should look like one. */
function renderDone(items) {
  const el = $('done');
  const list = doneToday(notInbox(items));
  const earned = rhythm.earnedHtml();
  el.hidden = !list.length && !earned;
  if (el.hidden) return;
  el.innerHTML = `<div class="done-head"><h3>Done today</h3><span class="done-count">${list.length}</span></div>
    ${list.length ? `<div class="done-list">${list.map((i) => `<span class="done-chip" data-testid="done-chip">${CHECK}${esc(i.title)}</span>`).join('')}</div>` : ''}
    ${earned}`;
}
$('done').addEventListener('click', (e) => {
  const b = e.target.closest('[data-testid=earned-reward]');
  if (!b) return;
  const on = b.getAttribute('aria-pressed') !== 'true';
  act(() => api.rewards.enjoy(Number(b.dataset.id), on));
  if (on) toast(`Enjoy ${b.textContent}. You earned it.`);
});

const mmss = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Pomodoro: a break between rounds. When it ends, the next round is one click. */
function renderBreak(el) {
  const done = focus.finished;
  const next = focus.round + 1;
  el.className = `next focus break${done ? ' fresh' : ''}`;
  const prog = bigDayProgress({ sessions: state.sessions, rewards: state.rhythm.rewards, earned: state.rhythm.earned });
  const toward = prog.earned ? `Today's big reward is earned: <b>${esc(prog.earned.label)}</b>.`
    : prog.big ? `${fmtMin(prog.minutes)} of focus today. ${fmtMin(prog.left)} more earns <b>${esc(prog.big.label)}</b>.` : '';
  el.innerHTML = `<div class="next-label"><span>${done ? "Break's over" : `Break after round ${focus.round}`}</span>${roundDotsHtml(roundsDone(focus.round, true))}<span class="chip">Pomodoro</span></div>
    <p class="next-title"></p>
    <p class="next-why">${done ? `Round ${next} is ready when you are.` : 'Stand up, get water, look away from the screen.'}</p>
    ${toward ? `<p class="pomo-toward" data-testid="pomo-toward">${toward}</p>` : ''}
    <div class="clock" id="clockRing" data-testid="focus-clock"><span class="clock-face"><span class="clock-label">Break</span><b id="clock">${done ? 'Done' : mmss(focus.remainingMs)}</b></span><div class="clock-bar"><i id="clockBar"></i></div></div>
    <div class="next-actions">
      <button class="${done ? 'primary' : 'secondary'}" data-f="round">${done ? `Start round ${next}` : 'Skip the break'} · 25 min</button>
      <button class="ghost" data-f="stop">Stop for now</button>
    </div>`;
  el.querySelector('.next-title').textContent = focus.title;
  tickClock();
  el.querySelector('[data-f=round]').onclick = async () => {
    const { itemId, title } = focus;
    focus = await api.timer.start(itemId, title, 25, null, next);
    await load();
  };
  el.querySelector('[data-f=stop]').onclick = async () => {
    const id = focus.itemId;
    focus = null;
    askStep = id; // leave yourself a step for next time
    await api.timer.stop();
    await load();
  };
}

function renderFocus(el, item) {
  if (focus.kind === 'break') { renderBreak(el); return; }
  const done = focus.finished;
  const pomo = !!settings.pomodoro;
  const breakMins = focus.round % 4 === 0 ? 15 : 5;
  const look = momentum.look();
  el.className = `next focus mode-${look.mode}${done ? ' fresh' : ''}`;
  el.innerHTML = `<div class="next-label"><span>${done ? `${focus.minutes} minutes done. That's a win.` : look.focusLabel}</span>${pomo ? roundDotsHtml(roundsDone(focus.round || 1, false)) : ''}<span class="chip">${pomo ? `Round ${focus.round || 1}` : done ? 'Logged for today' : 'Counts already'}</span></div>
    <p class="next-title"></p>
    ${item && item.nextStep ? '<div class="step"><span class="step-label">Start with</span><span class="step-text"></span></div>' : ''}
    ${momentum.focusCheckInHtml(focus.itemId)}
    <div class="clock" id="clockRing" data-testid="focus-clock"><span class="clock-face"><span class="clock-label">Focus</span><b id="clock">${done ? 'Done' : mmss(focus.remainingMs)}</b></span><div class="clock-bar"><i id="clockBar"></i></div></div>
    <div class="next-actions">
      ${done && pomo ? `<button class="primary" data-f="break">Take a ${breakMins} min break</button>` : ''}
      ${done
        ? `<button class="${pomo ? 'secondary' : 'primary'}" data-f="extend">Keep going, +10 min</button><button class="${pomo ? 'ghost' : 'secondary'}" data-f="stop">Stop here</button>`
        : '<button class="secondary" data-f="extend">+10 min</button><button class="ghost" data-f="stop">Stop (still counts)</button>'}
      ${settings.artFocus !== false && !done ? '<button type="button" class="link cover-link" data-f="cover">Focus screen</button>' : ''}
    </div>`;
  el.querySelector('.next-title').textContent = focus.title;
  if (item && item.nextStep) el.querySelector('.step-text').textContent = item.nextStep;
  momentum.wireFocusCheckIn(el);
  el.querySelector('[data-f=cover]')?.addEventListener('click', () => cover.show());
  tickClock();
  el.querySelector('[data-f=extend]').onclick = () => api.timer.extend(10);
  el.querySelector('[data-f=break]')?.addEventListener('click', async () => { focus = await api.timer.takeBreak(); await load(); });
  el.querySelector('[data-f=stop]').onclick = async () => {
    const id = focus.itemId;
    focus = null;
    askStep = id; // leave yourself a step for next time
    const ended = await api.timer.stop();
    momentum.celebrate('session', el);
    await load();
    if (ended) momentum.endCheckIn(id, ended.workedMin);
  };
}

function tickClock() {
  const c = $('clock'), bar = $('clockBar'), ring = $('clockRing');
  cover.tick();
  if (!focus || !c || focus.finished) { if (bar) bar.style.width = '100%'; if (ring) ring.style.setProperty('--p', '100'); return; }
  const left = Math.max(0, focus.endsAt - Date.now());
  const pct = Math.round((1 - left / (focus.endsAt - focus.startedAt)) * 100);
  c.textContent = mmss(left);
  bar.style.width = `${pct}%`;
  ring.style.setProperty('--p', String(pct));
}
setInterval(tickClock, 1000);

function renderNext(sections, items) {
  const el = $('next');
  if (focus) { renderFocus(el, items.find((i) => i.id === focus.itemId)); return; }
  const started = primed && items.find((i) => i.id === primed && !i.doneAt);
  if (started) { renderPrimed(el, started); return; }
  const asked = askStep && items.find((i) => i.id === askStep);
  if (asked) {
    el.className = 'next fresh';
    const last = state.sessions.find((x) => x.itemId === asked.id && Date.now() - x.endedAt < 15 * 60000);
    const worked = last ? Math.max(1, Math.round((last.endedAt - last.startedAt) / 60000)) : null;
    const vs = last && last.guessMin ? ` You guessed ${fmtMin(last.guessMin)}.` : '';
    const earned = last ? rhythm.earnedForSession(last.id) : [];
    el.innerHTML = `<div class="next-label"><span>Nice, that counts</span></div>
      <p class="next-title"></p>
      ${worked ? `<p class="next-why worked">You worked ${fmtMin(worked)}.${vs}</p>` : ''}
      ${earned.length ? `<p class="earned-now" data-testid="session-reward">You earned ${earned.map((r) => `<b>${esc(r.label)}</b>`).join(' and ')}. Go enjoy it.</p>` : ''}
      ${momentum.afterCheckInHtml(asked.id)}
      <form class="step-form" id="stepForm" data-testid="next-step-form">
        <label for="stepInput">What's the next tiny step? Make it something you could start in two minutes.</label>
        <input id="stepInput" maxlength="140" placeholder="e.g. Open the session and listen to the chorus once">
        ${last ? '<label for="feltInput">How did it feel? (optional, you\'ll see this next time)</label><input id="feltInput" maxlength="140" placeholder="e.g. Glad I started, the chorus finally works">' : ''}
        <div class="next-actions"><button class="primary">Save step</button><button type="button" class="ghost" id="stepSkip">Skip</button></div>
      </form>`;
    el.querySelector('.next-title').textContent = asked.title;
    const input = el.querySelector('#stepInput');
    const typed = renderNext.draft && renderNext.draft.id === asked.id ? renderNext.draft.value : null;
    input.value = typed ?? asked.nextStep ?? '';
    input.oninput = () => { renderNext.draft = { id: asked.id, value: input.value }; };
    momentum.wireAfterCheckIn(el, input);
    input.focus();
    if (typed == null) input.select();
    el.querySelector('#stepForm').onsubmit = (e) => {
      e.preventDefault();
      const v = input.value;
      const felt = el.querySelector('#feltInput')?.value.trim();
      askStep = null;
      renderNext.draft = null;
      momentum.clearCheckIn();
      act(async () => {
        await api.updateItem(asked.id, { nextStep: v });
        if (felt && last) await api.setFelt(last.id, felt);
      });
    };
    el.querySelector('#stepSkip').onclick = () => { askStep = null; renderNext.draft = null; momentum.clearCheckIn(); render(); };
    return;
  }
  const [top] = suggest(notInbox(items), sections, Date.now(), opts());
  const live = items.filter((i) => !i.doneAt).length;
  if (!top) {
    el.className = 'next empty';
    el.innerHTML = `<div class="next-label"><span>Up next</span></div>
      <p class="next-title">${live ? 'All caught up for today' : 'Add something to get started'}</p>
      <p class="next-why">${live ? 'Everything has been touched or skipped today.' : 'Work, side projects, the song you keep meaning to finish. Add them below and this will tell you what to pick up.'}</p>`;
    return;
  }
  const { item, reason } = top;
  const sec = sections.find((s) => s.id === item.sectionId);
  if (isStuck(item)) { renderStuck(el, item, sec); return; }
  const welcome = isWelcomeBack(item);
  const mins = chosenLength ?? sessionLength();
  // A project with no first move asks for one up front: that's the part that makes starting possible.
  const needsStep = !item.nextStep && item.kind !== 'task';
  const music = sec && /music|song|mix/i.test(sec.name);
  const ai = aiResult[item.id];
  const cueLine = item.cue || item.cueTime ? '<p class="cue-line">When: <span class="cue-text"></span></p>' : '';
  el.className = `next ${welcome ? 'welcome' : freshness(item)}`;
  const cur = momentum.currentStep(item);
  el.innerHTML = `<div class="next-label"><span>${welcome ? 'Welcome back' : momentum.look().label}</span>${item.music && momentumSettings(settings).playlist ? '<span class="music-on" title="Your playlist opens when you start" data-testid="music-on">♪ Playlist</span>' : ''}${item.work ? `<span class="work-on" data-testid="work-on" title="Start opens ${esc(item.work)}">↗ ${esc(workName(item.work))}</span>` : ''}<span class="chip"></span></div>
    <p class="next-title"></p>
    <p class="next-why"></p>
    ${cueLine}
    ${feltHtml(item, sec)}
    <div class="step${needsStep ? ' ask' : ''}" data-step>${item.nextStep
      ? `<span class="step-label">Start with</span><span class="step-text"></span>${cur ? '<button class="link" data-a="tickStep" aria-label="Tick off this step">Done</button>' : ''}<button class="link" data-a="editStep">Change</button>`
      : needsStep
        ? `<form class="step-ask"><label for="firstStep">${welcome ? "What's the smallest way back in?" : "First, what's a 2-minute first move?"}</label>
            <div class="step-inline"><input id="firstStep" maxlength="140" placeholder="${music ? 'e.g. Open the session. That&#39;s it.' : 'Something you could start in two minutes'}"><button class="btn-sm primary">Save</button></div>
            ${music ? '<button type="button" class="chip-btn" data-a="useMusic">Open the session. That&#39;s it.</button>' : ''}</form>`
        : '<button class="link" data-a="editStep">+ Add a tiny first step</button>'}
      ${aiReady && item.kind !== 'task' ? '<button type="button" class="link ai-link" data-a="ai">Break it down for me</button>' : ''}</div>
    ${ai ? aiHtml(ai) : ''}
    ${momentum.upNextProgressHtml(item)}
    ${settings.showGuess ? `<div class="next-meter"><span class="guess" role="group" aria-label="Optional: guess how long this takes"><span>Guess</span>${GUESSES.map(([m, l]) => `<button type="button" class="chip-btn" data-guess="${m}" aria-pressed="${guess === m}">${l}</button>`).join('')}</span></div>` : ''}
    <div class="next-actions">
      <button class="primary" data-a="start">Start ${mins} min</button>
      <button class="secondary" data-a="touch">${item.kind === 'task' ? 'Done' : 'Did it today'}</button>
      <button class="ghost" data-a="pass" title="Show the next suggestion. This one comes back in a few hours.">Not now</button>
      ${chosenLength ? '' : timerPickHtml()}
    </div>`;
  el.querySelector('.chip').textContent = sec ? sec.name : '';
  el.querySelector('.next-title').textContent = item.title;
  el.querySelector('.next-why').textContent = welcome ? 'No catching up needed. Just one small way back in.' : reason;
  if (cueLine) el.querySelector('.cue-text').textContent = [item.cue, timeLabel(item.cueTime)].filter(Boolean).join(' · ');
  if (item.nextStep) el.querySelector('.step-text').textContent = item.nextStep;
  const saveStep = (text) => act(() => api.updateItem(item.id, { nextStep: text }));
  el.querySelector('.step-ask')?.addEventListener('submit', (e) => { e.preventDefault(); const t = e.target.querySelector('input').value.trim(); if (t) saveStep(t); });
  el.querySelector('[data-a=useMusic]')?.addEventListener('click', () => saveStep("Open the session. That's it."));
  const editStep = () => {
    const box = el.querySelector('[data-step]');
    box.innerHTML = '<form class="step-inline"><input maxlength="140" aria-label="Next tiny step" placeholder="Something you could start in two minutes"><button class="btn-sm primary">Save</button></form>';
    const inp = box.querySelector('input');
    inp.value = item.nextStep || '';
    inp.focus();
    box.querySelector('form').onsubmit = (e) => { e.preventDefault(); saveStep(inp.value); };
    inp.onkeydown = (e) => { if (e.key === 'Escape') render(); };
  };
  el.querySelector('[data-a=editStep]')?.addEventListener('click', editStep);
  el.querySelector('[data-a=tickStep]')?.addEventListener('click', (e) => momentum.toggleStep(cur.id, true, e.currentTarget));
  momentum.sizeBars(el);
  if (stepEditFor === item.id) { stepEditFor = null; if (item.nextStep) editStep(); }
  el.querySelector('[data-a=ai]')?.addEventListener('click', () => askAi(item, sec));
  el.querySelectorAll('[data-use-step]').forEach((b) => { b.onclick = () => { delete aiResult[item.id]; saveStep(b.dataset.useStep); }; });
  el.querySelector('[data-a=aiClose]')?.addEventListener('click', () => { delete aiResult[item.id]; render(); });
  el.querySelectorAll('[data-guess]').forEach((b) => { b.onclick = () => { const m = Number(b.dataset.guess); guess = guess === m ? null : m; render(); }; });
  el.querySelector('[data-a=touch]').onclick = (e) => { if (item.kind !== 'task') askStep = item.id; touch(item, e.currentTarget); };
  el.querySelector('[data-a=start]').onclick = () => startFocus(item, mins, guess);
  el.querySelector('[data-a=pass]').onclick = async () => {
    const skipId = await api.skip(item.id);
    await load();
    // Not now = a few hours. The toast offers the longer "rest of today" without a second button on the card.
    const prev = item.snoozedUntil ?? null;
    toast(`Passed on ${item.title} for a few hours`, () => api.unskip(skipId), ['Not today', () => {
      act(async () => { await api.unskip(skipId); await api.updateItem(item.id, { snoozedUntil: dayKey() }); });
      toast(`${item.title} is off until tomorrow`, () => api.updateItem(item.id, { snoozedUntil: prev }));
    }]);
  };
}

$('next').addEventListener('click', (e) => {
  const b = e.target.closest('[data-timer]');
  if (!b) return;
  const on = b.dataset.timer === 'pomo';
  if (on !== !!settings.pomodoro) saveGeneral('pomodoro', on);
});

/**
 * Your own words on how a session on this felt, played back when you're about to start, so the
 * good part is in view before the hard part. Personal projects only: it's there for the ones that slip.
 */
function feltHtml(item, sec) {
  if (!item || isWorkSection(sec)) return '';
  const felt = lastFelt(item, state.sessions || [], state.items);
  return felt ? `<p class="ev-felt" data-testid="felt-replay">Last time you wrote: <q>${esc(felt)}</q></p>` : '';
}

/** Started from its card: the link is open, so offer the timer while the start is fresh. */
function renderPrimed(el, item) {
  const mins = sessionLength();
  el.className = 'next primed fresh';
  el.innerHTML = `<div class="next-label"><span>You started it</span><span class="chip">Ongoing</span></div>
    <p class="next-title"></p>
    ${feltHtml(item, state.sections.find((x) => x.id === item.sectionId))}
    <p class="next-why">${settings.pomodoro ? 'One round of 25, then a break. Stopping early still counts.' : `Give it ${mins} minutes. Stopping early still counts.`}</p>
    <div class="next-actions">
      <button class="primary" data-a="primedGo">${settings.pomodoro ? 'Start round 1 · 25 min' : `Focus ${mins} min`}</button>
      <button class="ghost" data-a="primedNo">No timer</button>
      ${timerPickHtml()}
    </div>`;
  el.querySelector('.next-title').textContent = item.title;
  el.querySelector('[data-a=primedGo]').onclick = () => { primed = null; startFocus(item, mins); };
  el.querySelector('[data-a=primedNo]').onclick = () => { primed = null; render(); };
}

/** Start a focus session on an item. Starting counts as working on it today. */
async function startFocus(item, mins, g = null) {
  guess = null;
  chosenLength = null;
  primed = null;
  const counted = startInfo().today;
  focus = await api.timer.start(item.id, item.title, mins, g);
  await load();
  const win = startWinLine(counted);
  if (win) { momentum.celebrate('session'); toast(win); }
  momentum.beginCheckIn(item, mins);
}

/** Passed on three times: ask once what's in the way, and offer a fix for each answer. */
function renderStuck(el, item, sec) {
  el.className = 'next stuck';
  el.innerHTML = `<div class="next-label"><span>Up next</span><span class="chip"></span></div>
    <p class="next-title"></p>
    <p class="next-why">This one keeps sliding, which happens. What would make it easier?</p>
    <div class="stuck-why" role="group" aria-label="What's in the way">${STUCK_REASONS.map(([k, l]) => `<button type="button" class="chip-btn" data-stuck="${k}">${esc(l)}</button>`).join('')}</div>
    <div class="next-actions"><button type="button" class="ghost" data-stuck="dismissed">Show it anyway</button></div>`;
  el.querySelector('.chip').textContent = sec ? sec.name : '';
  el.querySelector('.next-title').textContent = item.title;
  el.querySelectorAll('[data-stuck]').forEach((b) => {
    b.onclick = async () => {
      const why = b.dataset.stuck;
      if (why === 'notnow') {
        const until = dayKey(Date.now() + NOT_NOW_DAYS * 86400000);
        const prev = item.snoozedUntil ?? null;
        await act(() => api.markStuck(item.id, 'notnow', until));
        toast(`${item.title} is resting for ${NOT_NOW_DAYS} days. No penalty.`, () => api.updateItem(item.id, { snoozedUntil: prev }));
        return;
      }
      await act(() => api.markStuck(item.id, why));
      if (why === 'big' || why === 'unclear') {
        if (aiReady && item.kind !== 'task') { askAi(item, sec); toast('Asking for a smaller first move.'); }
        else { stepEditFor = item.id; render(); toast('Make the first step so small it feels silly.'); }
      }
      if (why === 'boring') {
        chosenLength = 5;
        // Music pairing: a dull one gets your playlist when it starts.
        if (momentumSettings(settings).playlist && !item.music) await act(() => api.updateItem(item.id, { music: true }));
        else render();
        toast(`Make it a race: 5 minutes${momentumSettings(settings).playlist ? ' with your playlist on' : ''}, then you are free to stop.`);
      }
    };
  });
}

function aiHtml(r) {
  if (r.loading) return '<div class="ai-box" data-testid="ai-steps"><span class="ai-wait">Thinking of a first move…</span></div>';
  if (r.error) return `<div class="ai-box" data-testid="ai-steps"><span class="ai-err">${esc(r.error)}</span><button type="button" class="link" data-a="aiClose">Close</button></div>`;
  return `<div class="ai-box" data-testid="ai-steps"><div class="ai-head"><span>Suggested steps</span><button type="button" class="link" data-a="aiClose">Close</button></div>
    <ol>${[r.first, ...r.next].map((t, i) => `<li><span>${esc(t)}</span><button type="button" class="chip-btn" data-use-step="${esc(t)}">${i === 0 ? 'Use as first step' : 'Use'}</button></li>`).join('')}</ol></div>`;
}

async function askAi(item, sec) {
  aiResult[item.id] = { loading: true };
  render();
  try {
    aiResult[item.id] = await api.ai.breakDown({ title: item.title, section: sec ? sec.name : '', nextStep: item.nextStep || '' });
  } catch (e) {
    aiResult[item.id] = { error: cleanErr(e) };
  }
  render();
}

/* ---------- the week: a day bar, and the picked day's plan ---------- */

const CHEV_L = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6l-6 6 6 6"/></svg>';
const CHEV_R = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6l6 6-6 6"/></svg>';

function renderWeekBar(items) {
  const today = dayKey();
  const days = weekOf(selectedDay);
  const counts = weekCounts(items, selectedDay, today);
  const thisWeek = days.includes(today);
  const range = `${new Date(`${days[0]}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${new Date(`${days[6]}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  $('weekbar').innerHTML = `
    <button type="button" class="wk-nav" data-wk="-7" aria-label="Previous week">${CHEV_L}</button>
    <div class="wk-days" role="group" aria-label="Days, ${range}">${days.map((d, i) => {
      const dt = new Date(`${d}T12:00:00`);
      const n = counts[i];
      return `<button type="button" class="wk-day${d === today ? ' today' : ''}${d < today ? ' past' : ''}" data-day="${d}" aria-pressed="${d === selectedDay}" aria-label="${dt.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}${n ? `, ${n} due` : ''}">
        <span class="wk-dow">${dt.toLocaleDateString('en-US', { weekday: 'short' })}</span><b>${dt.getDate()}</b><i class="wk-dots" aria-hidden="true">${'<s></s>'.repeat(Math.min(n, 3))}</i></button>`;
    }).join('')}</div>
    <button type="button" class="wk-nav" data-wk="7" aria-label="Next week">${CHEV_R}</button>
    ${thisWeek ? '' : '<button type="button" class="wk-back" data-wk="today">This week</button>'}`;
}
$('weekbar').addEventListener('click', (e) => {
  const d = e.target.closest('[data-day]');
  const w = e.target.closest('[data-wk]');
  if (d) selectedDay = d.dataset.day;
  else if (w) selectedDay = w.dataset.wk === 'today' ? dayKey() : shiftDay(selectedDay, Number(w.dataset.wk));
  else return;
  render();
});
$('weekbar').addEventListener('keydown', (e) => {
  if (!e.target.closest('.wk-day') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  selectedDay = shiftDay(selectedDay, e.key === 'ArrowLeft' ? -1 : 1);
  render();
  document.querySelector(`#weekbar [data-day="${selectedDay}"]`)?.focus();
});

const routineRow = (item, { done, meta, tickable }) => `<div class="routine${done ? ' done' : ''}" data-testid="routine" data-id="${item.id}">
  ${tickable ? `<button class="check${done ? ' on' : ''}" data-a="touch" aria-label="${done ? 'Undo' : 'Done'}: ${esc(item.title)}">${CHECK}</button>` : `<span class="check ghost${done ? ' on' : ''}" aria-hidden="true">${CHECK}</span>`}
  <span class="title">${esc(item.title)}</span>${meta}</div>`;

const dueRow = (item, late) => {
  const d = dueDate(item.due);
  const when = late ? (dueLabel(item.due)?.text || '') : timeShort(d);
  return `<div class="day-task${late ? ' late' : ''}" data-testid="day-task" data-id="${item.id}">
    <span class="day-time">${esc(when)}</span>
    <button type="button" class="title" data-a="goto">${esc(item.title)}</button>
    <button type="button" class="start-sq sm" data-a="start" aria-label="Start ${esc(item.title)}" title="Start">${START_ICON}</button>
  </div>`;
};

/** The picked day: routines, cards due, and the body log (weigh-in on Mondays, the workout). */
function renderDay(items) {
  const el = $('routines');
  const today = dayKey();
  const day = selectedDay;
  const plan = dayPlan(notInbox(items), day, today);
  let routines;
  if (day === today) {
    routines = checklist(notInbox(items)).map(({ item, status }) => routineRow(item, {
      done: status.done, tickable: true,
      meta: status.late
        ? `<span class="meta late">from ${WEEKDAY_SHORT[new Date(`${status.due}T12:00:00`).getDay()]}</span>`
        : `<span class="meta">${item.cueTime ? `${esc(timeLabel(item.cueTime))} · ` : ''}${status.streak > 1 ? `${status.streak} in a row` : esc(repeatLabel(item))}</span>`,
    }));
  } else {
    routines = plan.routines.map((item) => routineRow(item, {
      done: (item.recentDays || []).includes(day), tickable: false,
      meta: `<span class="meta">${item.cueTime ? `${esc(timeLabel(item.cueTime))} · ` : ''}${esc(repeatLabel(item))}</span>`,
    }));
  }
  const tasks = [...plan.overdue.map((i) => dueRow(i, true)), ...plan.due.map((i) => dueRow(i, false))];
  const logHtml = bodyHtml(day, today);
  const n = routines.length + tasks.length;
  // A refresh (another window, the 30-minute tick) must not wipe a number you're typing.
  const typed = el.dataset.day === day ? Object.fromEntries([...el.querySelectorAll('[data-log] input')].map((x) => [x.closest('[data-log]').dataset.log, x.value])) : {};
  const focused = el.contains(document.activeElement) ? document.activeElement.closest('[data-log]')?.dataset.log : null;
  el.hidden = false;
  el.dataset.day = day;
  el.innerHTML = `<div class="day-head"><h3 data-testid="day-title">${esc(dayTitle(day, today))}</h3><span class="meta">${n ? `${n} ${n === 1 ? 'thing' : 'things'}` : ''}</span></div>
    ${routines.join('')}${tasks.join('')}
    ${!n && !logHtml ? `<p class="day-empty">${day < today ? 'Nothing was planned.' : 'Nothing planned. Give a card a due date and it shows up here.'}</p>` : ''}
    ${logHtml}`;
  for (const [k, v] of Object.entries(typed)) { const x = el.querySelector(`[data-log="${k}"] input`); if (x) x.value = v; }
  if (focused) el.querySelector(`[data-log="${focused}"] input`)?.focus();
}

/** The weigh-in (Mondays) and the workout, for today or a day already gone. */
function bodyHtml(day, today) {
  if (day > today) return '';
  const w = weighIn(body.entries, body.metrics, day);
  const wo = workoutFor(body.entries, body.metrics, day);
  const field = (key, label, unit, entry, hint) => `<form class="log-line" data-log="${key}" data-testid="log-${key}">
      <span class="log-label">${label}${hint ? ` <em>${hint}</em>` : ''}</span>
      ${entry ? `<span class="log-val">${esc(String(entry.value))} ${unit}</span><button type="button" class="link" data-unlog="${entry.id}" aria-label="Remove ${label} ${entry.value}">Undo</button>`
        : `<input inputmode="decimal" aria-label="${label} in ${unit}" placeholder="${unit}"><button class="btn-sm">Log</button>`}
    </form>`;
  const lines = [];
  if (w) lines.push(field('weight', 'Weigh-in', 'lb', w.entry, ''));
  if (wo.lift) lines.push(field('lift', wo.lift, 'lb', wo.liftEntry, `workout ${wo.number}`));
  lines.push(field('run', 'Run', 'mi', wo.runEntry, !wo.lift ? `workout ${wo.number}` : ''));
  return `<div class="day-log" data-testid="day-log">${lines.join('')}</div>`;
}

async function metricFor(spec) {
  const found = spec.name === 'Weight' ? bodyMetrics(body.metrics).weight : spec.name === 'Run' ? bodyMetrics(body.metrics).run : bodyMetrics(body.metrics).lifts[spec.name];
  return found ? found.id : api.addMetric(spec);
}

$('routines').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target.closest('[data-log]');
  const input = f && f.querySelector('input');
  const value = Number(String(input?.value || '').replace(',', '.'));
  if (!f || !(value > 0)) return;
  const wo = workoutFor(body.entries, body.metrics, selectedDay);
  const spec = f.dataset.log === 'weight' ? BODY.weight : f.dataset.log === 'run' ? BODY.run : BODY.lift(wo.lift);
  try {
    const id = await api.logEntry(await metricFor(spec), value, selectedDay);
    toast(`Logged ${value} ${spec.unit} to ${spec.name}`, () => api.deleteEntry(id));
  } catch (err) { toast(`Couldn't log: ${cleanErr(err)}`); }
  await load();
});
$('routines').addEventListener('click', (e) => {
  const un = e.target.closest('[data-unlog]');
  if (un) { act(() => api.deleteEntry(Number(un.dataset.unlog))); return; }
  const a = e.target.closest('[data-a]');
  const row = e.target.closest('.routine, .day-task');
  if (!a || !row) return;
  const item = state.items.find((i) => i.id === Number(row.dataset.id));
  if (!item) return;
  if (a.dataset.a === 'touch') touch(item, a);
  if (a.dataset.a === 'start') startItem(item, a);
  if (a.dataset.a === 'goto') {
    openItem = item.id;
    render();
    document.querySelector(`#sections .row[data-id="${item.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
});

const inboxId = () => state.sections.find((s) => s.name === 'Inbox')?.id;
const notInbox = (items) => { const id = inboxId(); return id ? items.filter((i) => i.sectionId !== id) : items; };

/** Captured items waiting to be filed. One click files each into a section. */
function renderInbox(sections, items) {
  const el = $('inbox');
  const id = inboxId();
  const list = id ? items.filter((i) => i.sectionId === id && !i.doneAt) : [];
  el.hidden = !list.length;
  if (!list.length) return;
  const targets = sections.filter((s) => s.id !== id);
  el.innerHTML = `<div class="inbox-head"><h3>Inbox</h3><span class="meta">${list.length} to sort · file each one into a section</span></div>
    ${list.map((i) => `<div class="inbox-row" data-testid="inbox-row" data-id="${i.id}">
      ${grip(`Drag ${esc(i.title)} into a section`)}<span class="title">${esc(i.title)}${i.priority ? '<span class="tag pri">priority</span>' : ''}</span>
      <div class="file-to">${targets.map((s) => `<button class="chip-btn" data-file="${s.id}">${esc(s.name)}</button>`).join('')}<button class="chip-btn ghosty" data-drop aria-label="Delete ${esc(i.title)}">×</button></div>
    </div>`).join('')}`;
}
$('inbox').addEventListener('click', (e) => {
  const row = e.target.closest('.inbox-row');
  if (!row) return;
  const item = state.items.find((i) => i.id === Number(row.dataset.id));
  const f = e.target.closest('[data-file]');
  if (f && item) act(() => api.updateItem(item.id, { sectionId: Number(f.dataset.file) }));
  if (e.target.closest('[data-drop]') && item) deleteItem(item);
});

function renderSections(sections, items) {
  const quiet = sectionQuiet(items, sections);
  // What the dashboard's Sections list used to say, now on each section's own card.
  const health = Object.fromEntries(sectionHealth(notInbox(items), sections).map((h) => [h.id, h]));
  $('sections').innerHTML = sections.filter((s) => s.name !== 'Inbox').map((s) => {
    const rows = sectionRows(items, s.id);
    const done = doneRows(items, s.id);
    const manual = isManual(items, s.id);
    const q = quiet[s.id];
    // A quiet section shows it by colour (and in the tooltip), not a day count that reads like a score.
    const meta = q == null ? '' : q === 0 ? 'active today' : ' ';
    const head = renaming === s.id
      ? `<h2><input data-rename="${s.id}" value="${esc(s.name)}" aria-label="Section name"></h2>`
      : `<h2>${esc(s.name)}</h2>`;
    return `<section class="section" data-testid="section" data-section="${s.id}">
      <div class="section-head">${renaming === s.id ? '' : grip(`Drag to reorder ${esc(s.name)}`)}${head}<span class="meta" data-testid="section-health" data-s="${health[s.id]?.status || ''}" title="${esc(health[s.id]?.text || '')}">${meta.trim() || (q == null ? esc(health[s.id]?.text || '') : '')}</span>
        ${manual ? '<button class="icon-btn" data-sa="autoOrder" title="Back to stalest first" aria-label="Sort stalest first"><svg viewBox="0 0 24 24"><path d="M7 4v13.2l-2.6-2.6L3 16l5 5 5-5-1.4-1.4L9 17.2V4zm7 2h7v2h-7zm0 5h5v2h-5zm0 5h3v2h-3z"/></svg></button>' : ''}
        <button class="icon-btn" data-sa="rename" title="Rename" aria-label="Rename section"><svg viewBox="0 0 24 24"><path d="M4 17.5V20h2.5L17 9.5 14.5 7zM19.7 6.8a1 1 0 0 0 0-1.4l-1.1-1.1a1 1 0 0 0-1.4 0l-1 1 2.5 2.5z"/></svg></button>
      </div>
      ${rows.length ? groupedRows(rows, done.length, sections)
        : done.length ? '' : `<div class="empty-row">Nothing here yet. <button class="link" data-sa="delete">Remove section</button></div>`}
      ${done.length ? doneHtml(s.id, done) : ''}
    </section>`;
  }).join('') + '<button type="button" class="add-section" data-sa="newSection" data-testid="new-section">+ New section</button>';
  momentum.sizeBars($('sections'));
  const r = document.querySelector('[data-rename]');
  if (r) { r.focus(); r.select(); }
  markDropped();
}

/** A short name for a project's work: the file or folder name, or the site for a link. */
function workName(w) {
  if (/^https?:\/\//i.test(w)) { try { return new URL(w).hostname.replace(/^www\./, ''); } catch { return w; } }
  return String(w).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || w;
}

// Ongoing rows come first; each card's meter says where it stands, so there are no group labels.
function groupedRows(rows, doneCount, sections) {
  void doneCount;
  return rows.map((i) => rowHtml(i, sections)).join('');
}

let openDone = new Set();
const openMore = new Set();

function doneHtml(sectionId, done) {
  return `<details class="section-done" data-testid="done-list"${openDone.has(sectionId) ? ' open' : ''}>
    <summary>Done <span class="count">${done.length}</span></summary>
    ${done.map((i) => `<div class="done-row" data-testid="done-row" data-done-id="${i.id}">
      <span class="title">${esc(i.title)}</span>
      <span class="age">${relDay(i.doneAt)}</span>
      <button type="button" class="link" data-d="reopen" aria-label="Reopen ${esc(i.title)}">Reopen</button>
    </div>`).join('')}
  </details>`;
}

function relDay(t) {
  const d = daysSince(t);
  return d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d}d ago`;
}

function finish(item) {
  openItem = null;
  momentum.celebrate('touch');
  act(() => api.updateItem(item.id, { doneAt: Date.now() }));
  toast(`Finished: ${item.title}`, () => api.updateItem(item.id, { doneAt: null }));
}

function reopen(item) {
  act(() => api.updateItem(item.id, { doneAt: null }));
  toast(`Reopened ${item.title}`, () => api.updateItem(item.id, { doneAt: item.doneAt }));
}

/** New / Ongoing / Finished, one click each, on every card that isn't a routine. */
const STAGES = [['todo', 'new', 'New'], ['doing', 'ongoing', 'Ongoing'], ['done', 'finished', 'Finished']];
function meterHtml(i) {
  const cur = rowState(i);
  return `<div class="meter" role="radiogroup" aria-label="Progress of ${esc(i.title)}" data-testid="meter" data-at="${cur}">${STAGES.map(([k, v, l]) =>
    `<button type="button" role="radio" aria-checked="${k === cur}" data-a="stage" data-stage="${v}">${l}</button>`).join('')}</div>`;
}

function setStage(item, stage, anchor) {
  if (stage === 'finished') { if (item.kind === 'task') touch(item, anchor); else finish(item); return; }
  if (rowState(item) === (stage === 'new' ? 'todo' : 'doing')) return;
  const before = { stage: item.stage ?? null, stageAt: item.stageAt ?? null };
  act(() => api.updateItem(item.id, { stage, stageAt: Date.now() }));
  toast(`${item.title}: ${stage === 'new' ? 'New' : 'Ongoing'}`, () => api.updateItem(item.id, before));
}


/**
 * A task card. Collapsed: title, due date, status (New / Ongoing / Finished) and the square Start
 * button, which opens the task's link and moves it to Ongoing. Open: title, description, due date,
 * what Start opens, and Delete. Nothing else: the card grows from here only as it earns it.
 * Routines (repeat days) keep their own card until the week view takes them over.
 */
function rowHtml(i, sections) {
  if (isRecurring(i)) return routineRowHtml(i);
  const due = dueLabel(i.due);
  const open = openItem === i.id;
  // Focus (from the weekly review) and parked stay quiet marks on the row, not fields on the card.
  const marks = [i.priority && 'priority', isFocus(i) && 'focus', i.parked && 'parked'].filter(Boolean).join(' ');
  let h = `<div class="row task-card${open ? ' open' : ''}" data-testid="item-row" data-id="${i.id}" data-f="${freshness(i)}"${due ? ` data-due="${due.state}"` : ''}${marks ? ` data-marks="${marks}"` : ''}>
    ${grip(`Drag to reorder ${esc(i.title)}`)}<span class="dot"></span>
    <button type="button" class="title" data-a="open" aria-expanded="${open}">${esc(i.title)}</button>
    ${due ? `<span class="due-chip" data-testid="due" title="${due.state === 'overdue' ? 'Carried over, still here when you are. Was due' : 'Due'} ${esc(due.full)}">${esc(due.text)}</span>` : '<span class="due-chip none"></span>'}
    ${meterHtml(i)}
    <button type="button" class="start-sq" data-a="start" data-testid="start-task" aria-label="Start ${esc(i.title)}" title="${i.work ? `Start: opens ${esc(linkName(i.work))} and moves it to Ongoing` : 'Start: moves it to Ongoing (add a link to open it too)'}">${START_ICON}</button>`;
  if (open) {
    h += `<div class="edit task-edit" data-testid="task-edit">
      <label class="fld"><span>Title</span><input data-f="title" value="${esc(i.title)}"></label>
      <label class="fld"><span>Description</span><textarea data-f="description" rows="3" placeholder="Notes, ideas, anything">${esc(i.description || '')}</textarea></label>
      <div class="fld-row">
        <label class="fld"><span>Due</span><input type="datetime-local" data-f="due" value="${esc(i.due || '')}"></label>
        <div class="fld grow"><label for="work-${i.id}">Start opens</label><div class="work-edit"><input id="work-${i.id}" data-f="work" value="${esc(i.work || '')}" placeholder="A link, file or folder"><button type="button" class="small" data-a="pickWork" title="Choose a file">Choose…</button></div></div>
      </div>
      ${goalPick(i)}
      <div class="edit-foot"><button type="button" class="small danger" data-a="delete">Delete</button><button type="button" class="small" data-a="open">Close</button></div>
    </div>`;
  }
  return h + '</div>';
}

/** The goal a card counts toward, when there are goals to pick from. */
function goalPick(i) {
  const goals = (state.aims || []).filter((a) => a.kind === 'goal' && (!a.doneAt || a.id === i.aimId));
  if (!goals.length) return '';
  return `<label class="fld"><span>Goal</span><select data-f="aimId" aria-label="Goal"><option value="">None</option>${goals.map((a) => `<option value="${a.id}"${a.id === i.aimId ? ' selected' : ''}>${esc(a.title)}</option>`).join('')}</select></label>`;
}

/**
 * A repeating card (Mix Monday, the weigh-in): the same simple card, with when it comes round
 * in place of a due date and a tick for this time in place of the status. Start opens its link
 * without ticking it off. Open: title, description, the days and time it repeats on, what Start
 * opens, its steps (they reopen every time it comes round), and Delete.
 */
function routineRowHtml(i) {
  const rs = routineStatus(i);
  const open = openItem === i.id;
  const when = `${repeatLabel(i)}${i.cueTime ? ` · ${timeLabel(i.cueTime).toUpperCase()}` : ''}`;
  const late = rs && rs.late;
  const done = rs ? rs.done : false;
  const marks = [i.priority && 'priority', i.parked && 'parked'].filter(Boolean).join(' ');
  let h = `<div class="row task-card routine-card${open ? ' open' : ''}" data-testid="item-row" data-id="${i.id}" data-f="${done ? 'fresh' : 'ok'}"${late ? ' data-due="overdue"' : ''}${marks ? ` data-marks="${marks}"` : ''}>
    ${grip(`Drag to reorder ${esc(i.title)}`)}<span class="dot"></span>
    <button type="button" class="title" data-a="open" aria-expanded="${open}">${esc(i.title)}${i.nextStep && !done ? `<span class="row-step">${esc(i.nextStep)}</span>` : ''}</button>
    <span class="due-chip cadence" data-testid="cadence" title="${late ? `Still open from ${esc(WEEKDAY_SHORT[new Date(`${rs.due}T12:00:00`).getDay()])}` : 'Repeats'}">${late ? `from ${esc(WEEKDAY_SHORT[new Date(`${rs.due}T12:00:00`).getDay()])}` : esc(when)}</span>
    <button class="check${done ? ' on' : ''}" data-a="touch" aria-label="Did it today" title="${done ? 'Undo' : 'Done for this time'}">${CHECK}</button>
    <button type="button" class="start-sq" data-a="start" data-testid="start-task" aria-label="Start ${esc(i.title)}" title="${i.work ? `Start: opens ${esc(linkName(i.work))}` : 'Start (add a link to open it too)'}">${START_ICON}</button>`;
  if (open) {
    h += `<div class="edit task-edit" data-testid="task-edit">
      <label class="fld"><span>Title</span><input data-f="title" value="${esc(i.title)}"></label>
      <label class="fld"><span>Description</span><textarea data-f="description" rows="2" placeholder="Notes, ideas, anything">${esc(i.description || '')}</textarea></label>
      <div class="fld-row">
        <div class="fld"><span id="rep-${i.id}">Repeats on</span><div class="days" role="group" aria-label="Repeat on">${daysHtml(repeatDays(i))}</div></div>
        <label class="fld"><span>Time</span><input type="time" data-f="cueTime" value="${esc(i.cueTime || '')}" aria-label="Time"></label>
      </div>
      <div class="fld"><label for="work-${i.id}">Start opens</label><div class="work-edit"><input id="work-${i.id}" data-f="work" value="${esc(i.work || '')}" placeholder="A link, file or folder"><button type="button" class="small" data-a="pickWork" title="Choose a file">Choose…</button></div></div>
      <div class="fld"><span>Steps <em class="fld-hint">reopen every time it comes round</em></span>${momentum.stepsEditHtml(i)}</div>
      <div class="edit-foot"><span><button type="button" class="small danger" data-a="delete">Delete</button> <button type="button" class="small" data-a="stopRepeat" title="Keep it as a one-off card">Stop repeating</button></span><button type="button" class="small" data-a="open">Close</button></div>
    </div>`;
  }
  return h + '</div>';
}

/* ---------- drag and drop ----------
   Pick a row up by its grip to reorder it or move it to another section (Inbox rows too).
   A section's header grip reorders sections. The pointer work is in sortable.mjs; this
   saves the result. Undo is on the toast. */

let renderAfterDrag = false;
const placement = (items) => items.map((i) => ({ id: i.id, sectionId: i.sectionId, position: i.position ?? null }));

const sortable = createSortable({
  onDrop: (d) => (d.kind === 'item' ? dropItem(d.id, d.target, d.before) : dropSection(d.id, d.before)),
  onEnd: () => { if (renderAfterDrag) { renderAfterDrag = false; load(); } },
});

function dropItem(id, target, beforeId) {
  const item = state.items.find((i) => i.id === id);
  if (!item) return false;
  const ids = sectionRows(state.items, target).map((i) => i.id);
  const next = moveId(ids, id, beforeId);
  if (item.sectionId === target && next.join() === ids.join()) return false;
  const before = placement(state.items.filter((i) => i.sectionId === target || i.id === id));
  const to = state.sections.find((s) => s.id === target);
  justDropped = id;
  renderAfterDrag = false; // saving re-renders anyway
  act(() => api.reorderItems(target, next));
  toast(item.sectionId === target ? `Moved ${item.title}` : `Moved ${item.title} to ${to ? to.name : 'section'}`, () => api.restorePlacement(before));
  return true;
}

function dropSection(id, beforeId) {
  const order = state.sections.filter((s) => s.name !== 'Inbox').map((s) => s.id);
  const next = moveId(order, id, beforeId);
  if (next.join() === order.join()) return false;
  const prev = state.sections.map((s) => s.id);
  renderAfterDrag = false;
  act(() => api.reorderSections(next));
  toast('Sections reordered', () => api.reorderSections(prev));
  return true;
}

// Keyboard: focus a grip and press ↑ or ↓ to move one place.
document.addEventListener('keydown', (e) => {
  const g = e.target.closest?.('#sections [data-drag-handle]');
  if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const up = e.key === 'ArrowUp';
  const row = g.closest('.row[data-id]');
  if (row) {
    const id = Number(row.dataset.id);
    const sec = Number(row.closest('.section').dataset.section);
    const ids = sectionRows(state.items, sec).map((i) => i.id);
    const at = ids.indexOf(id);
    if (up ? at <= 0 : at >= ids.length - 1) return;
    refocus = `#sections .row[data-id="${id}"] [data-drag-handle]`;
    dropItem(id, sec, up ? ids[at - 1] : ids[at + 2] ?? null);
    return;
  }
  const id = Number(g.closest('.section').dataset.section);
  const order = state.sections.filter((s) => s.name !== 'Inbox').map((s) => s.id);
  const at = order.indexOf(id);
  if (up ? at <= 0 : at >= order.length - 1) return;
  refocus = `#sections .section[data-section="${id}"] .section-head [data-drag-handle]`;
  dropSection(id, up ? order[at - 1] : order[at + 2] ?? null);
});
let refocus = null;

// A little settle-in bounce on the row that was just dropped.
let justDropped = null;
function markDropped() {
  if (refocus) { document.querySelector(refocus)?.focus(); refocus = null; }
  if (justDropped == null) return;
  document.querySelector(`#sections .row[data-id="${justDropped}"]`)?.classList.add('just-dropped');
  justDropped = null;
}

/* ---------- actions ---------- */

function touch(item, anchor = null) {
  if (isRecurring(item)) {
    const st = routineStatus(item);
    if (st && st.done && daysSince(item.lastTouched) === 0) { act(() => api.untouchToday(item.id)); return; }
    momentum.celebrate('touch', anchor);
    act(() => api.touch(item.id));
    toast(`Done: ${item.title}`, () => api.untouchToday(item.id));
    return;
  }
  if (daysSince(item.lastTouched) === 0 && item.kind !== 'task') {
    act(() => api.untouchToday(item.id));
    return;
  }
  momentum.celebrate('touch', anchor);
  act(() => api.touch(item.id));
  toast(item.kind === 'task' ? `Done: ${item.title}` : `Logged: ${item.title}`, () => api.untouchToday(item.id));
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const tpl = matchTemplate($('addText').value, state.templates);
  if (tpl) { useTemplate(tpl); return; }
  const log = parseLog($('addText').value, metricList);
  if (log) { quickLog(log); return; }
  const parsed = parseSmart($('addText').value, state.sections);
  if (!parsed.title) return;
  const sectionId = Number($('addSection').value) || state.sections[0]?.id;
  if (!sectionId) { toast('Add a section first'); return; }
  if (addKind === 'repeat' && !addDays.length) { toast('Pick at least one day'); return; }
  $('addText').value = '';
  const item = { title: parsed.title, priority: parsed.priority, sectionId, kind: addKind === 'repeat' ? 'project' : addKind, repeatDays: addKind === 'repeat' ? addDays : null };
  resetSmart();
  act(() => api.addItem(item));
});

/* ---------- templates from the add box: "review QA-1423", a bare "QA-1423", or several at once ---------- */

async function useTemplate({ template, args, missing }) {
  if (missing) { toast(`Type something after "${template.trigger}", like a ticket number`); return; }
  $('addText').value = '';
  resetSmart();
  try {
    const ids = [].concat(await api.templates.use(template.id, args.length > 1 ? args : args[0]));
    await load();
    const titles = ids.map((id) => state.items.find((i) => i.id === id)?.title).filter(Boolean);
    const undo = () => Promise.all(ids.map((id) => api.deleteItem(id)));
    toast(ids.length > 1 ? `Added ${ids.length}: ${titles.join(', ')}` : `Added ${titles[0] || 'it'}`, undo);
  } catch (err) { toast(`Couldn't add: ${cleanErr(err)}`); }
}

/* ---------- quick logging from the add box: "ran 3 mi" right after the gym ---------- */

const refreshMetrics = () => api.lifeSnapshot().then((d) => { metricList = d.metrics || []; }).catch(() => {});
async function quickLog({ metric, value, create }) {
  $('addText').value = '';
  resetSmart();
  try {
    if (create) { metric = { ...create, id: await api.addMetric(create) }; await refreshMetrics(); }
    const id = await api.logEntry(metric.id, value, dayKey());
    const what = `${value}${metric.unit ? ` ${metric.unit}` : ''}`;
    toast(`Logged ${what} to ${metric.name}`, () => api.deleteEntry(id));
    await load();
  } catch (err) { toast(`Couldn't log: ${cleanErr(err)}`); }
}

/* Paste a list into the add box and every line is saved, the same as a brain dump. */
$('addText').addEventListener('paste', (e) => {
  const lines = (e.clipboardData?.getData('text') || '').split(/\r?\n/).map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  if (lines.length < 2) return;
  e.preventDefault();
  saveDump(lines);
});

function setKind(kind) {
  addKind = kind;
  document.querySelectorAll('#add .seg button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.kind === kind)));
  $('addDays').hidden = addKind !== 'repeat';
  $('addDays').innerHTML = daysHtml(addDays);
}
document.querySelectorAll('#add .seg button').forEach((b) => {
  b.onclick = () => { autoRepeat = false; setKind(b.dataset.kind); };
});

/* ---------- the smarter adder ----------
   As you type: a #tag or a guess picks the section, "every Mon" / "daily" / "weekdays"
   sets Repeats, "!" marks priority, and a list offers what's already there (jump to it)
   or one-offs you've done before (add again). Empty and focused: a few suggestions. */

const addText = $('addText');
let acList = [];
let acIndex = -1;
let sectionPicked = false; // you chose a section yourself: guesses stop overriding it
let autoRepeat = false;    // Repeats was switched on by the text, so it can switch back off

$('addSection').addEventListener('change', () => { sectionPicked = true; });

function resetSmart() {
  sectionPicked = false;
  $('addGo').textContent = 'Add';
  if (autoRepeat) { autoRepeat = false; setKind('project'); }
  closeAc();
  $('addHint').hidden = true;
}

function onAddInput() {
  const tpl = matchTemplate(addText.value, state.templates);
  if (tpl) {
    $('addGo').textContent = 'Add';
    $('addHint').hidden = false;
    $('addHint').textContent = tpl.missing
      ? `"${tpl.template.trigger}" is a template: add what it's for, like a ticket number`
      : tpl.titles.length > 1
        ? `Template: makes ${tpl.titles.length}: ${tpl.titles.join(', ')} · ${describeTemplate(tpl.template, state.sections)}`
        : `Template: makes "${tpl.title}" · ${describeTemplate(tpl.template, state.sections)}`;
    closeAc();
    $('addSuggest').hidden = true;
    return;
  }
  const log = parseLog(addText.value, metricList);
  $('addGo').textContent = log ? 'Log' : 'Add';
  if (log) {
    $('addHint').hidden = false;
    $('addHint').textContent = `Logs ${log.value}${log.metric.unit ? ` ${log.metric.unit}` : ''} to ${log.metric.name} for today${log.create ? ' (new, under Lifts)' : ''}`;
    closeAc();
    $('addSuggest').hidden = true;
    return;
  }
  const parsed = parseSmart(addText.value, state.sections);
  const tagged = parsed.sectionId != null;
  const guess = tagged ? parsed.sectionId : parsed.title.length >= 3 ? guessSection(parsed.title, state.items, state.sections) : null;
  if (guess && (tagged || !sectionPicked)) $('addSection').value = String(guess);
  if (parsed.repeatDays) { addDays = parsed.repeatDays; autoRepeat = true; setKind('repeat'); }
  else if (autoRepeat) { autoRepeat = false; setKind('project'); }

  const bits = [];
  const sec = state.sections.find((x) => x.id === guess);
  if (sec && (tagged || !sectionPicked)) bits.push(`→ ${sec.name}${tagged ? '' : ' (guessed)'}`);
  if (parsed.repeatDays) bits.push(repeatLabel({ repeatDays: parsed.repeatDays.join(',') }));
  if (parsed.priority) bits.push('priority');
  $('addHint').hidden = !bits.length || !parsed.title;
  $('addHint').textContent = bits.join(' · ');

  renderAc(completions(addText.value, state.items, state.sections));
  renderSuggest();
}

function renderAc(list) {
  acList = list;
  acIndex = list.length && list[0].type === 'section' ? 0 : -1;
  const el = $('addList');
  el.hidden = !list.length;
  addText.setAttribute('aria-expanded', String(!!list.length));
  el.innerHTML = list.map((c, i) => `<div class="ac-opt" role="option" id="ac-${i}" data-ac="${i}" aria-selected="${i === acIndex}">
    <span class="ac-kind ac-${c.type}">${c.type === 'section' ? '#' : c.type === 'open' ? '↗' : '↻'}</span>
    <span class="ac-label">${esc(c.label)}</span>${c.hint ? `<span class="ac-hint">${esc(c.hint)}</span>` : ''}</div>`).join('');
  markAc();
}
function markAc() {
  for (const o of $('addList').querySelectorAll('[data-ac]')) o.setAttribute('aria-selected', String(Number(o.dataset.ac) === acIndex));
  if (acIndex >= 0) addText.setAttribute('aria-activedescendant', `ac-${acIndex}`); else addText.removeAttribute('aria-activedescendant');
}
function closeAc() { renderAc([]); }

async function pickAc(c) {
  if (!c) return;
  if (c.type === 'section') { addText.value = c.value; addText.focus(); onAddInput(); return; }
  addText.value = '';
  resetSmart();
  renderSuggest();
  if (c.type === 'again') {
    const id = await api.addItem({ sectionId: c.item.sectionId, title: c.item.title, kind: 'task', priority: c.item.priority });
    await load();
    toast(`Added again: ${c.item.title}`, () => api.deleteItem(id));
    return;
  }
  // Already on the list: open it rather than adding a twin.
  openItem = c.item.id;
  render();
  const row = document.querySelector(`#sections .row[data-id="${c.item.id}"]`);
  if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.add('just-dropped'); }
  else toast(`${c.item.title} is already in your Inbox`);
}

addText.addEventListener('input', onAddInput);
addText.addEventListener('focus', () => { renderSuggest(); refreshMetrics(); });
addText.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== addText) { closeAc(); $('addSuggest').hidden = true; } }, 150));
addText.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && acList.length) { e.preventDefault(); closeAc(); return; }
  if (!acList.length) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); acIndex = (acIndex + 1) % acList.length; markAc(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); acIndex = acIndex <= 0 ? acList.length - 1 : acIndex - 1; markAc(); }
  else if ((e.key === 'Enter' || e.key === 'Tab') && acIndex >= 0) { e.preventDefault(); pickAc(acList[acIndex]); }
});
// mousedown, not click, so the input keeps focus
$('addList').addEventListener('mousedown', (e) => {
  const o = e.target.closest('[data-ac]');
  if (!o) return;
  e.preventDefault();
  pickAc(acList[Number(o.dataset.ac)]);
});

let suggestList = [];
function renderSuggest() {
  const el = $('addSuggest');
  const show = document.activeElement === addText && !addText.value.trim();
  suggestList = show ? suggestedTasks(state.items, state.sections) : [];
  el.hidden = !suggestList.length;
  el.innerHTML = suggestList.length
    ? `<span class="sg-label">Ideas</span>${suggestList.map((c, i) => `<button type="button" class="chip-btn sg sg-${c.type}" data-sg="${i}">${esc(c.label)}</button>`).join('')}`
    : '';
}
$('addSuggest').addEventListener('mousedown', async (e) => {
  const b = e.target.closest('[data-sg]');
  if (!b) return;
  e.preventDefault();
  const c = suggestList[Number(b.dataset.sg)];
  if (!c) return;
  if (c.type === 'quiet') { addText.value = c.value; addText.focus(); onAddInput(); return; }
  if (c.type === 'again') { pickAc(c); return; }
  if (c.type === 'step') {
    addText.blur();
    openItem = c.item.id;
    render();
    const input = document.querySelector(`#sections .row[data-id="${c.item.id}"] [data-f="nextStep"]`);
    if (input) { input.scrollIntoView({ block: 'center', behavior: 'smooth' }); input.focus(); }
  }
});
$('addDays').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]');
  if (!b) return;
  const d = Number(b.dataset.day);
  addDays = addDays.includes(d) ? addDays.filter((x) => x !== d) : [...addDays, d];
  b.setAttribute('aria-pressed', String(addDays.includes(d)));
});

$('sections').addEventListener('click', (e) => {
  const dayBtn = e.target.closest('.edit [data-day]');
  if (dayBtn) {
    const item = state.items.find((i) => i.id === Number(dayBtn.closest('.row').dataset.id));
    const d = Number(dayBtn.dataset.day);
    const cur = repeatDays(item);
    const next = cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d];
    if (!next.length) { toast('A repeating item needs at least one day'); return; }
    act(() => api.updateItem(item.id, { repeatDays: next }));
    return;
  }
  const sa = e.target.closest('[data-sa]');
  if (sa) {
    if (sa.dataset.sa === 'newSection') { newSection(); return; }
    const id = Number(sa.closest('[data-section]').dataset.section);
    if (sa.dataset.sa === 'rename') { renaming = renaming === id ? null : id; render(); }
    if (sa.dataset.sa === 'delete') act(() => api.deleteSection(id));
    if (sa.dataset.sa === 'autoOrder') {
      const before = placement(state.items.filter((i) => i.sectionId === id));
      act(() => api.clearOrder(id));
      toast('Back to stalest first', () => api.restorePlacement(before));
    }
    return;
  }
  const dr = e.target.closest('[data-d]');
  if (dr) {
    const it = state.items.find((i) => i.id === Number(dr.closest('[data-done-id]').dataset.doneId));
    if (it && dr.dataset.d === 'reopen') reopen(it);
    return;
  }
  const a = e.target.closest('[data-a]');
  const row = e.target.closest('.row');
  if (!a || !row) return;
  const item = state.items.find((i) => i.id === Number(row.dataset.id));
  if (!item) return;
  switch (a.dataset.a) {
    case 'touch': touch(item, a); break;
    case 'start': startItem(item, a); break;
    case 'open': openItem = openItem === item.id ? null : item.id; render(); break;
    case 'priority': act(() => api.updateItem(item.id, { priority: item.priority ? 0 : 1 })); break;
    case 'finish': finish(item); break;
    case 'stage': setStage(item, a.dataset.stage, a); break;
    case 'saveTemplate': templatesUi.saveFrom(item); break;
    case 'pickWork': api.pickWork().then((w) => { if (w) act(() => api.updateItem(item.id, { work: w })); }); break;
    case 'park': act(() => api.updateItem(item.id, { parked: !item.parked })); toast(item.parked ? `Unparked ${item.title}` : `Parked ${item.title}. It won't be suggested.`); break;
    case 'delete': deleteItem(item); break;
    case 'stopRepeat':
      act(() => api.updateItem(item.id, { repeatDays: null, kind: 'task' }));
      toast(`${item.title} no longer repeats`, () => api.updateItem(item.id, { repeatDays: repeatDays(item), kind: 'project' }));
      break;
  }
});

/** The square Start button: Ongoing, and open its link, file or folder. */
async function startItem(item, anchor) {
  let r;
  const counted = startInfo().today;
  try { r = await api.startItem(item.id); } catch (e) { toast(`Couldn't start: ${cleanErr(e)}`); return; }
  momentum.celebrate('touch', anchor);
  if (!focus) primed = item.id;
  await load();
  if (primed === item.id) {
    const hero = $('next');
    const box = hero.getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight) hero.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  const undo = async () => { if (primed === item.id) primed = null; await api.unstartItem(item.id, r); };
  const win = startWinLine(counted);
  if (win) momentum.celebrate('session', anchor);
  const lead = win ? `${win} ` : '';
  if (!item.work) {
    toast(`${lead}${item.title}: Ongoing`, undo, ['Add a link', () => { openItem = item.id; render(); const w = $(`work-${item.id}`); if (w) w.focus(); }]);
  } else {
    toast(r.opened ? (win ? `${win} Opening ${linkName(item.work)}` : `Started ${item.title}: opening ${linkName(item.work)}`) : `${lead}${item.title}: Ongoing. Couldn't find ${linkName(item.work)}`, undo);
  }
}

async function deleteItem(item) {
  const touches = await api.touchesFor(item.id);
  const steps = (state.steps || []).filter((s) => s.itemId === item.id);
  openItem = null;
  act(() => api.deleteItem(item.id));
  toast(`Deleted ${item.title}`, () => api.restoreItem(item, touches, steps));
}

// Remember which Done lists are open across re-renders. 'toggle' doesn't bubble, so capture it.
$('sections').addEventListener('toggle', (e) => {
  const more = e.target.closest?.('.edit-more');
  if (more) {
    const id = Number(more.closest('.row').dataset.id);
    if (more.open) openMore.add(id); else openMore.delete(id);
    return;
  }
  const d = e.target.closest?.('.section-done');
  if (!d) return;
  const id = Number(d.closest('[data-section]').dataset.section);
  if (d.open) openDone.add(id); else openDone.delete(id);
}, true);

$('sections').addEventListener('change', (e) => {
  const f = e.target.dataset.f;
  const row = e.target.closest('.row');
  if (!f || !row) return;
  if (f === 'music') { act(() => api.updateItem(Number(row.dataset.id), { music: e.target.checked })); return; }
  let v = e.target.value.trim();
  if (f === 'aimId') { act(() => api.updateItem(Number(row.dataset.id), { aimId: v ? Number(v) : null })); return; }
  if (f === 'nextStep' || f === 'cue' || f === 'cueTime' || f === 'work' || f === 'description' || f === 'due') { act(() => api.updateItem(Number(row.dataset.id), { [f]: v })); return; }
  if (!v) return;
  if (f === 'sectionId') v = Number(v);
  const id = Number(row.dataset.id);
  if (f === 'kind') {
    if (v === 'repeat') { act(() => api.updateItem(id, { repeatDays: [new Date().getDay()] })); return; }
    act(() => api.updateItem(id, { kind: v, repeatDays: null }));
    return;
  }
  act(() => api.updateItem(id, { [f]: v }));
});

$('sections').addEventListener('keydown', (e) => {
  const r = e.target.dataset.rename;
  if (!r) return;
  if (e.key === 'Enter') { const v = e.target.value; renaming = null; act(() => api.renameSection(Number(r), v)); }
  if (e.key === 'Escape') { renaming = null; render(); }
});
$('sections').addEventListener('focusout', (e) => {
  const r = e.target.dataset?.rename;
  if (r && renaming) { const v = e.target.value; renaming = null; act(() => api.renameSection(Number(r), v)); }
});

/* ---------- settings: one page, grouped by job (replaces the ⋯ menu) ---------- */

const PANES = ['general', 'evenings', 'data'];
// Look & badges and the AI helper live on General now; the old names jump to their part of it.
const SUB = { look: 'momentumPanel', ai: 'aiPanel', templates: 'templatesPanel' };
function showSettings(pane = 'general') {
  const sub = SUB[pane];
  if (!PANES.includes(pane)) pane = 'general';
  $('settings').hidden = false;
  for (const t of document.querySelectorAll('[data-st]')) t.setAttribute('aria-selected', String(t.dataset.st === pane));
  for (const p of document.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== pane;
  if (pane === 'general') { renderGeneral(); templatesUi.render(); momentum.renderPanel(); renderAi(sub === 'aiPanel'); }
  if (pane === 'evenings') rhythm.renderSettings();
  if (pane === 'data') api.sync?.status().then(renderSync).catch(() => {});
  if (sub) $(sub).scrollIntoView({ block: 'start' });
  else $('stPanes').scrollTop = 0;
}
const closeSettings = () => { $('settings').hidden = true; };
$('settingsBtn').onclick = () => showSettings('general');
$('navSettings').onclick = () => showSettings('general');
$('settingsClose').onclick = closeSettings;
$('settings').addEventListener('click', (e) => {
  if (e.target === $('settings')) { closeSettings(); return; }
  const t = e.target.closest('[data-st]');
  if (t) showSettings(t.dataset.st);
});

function renderGeneral() {
  $('stStrip').checked = settings.strip !== false;
  $('stEnergy').checked = !!settings.showEnergy;
  $('stGuess').checked = !!settings.showGuess;
  $('stPomo').checked = !!settings.pomodoro;
  $('stArt').checked = settings.artFocus !== false;
  document.querySelector('[aria-label="Focus length in minutes"]').classList.toggle('off', !!settings.pomodoro);
  for (const b of document.querySelectorAll('[data-st-len]')) b.setAttribute('aria-pressed', String(Number(b.dataset.stLen) === focusMinutes));
  for (const b of document.querySelectorAll('[data-st-remind]')) b.setAttribute('aria-pressed', String(Number(b.dataset.stRemind) === (settings.dueReminder ?? 30)));
}
document.querySelector('[aria-label="Due reminders"]').addEventListener('click', (e) => {
  const b = e.target.closest('[data-st-remind]');
  if (b) saveGeneral('dueReminder', Number(b.dataset.stRemind));
});
document.querySelector('[aria-label="Focus length in minutes"]').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-st-len]');
  if (!b) return;
  focusMinutes = Number(b.dataset.stLen);
  await saveGeneral('focusMinutes', focusMinutes);
});
async function saveGeneral(key, value) {
  try { settings = { ...settings, [key]: await api.setSetting(key, value) }; } catch (err) { toast(`Couldn't save: ${cleanErr(err)}`); }
  renderGeneral();
  render();
}
$('stStrip').onchange = (e) => saveGeneral('strip', e.target.checked);
$('stEnergy').onchange = (e) => saveGeneral('showEnergy', e.target.checked);
$('stGuess').onchange = (e) => saveGeneral('showGuess', e.target.checked);
$('stPomo').onchange = (e) => saveGeneral('pomodoro', e.target.checked);
$('stArt').onchange = (e) => saveGeneral('artFocus', e.target.checked);
$('stCapture').onclick = () => { closeSettings(); api.openCapture(); };
$('stImport').onclick = async () => {
  try {
    const res = await api.importCalendar();
    if (res) { toast(`Imported ${res.entries} entries and ${res.journal} journal weeks`); await load(); }
  } catch (err) { toast(`Import failed: ${err.message || err}`); }
};
$('stExport').onclick = async () => {
  const file = await api.exportJson();
  if (file) toast(`Saved backup to ${file}`);
};
/* sync between PCs (Settings > Data) */
const ago = (ts) => {
  if (!ts) return 'never';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};
let syncState = null;
function renderSync(st) {
  if (st) syncState = st;
  st = syncState;
  if (!st) return;
  const on = !!st.on;
  $('syncChoose').textContent = on ? 'Change folder…' : 'Choose sync folder…';
  $('syncNow').hidden = !on;
  $('syncStop').hidden = !on;
  const list = $('syncDevices');
  list.hidden = !on;
  list.replaceChildren();
  if (on) {
    const row = (name, note, old) => {
      const li = document.createElement('li');
      if (old) li.className = 'sync-old';
      const b = document.createElement('span'); b.textContent = name;
      const m = document.createElement('span'); m.className = 'muted'; m.textContent = note;
      li.append(b, m); list.append(li);
    };
    row(`${st.name} (this PC)`, `synced ${ago(st.lastAt)}`);
    for (const d of st.devices) row(d.name, d.newer ? `has a newer Nudge, update this PC · ${ago(d.updatedAt)}` : `last changed ${ago(d.updatedAt)}`, Date.now() - d.updatedAt > 7 * 86400000);
    $('syncText').textContent = `Syncing through ${st.dir}. Install Nudge on your other PCs and pick the same folder there.`;
  } else {
    $('syncText').textContent = "Keep Nudge the same on each of your PCs through a folder they all share, like OneDrive or Dropbox. It's free, works offline, and edits made on two PCs at once are merged, not overwritten.";
  }
  $('syncState').textContent = st.error || '';
  $('syncState').classList.toggle('err', !!st.error);
}
api.onSync?.(renderSync);
$('syncChoose').onclick = async () => {
  try {
    const st = await api.sync.choose();
    if (st) { renderSync(st); if (st.on) { toast('Syncing. Changes now reach your other PCs.'); await load(); } }
  } catch (err) { toast(`Couldn't start syncing: ${cleanErr(err)}`); }
};
$('syncNow').onclick = async () => { renderSync(await api.sync.now()); await load(); };
$('syncStop').onclick = async () => { renderSync(await api.sync.stop()); toast('Stopped syncing. Everything stays on this PC.'); };

$('updateBtn').onclick = async () => {
  const st = updateState;
  if (st && (st.status === 'ready' || st.status === 'available')) api.installUpdate();
  else renderUpdate(await api.checkForUpdate());
};

/* the nav's Weekly review, the add box's Brain dump, and + New section after the sections */
$('reviewBtn').onclick = () => rhythm.openReview();
async function newSection() {
  const id = await api.addSection(uniqueName('New section')).catch((err) => toast(err.message));
  if (id) { renaming = id; await load(); }
}

/* theme: Auto / Light / Dark (the preload already applied it before first paint) */
function renderThemePick(t) {
  for (const b of document.querySelectorAll('[aria-label=Theme] [data-theme-pick]')) b.setAttribute('aria-pressed', String(b.dataset.themePick === t));
  // The sidebar's toggle has no Auto: it shows whichever look is on now.
  const look = t === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
  for (const b of document.querySelectorAll('.nav-theme [data-theme-pick]')) b.setAttribute('aria-pressed', String(b.dataset.themePick === look));
}
renderThemePick(api.theme ? api.theme() : 'system');
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => renderThemePick(api.theme ? api.theme() : 'system'));
for (const group of document.querySelectorAll('[aria-label=Theme], .nav-theme')) {
  group.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-theme-pick]');
    if (b) renderThemePick(await api.setTheme(b.dataset.themePick));
  });
}

/* version + updates */
let updateState = null;
function renderUpdate(st) {
  if (!st) return;
  updateState = st;
  $('versionText').textContent = `Version ${st.version}`;
  const btn = $('updateBtn');
  const label = {
    off: 'Dev build',
    idle: 'Check for updates',
    checking: 'Checking…',
    latest: 'Up to date',
    downloading: `Downloading ${st.next}… ${st.percent || 0}%`,
    ready: `Restart for ${st.next}`,
    available: `Get ${st.next}`,
    error: 'Check failed, retry',
  }[st.status] || 'Check for updates';
  btn.textContent = label;
  btn.disabled = st.status === 'off' || st.status === 'checking' || st.status === 'downloading';
  btn.title = st.status === 'error' ? st.error || '' : '';
  const bar = st.status === 'ready' || st.status === 'available';
  $('updateBar').hidden = !bar;
  if (bar) {
    $('updateMsg').textContent = st.status === 'ready'
      ? `Version ${st.next} is downloaded.`
      : `Version ${st.next} is out. This copy can't update itself, so download it from the releases page.`;
    $('updateGo').textContent = st.status === 'ready' ? 'Restart to update' : 'Download';
  }
}
$('updateGo').onclick = () => api.installUpdate();
api.onUpdate(renderUpdate);
api.appInfo().then((info) => renderUpdate(info.update)).catch(() => {});
function uniqueName(base) {
  const names = new Set(state.sections.map((s) => s.name));
  let n = base, k = 2;
  while (names.has(n)) n = `${base} ${k++}`;
  return n;
}

$('pin').onclick = async () => {
  const on = $('pin').getAttribute('aria-pressed') !== 'true';
  const res = await api.setAlwaysOnTop(on);
  $('pin').setAttribute('aria-pressed', String(res));
};

// keyboard: Ctrl+N focuses quick add
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); $('addText').focus(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); openDump(); }
  if (e.key === 'Escape') { $('dump').hidden = true; closeSettings(); rhythm.closeAll(); }
});

/* ---------- brain dump: empty your head, sort it later ---------- */

function openDump() {
  $('dump').hidden = false;
  $('dumpText').value = '';
  $('dumpText').focus();
}
$('dumpCancel').onclick = () => { $('dump').hidden = true; };
$('dumpForm').onsubmit = (e) => {
  e.preventDefault();
  const lines = $('dumpText').value.split(/\r?\n/).map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  $('dump').hidden = true;
  if (lines.length) saveDump(lines);
};
async function saveDump(lines) {
  try {
    const saved = await api.dump(lines);
    const inbox = saved.filter((x) => x.section === 'Inbox').length;
    await load();
    toast(`Saved ${saved.length} thought${saved.length === 1 ? '' : 's'}${inbox ? `, ${inbox} in the Inbox to sort` : ''}.`);
  } catch (err) { toast(`Couldn't save: ${cleanErr(err)}`); }
}
api.captureKey?.().then((k) => { if (k) $('stCaptureKey').textContent = k; });
$('dumpText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('dumpForm').requestSubmit(); } });

/* ---------- AI helper setup ---------- */

async function renderAi(focusKey = true) {
  const st = await api.ai.status();
  aiReady = st.hasKey;
  $('aiState').textContent = st.hasKey ? 'A key is saved. "Break it down for me" shows on projects in Up next.' : 'No key saved yet.';
  $('aiClear').hidden = !st.hasKey;
  $('aiKey').value = '';
  if (focusKey) $('aiKey').focus();
}
$('aiClear').onclick = async () => { await api.ai.clearKey(); aiReady = false; closeSettings(); toast('AI key removed'); render(); };
$('aiForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api.ai.setKey($('aiKey').value);
    aiReady = true;
    closeSettings();
    toast('AI helper is on. Try "Break it down for me" on Up next.');
    render();
  } catch (err) { $('aiState').textContent = cleanErr(err); }
};

api.onRefresh(load);
const startup = [api.ai.status().then((st) => { aiReady = st.hasKey; render(); }).catch(() => {})];
api.onTimer((t) => { if (focus && !t) askStep = focus.itemId; focus = t; if (t) render(); else load(); }); // stopped anywhere: ask for the next step
startup.push(api.timer.get().then((t) => { focus = t; render(); }));
setInterval(load, 30 * 60 * 1000);
// Evening cards and the review prompt come and go with the clock: check once a minute.
let clockKey = '';
setInterval(() => { const k = rhythm.clockKey(!!focus); if (k !== clockKey) { clockKey = k; load(); } }, 60 * 1000);
startup.push(api.settings().then((s) => {
  settings = s || {};
  momentum.applyLook();
  $('pin').setAttribute('aria-pressed', String(!!s.alwaysOnTop));
  if (FOCUS_LENGTHS.includes(s.focusMinutes)) { focusMinutes = s.focusMinutes; render(); }
}));
startup.push(load(), refreshMetrics());
const templatesUi = createTemplatesUi({
  api, $, esc, toast, load, cleanErr,
  getState: () => state,
  showSettings: (pane) => showSettings(pane),
});
const onboarding = createOnboarding({
  api, $, esc, toast, load,
  getState: () => state,
  getSettings: () => settings,
  setSettings: (patch) => { settings = { ...settings, ...patch }; },
});
$('stSetup').onclick = () => { closeSettings(); onboarding.open(); };
// Marks the first complete render (data, timer, AI and settings all loaded). The e2e tests wait on it.
Promise.allSettled(startup).then(async () => {
  // A fresh install gets the setup; an install that already has projects just skips it for good.
  if (!settings.onboarded) {
    if (onboarding.needsSetup()) onboarding.open();
    else api.setSetting('onboarded', true).then(() => { settings = { ...settings, onboarded: true }; }).catch(() => {});
  }
  document.body.dataset.ready = 'true';
});
