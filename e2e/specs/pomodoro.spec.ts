import { test, expect, withData } from '../fixtures';

const finishTimer = (app: import('@playwright/test').ElectronApplication) => app.evaluate(() => (globalThis as any).nudgeTimer.finish());

test.describe('pomodoro', () => {
  test.use({ settings: { pomodoro: true } });
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    s.touchOn(s.item('Finish the song', { section: 'Music', nextStep: 'Open the session' }), [4]);
  }));

  test('25 minute rounds, a break in between, and the next round in one click', async ({ app, nudge }) => {
    await expect(nudge.upNext.startButton).toHaveText('Start 25 min');
    await nudge.upNext.start();
    await expect(nudge.upNext.root.locator('.next-label .chip')).toHaveText('Round 1');
    await expect(nudge.upNext.root.getByTestId('pomo-dots')).toHaveAttribute('aria-label', '0 of 4 rounds done');

    await finishTimer(app);
    await nudge.upNext.button('Take a 5 min break').click();
    await expect(nudge.upNext.root.locator('.next-label')).toContainText('Break after round 1');
    await expect(nudge.upNext.clock.locator('#clock')).toHaveText(/^(5:00|4:5\d)$/);
    await expect(nudge.upNext.root.getByTestId('pomo-dots')).toHaveAttribute('aria-label', '1 of 4 rounds done');
    // Round 1 was 25 minutes of focus: 35 more to the big reward.
    await expect(nudge.upNext.root.getByTestId('pomo-toward')).toContainText('more earns');

    await finishTimer(app);
    await expect(nudge.upNext.root.locator('.next-label')).toContainText("Break's over");
    await nudge.upNext.button('Start round 2 · 25 min').click();
    await expect(nudge.upNext.root.locator('.next-label .chip')).toHaveText('Round 2');
    await expect(nudge.upNext.clock.locator('#clock')).toHaveText(/^(25:00|24:5\d)$/);
  });

  test('Stop for now during a break ends it and asks for the next step', async ({ app, nudge }) => {
    await nudge.upNext.start();
    await finishTimer(app);
    await nudge.upNext.button('Take a 5 min break').click();
    await nudge.upNext.button('Stop for now').click();
    await expect(nudge.upNext.nextStepForm).toBeVisible();
  });

  test('switches on and off in Settings, and greys out the focus length', async ({ nudge }) => {
    await nudge.openSettings('General');
    await expect(nudge.settings.getByLabel('Pomodoro', { exact: true })).toBeChecked();
    await nudge.settings.getByLabel('Pomodoro', { exact: true }).uncheck();
    await nudge.closeSettings();
    await expect(nudge.upNext.startButton).toHaveText('Start 10 min');
  });
});

test.describe('picking the timer where you start', () => {
  test.use(withData((s) => { s.withoutStarterRoutine(); s.item('Write the newsletter', { section: 'Work', nextStep: 'Open the draft' }); }));

  test('Up next switches between a plain session and pomodoro, and Settings follows', async ({ nudge }) => {
    const pick = nudge.upNext.root.getByTestId('timer-pick');
    await expect(nudge.upNext.startButton).toHaveText('Start 10 min');
    await pick.getByRole('radio', { name: 'Pomodoro' }).click();
    await expect(nudge.upNext.startButton).toHaveText('Start 25 min');
    await expect(pick.getByRole('radio', { name: 'Pomodoro' })).toHaveAttribute('aria-checked', 'true');
    await nudge.openSettings('General');
    await expect(nudge.settings.getByLabel('Pomodoro', { exact: true })).toBeChecked();
    await nudge.closeSettings();
    await pick.getByRole('radio', { name: '10 min' }).click();
    await expect(nudge.upNext.startButton).toHaveText('Start 10 min');
  });

  test("Start on a card offers a round right away, and No timer leaves it be", async ({ nudge }) => {
    await nudge.sections.start('Write the newsletter');
    await expect(nudge.upNext.root).toContainText('You started it');
    await nudge.upNext.root.getByTestId('timer-pick').getByRole('radio', { name: 'Pomodoro' }).click();
    await nudge.upNext.button('Start round 1 · 25 min').click();
    await expect(nudge.upNext.clock.locator('#clock')).toHaveText(/^(25:00|24:5\d)$/);
    await expect(nudge.upNext.root.locator('.next-label .chip')).toHaveText('Round 1');
    await nudge.upNext.button('Stop (still counts)').click();
    await expect(nudge.upNext.nextStepForm).toBeVisible();
  });

  test('No timer puts Up next back', async ({ nudge }) => {
    await nudge.sections.start('Write the newsletter');
    await nudge.upNext.button('No timer').click();
    await expect(nudge.upNext.root).not.toContainText('You started it');
    await expect(nudge.upNext.clock).toHaveCount(0);
  });
});

