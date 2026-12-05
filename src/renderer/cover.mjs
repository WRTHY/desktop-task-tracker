// The focus screen: while a focus session runs, the app steps back and a public-domain painting is
// pieced together, tile by tile from the centre out, as the time runs down. Its name is the reward at the end.
// The controls stay hidden until you move the mouse; Esc (or "Show app") steps back to the app.
// With no painting on disk yet (first run offline), it paints a colour study of its own.

/** The puzzle: how many tiles across and down, about 16 on the long side, for an image of this shape. */
export function gridFor(width, height, long = 16) {
  const w = Math.max(1, Number(width) || 1), h = Math.max(1, Number(height) || 1);
  return w >= h
    ? { cols: long, rows: Math.max(4, Math.round(long * h / w)) }
    : { cols: Math.max(4, Math.round(long * w / h)), rows: long };
}

/**
 * The order the pieces go in: from the centre outwards, with a little seeded jitter so the edge of
 * the revealed area is ragged like a puzzle being filled in, not a perfect circle.
 */
export function revealOrder(cols, rows, seed = 1) {
  let r = (Math.abs(Math.floor(Number(seed) || 1)) % 2147483646) + 1;
  const rand = () => { r = (r * 48271) % 2147483647; return r / 2147483647; };
  const cx = (cols - 1) / 2, cy = (rows - 1) / 2;
  const tiles = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      // normalise so a wide image still fills in as an oval that matches its shape
      const d = Math.hypot((x - cx) / cols, (y - cy) / rows);
      tiles.push({ i: y * cols + x, k: d + rand() * 0.09 });
    }
  }
  return tiles.sort((a, b) => a.k - b.k).map((t) => t.i);
}

/** How many pieces are in place at progress p (0..1). The first goes down as soon as you start. */
export function tilesShown(p, total) {
  const x = Math.min(1, Math.max(0, Number(p) || 0));
  return x >= 1 ? total : Math.min(total, 1 + Math.floor(x * total));
}

/** Colour fields for the offline study, picked by the session so a session keeps its painting. */
export const STUDIES = [
  { name: 'Dusk over water', bg: '#1d1a2f', fields: ['#e07a5f', '#3d405b', '#f2cc8f'] },
  { name: 'Orchard in rain', bg: '#1f2a24', fields: ['#81b29a', '#4a6151', '#e9d8a6'] },
  { name: 'Late studio', bg: '#24161c', fields: ['#9b2226', '#bb3e03', '#e9c46a'] },
  { name: 'Winter harbour', bg: '#101b26', fields: ['#457b9d', '#a8dadc', '#1d3557'] },
  { name: 'Violet hour', bg: '#191427', fields: ['#7b5ea7', '#f4a6b7', '#2d1e4a'] },
];
export const studyFor = (seed) => STUDIES[Math.abs(Math.floor(Number(seed) || 0)) % STUDIES.length];

/** Paint a soft-edged colour-field study (in the manner of the colour-field painters) to a data URL. */
function paintStudy(study, seed) {
  const c = document.createElement('canvas');
  c.width = 1200; c.height = 800;
  const g = c.getContext('2d');
  let r = (Number(seed) || 1) % 2147483647;
  const rand = () => { r = (r * 48271) % 2147483647; return r / 2147483647; };
  g.fillStyle = study.bg;
  g.fillRect(0, 0, 1200, 800);
  const bands = [[70, 60, 1060, 330], [70, 420, 1060, 150], [70, 600, 1060, 140]];
  bands.forEach(([x, y, w, h], i) => {
    g.save();
    g.filter = `blur(${5 + rand() * 4}px)`;
    g.globalAlpha = 0.9;
    g.fillStyle = study.fields[i % study.fields.length];
    g.fillRect(x + rand() * 20, y + rand() * 14, w - rand() * 30, h - rand() * 16);
    g.restore();
  });
  // a little canvas grain so it reads as paint, not a gradient
  const img = g.getImageData(0, 0, 1200, 800);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rand() - 0.5) * 14;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/jpeg', 0.9);
}

