// Phase 4 "Horizon" in the window: the Year tab (a full-year calendar you can log into; number
// goals moved to the Goals page, see goals-ui.mjs), Social stats on This week, and the AI weekly review chat inside the weekly review.
// The logic lives in horizon.mjs; app.mjs owns the shared state and calls in.
import {
  goalStatus, sortGoals, yearWeeks, dayIndex, cellLabel, cellLevel,
  PLATFORMS, platformLabel, parseSocialCsv, socialGrowth, reviewContext,
} from './horizon.mjs';
import { lookBack } from './rhythm.mjs';
import { dayKey, daysSince } from './scoring.mjs';
import { fmt, weekOf } from './stats.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (id) => document.getElementById(id);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const longDate = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const shortDate = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/**
 * deps: api, life (createLife's object), getState, toast(msg, undo), act(fn), load(), aiReady(),
 *       cleanErr(e), rhythm (createRhythm's object), notInbox(items)
 */
export function createHorizon(deps) {
  const { api, toast } = deps;
  const life = () => deps.life.data();
  let year = Number(dayKey().slice(0, 4));
  let picked = null;       // day open in the year view
  const socialOpen = { add: false };

  async function refresh(el, fn) {
    try { await fn(); } catch (e) { toast(`Couldn't save: ${deps.cleanErr(e)}`); }
    await deps.load();
    if (el) renderYear(el);
  }

  /* ---------- goals ---------- */

  const goalData = () => ({ metrics: life().metrics, entries: life().entries, items: deps.getState().items, steps: deps.getState().steps || [] });
  const goalsWithStatus = () => (life().goals || []).map((goal) => ({ goal, status: goalStatus(goal, goalData()) }));

  /* ---------- the year view ---------- */

  function renderYear(el) {
    const data = life();
    const today = dayKey();
    const years = [...new Set([Number(today.slice(0, 4)), ...data.entries.map((e) => Number(e.day.slice(0, 4))), ...data.journal.map((j) => Number(j.week.slice(0, 4)))])].sort((a, b) => b - a);
    const idx = dayIndex(data);
    const journal = new Map(data.journal.map((j) => [j.week, j]));
    const weeks = yearWeeks(year);
    el.innerHTML = `
      <div class="trend-head" data-bento="side"><h2>${year}</h2>
        <select class="field" id="yearPick" aria-label="Year">${years.map((y) => `<option${y === year ? ' selected' : ''}>${y}</option>`).join('')}</select></div>
      ${picked ? dayHtml(picked, idx.get(picked), journal.get(weekOf(picked))) : ''}
      <section class="panel year-grid" data-testid="year-grid" data-bento="side">
        <div class="yg-head"><span></span>${DAYS.map((d) => `<span>${d}</span>`).join('')}<span>Week</span></div>
        ${weeks.map(({ week, days }) => {
          const j = journal.get(week);
          const note = j && (j.milestone || j.events);
          return `<div class="yg-row${week === weekOf(today) ? ' now' : ''}">
            <span class="yg-week">${esc(shortDate(week))}</span>
            ${days.map((d) => {
              const info = idx.get(d);
              const out = d.slice(0, 4) !== String(year) || d > today;
              return `<button type="button" class="yg-day${d === today ? ' today' : ''}${d === picked ? ' on' : ''}" data-day="${d}" data-l="${cellLevel(info)}"${out ? ' data-out' : ''} aria-label="${esc(longDate(d))}${info ? `: ${info.entries.length} logged, ${info.moved.length} moved` : ''}">${esc(cellLabel(info))}</button>`;
            }).join('')}
            <span class="yg-note${j && j.milestone ? ' milestone' : ''}" title="${esc(note || '')}">${esc(note ? String(note).split('\n')[0] : '')}</span>
          </div>`;
        }).join('')}
      </section>`;
    for (const i of el.querySelectorAll('[data-pct]')) i.style.setProperty('--pct', `${i.dataset.pct}%`);
    el.querySelector('#yearPick').onchange = (e) => { year = Number(e.target.value); picked = null; renderYear(el); };
  }

  /** The day editor: what was logged and what moved, a quick log, and the week's journal. */
  function dayHtml(day, info, j) {
    const ms = life().metrics.filter((m) => !m.archived);
    return `<section class="panel year-day" data-testid="year-day" data-day="${day}">
      <div class="card-head"><h3>${esc(longDate(day))}</h3><button type="button" class="icon-btn" data-hz="closeDay" aria-label="Close day">×</button></div>
      ${info && info.entries.length ? `<div class="chips">${info.entries.map((e) => `<span class="chip-e">${esc(e.name)} ${fmt(e.value)}${e.unit ? ` ${esc(e.unit)}` : ''}<button type="button" data-hz-del="${e.id}" aria-label="Remove ${esc(e.name)} ${fmt(e.value)}">×</button></span>`).join('')}</div>` : '<p class="hint">Nothing logged.</p>'}
      ${info && info.moved.length ? `<p class="hint">Moved: ${info.moved.map(esc).join(', ')}</p>` : ''}
      ${ms.length ? `<form class="log-row yd-log" data-hz-log="${day}">
        <select class="field" name="metric" aria-label="Measurement">${ms.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
        <input class="field" name="value" inputmode="decimal" aria-label="Value" placeholder="value">
        <button class="btn-sm primary">Log</button></form>` : ''}
      <label class="yd-label" for="ydEvents">Week of ${esc(shortDate(weekOf(day)))}: what happened</label>
      <textarea class="field" id="ydEvents" data-hz-journal="events" rows="2">${esc(j ? j.events : '')}</textarea>
      <label class="yd-label" for="ydMilestone">Milestone</label>
      <input class="field" id="ydMilestone" data-hz-journal="milestone" value="${esc(j ? j.milestone : '')}">
    </section>`;
  }

  // One set of listeners for the Year tab (it's redrawn often).
  const yearEl = $('view-year');
  yearEl.addEventListener('click', (e) => {
    const day = e.target.closest('.yg-day');
    if (day) { picked = picked === day.dataset.day ? null : day.dataset.day; renderYear(yearEl); if (picked) yearEl.querySelector('[data-testid=year-day]')?.scrollIntoView({ block: 'nearest' }); return; }
    const hz = e.target.closest('[data-hz]');
    const del = e.target.closest('[data-hz-del]');
    if (del) { refresh(yearEl, () => api.deleteEntry(Number(del.dataset.hzDel))); return; }
    if (!hz) return;
    if (hz.dataset.hz === 'closeDay') { picked = null; renderYear(yearEl); }
  });
  yearEl.addEventListener('change', (e) => {
    const k = e.target.dataset.hzJournal;
    if (k && picked) refresh(yearEl, () => api.setJournal(weekOf(picked), { [k]: e.target.value }));
  });
  yearEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.dataset.hzLog) {
      const value = parseFloat(String(f.value.value).replace(',', '.'));
      if (!Number.isFinite(value)) { f.value.focus(); return; }
      refresh(yearEl, () => api.logEntry(Number(f.metric.value), value, f.dataset.hzLog));
    }
  });

  /* ---------- social stats, on This week ---------- */

  function socialHtml() {
    const ms = life().metrics.filter((m) => m.social && !m.archived);
    return `<section class="panel social" data-testid="social">
      <div class="card-head"><h3>Social</h3><button type="button" class="btn-sm" data-hz="addSocial">${socialOpen.add ? 'Cancel' : '+ Account'}</button></div>
      ${socialOpen.add ? `<form class="social-add" data-hz-form="addSocial" autocomplete="off">
        <select class="field" name="platform" aria-label="Platform">${PLATFORMS.map(([v, l]) => `<option value="${v}"${socialOpen.platform === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <input class="field" name="name" maxlength="40" aria-label="What to track" placeholder="e.g. Instagram followers" required value="${esc(socialOpen.name || '')}">
        <button class="btn-sm primary">Add</button></form>` : ''}
      ${ms.map((m) => {
        const g = socialGrowth(m.id, life().entries);
        return `<div class="social-row" data-testid="social-row" data-id="${m.id}">
          <span class="sr-name"><b>${esc(m.name)}</b><small>${esc(platformLabel(m.social))}</small></span>
          <span class="sr-val">${g ? fmt(g.now, 0) : '–'}${g && g.change != null ? `<small class="${g.change >= 0 ? 'up' : 'down'}">${g.change >= 0 ? '+' : ''}${fmt(g.change, 0)} in 30 days</small>` : ''}</span>
          <form class="sr-log" data-hz-social="${m.id}"><input class="field" name="value" inputmode="numeric" aria-label="Today's number for ${esc(m.name)}" placeholder="today"><button class="btn-sm primary">Log</button></form>
          <label class="btn-sm sr-import">Import CSV<input type="file" accept=".csv,text/csv,text/plain" data-hz-csv="${m.id}" aria-label="Import a CSV for ${esc(m.name)}"></label>
        </div>`;
      }).join('') || (socialOpen.add ? '' : '<p class="empty-state">Follow your numbers here: followers, subscribers, monthly listeners. Log them now and then, or import a CSV export (a date column and a number column). They show on Progress and can be goals.</p>')}
    </section>`;
  }
  const weekEl = $('view-week');
  const rerenderWeek = async (fn) => {
    try { await fn(); } catch (e) { toast(`Couldn't save: ${deps.cleanErr(e)}`); }
    await deps.load();
  };
  weekEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-hz=addSocial]')) { socialOpen.add = !socialOpen.add; socialOpen.name = ''; socialOpen.platform = ''; deps.life.renderWeek(weekEl); weekEl.querySelector('.social-add input')?.focus(); }
  });
  // A background refresh redraws This week; keep what's typed in the add form.
  const keepDraft = (e) => {
    const f = e.target.closest('[data-hz-form=addSocial]');
    if (f) { socialOpen.name = f.elements.name.value; socialOpen.platform = f.elements.platform.value; }
  };
  weekEl.addEventListener('input', keepDraft);
  weekEl.addEventListener('change', keepDraft);
  weekEl.addEventListener('submit', (e) => {
    const f = e.target;
    if (f.dataset.hzForm === 'addSocial') {
      const name = f.elements.name.value, platform = f.elements.platform.value;
      socialOpen.add = false; socialOpen.name = ''; socialOpen.platform = '';
      rerenderWeek(() => api.addSocial(platform, name));
    }
    if (f.dataset.hzSocial) {
      const v = Number(String(f.elements.value.value).replace(/[ ,_]/g, ''));
      if (!Number.isFinite(v) || f.elements.value.value.trim() === '') { f.elements.value.focus(); return; }
      rerenderWeek(() => api.logEntry(Number(f.dataset.hzSocial), v, dayKey()));
    }
  });
  weekEl.addEventListener('change', async (e) => {
    const input = e.target.closest('[data-hz-csv]');
    if (!input || !input.files || !input.files[0]) return;
    const text = await input.files[0].text();
    const { rows, skipped } = parseSocialCsv(text);
    if (!rows.length) { toast("Couldn't find dates and numbers in that file."); return; }
    let n = 0;
    await rerenderWeek(async () => { n = await api.importSocial(Number(input.dataset.hzCsv), rows); });
    toast(`Imported ${n} day${n === 1 ? '' : 's'}${skipped ? ` (skipped ${skipped} line${skipped === 1 ? '' : 's'})` : ''}.`);
  });

  /* ---------- the AI weekly review ---------- */

  let chat = null; // { history: [{role, content}], loading, error, last: { message, picks } }

  function reviewHtml() {
    if (!deps.aiReady()) return '';
    if (!chat) return '<p><button type="button" class="chip-btn" data-hz="aiReview">Talk it through with AI</button> <span class="rv-note">Claude reads your week and suggests up to three.</span></p>';
    const names = new Map(deps.rhythm.reviewCandidates().map((i) => [i.id, i.title]));
    const turns = chat.history.slice(1);
    return `<div class="ai-review" data-testid="ai-review">
      ${turns.map((t) => `<p class="ar-${t.role === 'assistant' ? 'ai' : 'you'}">${esc(t.role === 'assistant' ? JSON.parse(t.content).message : t.content)}</p>`).join('')}
      ${chat.loading ? '<p class="ai-wait">Reading your week…</p>' : ''}
      ${chat.error ? `<p class="ai-err">${esc(chat.error)}</p>` : ''}
      ${chat.last && chat.last.picks.length ? `<div class="ar-picks"><span>Suggested:</span>${chat.last.picks.map((p) => `<span class="chip">${esc(names.get(p.id) || '')}</span>`).join('')}
        <button type="button" class="btn-sm primary" data-hz="usePicks">Use these</button></div>` : ''}
      ${!chat.loading && turns.length < 12 ? `<div class="step-inline ar-reply"><input maxlength="400" data-hz-reply aria-label="Reply to the AI" placeholder="e.g. Work is slammed, keep it to music"><button type="button" class="btn-sm" data-hz="aiSend">Send</button></div>` : ''}
    </div>`;
  }

  function context() {
    const s = deps.getState();
    const listed = deps.notInbox(s.items);
    const back = lookBack({ items: listed, sections: s.sections, sessions: s.sessions, now: Date.now() });
    const names = Object.fromEntries(s.sections.map((x) => [x.id, x.name]));
    const candidates = deps.rhythm.reviewCandidates().map((i) => ({ id: i.id, title: i.title, section: names[i.sectionId] || '', idle: daysSince(i.lastTouched), step: i.nextStep || '' }));
    const goals = sortGoals(goalsWithStatus()).filter((g) => g.status.state !== 'achieved' && g.status.state !== 'missed')
      .map(({ goal, status }) => ({ title: goal.title, state: status.state, text: status.text, left: status.left }));
    const j = (life().journal || []).find((x) => x.week === weekOf(dayKey()));
    const stuck = listed.filter((i) => i.skips14 >= 3).map((i) => i.title);
    return { text: reviewContext({ back, candidates, goals, journalLine: j ? j.events.split('\n')[0] : '', stuck }), ids: candidates.map((c) => c.id) };
  }

  async function ask(reply) {
    if (!chat) await deps.life.load(); // goals and the journal, when the Year/Week tabs haven't loaded them yet
    const ctx = context();
    if (!chat) chat = { history: [{ role: 'user', content: ctx.text }], loading: false, error: null, last: null };
    if (reply) chat.history.push({ role: 'user', content: reply });
    chat.loading = true; chat.error = null;
    deps.rhythm.renderReview();
    try {
      const res = await api.ai.review({ context: chat.history[0].content, history: chat.history.slice(1), ids: ctx.ids });
      chat.history.push({ role: 'assistant', content: JSON.stringify(res) });
      chat.last = res;
    } catch (e) {
      chat.error = deps.cleanErr(e);
      if (reply) chat.history.pop();
    }
    chat.loading = false;
    deps.rhythm.renderReview();
    $('reviewBody').querySelector('[data-hz-reply]')?.focus();
  }

  const reviewBody = $('reviewBody');
  reviewBody.addEventListener('click', (e) => {
    const b = e.target.closest('[data-hz]');
    if (!b) return;
    if (b.dataset.hz === 'aiReview') ask();
    if (b.dataset.hz === 'aiSend') { const v = reviewBody.querySelector('[data-hz-reply]').value.trim(); if (v) ask(v); }
    if (b.dataset.hz === 'usePicks' && chat?.last) { deps.rhythm.applyPicks(chat.last.picks); toast('Picked. Change anything before you start the week.'); }
  });
  reviewBody.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-hz-reply]')) { e.preventDefault(); const v = e.target.value.trim(); if (v) ask(v); }
  });

  return {
    renderYear: () => renderYear(yearEl),
    socialHtml,
    reviewHtml,
    resetReview() { chat = null; },
  };
}
