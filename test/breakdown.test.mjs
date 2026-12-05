import { test } from 'node:test';
import assert from 'node:assert/strict';
import { starterSteps, buildPrompt, parsePasted, claudeUrl } from '../src/renderer/breakdown.mjs';

test('starter steps follow the title first, then the section', () => {
  assert.equal(starterSteps({ title: 'Finish the remix', section: 'Personal' }).label, 'music');
  assert.equal(starterSteps({ title: 'Untitled thing', section: 'Music' }).first, "Open the session. That's it.");
  assert.equal(starterSteps({ title: 'Quarterly report', section: 'Work' }).label, 'work');
  const plain = starterSteps({ title: 'Something', section: 'Misc' });
  assert.equal(plain.label, '');
  assert.ok(plain.first && plain.next.length >= 2);
});

test('every starter first move is short enough to start in two minutes', () => {
  for (const title of ['song', 'gym', 'blog', 'app', 'client', 'house', 'zzz']) {
    const { first, next } = starterSteps({ title });
    for (const t of [first, ...next]) assert.ok(t.length < 80, t);
  }
});

test('the prompt carries the title, section, goal and current step, and asks for one step per line', () => {
  const p = buildPrompt({ title: 'Finish the  remix', section: 'Music', goal: 'Release a 4-song EP', nextStep: 'work on it' });
  assert.match(p, /Project: Finish the remix/);
  assert.match(p, /Area of life: Music/);
  assert.match(p, /Goal it serves: Release a 4-song EP/);
  assert.match(p, /improve on it if it's vague\): work on it/);
  assert.match(p, /one per line/);
  assert.doesNotMatch(buildPrompt({ title: 'x' }), /Goal it serves|Area of life|current first step/);
});

test('a pasted reply becomes clean steps', () => {
  const reply = [
    "Here's a breakdown:",
    '',
    '1. **Open the remix session**',
    '2) Solo the vocal',
    '- Bounce a rough mix',
    '* [ ] Send it to yourself',
    'Step 5: Listen once on headphones',
    '- Bounce a rough mix',
    '## Later',
    'Sixth line is dropped',
  ].join('\n');
  assert.deepEqual(parsePasted(reply), [
    'Open the remix session', 'Solo the vocal', 'Bounce a rough mix', 'Send it to yourself', 'Listen once on headphones',
  ]);
  assert.deepEqual(parsePasted(''), []);
  assert.deepEqual(parsePasted('Steps:\n\n'), []);
  assert.equal(parsePasted('x'.repeat(300))[0].length, 140);
});

test('the Claude link carries the prompt', () => {
  assert.equal(claudeUrl('a b&c'), 'https://claude.ai/new?q=a%20b%26c');
});
