// Goals: north stars that cards break down ("Release a 4-song EP" -> Song 1, Song 2, Cover art),
// and a brainstorm for ideas that aren't goals yet. One page, next to Today and Progress.
// A goal can also track a number with a pace ("Run 300 miles", "1000 lb club"): the old Targets
// from Progress live here now, so there is one goal system. A goal is cards, a number, or both.

import { dueLabel } from './task.mjs';
import { goalStatus, STATE_LABEL } from './horizon.mjs';
import { dayKey } from './scoring.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** How far a goal has come: its cards, finished ones counted. Pure, for tests. */
export function aimProgress(aim, items) {
  const cards = items.filter((i) => i.aimId === aim.id);
  const done = cards.filter((i) => i.doneAt).length;
  return { cards, done, total: cards.length, pct: cards.length ? Math.round((done / cards.length) * 100) : 0 };
}

/** The section a new card for this goal goes into: where most of its cards are, else Music, else the first. */
export function aimSection(aim, items, sections) {
  const open = sections.filter((s) => s.name !== 'Inbox');
  const count = {};
  for (const i of items) if (i.aimId === aim.id) count[i.sectionId] = (count[i.sectionId] || 0) + 1;
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return (best && open.find((s) => s.id === Number(best[0]))) || open.find((s) => s.name === 'Music') || open[0] || null;
}

const shortDate = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const NUMBER_KINDS = [['metric', 'A measurement'], ['group', 'A group (e.g. 1000 lb club)']];

/** The numbers (old Targets) a goal tracks. Pure, for tests. */
export const aimNumbers = (aim, numbers = []) => numbers.filter((g) => g.aimId === aim.id);

/**
 * life(): createLife's data ({ metrics, entries, goals }); the numbers come from there.
 */