const mmss = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function createCover({ api, root, getSettings, heroButton }) {
  let shownFor = null;  // startedAt of the session the cover belongs to
  let hiddenFor = null; // startedAt of a session where you stepped back to the app
  let piece = null;     // { title, artist, date, src, study }
  let idle = 0;
  let current = null;
  let puzzle = null;    // { img, canvas size, grid, order, shown, popping }
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  /** Size the canvas to the painting and make the faint, pixelated board the pieces land on. */
  function makePuzzle(img, seed) {
    const canvas = $('.cv-art');
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    canvas.width = w; canvas.height = h;
    const { cols, rows } = gridFor(w, h);
    // each tile's average colour: the painting shrunk to one pixel per tile
    const tiny = document.createElement('canvas');
    tiny.width = cols; tiny.height = rows;
    tiny.getContext('2d').drawImage(img, 0, 0, cols, rows);
    const board = document.createElement('canvas');
    board.width = w; board.height = h;
    const g = board.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.filter = 'saturate(.35) brightness(.45)';
    g.drawImage(tiny, 0, 0, w, h);
    g.filter = 'none';
    // thin seams between the pieces still to come
    g.strokeStyle = 'rgba(12, 11, 16, .9)';
    g.lineWidth = Math.max(1, Math.round(w / 700));
    for (let x = 1; x < cols; x++) { const px = Math.round(x * w / cols); g.beginPath(); g.moveTo(px, 0); g.lineTo(px, h); g.stroke(); }
    for (let y = 1; y < rows; y++) { const py = Math.round(y * h / rows); g.beginPath(); g.moveTo(0, py); g.lineTo(w, py); g.stroke(); }
    return { img, w, h, cols, rows, board, order: revealOrder(cols, rows, seed), shown: -1, pop: new Map(), raf: 0 };
  }

  const tileRect = (i) => {
    const { w, h, cols, rows } = puzzle;
    const x = i % cols, y = Math.floor(i / cols);
    const x0 = Math.round(x * w / cols), y0 = Math.round(y * h / rows);
    return [x0, y0, Math.round((x + 1) * w / cols) - x0, Math.round((y + 1) * h / rows) - y0];
  };

  /** Put down the first n pieces. New ones pop in with a short squash and settle. */
  function drawPuzzle(n) {
    const pz = puzzle;
    if (n === pz.shown && !pz.pop.size) return;
    const fresh = pz.shown >= 0 && n > pz.shown && !still.matches;
    if (fresh) for (const i of pz.order.slice(pz.shown, n)) pz.pop.set(i, performance.now());
    pz.shown = n;
    if (fresh || pz.pop.size) { if (!pz.raf) pz.raf = requestAnimationFrame(frame); } else frame(performance.now());
  }

  function frame(t) {
    const pz = puzzle;
    if (!pz) return;
    pz.raf = 0;
    const g = $('.cv-art').getContext('2d');
    g.drawImage(pz.board, 0, 0);
    for (const i of pz.order.slice(0, pz.shown)) {
      const [x, y, w, h] = tileRect(i);
      const t0 = pz.pop.get(i);
      if (t0 == null) { g.drawImage(pz.img, x * pz.img.naturalWidth / pz.w, y * pz.img.naturalHeight / pz.h, w * pz.img.naturalWidth / pz.w, h * pz.img.naturalHeight / pz.h, x, y, w, h); continue; }
      const k = Math.min(1, (t - t0) / 700);
      if (k >= 1) pz.pop.delete(i);
      // ease-out-back: overshoots a touch, then settles
      const e = 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;
      const s = 0.6 + 0.4 * e;
      g.save();
      g.globalAlpha = Math.min(1, k * 1.6);
      g.translate(x + w / 2, y + h / 2);
      g.scale(s, s);
      g.drawImage(pz.img, x * pz.img.naturalWidth / pz.w, y * pz.img.naturalHeight / pz.h, w * pz.img.naturalWidth / pz.w, h * pz.img.naturalHeight / pz.h, -w / 2, -h / 2, w, h);
      g.restore();
    }
    if (pz.pop.size) pz.raf = requestAnimationFrame(frame);
  }

  root.innerHTML = `
    <div class="cv-ambient" aria-hidden="true"></div>
    <div class="cv-top"><span class="cv-task"></span><span class="cv-round"></span></div>
    <figure class="cv-frame"><canvas class="cv-art" data-testid="cover-art" role="img" aria-label="A painting, revealed piece by piece"></canvas></figure>
    <div class="cv-bottom">
      <b class="cv-time" data-testid="cover-time"></b>
      <p class="cv-caption" data-testid="cover-caption"></p>
      <div class="cv-actions" data-testid="cover-actions"></div>
    </div>`;
  const $ = (s) => root.querySelector(s);

  const on = () => getSettings().artFocus !== false;
  const wanted = (f) => !!f && f.kind !== 'break' && on() && hiddenFor !== f.startedAt;

  function actions(f) {
    const pomo = !!getSettings().pomodoro;
    const brk = f.round % 4 === 0 ? 15 : 5;
    const list = f.finished
      ? [...(pomo ? [['break', `Take a ${brk} min break`, 'primary']] : []), ['extend', 'Keep going, +10 min', pomo ? 'secondary' : 'primary'], ['stop', 'Stop here', 'ghost']]
      : [['extend', '+10 min', 'secondary'], ['stop', 'Stop (still counts)', 'ghost']];
    return `${list.map(([f2, label, cls]) => `<button type="button" class="${cls}" data-cv="${f2}">${label}</button>`).join('')}
      <button type="button" class="ghost cv-back" data-cv="back" title="Back to the app (Esc). The timer keeps running.">Show app</button>`;
  }

  async function load(f) {
    piece = null;
    puzzle = null;
    $('.cv-art').classList.remove('ready');
    let got = null;
    try { got = await api.art.next(); } catch { got = null; }
    if (shownFor !== f.startedAt) return; // a newer session took over while we waited
    if (got && got.src) piece = got;
    else { const study = studyFor(f.startedAt / 1000); piece = { title: study.name, artist: 'A colour study painted by Nudge', date: '', src: paintStudy(study, f.startedAt), study: true }; }
    const img = new Image();
    img.onload = () => {
      if (shownFor !== f.startedAt) return;
      puzzle = makePuzzle(img, f.startedAt);
      $('.cv-art').classList.add('ready');
      paint(current || f);
    };
    img.src = piece.src;
    $('.cv-ambient').style.backgroundImage = `url("${piece.src}")`;
    root.dataset.source = piece.study ? 'study' : 'museum';
  }

  function caption(f) {
    if (!piece) return '';
    if (!f.finished) return 'A painting comes together, piece by piece, as you work.';
    return `<span class="cv-title"></span>${piece.artist ? ' <span class="cv-by"></span>' : ''}${piece.study ? '' : '<span class="cv-credit">Art Institute of Chicago, public domain</span>'}`;
  }

  function paint(f) {
    const left = Math.max(0, f.endsAt - Date.now());
    const p = f.finished ? 1 : 1 - left / Math.max(1, f.endsAt - f.startedAt);
    root.style.setProperty('--cv-p', String(Math.round(p * 100) / 100));
    if (puzzle) drawPuzzle(tilesShown(p, puzzle.order.length));
    $('.cv-time').textContent = f.finished ? `${f.minutes} minutes done` : mmss(left);
    root.classList.toggle('cv-done', !!f.finished);
  }

  function render(f) {
    $('.cv-task').textContent = f.title;
    $('.cv-round').textContent = getSettings().pomodoro ? `Round ${f.round || 1}` : '';
    $('.cv-actions').innerHTML = actions(f);
    const cap = $('.cv-caption');
    cap.innerHTML = caption(f);
    if (f.finished && piece) {
      cap.querySelector('.cv-title').textContent = piece.title;
      const by = cap.querySelector('.cv-by');
      if (by) by.textContent = `${piece.artist}${piece.date ? `, ${piece.date}` : ''}`;
    }
    paint(f);
  }

  /** Called with the current timer whenever the app renders. */
  function update(f) {
    current = f;
    if (!wanted(f)) {
      root.hidden = true;
      document.body.classList.remove('covered');
      if (!f) { shownFor = null; hiddenFor = null; }
      return;
    }
    const fresh = shownFor !== f.startedAt;
    shownFor = f.startedAt;
    root.hidden = false;
    document.body.classList.add('covered');
    render(f);
    if (fresh) { load(f); wake(); }
  }

  function tick() { if (current && !root.hidden) paint(current); }

  // Controls fade in when you move the mouse and out again after a few quiet seconds.
  function wake() {
    root.classList.add('awake');
    clearTimeout(idle);
    idle = setTimeout(() => root.classList.remove('awake'), 3000);
  }
  root.addEventListener('mousemove', wake);
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cv]');
    if (!b) return;
    if (b.dataset.cv === 'back') { hide(); return; }
    heroButton(b.dataset.cv); // the Up next card owns what each one does
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !root.hidden) hide(); });

  function hide() { if (current) hiddenFor = current.startedAt; update(current); }
  function show() { hiddenFor = null; update(current); }

  return { update, tick, show, isOpen: () => !root.hidden };
}
