import { test, expect, withData } from '../fixtures';
import { Strip } from '../pages/Strip';
import { readSettings } from '../support/seed';

test.describe('next-up strip', () => {
  test.use({ settings: { strip: true, theme: 'light', launch: false, windDown: false, nudgeStyle: 'off' } });
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    s.touchOn(s.item('Write the newsletter', { nextStep: 'Open the draft' }), [5]);
    s.touchOn(s.item('Tidy the studio', { nextStep: null }), [2]);
  }));

  test('shows the same pick as Up next, with its first step', async ({ app, nudge }) => {
    const strip = await Strip.find(app);
    await expect(strip.label).toHaveText('Start with');
    await expect(strip.title).toHaveText('Open the draft · Write the newsletter');
    await nudge.upNext.expectSuggesting('Write the newsletter');
  });

  test('starting from the strip starts the focus session in the main window too', async ({ app, nudge }) => {
    const strip = await Strip.find(app);
    await strip.button('Start a focus session on Write the newsletter').click();
    await expect(strip.label).toHaveText('Focusing');
    await expect(strip.title).toHaveText('Write the newsletter');
    // A 10 minute session, counting down (not just any m:ss: a broken countdown shows 0:00).
    await expect(strip.clock).toHaveText(/^(10:00|9:[0-5]\d)$/);
    await expect(nudge.upNext.clock).toBeVisible();

    await strip.button('Stop').click();
    await expect(nudge.upNext.nextStepForm).toBeVisible();
  });

  test('+ adds ten minutes to the running session', async ({ app }) => {
    const strip = await Strip.find(app);
    await strip.button('Start a focus session on Write the newsletter').click();
    await expect(strip.clock).toHaveText(/^(10:00|9:[0-5]\d)$/);
    await strip.button('Add 10 minutes').click();
    await expect(strip.clock).toHaveText(/^(20:00|19:[0-5]\d)$/);
  });

  test('a session ends on its own when the time is up', async ({ app }) => {
    const strip = await Strip.find(app);
    await strip.button('Start a focus session on Write the newsletter').click();
    await expect(strip.label).toHaveText('Focusing');
    // Bring the end time forward instead of waiting ten minutes; the timer's own schedule does the rest.
    await app.evaluate(() => {
      const timer = (globalThis as any).nudgeTimer;
      timer.state.endsAt = Date.now() + 300;
      timer.schedule();
    });
    await expect(strip.label).toHaveText('Done, that counts');
    await expect(strip.clock).toHaveText('✓');
    await expect(strip.button('Keep going for 10 more minutes')).toBeVisible();
  });

  test('Did it today logs the pick and moves on to the next one', async ({ app, nudge }) => {
    const strip = await Strip.find(app);
    await strip.button('Did it today').click();
    await expect(strip.label).toHaveText('Next');
    await expect(strip.title).toHaveText('Tidy the studio');
    await expect(nudge.doneToday.getByTestId('done-chip')).toHaveText(['Write the newsletter']);
  });

  test('Not now passes on the pick for now, here and in the main window', async ({ app, nudge }) => {
    const strip = await Strip.find(app);
    await expect(strip.title).toHaveText('Open the draft · Write the newsletter');
    await strip.button('Not now').click();
    await expect(strip.label).toHaveText('Next');
    await expect(strip.title).toHaveText('Tidy the studio');
    await nudge.upNext.expectSuggesting('Tidy the studio');
    // Passing isn't doing: nothing is logged.
    await expect(nudge.doneToday.getByTestId('done-chip')).toHaveCount(0);
  });

  test('Hide closes the strip and remembers it', async ({ app, dataDir }) => {
    const strip = await Strip.find(app);
    // The click closes the very window it lands in, so Playwright can see the page go away mid-click.
    // That's the expected outcome here; any other error still fails the test.
    const click = strip.button('Hide strip').click().catch((e) => { if (!/closed/.test(String(e))) throw e; });
    await Promise.all([strip.page.waitForEvent('close'), click]);
    await expect.poll(() => readSettings(dataDir).strip).toBe(false);
  });
});

test.describe('next-up strip, nothing to pick', () => {
  test.use({ settings: { strip: true } });

  test.describe('with a routine due', () => {
    test.use(withData((s) => { s.withoutStarterRoutine(); s.item('Stretch', { kind: 'task', repeatDays: [0, 1, 2, 3, 4, 5, 6], nextStep: null }); }));
    test('says routines are waiting and counts them', async ({ app }) => {
      const strip = await Strip.find(app);
      await expect(strip.title).toHaveText('Routines waiting');
      await expect(strip.badge).toHaveText('1 routine');
      await expect(strip.button(/^Start a focus session/)).toHaveCount(0);
    });
  });

  test.describe('when everything is done', () => {
    test.use(withData((s) => { s.withoutStarterRoutine(); }));
    test('says so, with no badge', async ({ app }) => {
      const strip = await Strip.find(app);
      await expect(strip.title).toHaveText('All caught up today');
      await expect(strip.badge).toBeHidden();
    });
  });

  test.describe('with a starting streak', () => {
    test.use(withData((s) => {
      s.withoutStarterRoutine();
      s.startOn(s.item('Finish the chorus', { section: 'Music', nextStep: 'Open the session' }), [2, 1]);
    }));

    test('shows the starting streak, lit once today counts', async ({ app }) => {
      const strip = await Strip.find(app);
      await expect(strip.startStreak).toHaveText('2d');
      await expect(strip.startStreak).toHaveAttribute('data-today', 'false');
      await strip.button('Start a focus session on Finish the chorus').click();
      await strip.button('Stop').click();
      await expect(strip.startStreak).toHaveText('3d');
      await expect(strip.startStreak).toHaveAttribute('data-today', 'true');
    });
  });
});
