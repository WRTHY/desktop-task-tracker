// The slim always-on-top strip: just the one next pick (or the running 10-minute timer).
import { suggest, daysSince, freshness, checklist } from './scoring.mjs';
import { suggestOptions } from './momentum.mjs';
import { eveningBar, drawBar } from './timebar.mjs';

const api = window.tracker;
const $ = (id) => document.getElementById(id);
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M7 7h10v10H7z"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  skip: '<svg viewBox="0 0 24 24"><path d="M6 6l7 6-7 6M14 6v12"/></svg>',
};

let state = { sections: [], items: [] };
let settings = {};
let focus = null;
let pick = null;

const mmss = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

async function load() {
  [state, settings] = await Promise.all([api.snapshot(), api.settings().catch(() => ({}))]);
  render();
}

/** A hairline along the strip's bottom edge during project time, even while focusing: it never asks for anything. */
function renderTimeBar() {
  const el = $('timebar');
  const bar = eveningBar({ settings, sessions: state.sessions || [] });
  el.hidden = !bar;
  if (!bar) return;
  el.title = bar.label;
  el.setAttribute('aria-valuemax', String(Math.round((bar.end - bar.start) / 60000)));
  el.setAttribute('aria-valuenow', String(bar.leftMin));
  el.setAttribute('aria-valuetext', bar.label);
  drawBar(el, bar);
}
setInterval(renderTimeBar, 30 * 1000);

function render() {
  renderTimeBar();
  const strip = $('strip');
  const inbox = state.sections.find((s) => s.name === 'Inbox')?.id;
  const items = inbox ? state.items.filter((i) => i.sectionId !== inbox) : state.items;
  const openRoutines = checklist(items).filter((r) => !r.status.done).length;
  strip.classList.toggle('focus', !!focus);

  if (focus) {
    $('label').textContent = focus.kind === 'break' ? (focus.finished ? "Break's over" : 'Break') : focus.finished ? 'Done, that counts' : 'Focusing';
    $('title').textContent = focus.title;
    $('what').title = 'Open Nudge';
    $('clock').hidden = false;
    $('badge').hidden = true;
    $('acts').innerHTML = focus.finished
      ? `<button data-a="extend" title="Keep going, +10 min" aria-label="Keep going for 10 more minutes">${ICON.plus}</button><button data-a="stop" title="Stop here" aria-label="Stop">${ICON.check}</button>`
      : `<button data-a="extend" title="+10 min" aria-label="Add 10 minutes">${ICON.plus}</button><button data-a="stop" title="Stop (still counts)" aria-label="Stop">${ICON.stop}</button>`;
    tick();
    return;
  }

  $('clock').hidden = true;
  [pick] = suggest(items, state.sections, Date.now(), suggestOptions(state, settings));
  if (!pick) {
    strip.dataset.f = 'fresh';
    $('label').textContent = '';
    $('title').textContent = openRoutines ? 'Routines waiting' : 'All caught up today';
    $('what').title = 'Open Nudge';
    $('acts').innerHTML = `<button data-a="hide" title="Hide strip (turn it back on from the tray)" aria-label="Hide strip">${ICON.close}</button>`;
  } else {
    const it = pick.item;
    const d = daysSince(it.lastTouched);
    strip.dataset.f = freshness(it);
    $('label').textContent = it.nextStep ? 'Start with' : 'Next';
    $('title').textContent = it.nextStep ? `${it.nextStep} · ${it.title}` : it.title;
    $('what').title = `${it.title}\n${pick.reason}\nClick to open Nudge`;
    $('acts').innerHTML = `<button class="go" data-a="start" title="Start a focus session" aria-label="Start a focus session on ${it.title.replace(/"/g, '')}">${ICON.play}</button>`
      + `<button data-a="touch" title="${it.kind === 'task' ? 'Done' : 'Did it today'}" aria-label="Did it today">${ICON.check}</button>`
      + `<button data-a="pass" title="Not now: show the next one (back in a few hours)" aria-label="Not now">${ICON.skip}</button>`
      + `<button data-a="hide" title="Hide strip (turn it back on from the tray)" aria-label="Hide strip">${ICON.close}</button>`;
    void d;
  }
  const badge = $('badge');
  badge.hidden = !openRoutines;
  badge.className = 'badge warn';
  badge.textContent = openRoutines ? `${openRoutines} routine${openRoutines > 1 ? 's' : ''}` : '';
  badge.title = 'Routines due. Open the app to tick them off.';
}

function tick() {
  if (!focus) return;
  $('clock').textContent = focus.finished ? '✓' : mmss(Math.max(0, focus.endsAt - Date.now()));
}
setInterval(tick, 1000);

$('acts').addEventListener('click', async (e) => {
  const a = e.target.closest('[data-a]')?.dataset.a;
  if (!a) return;
  const strip = $('strip');
  strip.classList.remove('ping'); void strip.offsetWidth; strip.classList.add('ping');
  if (a === 'start' && pick) { focus = await api.timer.start(pick.item.id, pick.item.title); render(); }
  if (a === 'touch' && pick) { await api.touch(pick.item.id); load(); }
  // Same as Not now on Up next: a pass for a few hours, and the next pick slides in. The main window refreshes too.
  if (a === 'pass' && pick) { await api.skip(pick.item.id); load(); }
  if (a === 'extend') api.timer.extend(10);
  if (a === 'stop') { await api.timer.stop(); api.openMain(); }
  if (a === 'hide') api.hideStrip();
});
$('what').addEventListener('click', () => api.openMain());
$('badge').addEventListener('click', () => api.openMain());

api.onRefresh(load);
api.onTimer((t) => { focus = t; render(); });
api.timer.get().then((t) => { focus = t; load(); });
setInterval(load, 5 * 60 * 1000); // days roll over, items go stale