export function createGoals({ api, act, toast, getState, openCard, life = () => ({ metrics: [], entries: [], goals: [] }) }) {
  const el = () => document.getElementById('view-goals');
  let numberFor = null; // { aimId, kind, metricId, grp, target, dir }: the "Track a number" form that's open

  const lifeData = () => { const l = life() || {}; return { metrics: l.metrics || [], entries: l.entries || [], goals: l.goals || [] }; };
  const statusOf = (goal) => {
    const l = lifeData();
    const st = getState();
    return goalStatus(goal, { metrics: l.metrics, entries: l.entries, items: st.items, steps: st.steps || [] });
  };

  function numberHtml(goal) {
    const status = statusOf(goal);
    const pct = Math.round(status.pct * 100);
    return `<div class="goal aim-num" data-testid="number" data-id="${goal.id}" data-state="${status.state}">
      <div class="goal-head"><span class="goal-text" data-testid="goal-text">${esc(status.text || 'Nothing logged yet')}</span>
        <span class="goal-state" data-testid="goal-state">${STATE_LABEL[status.state]}</span>
        <button type="button" class="icon-x" data-g="dropNumber" aria-label="Stop tracking ${esc(goal.title)}">×</button></div>
      <div class="goal-bar" role="progressbar" aria-label="${esc(goal.title)} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i data-pct="${pct}"></i><b data-pct="${Math.round(status.expected * 100)}" title="Where you'd be at an even pace"></b></div>
      <p class="goal-pace">${esc(status.left)} (${esc(shortDate(goal.due))})${status.pace ? ` · ${esc(status.pace)}` : ''}</p>
    </div>`;
  }

  function numberFormHtml(aim) {
    const g = numberFor;
    const ms = lifeData().metrics.filter((m) => !m.archived);
    const groups = [...new Set(ms.map((m) => m.grp).filter(Boolean))];
    if (!ms.length) {
      return `<div class="number-form" data-testid="number-form"><p class="sub">Nothing to measure yet. Log something in the add box on Today (like "ran 3 mi") or add a measurement on Progress, then come back.</p>
        <div class="nf-actions"><button type="button" class="link" data-g="cancelNumber">Close</button></div></div>`;
    }
    const m = ms.find((x) => x.id === Number(g.metricId));
    return `<form class="number-form" data-testid="number-form" data-g="addNumber" autocomplete="off">
      <label>Tracks<select name="kind" aria-label="Tracks">${NUMBER_KINDS.map(([v, l]) => `<option value="${v}"${g.kind === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${g.kind === 'group'
        ? `<label>Group<select name="grp" aria-label="Group">${groups.map((x) => `<option${x === g.grp ? ' selected' : ''}>${esc(x)}</option>`).join('') || '<option value="">Give measurements a group first</option>'}</select></label>`
        : `<label>Measurement<select name="metricId" aria-label="Measurement">${ms.map((x) => `<option value="${x.id}"${x.id === Number(g.metricId) ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`}
      <label>Target<input name="target" inputmode="decimal" required value="${esc(g.target ?? '')}" placeholder="${m && m.unit ? esc(m.unit) : 'number'}" aria-label="Target"></label>
      ${g.kind === 'metric' ? `<label>Means<select name="dir" aria-label="Means"><option value="up"${g.dir !== 'down' ? ' selected' : ''}>Reach it</option><option value="down"${g.dir === 'down' ? ' selected' : ''}>Get down to it</option></select></label>` : ''}
      <p class="sub nf-by">By ${esc(shortDate(byDate(aim)))}${aim.target ? '' : ', the end of the year. Set a target date on the goal to change it'}.</p>
      <div class="nf-actions"><button type="button" class="link" data-g="cancelNumber">Cancel</button><button class="btn-sm primary">Track it</button></div>
    </form>`;
  }

  /** A goal's numbers run until its target date, or the end of the year without one. */
  function byDate(aim) {
    const today = dayKey();
    if (aim.target && aim.target >= today) return aim.target;
    const y = Number(today.slice(0, 4));
    return `${y}-12-31`;
  }
  const readNumberForm = (f) => {
    const d = { ...numberFor };
    for (const k of ['kind', 'metricId', 'grp', 'target', 'dir']) if (f.elements[k]) d[k] = f.elements[k].value;
    return d;
  };

  function cardRow(i) {
    const due = !i.doneAt && dueLabel(i.due);
    const st = i.doneAt ? 'done' : i.stage === 'ongoing' || i.lastTouched ? 'doing' : 'todo';
    return `<li class="aim-card" data-testid="aim-card" data-id="${i.id}" data-st="${st}">
      <span class="aim-dot" aria-hidden="true"></span>
      <button type="button" class="aim-card-title" data-g="open">${esc(i.title)}</button>
      ${due ? `<span class="due-chip" data-due="${due.state}">${esc(due.text)}</span>` : ''}
    </li>`;
  }

  function goalHtml(a, state) {
    const p = aimProgress(a, state.items);
    const sec = aimSection(a, state.items, state.sections);
    const nums = aimNumbers(a, lifeData().goals);
    const sorted = [...p.cards].sort((x, y) => Number(!!x.doneAt) - Number(!!y.doneAt) || String(x.due || '9').localeCompare(String(y.due || '9')) || x.id - y.id);
    return `<article class="aim${a.doneAt ? ' achieved' : ''}" data-testid="goal" data-id="${a.id}">
      <div class="aim-head">
        <input class="aim-title" data-af="title" value="${esc(a.title)}" aria-label="Goal">
        <label class="aim-target" title="Target date (optional)"><span aria-hidden="true">Target</span><input type="date" data-af="target" value="${esc(a.target || '')}" aria-label="Target date for ${esc(a.title)}"></label>
      </div>
      ${nums.map(numberHtml).join('')}
      ${p.total || !nums.length ? `<div class="aim-meter" data-testid="goal-progress" role="img" aria-label="${p.done} of ${p.total} cards done">
        <span class="aim-bar"><i data-pct="${p.pct}"></i></span>
        <span class="aim-count">${p.total ? `${p.done} of ${p.total} done` : 'No cards yet'}</span>
      </div>` : ''}
      ${sorted.length ? `<ul class="aim-cards">${sorted.map(cardRow).join('')}</ul>` : ''}
      <form class="aim-add" data-g="addCard">
        <input placeholder="Break it down: the next piece" aria-label="New card for ${esc(a.title)}">
        <select aria-label="Section for the new card">${state.sections.filter((s) => s.name !== 'Inbox').map((s) => `<option value="${s.id}"${sec && s.id === sec.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
        <button class="btn-sm">Add</button>
      </form>
      ${numberFor && numberFor.aimId === a.id ? numberFormHtml(a) : ''}
      <textarea class="aim-notes" data-af="notes" rows="2" placeholder="Why it matters, what done looks like" aria-label="Notes for ${esc(a.title)}">${esc(a.notes || '')}</textarea>
      <div class="aim-foot">
        ${a.doneAt || (numberFor && numberFor.aimId === a.id) ? '' : `<button type="button" class="link" data-g="trackNumber">${nums.length ? 'Track another number' : 'Track a number'}</button>`}
        <button type="button" class="link" data-g="achieve">${a.doneAt ? 'Not done yet' : 'Mark achieved'}</button>
        <button type="button" class="link danger" data-g="delete" aria-label="Delete goal ${esc(a.title)}">Delete</button>
      </div>
    </article>`;
  }

  function render() {
    // Don't redraw under someone typing (a refresh from another window, the 30-minute tick).
    const f = document.activeElement;
    if (f && el().contains(f) && /^(INPUT|TEXTAREA)$/.test(f.tagName) && f.type !== 'date' && f.value) return;
    const state = getState();
    const aims = state.aims || [];
    const goals = aims.filter((a) => a.kind === 'goal');
    const ideas = aims.filter((a) => a.kind === 'idea');
    el().innerHTML = `
      <div class="goals-head"><h2>Goals</h2><p class="sub">North stars. Break one into cards that show up on Today, track a number with a pace, or both.</p></div>
      <div class="goals-grid">
        <div class="goals-side">
        <form class="aim aim-new" data-g="addGoal" data-testid="new-goal">
          <h3>New goal</h3>
          <input placeholder="Release a 4-song EP" aria-label="New goal">
          <div class="aim-new-row"><input type="date" aria-label="Target date (optional)"><button class="primary">Add goal</button></div>
        </form>
        <section class="aim brainstorm" data-testid="brainstorm">
          <h3>Brainstorm</h3>
          <p class="sub">Half-formed is fine. Make one a goal when it's ready.</p>
          <form data-g="addIdea" class="aim-add idea-add"><input placeholder="An idea…" aria-label="New idea"><button class="btn-sm">Add</button></form>
          ${ideas.length ? `<ul class="ideas">${ideas.map((i) => `<li class="idea" data-testid="idea" data-id="${i.id}">
            <span class="idea-text">${esc(i.title)}</span>
            <button type="button" class="link" data-g="promote">Make it a goal</button>
            <button type="button" class="icon-x" data-g="delete" aria-label="Delete idea ${esc(i.title)}">×</button></li>`).join('')}</ul>` : ''}
        </section>
        </div>
        <div class="goals-list">${goals.map((a) => goalHtml(a, state)).join('') || `<p class="goals-empty">No goals yet. Add one on the left: something big enough to steer by, like a 4-song EP or running 300 miles this year.</p>`}</div>
      </div>`;
    // The CSP blocks inline styles, so bar widths go on through the CSSOM.
    for (const bar of el().querySelectorAll('.aim-bar i')) bar.style.width = `${bar.dataset.pct}%`;
    for (const i of el().querySelectorAll('.goal-bar [data-pct]')) i.style.setProperty('--pct', `${i.dataset.pct}%`);
  }

  const aimOf = (node) => { const box = node?.closest('[data-testid=goal], [data-testid=idea]'); return box ? (getState().aims || []).find((a) => a.id === Number(box.dataset.id)) : undefined; };

  function bind() {
    const root = el();
    root.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.dataset.g === 'addNumber') {
        const aim = aimOf(f);
        const d = readNumberForm(f);
        try {
          await api.goals.add({ title: aim.title, kind: d.kind, metricId: d.metricId, grp: d.grp, target: d.target, dir: d.dir, starts: dayKey(), due: byDate(aim), aimId: aim.id });
          numberFor = null;
          toast(`${aim.title} tracks a number now`);
        } catch (err) { toast(String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
        await act(() => {});
        return;
      }
      const input = f.querySelector('input');
      const title = input.value.trim();
      if (!title) return;
      input.value = ''; // cleared first, so the redraw after saving isn't held back for a half-typed box
      if (f.dataset.g === 'addGoal') {
        const target = f.querySelector('input[type=date]').value || null;
        await act(() => api.aims.add({ title, target }));
        toast(`Goal added: ${title}. Break it into cards.`);
        root.querySelector('.aim:last-of-type .aim-add input')?.focus();
      }
      if (f.dataset.g === 'addIdea') await act(() => api.aims.add({ kind: 'idea', title }));
      if (f.dataset.g === 'addCard') {
        const aim = aimOf(f);
        const sectionId = Number(f.querySelector('select').value);
        let id;
        await act(async () => { id = await api.addItem({ title, sectionId, kind: 'task', aimId: aim.id }); });
        toast(`Added ${title} to ${aim.title}`, () => api.deleteItem(id));
        root.querySelector(`[data-testid=goal][data-id="${aim.id}"] .aim-add input`)?.focus();
      }
    });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-g]');
      if (!b || b.tagName === 'FORM') return;
      if (b.dataset.g === 'open') { openCard(Number(b.closest('[data-id]').dataset.id)); return; }
      if (b.dataset.g === 'dropNumber') {
        const goal = lifeData().goals.find((g) => g.id === Number(b.closest('[data-testid=number]').dataset.id));
        if (!goal) return;
        act(() => api.goals.remove(goal.id));
        toast(`Stopped tracking ${goal.title}`, () => api.goals.add(goal));
        return;
      }
      if (b.dataset.g === 'cancelNumber') { numberFor = null; render(); return; }
      const aim = aimOf(b);
      if (!aim) return;
      if (b.dataset.g === 'trackNumber') {
        const ms = lifeData().metrics.filter((m) => !m.archived);
        numberFor = { aimId: aim.id, kind: 'metric', metricId: ms[0]?.id ?? '', grp: ms.find((m) => m.grp)?.grp ?? '', target: '', dir: 'up' };
        render();
        el().querySelector('[data-testid=number-form] [name=target]')?.focus();
        return;
      }
      if (b.dataset.g === 'achieve') {
        act(() => api.aims.update(aim.id, { doneAt: aim.doneAt ? null : Date.now() }));
        if (!aim.doneAt) toast(`Achieved: ${aim.title}`, () => api.aims.update(aim.id, { doneAt: null }));
      }
      if (b.dataset.g === 'promote') {
        act(() => api.aims.update(aim.id, { kind: 'goal' }));
        toast(`${aim.title} is a goal now`, () => api.aims.update(aim.id, { kind: 'idea' }));
      }
      if (b.dataset.g === 'delete') {
        let undo;
        act(async () => { undo = await api.aims.remove(aim.id); });
        toast(`Deleted ${aim.title}`, () => api.aims.restore(undo));
      }
    });
    root.addEventListener('change', (e) => {
      const nf = e.target.closest('[data-testid=number-form]');
      if (nf && nf.tagName === 'FORM') {
        numberFor = readNumberForm(nf);
        if (['kind', 'metricId'].includes(e.target.name)) render();
        return;
      }
      const f = e.target.dataset.af;
      if (!f) return;
      const aim = aimOf(e.target);
      if (aim) act(() => api.aims.update(aim.id, { [f]: e.target.value }));
    });
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.dataset.af === 'title') e.target.blur();
    });
  }

  return { render, bind };
}
