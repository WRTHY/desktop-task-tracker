// The focus screen: the painting pool (main process) and how a painting is pieced together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { gridFor, revealOrder, tilesShown, studyFor, STUDIES } from '../src/renderer/cover.mjs';

const require = createRequire(import.meta.url);
const { createArt, fits, POOL } = require('../src/main/art.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nudge-art-'));
const json = (body, ok = true) => ({ ok, status: ok ? 200 : 503, json: async () => body });
const jpeg = () => ({ ok: true, status: 200, arrayBuffer: async () => new Uint8Array(4000).fill(7).buffer });
const works = (n, from = 1) => Array.from({ length: n }, (_, i) => ({ id: from + i, title: `Work ${from + i}`, artist_title: 'Georges Seurat', date_display: '1884', image_id: `img${from + i}`, thumbnail: { width: 300, height: 200 } }));

function fakeMuseum(data) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url.includes('/search')) return json({ data, config: { iiif_url: 'https://iiif.test' } });
    return jpeg();
  };
  return { fetch, calls };
}

test('fills a pool of public-domain paintings on disk, asking only for public-domain works', async () => {
  const dir = tmp();
  const museum = fakeMuseum(works(20));
  const art = createArt({ dir, fetch: museum.fetch });
  assert.equal(await art.fill(), POOL);
  const search = decodeURIComponent(museum.calls[0].split('params=')[1]);
  assert.match(search, /"is_public_domain":true/);
  assert.ok(museum.calls.some((u) => u.startsWith('https://iiif.test/img') && u.endsWith('/full/1686,/0/default.jpg')));
  assert.equal(fs.readdirSync(path.join(dir, 'art')).filter((f) => f.endsWith('.jpg')).length, POOL);
});

test('next() hands out the painting shown longest ago, as a data URL with its credit', async () => {
  const dir = tmp();
  let t = 1000;
  const art = createArt({ dir, fetch: fakeMuseum(works(3)).fetch, now: () => t++ });
  await art.fill();
  const seen = [art.next(), art.next(), art.next()].map((p) => p.id);
  assert.equal(new Set(seen).size, 3);
  const p = art.next();
  assert.equal(p.id, seen[0]);
  assert.match(p.src, /^data:image\/jpeg;base64,/);
  assert.equal(p.artist, 'Georges Seurat');
});

test('offline or failing, it never throws: no painting yet means the window paints its own', async () => {
  const down = createArt({ dir: tmp(), fetch: async () => { throw new Error('offline'); } });
  assert.equal(await down.fill(), 0);
  assert.equal(down.next(), null);
  const busy = createArt({ dir: tmp(), fetch: async () => json({}, false) });
  assert.equal(await busy.fill(), 0);
  const tests = createArt({ dir: tmp(), fetch: async () => { throw new Error('should not be called'); }, offline: true });
  assert.equal(await tests.fill(), 0);
});

test('falls back to a broader search when the famous-paintings one comes back empty', async () => {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url.includes('/search')) return json({ data: calls.length === 1 ? [] : works(2) });
    return jpeg();
  };
  const art = createArt({ dir: tmp(), fetch });
  assert.equal(await art.fill(), 2);
  assert.equal(calls.filter((u) => u.includes('/search')).length, 2);
});

test('skips works with no image and very tall or very wide ones', () => {
  assert.equal(fits({ image_id: null }), false);
  assert.equal(fits({ image_id: 'a', thumbnail: { width: 100, height: 400 } }), false);
  assert.equal(fits({ image_id: 'a', thumbnail: { width: 1000, height: 300 } }), false);
  assert.equal(fits({ image_id: 'a', thumbnail: { width: 400, height: 300 } }), true);
  assert.equal(fits({ image_id: 'a' }), true);
});

test('the puzzle has about 16 pieces on the long side, whatever the shape', () => {
  assert.deepEqual(gridFor(1600, 1000), { cols: 16, rows: 10 });
  assert.deepEqual(gridFor(800, 1200), { cols: 11, rows: 16 });
  assert.deepEqual(gridFor(3000, 400), { cols: 16, rows: 4 }); // never thinner than 4
});

test('pieces go down from the centre outwards, every one exactly once, the same way for the same session', () => {
  const order = revealOrder(16, 10, 42);
  assert.equal(order.length, 160);
  assert.equal(new Set(order).size, 160);
  const dist = (i) => Math.hypot((i % 16) - 7.5, Math.floor(i / 16) - 4.5);
  const first = order.slice(0, 10).map(dist), last = order.slice(-10).map(dist);
  assert.ok(Math.max(...first) < Math.min(...last), 'the first pieces are nearer the centre than the last');
  assert.ok(first.every((d) => d < 3.2));
  assert.deepEqual(revealOrder(16, 10, 42), order);
  assert.notDeepEqual(revealOrder(16, 10, 43), order); // a new session, a slightly different edge
});

test('one piece the moment you start, all of them at the end', () => {
  assert.equal(tilesShown(0, 160), 1);
  assert.equal(tilesShown(0.5, 160), 81);
  assert.equal(tilesShown(0.999, 160), 160);
  assert.equal(tilesShown(1, 160), 160);
  assert.equal(tilesShown(5, 160), 160);
  assert.equal(tilesShown(-1, 160), 1);
});

test('a session keeps the same colour study', () => {
  assert.equal(studyFor(12345), studyFor(12345));
  assert.ok(STUDIES.includes(studyFor(-3)));
});
