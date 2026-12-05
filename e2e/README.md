# Nudge end-to-end tests

Playwright drives the real Electron app. See the main [README](../README.md#end-to-end-tests-playwright--electron) for how to run them.

## Layout

```
e2e/
  fixtures.ts            test.extend(): dataDir, seed, settings, anthropic, app, window, nudge, relaunch
  pages/                 page objects (one per area of the screen, composed in NudgePage)
  specs/                 one spec file per feature
  support/seed.ts        build the database before launch, with time travel
  support/mock-anthropic.ts   local stand-in for the Anthropic Messages API
  support/drag.ts        drag by a grip with the real mouse; can pause or scroll mid-drag
  mutation/              Stryker with a Playwright + Electron runner (mutation/README.md)
  intents/               Claude reaches plain-language goals through Playwright MCP (intents/README.md)
```

## Writing a test

```ts
import { test, expect, withData } from '../fixtures';

test.describe('Not now', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    s.touchOn(s.item('Write the newsletter'), [10]);
    s.touchOn(s.item('Fix the invoice template'), [6]);
  }));

  test('shows the next suggestion', async ({ nudge }) => {
    await nudge.upNext.notNow();
    await nudge.upNext.expectSuggesting('Fix the invoice template');
  });
});
```

- **Arrange with `withData`, not the UI.** Seed what the test needs, then only drive the UI for the behaviour under test.
- **Dates are relative.** `s.on(3)` or `s.touchOn(id, [3])` means three days ago at local noon, so tests never break at midnight or on a particular weekday.
- **Settings** go in with `test.use({ settings: { ... } })`, on top of `E2E_SETTINGS` in `fixtures.ts`. Those turn the next-up strip off, pin the light theme, and switch off everything that follows the clock, rotates by day or depends on past data: evening cards and nudges, daily variety, learned suggestions, celebrations (and the badge banner) and the evening check-in. Pass only what your test turns on, e.g. `{ learning: true }`. To show an evening card regardless of the clock, set its time to `'04:00'`, when the evening day starts.
- **Restarts:** call `const again = await relaunch()` to quit and reopen on the same data.
- **Other windows:** `QuickCapture.find(app)` and `Strip.find(app)`.
- **Window size:** `await nudge.page.setViewportSize({ width, height })`. [`specs/layout.spec.ts`](specs/layout.spec.ts) checks the page at 380, 720, 1280, 1920 and 2560px wide: no sideways scroll, the content reaches the right edge, and sections use enough columns.
- **Steps and history:** `s.steps(id, ['x Done one', '*A milestone', 'Next'])` adds steps (`x ` = done, `*` = milestone). `s.touchAtHour(id, [2, 3, 4], 23)` logs work at a given hour, for learning and insights.
- **Measurements, goals and socials:** `s.metric('Run', { unit: 'mi' })`, `s.log(id, 5, 3)` (5 three days ago), `s.goal('Run 100 miles', { metricId: id, target: 100 })` (runs from 50 days ago to 50 days ahead, so half the target is on pace), and `s.social('youtube', 'YouTube subscribers', [[40, 900], [1, 1000]])`.
- **AI:** queue replies with `anthropic.replyWithSteps(...)`, `anthropic.replyWithCheckIn(message, step)`, `anthropic.replyWithReview(message, [{ id, step }])` or `anthropic.replyWithError(401)`; assert on `anthropic.requests`. An unexpected call gets an error reply, so it can't pass silently. Call `useKeyStorage(app)` before saving a key, so it also works on machines without an OS keyring.
- **Assertions:** use web-first `expect(locator)` assertions (they wait). Use `expect.poll` for values read with `evaluate` or `allInnerTexts`. No fixed sleeps.

## Locators and `data-testid` conventions

1. **Role and accessible name first:** `getByRole('button', { name: 'Not now' })`, `getByLabel('Anthropic API key')`. This also keeps the app accessible. If a control has no text, give it an `aria-label`.
2. **`data-testid` for containers and repeated rows**, where a role isn't unique or meaningful. Kebab-case, named for what it *is*, never how it looks: `up-next`, not `violet-card`.
3. **Repeated rows** carry a testid plus their id: `data-testid="item-row" data-id="12"`. Pick a specific one by its text through the page object (`sections.row('Run')`).
4. **Scope inside the container**, then use roles: `page.getByTestId('up-next').getByRole('button', { name: 'Start 10 min' })`.
5. **CSS classes are a last resort** and only inside page objects, never in specs.

Current testids:

| Area | testid |
|---|---|
| Header | `theme-switch`, `menu-button`, `menu` |
| Up next | `up-next`, `energy`, `focus-clock`, `next-step-form`, `ai-steps`, `up-next-progress`, `check-in`, `music-on` |
| Dashboard | `pulse`, `streak`, `streak-freezes`, `streak-days`, `week-coverage`, `section-health`, `momentum` |
| Lists | `day-card` (holds `routines`, `done-today`, `week-glance` with `week-glance-fold`), `routine`, `done-chip`, `inbox`, `inbox-row`, `add-form`, `sections`, `section`, `item-row`, `view-goals`, `goal` (`number` with `goal-state` and `goal-text`, `number-form`), `new-goal`, `goal-progress`, `aim-card`, `brainstorm`, `idea`, `week-bar`, `day-title`, `day-task`, `day-log`, `log-weight`, `log-lift`, `log-run`, `task-edit`, `start-task`, `due`, `item-progress`, `steps`, `step-row` |
| Evenings | `evening-launch`, `wind-down`, `review-prompt`, `session-reward`, `earned-reward` (with `data-id`) |
| Overlays | `brain-dump`, `ai-helper`, `weekly-review` (`review-look-back`, `review-clear`, `park-row`, `review-look-ahead`, `focus-pick`, `focus-row`, `ai-review`), `rhythm-settings` (`reward-row`), `momentum-settings` (`theme-pick`, `badge`), `unlock`, `celebration`, `toast` |
| Tabs | `view-week`, `metric`, `metric-form`, `journal`, `social`, `social-row`, `view-trends`, `trend-card`, `insights`, `insight`, `view-year`, `year-day`, `year-grid` |
| Other windows | `quick-capture`, `next-up-strip` |

## Adding coverage for a new feature

1. Give each new panel or card a `data-testid`, and each repeated row one plus `data-id`.
2. Add a page object in `pages/` (or a getter on an existing one) and expose it from `NudgePage`.
3. Add `specs/<feature>.spec.ts`. Seed with `withData`; mock any network.
4. If the feature's logic lives in its own module, add it (with its specs) to [`mutation/targets.mjs`](mutation/targets.mjs) and run `npm run test:mutation -- <target>` to check the specs would catch a bug in it. See [`mutation/README.md`](mutation/README.md).
5. If the feature depends on time of day (like the evening launch), drive it from seeded data or a setting, not by waiting.
