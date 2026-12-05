import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, withData } from '../fixtures';

// A project can carry the work it opens: Start opens it, so "open the file" is done for you.
test.describe('Start opens the work', () => {
  test.use(withData((s) => { s.withoutStarterRoutine(); s.touchOn(s.item('Finish the song', { section: 'Music' }), [12]); }));

  async function spyOnShell(app: import('@playwright/test').ElectronApplication) {
    await app.evaluate(({ shell }) => {
      const g = globalThis as any;
      g.openedPaths = []; g.openedUrls = [];
      shell.openPath = async (p: string) => { g.openedPaths.push(p); return ''; };
      shell.openExternal = async (u: string) => { g.openedUrls.push(u); };
    });
  }

  test('a file set in the edit panel opens when you Start, and Up next says so', async ({ app, nudge }) => {
    await spyOnShell(app);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nudge-work-')), 'song.als');
    fs.writeFileSync(file, '');

    const field = (await nudge.sections.edit('Finish the song')).getByLabel('Start opens');
    await field.fill(`"${file}"`); // pasted from "Copy as path", quotes and all
    await field.press('Tab');
    await expect(nudge.upNext.root.getByTestId('work-on')).toHaveText('↗ song.als');

    await nudge.upNext.startButton.click();
    await expect(nudge.upNext.clock).toBeVisible();
    await expect.poll(() => app.evaluate(() => (globalThis as any).openedPaths)).toEqual([file]);
  });

  test('a web link opens in the browser', async ({ app, nudge }) => {
    await spyOnShell(app);
    const field = (await nudge.sections.edit('Finish the song')).getByLabel('Start opens');
    await field.fill('https://www.notion.so/song-notes');
    await field.press('Tab');
    await expect(nudge.upNext.root.getByTestId('work-on')).toHaveText('↗ notion.so');
    await nudge.upNext.startButton.click();
    await expect.poll(() => app.evaluate(() => (globalThis as any).openedUrls)).toEqual(['https://www.notion.so/song-notes']);
  });

  test('a file that no longer exists does not open anything', async ({ app, nudge }) => {
    await spyOnShell(app);
    const field = (await nudge.sections.edit('Finish the song')).getByLabel('Start opens');
    await field.fill('C:\\nowhere\\gone.als');
    await field.press('Tab');
    await expect(nudge.upNext.root.getByTestId('work-on')).toHaveText('↗ gone.als');
    await nudge.upNext.startButton.click();
    await expect(nudge.upNext.clock).toBeVisible();
    expect(await app.evaluate(() => (globalThis as any).openedPaths)).toEqual([]);
  });

  test('the square Start on the card opens the link and moves it to Ongoing, without a timer', async ({ app, nudge }) => {
    await spyOnShell(app);
    await nudge.sections.setStage('Finish the song', 'New');
    const field = (await nudge.sections.edit('Finish the song')).getByLabel('Start opens');
    await field.fill('https://www.notion.so/song-notes');
    await field.press('Tab');
    await expect(nudge.sections.startButton('Finish the song')).toHaveAttribute('title', /opens notion\.so/);
    await nudge.sections.start('Finish the song');
    // The first personal start of the day: the starting streak's moment comes with it.
    await nudge.toast.expectMessage("Day 1 of starting. The hard part's done. Opening notion.so");
    await expect(nudge.sections.meter('Finish the song').getByRole('radio', { checked: true })).toHaveText('Ongoing');
    await expect.poll(() => app.evaluate(() => (globalThis as any).openedUrls)).toEqual(['https://www.notion.so/song-notes']);
    await expect(nudge.upNext.clock).toBeHidden();
  });
});
