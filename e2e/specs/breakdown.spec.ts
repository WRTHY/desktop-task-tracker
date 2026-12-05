import { test, expect, withData } from '../fixtures';
import type { Page } from '@playwright/test';

// "Break it down for me" with no API key: starter moves, plus Ask Claude by copy and paste.
// Nothing here reaches the network: the clipboard and the browser are stubbed.

/** Record what the app copies and opens, without touching the real clipboard or browser. */
async function stubOutside(page: Page, app: import('@playwright/test').ElectronApplication) {
  await page.evaluate(() => {
    (window as any).copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).copied.push(t); } } });
  });
  await app.evaluate(({ shell }) => {
    (globalThis as any).opened = [];
    shell.openExternal = async (u: string) => { (globalThis as any).opened.push(u); };
  });
}

test.describe('free break it down (no API key)', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    s.item('Finish the remix', { section: 'Music', nextStep: null });
  }));

  test('offers starter moves for the kind of project, and Use saves the first step', async ({ nudge, anthropic }) => {
    await nudge.upNext.expectSuggesting('Finish the remix');
    await nudge.upNext.breakItDown();
    await expect(nudge.upNext.aiSteps).toContainText('Starter moves for music');
    await expect(nudge.upNext.aiStep(0)).toContainText("Open the session. That's it.");
    await nudge.upNext.aiStep(0).getByRole('button', { name: 'Use as first step' }).click();
    await expect(nudge.upNext.firstStep).toHaveText("Open the session. That's it.");
    await expect(nudge.upNext.aiSteps).toHaveCount(0);
    expect(anthropic.requests).toHaveLength(0);
  });

  test('Ask Claude copies a prompt and opens Claude with it', async ({ app, nudge }) => {
    await stubOutside(nudge.page, app);
    await nudge.upNext.breakItDown();
    await nudge.upNext.askClaude.getByRole('button', { name: 'Copy prompt and open Claude' }).click();
    await nudge.toast.expectMessage(/Prompt copied/);

    const copied = await nudge.page.evaluate(() => (window as any).copied as string[]);
    expect(copied).toHaveLength(1);
    expect(copied[0]).toContain('Project: Finish the remix');
    expect(copied[0]).toContain('Area of life: Music');
    expect(copied[0]).toContain('one per line');

    await expect.poll(() => app.evaluate(() => (globalThis as any).opened as string[])).toHaveLength(1);
    const [url] = await app.evaluate(() => (globalThis as any).opened as string[]);
    expect(url.startsWith('https://claude.ai/new?q=')).toBe(true);
    expect(decodeURIComponent(url.split('?q=')[1])).toBe(copied[0]);
  });

  test("a pasted reply becomes steps, and Save all keeps them on the project", async ({ nudge, relaunch }) => {
    await nudge.upNext.breakItDown();
    await nudge.upNext.pasteClaudeReply("Here's a plan:\n1. **Open the remix session**\n2. Solo the vocal\n- Bounce a rough mix");
    await expect(nudge.upNext.aiSteps).toContainText('From Claude');
    await expect(nudge.upNext.aiSteps.locator('li')).toHaveCount(3);
    await expect(nudge.upNext.aiStep(1)).toContainText('Solo the vocal');
    await expect(nudge.upNext.askClaude).toHaveCount(0);

    await nudge.upNext.aiSteps.getByRole('button', { name: 'Save all as steps' }).click();
    await nudge.toast.expectMessage(/3 steps saved/);
    await expect(nudge.upNext.firstStep).toHaveText('Open the remix session');
    await expect(nudge.upNext.root.getByTestId('up-next-progress')).toContainText('0 of 3 steps');

    const again = await relaunch();
    await expect(again.upNext.firstStep).toHaveText('Open the remix session');
    await expect(again.upNext.root.getByTestId('up-next-progress')).toContainText('0 of 3 steps');
  });

  test('a paste with no steps in it says so and keeps the box open', async ({ nudge }) => {
    await nudge.upNext.breakItDown();
    await nudge.upNext.pasteClaudeReply('Steps:\n\n');
    await nudge.toast.expectMessage(/Couldn't find any steps/);
    await expect(nudge.upNext.askClaude).toBeVisible();
  });
});

test.describe('free break it down in the stuck flow', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    const song = s.item('Finish the song', { section: 'Music' });
    s.touchOn(song, [10]);
    s.on(3).skip(song).on(2).skip(song).on(1).skip(song).on(0);
  }));

  test('Too big opens the step to shrink, with starter moves underneath', async ({ nudge }) => {
    await nudge.upNext.button('Too big').click();
    await expect(nudge.upNext.root.getByLabel('Next tiny step')).toBeFocused();
    await expect(nudge.upNext.aiSteps).toContainText('Starter moves for music');
    await expect(nudge.upNext.askClaude).toBeVisible();
  });
});

test.describe('free break it down on the evening launch', () => {
  test.use({
    ...withData((s) => {
      s.withoutStarterRoutine();
      s.touchOn(s.item('Finish the song', { section: 'Music', nextStep: null }), [5]);
    }),
    settings: { strip: false, theme: 'light', launch: true, windDown: false, nudgeStyle: 'off', projectTime: '04:00' },
  });

  test('Break it down shows starter moves, and Use saves the first step', async ({ nudge }) => {
    await expect(nudge.launch.root).toBeVisible();
    await nudge.launch.button('Break it down').click();
    const box = nudge.launch.root.getByTestId('ai-steps');
    await expect(box).toContainText('Starter moves for music');
    await expect(box.getByTestId('ask-claude')).toBeVisible();
    await box.locator('li').first().getByRole('button', { name: 'Use as first step' }).click();
    await expect(nudge.launch.step).toContainText("Open the session. That's it.");
  });
});