test.describe('without pomodoro', () => {
  test.use(withData((s) => { s.withoutStarterRoutine(); s.item('Write the newsletter', { section: 'Work', nextStep: 'Open the draft' }); }));
  test('a finished session offers no break', async ({ app, nudge }) => {
    await nudge.upNext.start();
    await finishTimer(app);
    await expect(nudge.upNext.button('Keep going, +10 min')).toBeVisible();
    await expect(nudge.upNext.root.getByRole('button', { name: /break/ })).toHaveCount(0);
  });
});

test.describe('focus screen', () => {
  test.use({ settings: { pomodoro: true, artFocus: true } });
  test.use(withData((s) => { s.withoutStarterRoutine(); s.item('Finish the song', { section: 'Music', nextStep: 'Open the session' }); }));

  test('covers the app while a round runs, names the painting at the end, and steps back for the break', async ({ app, nudge }) => {
    const cover = nudge.page.getByTestId('focus-cover');
    await nudge.upNext.start();
    await expect(cover).toBeVisible();
    await expect(cover.getByTestId('cover-time')).toHaveText(/^(25:00|24:5\d)$/);
    await expect(cover.getByTestId('cover-caption')).toHaveText('A painting comes together, piece by piece, as you work.');
    // Offline in tests, so it paints its own colour study.
    await expect(cover).toHaveAttribute('data-source', 'study');
    await expect(cover.getByTestId('cover-art')).toHaveClass(/ready/);

    await finishTimer(app);
    await expect(cover.getByTestId('cover-time')).toHaveText('25 minutes done');
    await expect(cover.getByTestId('cover-caption')).toContainText('A colour study painted by Nudge');
    await cover.getByRole('button', { name: 'Take a 5 min break' }).click();
    await expect(cover).toBeHidden();
    await expect(nudge.upNext.root.locator('.next-label')).toContainText('Break after round 1');
  });

  test('Esc goes back to the app with the timer still running, and Focus screen brings it back', async ({ nudge }) => {
    const cover = nudge.page.getByTestId('focus-cover');
    await nudge.upNext.start();
    await expect(cover).toBeVisible();
    await nudge.page.keyboard.press('Escape');
    await expect(cover).toBeHidden();
    await expect(nudge.upNext.clock).toBeVisible();
    await nudge.upNext.button('Focus screen').click();
    await expect(cover).toBeVisible();
    await cover.hover();
    await nudge.page.mouse.move(10, 10);
    await cover.getByRole('button', { name: 'Stop (still counts)' }).click();
    await expect(cover).toBeHidden();
    await expect(nudge.upNext.nextStepForm).toBeVisible();
  });

  test('can be switched off in Settings', async ({ nudge }) => {
    await nudge.openSettings('General');
    await nudge.settings.getByLabel('Focus screen', { exact: true }).uncheck();
    await nudge.closeSettings();
    await nudge.upNext.start();
    await expect(nudge.page.getByTestId('focus-cover')).toBeHidden();
  });
});
