import { test, expect, withData } from '../fixtures';
import type { Seeder } from '../support/seed';

// Evening cards follow the clock. A time of 04:00 is the start of the "evening day", so a card set
// to 04:00 shows whatever the real time is.
const BASE = { strip: false, theme: 'light', launch: false, windDown: false, nudgeStyle: 'off' };
const ALWAYS = '04:00';

// A stale work project and a quieter personal one: the evening pick skips work.
const evening = (s: Seeder) => {
  s.withoutStarterRoutine();
  const report = s.item('Quarterly report', { section: 'Work' });
  const song = s.item('Finish the song', { section: 'Music', nextStep: 'Open the session' });
  s.touchOn(report, [10]).touchOn(song, [5]);
};

test.describe('evening launch', () => {
  test.use({ ...withData(evening), settings: { ...BASE, launch: true, projectTime: ALWAYS, showEnergy: true } });

  test('offers one personal project in place of Up next, and Start begins the session', async ({ nudge }) => {
    await expect(nudge.launch.root).toBeVisible();
    await expect(nudge.launch.item).toHaveText('Finish the song');
    await expect(nudge.launch.step).toContainText('Open the session');
    await expect(nudge.launch.rewards).toContainText('10 minutes earns A cold drink');
    await expect(nudge.upNext.root).toBeHidden();
    await expect(nudge.energy).toBeHidden();

    await nudge.launch.energy('Charged').click();
    await expect(nudge.launch.energy('Charged')).toHaveAttribute('aria-pressed', 'true');

    await nudge.launch.start();
    await expect(nudge.upNext.clock).toBeVisible();
    await expect(nudge.upNext.title).toHaveText('Finish the song');
    await expect(nudge.launch.root).toBeHidden();
  });

  test('Not tonight puts Up next back, and it stays dismissed after a restart', async ({ nudge, relaunch }) => {
    await nudge.launch.notTonight();
    await expect(nudge.launch.root).toBeHidden();
    await nudge.upNext.expectSuggesting('Quarterly report');
    const again = await relaunch();
    await expect(again.launch.root).toBeHidden();
  });

  test('Something else passes on the pick for tonight', async ({ nudge }) => {
    await nudge.launch.button('Something else').click();
    await expect(nudge.launch.item).toHaveText('Quarterly report');
    await nudge.toast.expectMessage('Passed on Finish the song for tonight');
  });
});

test.describe('evening launch: your own words from last time', () => {
  test.use({
    ...withData((s) => { evening(s); s.session(s.item('Write lyrics', { section: 'Music' }), 12, 'Glad I started, it flowed'); }),
    settings: { ...BASE, launch: true, projectTime: ALWAYS },
  });

  test('shows how a session in that section felt', async ({ nudge }) => {
    await expect(nudge.launch.felt).toContainText('Glad I started, it flowed');
  });
});

test.describe('wind-down', () => {
  test.use({
    ...withData((s) => { s.withoutStarterRoutine(); s.touchOn(s.item('Finish the song', { section: 'Music' }), [0]); }),
    settings: { ...BASE, windDown: true, windDownTime: ALWAYS },
  });

  test('shows what moved, saves a journal line and tomorrow\'s first step', async ({ nudge }) => {
    await expect(nudge.windDown.heading).toHaveText('1 thing moved today');
    await expect(nudge.windDown.step).toHaveValue('Open the file');
    await nudge.windDown.journal.fill('Chorus finally works');
    await nudge.windDown.step.fill('Record the second verse');
    await nudge.windDown.save();
    await nudge.toast.expectMessage("Good night. Tomorrow's start is ready.");
    await expect.poll(() => nudge.sections.nextStep('Finish the song')).toBe('Record the second verse');
    await nudge.goTo('Progress');
    await expect(nudge.page.getByTestId('journal').locator('#jEvents')).toHaveValue(/: Chorus finally works$/);
  });
});

