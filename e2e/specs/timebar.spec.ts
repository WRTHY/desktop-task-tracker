import { test, expect, withData } from '../fixtures';
import { Strip } from '../pages/Strip';
import { readSettings } from '../support/seed';
import type { Seeder } from '../support/seed';

// The bar follows the clock, so the evening is stretched over the whole day: project time from
// 04:00 (when the evening day starts) to a wind-down at 03:59, the very end of it. Whatever the real
// time, it's project time, and the wind-down card itself stays away.
const BASE = { strip: false, theme: 'light', launch: false, nudgeStyle: 'off' };
const ALL_EVENING = { ...BASE, projectTime: '04:00', windDown: true, windDownTime: '03:59' };
const LEFT = /^(\d+ h( \d+ min)?|\d+ min) until wind-down$/;

const tonight = (s: Seeder) => {
  s.withoutStarterRoutine();
  const song = s.item('Finish the song', { section: 'Music', nextStep: 'Open the session' });
  s.touchOn(song, [3]);
  s.session(song, 25); // a pomodoro round, finished just now
};

test.describe('evening time bar', () => {
  test.use({ ...withData(tonight), settings: ALL_EVENING });

  test('shows the time left until wind-down, with tonight\'s round as a block', async ({ nudge }) => {
    await expect(nudge.timeBar.root).toBeVisible();
    await expect(nudge.timeBar.left).toHaveText(LEFT);
    await expect(nudge.timeBar.meter).toHaveAttribute('aria-valuemax', '1439');
    await expect(nudge.timeBar.meter).toHaveAttribute('aria-valuetext', LEFT);
    await expect(nudge.timeBar.blocks).toHaveCount(1);
    await expect(nudge.timeBar.focused).toHaveText('25 min focused');
    // It sits beside the evening, not in place of anything: Up next is still there.
    await expect(nudge.upNext.root).toBeVisible();
    await expect(nudge.windDown.root).toBeHidden();
  });

  test('the Time bar switch turns it off, and it stays off after a restart', async ({ nudge, relaunch, dataDir }) => {
    await nudge.openSettings('Evenings & rewards');
    await expect(nudge.rhythmSettings.timeBar()).toBeChecked();
    await nudge.rhythmSettings.timeBar().uncheck();
    await nudge.rhythmSettings.close();
    await expect(nudge.timeBar.root).toBeHidden();
    await expect.poll(() => readSettings(dataDir).timeBar).toBe(false);

    const again = await relaunch();
    await expect(again.upNext.root).toBeVisible();
    await expect(again.timeBar.root).toBeHidden();
  });
});

test.describe('evening time bar outside project time', () => {
  test.use({ ...withData(tonight), settings: { ...BASE, windDown: false } });

  test('stays away with wind-down off, and its switch waits for wind-down', async ({ nudge }) => {
    await expect(nudge.upNext.root).toBeVisible();
    await expect(nudge.timeBar.root).toBeHidden();
    await nudge.openSettings('Evenings & rewards');
    await expect(nudge.rhythmSettings.timeBar()).toBeDisabled();
  });
});

test.describe('evening time bar on the strip', () => {
  test.use({ ...withData(tonight), settings: { ...ALL_EVENING, strip: true } });

  test('runs along the strip and keeps going quietly through a focus session', async ({ app }) => {
    const strip = await Strip.find(app);
    await expect(strip.timeBar).toBeVisible();
    await expect(strip.timeBar).toHaveAttribute('title', LEFT);
    await expect(strip.timeBar.getByTestId('time-bar-block')).toHaveCount(1);

    await strip.button('Start a focus session on Finish the song').click();
    await expect(strip.label).toHaveText('Focusing');
    await expect(strip.timeBar).toBeVisible();
  });
});
