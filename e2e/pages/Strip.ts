import type { ElectronApplication, Locator, Page } from '@playwright/test';

/** The slim always-on-top "Next up" strip. It is its own window. */
export class Strip {
  readonly root: Locator;
  readonly label: Locator;
  readonly title: Locator;
  readonly clock: Locator;
  readonly badge: Locator;
  /** The evening time bar: a hairline along the bottom edge during project time. */
  readonly timeBar: Locator;
  constructor(readonly page: Page) {
    this.root = page.getByTestId('next-up-strip');
    this.label = page.locator('#label');
    this.title = page.locator('#title');
    this.clock = page.locator('#clock');
    this.badge = page.locator('#badge');
    this.timeBar = page.getByTestId('time-bar');
  }
  static async find(app: ElectronApplication) {
    const isStrip = (p: Page) => p.url().endsWith('/renderer/strip.html');
    const page = app.windows().find(isStrip) ?? (await app.waitForEvent('window', { predicate: isStrip }));
    await page.waitForLoadState('domcontentloaded');
    return new Strip(page);
  }
  button(name: string | RegExp) { return this.root.getByRole('button', { name }); }
}
