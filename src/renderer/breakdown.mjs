// Free "Break it down": works with no API key.
//
// Two routes, both free:
//  1. A starter library: ready first moves for the kind of project (music, work, fitness, ...).
//  2. Ask Claude: Nudge writes a prompt, you paste it into Claude on your own plan,
//     then paste the reply back and each line becomes a step.
// Pure functions, so they can be tested without the window.

const LIBRARY = [
  { label: 'music', test: /music|song|mix|beat|track|\bep\b|album|demo|vocal|produc/i, steps: [
    "Open the session. That's it.",
    'Pick three reference tracks',
    'Loop 8 bars and record one rough minute',
    'Bounce a rough version, mistakes and all',
    "Write one line on what's next",
  ] },
  { label: 'fitness', test: /gym|fitness|lift|\brun\b|running|workout|health|body|train/i, steps: [
    'Put your shoes on',
    'Fill your water bottle',
    'Do the first set, or the first 5 minutes',
    'Log what you did',
  ] },
  { label: 'writing', test: /writ|blog|post|essay|newsletter|script|content|video|youtube|social|case stud/i, steps: [
    'Open a blank page',
    'Write one bad first sentence',
    'List three points it should make',
    'Write for 10 minutes without editing',
    'Note where you stopped',
  ] },
  { label: 'code', test: /code|\bapp\b|\bdev|build|website|\bsite\b|portfolio|\bbug|feature|\brepo\b/i, steps: [
    'Open the project',
    'Run it once and look at it',
    'Write down the one change to make next',
    'Make the smallest version of that change',
    'Note where you stopped',
  ] },
  { label: 'work', test: /work|job|client|ticket|meeting|report|email|invoice/i, steps: [
    'Open the doc or ticket',
    'Write one sentence on what done looks like',
    'Do the smallest piece for 10 minutes',
    'Note where you stopped',
  ] },
  { label: 'home', test: /home|house|clean|tidy|admin|personal|life|errand|chore/i, steps: [
    'Set a 5-minute timer',
    'Gather the one thing you need for it',
    'Do the first small piece',
    'Put one thing away before you stop',
  ] },
];

const FALLBACK = [
  'Open whatever this lives in',
  'Write one sentence on what done looks like',
  'Do the first piece for 5 minutes',
  'Write down where you stopped',
];

/** Ready first moves for a project, picked by its title, then its section. { label, first, next }. */
export function starterSteps({ title = '', section = '' } = {}) {
  const hit = LIBRARY.find((k) => k.test.test(title)) || LIBRARY.find((k) => k.test.test(section));
  const steps = hit ? hit.steps : FALLBACK;
  return { label: hit ? hit.label : '', first: steps[0], next: steps.slice(1) };
}

/** The prompt to paste into Claude. Only what the person can already see on the card. */
export function buildPrompt({ title = '', section = '', nextStep = '', goal = '' } = {}) {
  const c = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const lines = [
    "I have ADHD and starting is the hardest part. Help me break this project into steps.",
    '',
    `Project: ${c(title, 140)}`,
  ];
  if (section) lines.push(`Area of life: ${c(section, 40)}`);
  if (goal) lines.push(`Goal it serves: ${c(goal, 140)}`);
  if (nextStep) lines.push(`My current first step (improve on it if it's vague): ${c(nextStep, 140)}`);
  lines.push(
    '',
    'Reply with only the steps, one per line, nothing else:',
    '- The first line is one physical action I can start in under two minutes, with no decisions (like "Open the session file and press play", not "Work on the mix").',
    '- Then up to four small next steps, in order, each a single action.',
    '- Each line under 80 characters. No headings, no numbering, no advice.',
  );
  return lines.join('\n');
}

/** Turn a pasted reply into steps: one per line, bullets and numbering stripped, headings and chatter dropped. */
export function parsePasted(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    let t = raw
      .replace(/^\s*(?:[-*•–>]+|\d+[.)]|\(?[a-z]\)|step\s*\d+\s*[:.)-]?)\s*/i, '')
      .replace(/\*\*|__|`/g, '')
      .replace(/^\[[ x]\]\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t || /:$/.test(t) || /^#/.test(t)) continue;
    if (t.length > 140) t = `${t.slice(0, 139).trimEnd()}…`;
    if (!out.includes(t)) out.push(t);
    if (out.length === 5) break;
  }
  return out;
}

export const CLAUDE_URL = 'https://claude.ai/new';

/** Claude's new-chat page with the prompt filled in (the clipboard copy covers it if the page ignores q). */
export function claudeUrl(prompt) {
  return `${CLAUDE_URL}?q=${encodeURIComponent(prompt)}`;
}
