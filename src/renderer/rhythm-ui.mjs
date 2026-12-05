// Phase 2 "Rhythm" in the window: the evening launch, the wind-down, the weekly review prompt and
// panel, and Evenings & rewards (times, nudges, the reward menu). The logic lives in rhythm.mjs;
// app.mjs owns the shared state and calls into this module from render().
import {
  rhythmSettings, eveningDay, eveningCard, launchPick, lastFelt, windDownItem, journalAppend, mondayOf,
  reviewWeek, reviewDue, lookBack, parkCandidates, FOCUS_MAX, REWARD_SIZES, EARN, earnRule, nudgeStats, nudgeSummary,
} from './rhythm.mjs';
import { suggest, daysSince } from './scoring.mjs';
import { doneToday } from './pulse.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (id) => document.getElementById(id);
const ENERGY = [['low', 'Low'], ['ok', 'OK'], ['high', 'Charged']];

/**
 * deps: api, getState, getSettings, setSetting(key, value), act(fn), load(), render(), toast(msg, undo),
 *       notInbox(items), sessionLength(), startFocus(item, minutes), aiReady(), askAi(item, section),
 *       aiHtml(item), clearAi(item), saveStep(item, text)
 */
export function createRhythm(deps) {
  const { api, act, toast } = deps;
  const state = () => deps.getState();
  const settings = () => rhythmSettings(deps.getSettings());
  const moments = () => state().rhythm?.moments || [];
  const rewards = () => state().rhythm?.rewards || [];

  /** Which evening card is up: 'launch', 'winddown' or null. */
  function currentCard(focusing) {
    return eveningCard({ now: Date.now(), settings: deps.getSettings(), moments: moments(), focusing });
  }

  /* ---------- evening launch ---------- */

  function renderLaunch(focusing) {
    const el = $('launch');
    const show = currentCard(focusing) === 'launch';
    el.hidden = !show;
    if (!show) return false;
    const { sections, items, sessions, energy } = state();
    const pick = launchPick(suggest(deps.notInbox(items), sections, Date.now(), deps.suggestOpts()), sections);
    const item = pick && pick.item;
    const sec = item && sections.find((s) => s.id === item.sectionId);
    const felt = item ? lastFelt(item, sessions, items) : null;
    const small = rewards().find((r) => r.size === 'small');
    const big = rewards().find((r) => r.size === 'big');
    const mins = deps.sessionLength();
    const music = sec && /music|song|mix/i.test(sec.name);
    el.innerHTML = `
      <div class="ev-head"><span class="ev-kicker">Project time</span><button type="button" class="link" data-ev="dismiss">Not tonight</button></div>
      ${deps.getSettings().showEnergy ? `<h2 class="ev-title">How's the tank?</h2>
      <div class="seg seg-sm ev-energy" role="radiogroup" aria-label="Energy tonight">${ENERGY.map(([v, l]) => `<button type="button" data-ev-energy="${v}" aria-pressed="${energy === v}">${l}</button>`).join('')}</div>` : ''}
      ${item ? `<div class="ev-pick">
        <span class="chip">${esc(sec ? sec.name : '')}</span>
        <p class="ev-item">${esc(item.title)}</p>
        ${item.nextStep
          ? `<p class="ev-step"><span>Start with</span> ${esc(item.nextStep)}</p>`
          : `<form class="step-inline ev-step-form"><input maxlength="140" aria-label="First two-minute move" placeholder="${music ? "e.g. Open the session. That's it." : 'A first move you could start in two minutes'}"><button class="btn-sm primary">Save</button></form>
             ${music ? '<button type="button" class="chip-btn" data-ev="music">Open the session. That&#39;s it.</button>' : ''}`}
        ${felt ? `<p class="ev-felt">Last time you wrote: <q>${esc(felt)}</q></p>` : ''}
        ${deps.aiHtml(item)}
      </div>` : '<p class="ev-item">Nothing personal on the list yet. Add a project below and it shows up here at project time.</p>'}
      ${small || big ? `<p class="ev-rewards">${small ? `${EARN.small} minutes earns <b>${esc(small.label)}</b>.` : ''} ${big ? `An hour tonight earns <b>${esc(big.label)}</b>.` : ''}</p>` : ''}
      ${item ? `<div class="ev-actions">
        <button type="button" class="primary" data-ev="start">Start ${mins} min</button>
        ${deps.aiReady() ? '<button type="button" class="secondary" data-ev="ai">Break it down</button>' : ''}
        <button type="button" class="ghost" data-ev="other">Something else</button>
      </div>` : ''}`;
    const day = eveningDay();
    const done = (msg) => act(() => api.markMoment('launch', day)).then(() => msg && toast(msg, () => api.unmarkMoment('launch', day)));
    el.querySelector('[data-ev=dismiss]').onclick = () => done('No project time tonight. That is allowed.');
    el.querySelectorAll('[data-ev-energy]').forEach((b) => {
      b.onclick = () => act(() => api.setEnergy(b.dataset.evEnergy === energy ? null : b.dataset.evEnergy));
    });
    if (!item) return true;
    el.querySelector('.ev-step-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = e.target.querySelector('input').value.trim();
      if (t) deps.saveStep(item, t);
    });
    el.querySelector('[data-ev=music]')?.addEventListener('click', () => deps.saveStep(item, "Open the session. That's it."));
    el.querySelector('[data-ev=start]').onclick = async () => {
      await api.markMoment('launch', day);
      deps.startFocus(item, mins);
    };
    el.querySelector('[data-ev=ai]')?.addEventListener('click', () => deps.askAi(item, sec));
    el.querySelectorAll('[data-use-step]').forEach((b) => { b.onclick = () => { deps.clearAi(item); deps.saveStep(item, b.dataset.useStep); }; });
    el.querySelector('[data-a=aiClose]')?.addEventListener('click', () => { deps.clearAi(item); deps.render(); });
    el.querySelector('[data-ev=other]').onclick = async () => {
      const skipId = await api.skip(item.id);
      await deps.load();
      toast(`Passed on ${item.title} for tonight`, () => api.unskip(skipId));
    };
    return true;
  }

  /* ---------- evening wind-down ---------- */

  function renderWindDown(focusing) {
    const el = $('winddown');
    const show = currentCard(focusing) === 'winddown';
    el.hidden = !show;
    if (!show) return false;
    const { sections, items, energy } = state();
    const listed = deps.notInbox(items);
    const moved = doneToday(listed);
    const pick = launchPick(suggest(listed, sections, Date.now(), deps.suggestOpts()), sections);
    const next = windDownItem(listed, moved, pick);
    el.innerHTML = `
      <div class="ev-head"><span class="ev-kicker">Wind down</span><button type="button" class="link" data-wd="dismiss">Skip tonight</button></div>
      <h2 class="ev-title">${moved.length ? `${moved.length} thing${moved.length === 1 ? '' : 's'} moved today` : "A quiet day. That's fine."}</h2>
      ${moved.length ? `<div class="done-list">${moved.map((i) => `<span class="done-chip">${esc(i.title)}</span>`).join('')}</div>` : ''}
      <form class="wd-form" autocomplete="off">
        <label for="wdJournal">One line for the journal (optional)</label>
        <input id="wdJournal" maxlength="200" placeholder="What happened today?">
        ${next ? `<label for="wdStep">Tomorrow's first step for <b>${esc(next.title)}</b></label>
        <input id="wdStep" maxlength="140" placeholder="Something you could start in two minutes">` : ''}
        <div class="ev-actions"><button class="primary">Save and wind down</button></div>
      </form>`;
    if (next) el.querySelector('#wdStep').value = next.nextStep || '';
    const day = eveningDay();
    el.querySelector('[data-wd=dismiss]').onclick = () => act(() => api.markMoment('winddown', day));
    el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const line = el.querySelector('#wdJournal').value.trim();
      const step = next ? el.querySelector('#wdStep').value.trim() : '';
      await act(async () => {
        if (line) {
          const week = mondayOf(new Date(`${day}T12:00:00`).getTime());
          const life = await api.lifeSnapshot();
          const cur = (life.journal || []).find((j) => j.week === week);
          await api.setJournal(week, { events: journalAppend(cur && cur.events, line) });
        }
        if (next && step && step !== (next.nextStep || '')) await api.updateItem(next.id, { nextStep: step });
        await api.markMoment('winddown', day);
      });
      toast(step ? "Good night. Tomorrow's start is ready." : 'Good night.');
    };
    return true;
  }

  /* ---------- weekly review ---------- */

  function renderReviewPrompt() {
    const el = $('reviewPrompt');
    const show = reviewDue({ now: Date.now(), settings: deps.getSettings(), moments: moments() });
    el.hidden = !show;
    if (!show) return;
    el.innerHTML = `<span>${new Date().getDay() === 1 ? "It's Monday: a fresh start." : 'New week tomorrow.'} Five minutes to set it up?</span>
      <button type="button" class="primary btn-sm" data-rv="open">Weekly review</button>
      <button type="button" class="ghost btn-sm" data-rv="skip">Not this week</button>`;
    el.querySelector('[data-rv=open]').onclick = openReview;
    el.querySelector('[data-rv=skip]').onclick = () => {
      const week = reviewWeek();
      act(() => api.markMoment('review', week));
      toast('Skipped this week. Next week is a fresh start too.', () => api.unmarkMoment('review', week));
    };
  }

  let picks = new Set();      // focus projects chosen in the open review
  let drafts = {};            // item id -> { nextStep, cueTime } typed in the review

  function openReview() {
    const week = reviewWeek();
    const live = projects();
    picks = new Set(live.filter((i) => i.focusWeek === week).map((i) => i.id));
    drafts = {};
    if (deps.onReviewOpen) deps.onReviewOpen();
    $('review').hidden = false;
    renderReview();
  }

  /** Projects you could focus on: ongoing, live, not routines, not parked, not in the Inbox. */
  const projects = () => deps.notInbox(state().items).filter((i) => !i.doneAt && !i.repeatDays && i.kind !== 'task' && !i.parked);

  function renderReview() {
    if ($('review').hidden) return;
    const { sections, items, sessions } = state();
    const listed = deps.notInbox(items);
    const back = lookBack({ items: listed, sections, sessions, now: Date.now() });
    const inboxId = sections.find((s) => s.name === 'Inbox')?.id;
    const inbox = inboxId ? items.filter((i) => i.sectionId === inboxId && !i.doneAt).length : 0;
    const park = parkCandidates(listed);
    const parked = listed.filter((i) => i.parked && !i.doneAt);
    const stats = nudgeStats(state().rhythm?.nudges || []);
    const live = projects();
    const week = reviewWeek();
    const weekLabel = new Date(`${week}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    $('reviewBody').innerHTML = `
      <section class="rv-step" data-testid="review-look-back">
        <h3><span>1</span>Look back</h3>
        <p>In the last 7 days, <b>${back.moved}</b> thing${back.moved === 1 ? '' : 's'} moved and you ran <b>${back.sessions}</b> focus session${back.sessions === 1 ? '' : 's'}${back.minutes ? ` (${back.minutes} min)` : ''}.</p>
        ${back.quiet.length ? `<p>Went quiet: ${back.quiet.map(esc).join(', ')}. No judgement, just worth knowing.</p>` : '<p>Every section moved. Nice.</p>'}
        ${stats.gentle.sent || stats.firm.sent ? `<p class="rv-note">Nudges: ${esc(nudgeSummary(stats))}</p>` : ''}
      </section>
      <section class="rv-step" data-testid="review-clear">
        <h3><span>2</span>Clear</h3>
        <p>${inbox ? `<b>${inbox}</b> in the Inbox. <button type="button" class="link" data-rv="inbox">Sort it now</button>` : 'The Inbox is empty.'}</p>
        ${park.length || parked.length ? `<p>Quiet for three weeks or more. Park what you're not doing, so it stops nagging. You can unpark any time.</p>
        <div class="rv-list">${[...park, ...parked].map((i) => `<div class="rv-row" data-testid="park-row" data-id="${i.id}">
          <span>${esc(i.title)}<small>${i.parked ? 'parked' : `quiet ${daysSince(i.lastTouched ?? i.createdAt)} days`}</small></span>
          <button type="button" class="chip-btn" data-park="${i.id}" aria-pressed="${!!i.parked}">${i.parked ? 'Unpark' : 'Park'}</button></div>`).join('')}</div>` : '<p>Nothing has gone stale.</p>'}
      </section>
      <section class="rv-step" data-testid="review-look-ahead">
        <h3><span>3</span>Look ahead</h3>
        <p>Pick up to ${FOCUS_MAX} focus projects for the week of ${esc(weekLabel)}. They get a boost in Up next.</p>
        ${deps.reviewExtra ? deps.reviewExtra() : ''}
        <div class="rv-picks">${live.map((i) => `<button type="button" class="chip-btn" data-testid="focus-pick" data-pick="${i.id}" aria-pressed="${picks.has(i.id)}">${esc(i.title)}</button>`).join('') || '<span class="tile-sub">Add a project first.</span>'}</div>
        ${[...picks].map((id) => live.find((i) => i.id === id)).filter(Boolean).map((i) => {
          const d = drafts[i.id] || {};
          return `<div class="rv-focus" data-testid="focus-row" data-id="${i.id}">
            <b>${esc(i.title)}</b>
            <input data-rf="nextStep" maxlength="140" aria-label="First step for ${esc(i.title)}" placeholder="First two-minute step" value="${esc(d.nextStep ?? i.nextStep ?? '')}">
            <input type="time" data-rf="cueTime" aria-label="When for ${esc(i.title)}" title="Optional: a time for a gentle reminder" value="${esc(d.cueTime ?? i.cueTime ?? '')}">
          </div>`;
        }).join('')}
      </section>
      <p class="rv-fresh">Whatever last week looked like, this one starts clean.</p>`;
  }

  $('reviewBody').addEventListener('click', (e) => {
    const p = e.target.closest('[data-pick]');
    if (p) {
      const id = Number(p.dataset.pick);
      if (picks.has(id)) picks.delete(id);
      else if (picks.size >= FOCUS_MAX) { toast(`Up to ${FOCUS_MAX} focus projects. Fewer is easier.`); return; }
      else picks.add(id);
      renderReview();
      return;
    }
    const k = e.target.closest('[data-park]');
    if (k) {
      const item = state().items.find((i) => i.id === Number(k.dataset.park));
      if (item) act(() => api.updateItem(item.id, { parked: !item.parked })).then(renderReview);
      return;
    }
    if (e.target.closest('[data-rv=inbox]')) {
      $('review').hidden = true;
      $('inbox').scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  });
  $('reviewBody').addEventListener('input', (e) => {
    const f = e.target.dataset.rf;
    const row = e.target.closest('[data-testid=focus-row]');
    if (!f || !row) return;
    const id = Number(row.dataset.id);
    drafts[id] = { ...(drafts[id] || {}), [f]: e.target.value };
  });
  $('reviewCancel').onclick = () => { $('review').hidden = true; };
  $('reviewForm').onsubmit = async (e) => {
    e.preventDefault();
    const week = reviewWeek();
    const live = deps.notInbox(state().items).filter((i) => !i.doneAt);
    $('review').hidden = true;
    await act(async () => {
      for (const i of live) {
        const pick = picks.has(i.id);
        const fields = {};
        if (pick && i.focusWeek !== week) fields.focusWeek = week;
        if (!pick && i.focusWeek === week) fields.focusWeek = null;
        const d = pick ? drafts[i.id] : null;
        if (d && d.nextStep != null && d.nextStep.trim() !== (i.nextStep || '')) fields.nextStep = d.nextStep;
        if (d && d.cueTime != null && d.cueTime !== (i.cueTime || '')) fields.cueTime = d.cueTime;
        if (Object.keys(fields).length) await api.updateItem(i.id, fields);
      }
      await api.markMoment('review', week);
    });
    deps.goToday?.();
    toast(picks.size ? `Fresh week. ${picks.size} focus project${picks.size === 1 ? '' : 's'} set.` : 'Fresh week. Done.');
  };

  /* ---------- Evenings & rewards ---------- */

  function openSettings() { deps.showSettings('evenings'); }

  function renderSettings() {
    if ($('rhythmPanel').hidden) return;
    const s = settings();
    const stats = nudgeStats(state().rhythm?.nudges || []);
    const nudge = [['off', 'Off'], ['gentle', 'Gentle'], ['firm', 'Firm'], ['auto', 'Compare both']];
    $('rhythmBody').innerHTML = `
      <div class="rs-grid">
        <label for="rsLaunchOn">Project time</label>
        <span class="rs-inline"><input id="rsLaunchOn" type="checkbox"${s.launch ? ' checked' : ''}><input id="rsProject" type="time" value="${esc(s.projectTime)}" aria-label="Project time starts"${s.launch ? '' : ' disabled'}></span>
        <label for="rsWindOn">Wind-down</label>
        <span class="rs-inline"><input id="rsWindOn" type="checkbox"${s.windDown ? ' checked' : ''}><input id="rsWind" type="time" value="${esc(s.windDownTime)}" aria-label="Wind-down time"${s.windDown ? '' : ' disabled'}></span>
        <label for="rsBarOn">Time bar</label>
        <span class="rs-inline"><input id="rsBarOn" type="checkbox"${deps.getSettings().timeBar !== false ? ' checked' : ''}${s.windDown ? '' : ' disabled'}><span class="rs-hint">Shows how much of project time is left</span></span>
        <label for="rsReview">Weekly review</label>
        <select id="rsReview"><option value="0"${s.reviewDay === 0 ? ' selected' : ''}>Sunday evening</option><option value="1"${s.reviewDay === 1 ? ' selected' : ''}>Monday</option></select>
      </div>
      <div class="rs-row">
        <span class="rs-label">Nudges</span>
        <div class="seg seg-sm" role="radiogroup" aria-label="Nudge style">${nudge.map(([v, l]) => `<button type="button" data-nudge="${v}" aria-pressed="${s.nudgeStyle === v}">${l}</button>`).join('')}</div>
      </div>
      <p class="panel-sub">Quiet notifications at project time, wind-down and your if-then cues. Never during a focus session. "Compare both" alternates gentle and firm by day, and the weekly review shows which one gets you started more. ${esc(nudgeSummary(stats))}</p>
      <h3 class="rs-h">Reward menu</h3>
      <p class="panel-sub">Small: ${earnRule('small')}. Medium: ${earnRule('medium')}. Big: ${earnRule('big')}.</p>
      <div class="rs-rewards">${rewards().map((r) => `<div class="rs-reward" data-testid="reward-row" data-id="${r.id}">
        <input data-rw="label" value="${esc(r.label)}" maxlength="60" aria-label="Reward">
        <select data-rw="size" aria-label="Size">${REWARD_SIZES.map(([v, l]) => `<option value="${v}"${r.size === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <button type="button" class="icon-btn" data-rw="remove" aria-label="Remove ${esc(r.label)}">×</button></div>`).join('')}</div>
      <form class="rs-add" id="rewardAdd" autocomplete="off">
        <input id="rewardLabel" maxlength="60" placeholder="Add a reward, e.g. an episode of something" aria-label="New reward">
        <select id="rewardSize" aria-label="New reward size">${REWARD_SIZES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <button class="btn-sm primary">Add</button>
      </form>`;
  }

  const saveSetting = async (key, value) => {
    try { await deps.setSetting(key, value); deps.render(); } catch (err) { toast(`Couldn't save: ${err.message || err}`); }
    renderSettings();
  };
  $('rhythmBody').addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'rsProject' && t.value) saveSetting('projectTime', t.value);
    if (t.id === 'rsWind' && t.value) saveSetting('windDownTime', t.value);
    if (t.id === 'rsWindOn') saveSetting('windDown', t.checked);
    if (t.id === 'rsBarOn') saveSetting('timeBar', t.checked);
    if (t.id === 'rsLaunchOn') saveSetting('launch', t.checked);
    if (t.id === 'rsReview') saveSetting('reviewDay', Number(t.value));
    const rw = t.dataset.rw;
    const row = t.closest('[data-testid=reward-row]');
    if (rw && row) act(() => api.rewards.update(Number(row.dataset.id), { [rw]: t.value })).then(renderSettings);
  });
  $('rhythmBody').addEventListener('click', (e) => {
    const n = e.target.closest('[data-nudge]');
    if (n) { saveSetting('nudgeStyle', n.dataset.nudge); return; }
    const rm = e.target.closest('[data-rw=remove]');
    if (rm) {
      const row = rm.closest('[data-testid=reward-row]');
      const r = rewards().find((x) => x.id === Number(row.dataset.id));
      act(() => api.rewards.remove(r.id)).then(renderSettings);
      toast(`Removed ${r.label}`, () => api.rewards.add(r.label, r.size));
    }
  });
  $('rhythmBody').addEventListener('submit', (e) => {
    if (e.target.id !== 'rewardAdd') return;
    e.preventDefault();
    const label = $('rewardLabel').value.trim();
    if (!label) return;
    act(() => api.rewards.add(label, $('rewardSize').value)).then(renderSettings);
  });

  /* ---------- rewards you've earned ---------- */

  /** Earned rewards still to enjoy, plus today's, for the Done today card. */
  function earnedList() {
    const today = new Date().toDateString();
    return (state().rhythm?.earned || []).filter((e) => !e.enjoyedAt || new Date(e.earnedAt).toDateString() === today);
  }

  function earnedHtml() {
    const list = earnedList();
    if (!list.length) return '';
    return `<div class="earned-list"><span class="earned-label">Earned</span>${list.map((e) => `<button type="button" class="reward-chip" data-testid="earned-reward" data-id="${e.id}" data-size="${e.size}" aria-pressed="${!!e.enjoyedAt}" title="${e.enjoyedAt ? 'Enjoyed. Click to undo.' : 'Click once you have enjoyed it'}">${esc(e.label)}</button>`).join('')}</div>`;
  }

  /** On the card after a session: what that session earned. */
  function earnedForSession(sessionId) {
    return (state().rhythm?.earned || []).filter((e) => e.sessionId === sessionId);
  }

  return {
    render(focusing) {
      const launch = renderLaunch(focusing);
      const wind = renderWindDown(focusing);
      renderReviewPrompt();
      // The review and settings panels redraw only on their own changes, so a background refresh
      // never wipes what you're typing.
      return launch || wind;
    },
    /** A key that changes when an evening card or the review prompt should appear or go. */
    clockKey: (focusing) => `${currentCard(focusing)}|${reviewDue({ now: Date.now(), settings: deps.getSettings(), moments: moments() })}|${eveningDay()}`,
    openReview,
    openSettings,
    renderSettings,
    /** The AI weekly review's picks: [{ id, step }] become the focus projects, with their first steps. */
    applyPicks(list) {
      const live = new Set(projects().map((i) => i.id));
      const ok = list.filter((p) => live.has(p.id)).slice(0, FOCUS_MAX);
      picks = new Set(ok.map((p) => p.id));
      for (const p of ok) if (p.step) drafts[p.id] = { ...(drafts[p.id] || {}), nextStep: p.step };
      renderReview();
    },
    renderReview: () => renderReview(),
    reviewCandidates: () => projects(),
    earnedHtml,
    earnedForSession,
    closeAll() { $('review').hidden = true; },
  };
}