test.describe('weekly review', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    s.touchOn(s.item('Quarterly report', { section: 'Work' }), [2]);
    s.touchOn(s.item('Website', { section: 'Personal' }), [9]);
    s.touchOn(s.item('Old podcast idea', { section: 'Personal' }), [40]);
  }));

  test('looks back, parks a dead project and sets a focus project with a step', async ({ nudge }) => {
    await nudge.openReview();
    await expect(nudge.review.lookBack).toContainText('1 thing moved');

    await nudge.review.parkRow('Old podcast idea').getByRole('button', { name: 'Park' }).click();
    await expect(nudge.review.parkRow('Old podcast idea').getByRole('button', { name: 'Unpark' })).toBeVisible();

    await nudge.review.pick('Website').click();
    await expect(nudge.review.pick('Website')).toHaveAttribute('aria-pressed', 'true');
    await nudge.review.focusRow('Website').getByLabel('First step for Website').fill('Sketch the home page');
    await nudge.review.finish();
    await nudge.toast.expectMessage('Fresh week. 1 focus project set.');
    await expect(nudge.page.locator('#view-today')).toBeVisible();

    await nudge.upNext.expectSuggesting('Website');
    await expect(nudge.upNext.reason).toContainText("this week's focus projects");
    await expect(nudge.upNext.firstStep).toHaveText('Sketch the home page');
    await expect(nudge.sections.row('Website')).toHaveAttribute('data-marks', 'focus');
    await expect(nudge.sections.row('Old podcast idea')).toHaveAttribute('data-marks', 'parked');
  });
});

test.describe('rewards', () => {
  test.use(withData((s) => { s.withoutStarterRoutine(); s.session(s.item('Finish the song', { section: 'Music' }), 15); }));

  test('a 15-minute session earned a small reward, ticked off once enjoyed', async ({ nudge }) => {
    const chip = nudge.doneToday.getByTestId('earned-reward');
    await expect(chip).toHaveText('A cold drink');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await nudge.toast.expectMessage('Enjoy A cold drink. You earned it.');
  });

  test('the reward menu can be edited and keeps after a restart', async ({ nudge, relaunch }) => {
    await nudge.openSettings('Evenings & rewards');
    await nudge.rhythmSettings.addReward('A Spindrift', 'Small');
    await expect(nudge.rhythmSettings.rewards.last().getByLabel('Reward')).toHaveValue('A Spindrift');
    await nudge.rhythmSettings.nudge('Gentle').click();
    await expect(nudge.rhythmSettings.nudge('Gentle')).toHaveAttribute('aria-pressed', 'true');
    await nudge.rhythmSettings.close();

    const again = await relaunch();
    await again.openSettings('Evenings & rewards');
    await expect(again.rhythmSettings.rewards.last().getByLabel('Reward')).toHaveValue('A Spindrift');
    await expect(again.rhythmSettings.nudge('Gentle')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('stuck', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    const song = s.item('Finish the song', { section: 'Music' });
    s.touchOn(song, [10]).touchOn(s.item('Website', { section: 'Personal' }), [4]);
    // Three passes, the last one long enough ago that it's back on Up next.
    s.on(3).skip(song).on(2).skip(song).on(1).skip(song).on(0);
  }));

  test('after three passes, asks what is in the way; Not now rests it for a few days', async ({ nudge }) => {
    await expect(nudge.upNext.title).toHaveText('Finish the song');
    await expect(nudge.upNext.reason).toHaveText('This one keeps sliding, which happens. What would make it easier?');
    await nudge.upNext.button('Not now').click();
    await nudge.toast.expectMessage('Finish the song is resting for 3 days. No penalty.');
    await nudge.upNext.expectSuggesting('Website');
  });

  test('Too big, without the AI helper, opens the first step to make it smaller', async ({ nudge }) => {
    await nudge.upNext.button('Too big').click();
    await expect(nudge.upNext.root.getByLabel('Next tiny step')).toBeFocused();
    await nudge.toast.expectMessage('Make the first step so small it feels silly.');
  });

  test('Boring turns it into a 5-minute race', async ({ nudge }) => {
    await nudge.upNext.button('Boring').click();
    await expect(nudge.upNext.startButton).toHaveText('Start 5 min');
  });
});

test.describe('welcome back', () => {
  test.use(withData((s) => { s.withoutStarterRoutine(); s.touchOn(s.item('Finish the song', { section: 'Music', nextStep: null }), [20]); }));

  test('a dropped project comes back as a fresh start, not a guilt count', async ({ nudge }) => {
    await expect(nudge.upNext.root.locator('.next-label')).toContainText('Welcome back');
    await expect(nudge.upNext.reason).toHaveText('No catching up needed. Just one small way back in.');
    await expect(nudge.upNext.root.getByLabel("What's the smallest way back in?")).toBeVisible();
  });
});
