import { expect, type Locator, type Page } from '@playwright/test';

/** The evening launch card: project time, energy, one personal project. Replaces Up next until done. */
export class EveningLaunch {
  readonly root: Locator;
  readonly item: Locator;
  readonly step: Locator;
  readonly felt: Locator;
  readonly rewards: Locator;
  constructor(private readonly page: Page) {
    this.root = page.getByTestId('evening-launch');
    this.item = this.root.locator('.ev-item');
    this.step = this.root.locator('.ev-step');
    this.felt = this.root.locator('.ev-felt');
    this.rewards = this.root.locator('.ev-rewards');
  }
  button(name: string | RegExp) { return this.root.getByRole('button', { name, exact: typeof name === 'string' }); }
  energy(level: 'Low' | 'OK' | 'Charged') { return this.root.getByRole('radiogroup', { name: 'Energy tonight' }).getByRole('button', { name: level, exact: true }); }
  async start() { await this.root.getByRole('button', { name: /^Start \d+ min$/ }).click(); }
  async notTonight() { await this.button('Not tonight').click(); }
}

/** The wind-down card: what moved today, a journal line and tomorrow's first step. */
export class WindDown {
  readonly root: Locator;
  readonly heading: Locator;
  readonly journal: Locator;
  readonly step: Locator;
  constructor(private readonly page: Page) {
    this.root = page.getByTestId('wind-down');
    this.heading = this.root.locator('.ev-title');
    this.journal = this.root.getByLabel('One line for the journal (optional)');
    this.step = this.root.getByLabel(/^Tomorrow's first step for/);
  }
  async save() { await this.root.getByRole('button', { name: 'Save and wind down' }).click(); await expect(this.root).toBeHidden(); }
  async skip() { await this.root.getByRole('button', { name: 'Skip tonight' }).click(); }
}

/** The weekly review panel (Weekly review in the nav, or the prompt on Sunday/Monday). */
export class WeeklyReview {
  readonly root: Locator;
  readonly prompt: Locator;
  readonly lookBack: Locator;
  readonly clear: Locator;
  readonly lookAhead: Locator;
  constructor(private readonly page: Page) {
    this.root = page.getByTestId('weekly-review');
    this.prompt = page.getByTestId('review-prompt');
    this.lookBack = this.root.getByTestId('review-look-back');
    this.clear = this.root.getByTestId('review-clear');
    this.lookAhead = this.root.getByTestId('review-look-ahead');
  }
  pick(title: string) { return this.lookAhead.getByTestId('focus-pick').filter({ hasText: title }); }
  focusRow(title: string) { return this.lookAhead.getByTestId('focus-row').filter({ hasText: title }); }
  parkRow(title: string) { return this.clear.getByTestId('park-row').filter({ hasText: title }); }
  async finish() { await this.root.getByRole('button', { name: 'Start the week' }).click(); await expect(this.root).toBeHidden(); }
}

/** Settings → Evenings & rewards: times, nudges and the reward menu. */
export class RhythmSettings {
  readonly root: Locator;
  readonly rewards: Locator;
  constructor(private readonly page: Page) {
    this.root = page.getByTestId('rhythm-settings');
    this.rewards = this.root.getByTestId('reward-row');
  }
  async addReward(label: string, size: 'Small' | 'Medium' | 'Big') {
    await this.root.getByLabel('New reward', { exact: true }).fill(label);
    await this.root.getByLabel('New reward size').selectOption({ label: size });
    await this.root.getByRole('button', { name: 'Add', exact: true }).click();
  }
  timeBar() { return this.root.getByLabel('Time bar'); }
  nudge(style: 'Off' | 'Gentle' | 'Firm' | 'Compare both') { return this.root.getByRole('radiogroup', { name: 'Nudge style' }).getByRole('button', { name: style, exact: true }); }
  async close() { await this.page.getByTestId('settings').getByRole('button', { name: 'Done', exact: true }).click(); await expect(this.root).toBeHidden(); }
}

/** The evening time bar at the top of Today: project time left until wind-down, with tonight's sessions as blocks. */
export class TimeBar {
  readonly root: Locator;
  readonly left: Locator;
  readonly focused: Locator;
  readonly meter: Locator;
  readonly blocks: Locator;
  constructor(page: Page) {
    this.root = page.getByTestId('time-bar');
    this.left = this.root.locator('#timebarLeft');
    this.focused = this.root.locator('#timebarFocus');
    this.meter = this.root.getByRole('meter', { name: 'Project time left' });
    this.blocks = this.root.getByTestId('time-bar-block');
  }
}
