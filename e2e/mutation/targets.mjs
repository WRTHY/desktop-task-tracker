// What the e2e mutation run mutates, and which specs are expected to notice.
//
// Each target pairs a few source files with the specs that cover them. For every mutant Stryker
// makes in those files, only those specs run, so a target finishes in minutes, not hours.
// A mutant that survives means: this code can be broken and every listed spec still passes.
//
//   name      used on the command line (`npm run test:mutation -- up-next`) and for the report folder
//   mutate    Stryker mutate patterns (globs, or `file:startLine-endLine` to narrow a big file)
//   specs     spec files under e2e/specs that should catch a broken line in `mutate`
//   break     the run fails if the mutation score drops below this (null: report only). Set
//             from the first nightly baseline, a little under the score it reached
//
// app.mjs is the glue for the whole window and is being reshaped, so it isn't a target yet: the
// targets below are the modules whose behaviour the e2e suite is meant to pin down.

export const TARGETS = [
  {
    name: 'up-next',
    mutate: ['src/renderer/scoring.mjs'],
    specs: ['up-next', 'strip', 'projects'],
    break: null,
  },
  {
    name: 'quick-add',
    mutate: ['src/renderer/smart.mjs'],
    specs: ['quick-log', 'capture', 'projects'],
    break: null,
  },
  {
    name: 'streaks',
    mutate: ['src/renderer/pulse.mjs', 'src/renderer/order.mjs'],
    specs: ['streaks', 'drag-drop', 'projects'],
    break: null,
  },
  {
    name: 'breakdown',
    mutate: ['src/renderer/breakdown.mjs'],
    specs: ['breakdown', 'ai'],
    break: null,
  },
  {
    name: 'rhythm',
    mutate: ['src/renderer/rhythm.mjs', 'src/renderer/rhythm-ui.mjs'],
    specs: ['rhythm'],
    break: null,
  },
  {
    name: 'momentum',
    mutate: ['src/renderer/momentum.mjs', 'src/renderer/momentum-ui.mjs'],
    specs: ['momentum', 'ai'],
    break: null,
  },
  {
    name: 'horizon',
    mutate: ['src/renderer/horizon.mjs', 'src/renderer/horizon-ui.mjs'],
    specs: ['horizon'],
    break: null,
  },
  {
    name: 'life',
    mutate: ['src/renderer/life.mjs', 'src/renderer/stats.mjs'],
    specs: ['life', 'quick-log'],
    break: null,
  },
  {
    name: 'windows',
    mutate: ['src/renderer/strip.mjs', 'src/renderer/capture.mjs', 'src/main/timer.js'],
    specs: ['strip', 'capture', 'pomodoro', 'up-next'],
    break: null,
  },
];

// UI copy, CSS class names and HTML templates make up most string literals here; mutating them
// mostly tests wording, which the specs deliberately don't pin. Object and array literals here are
// mostly icon tables, defaults and template pieces, and emptying them tends to blank the whole
// window, which any test catches. Logic mutators stay on.
export const EXCLUDED_MUTATORS = ['StringLiteral', 'Regex', 'ObjectLiteral', 'ArrayDeclaration'];
