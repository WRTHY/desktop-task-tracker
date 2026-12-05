import { expect, type Locator, type Page } from '@playwright/test';

/** The "Up next" hero card: the one suggestion, its first step, and the focus timer when running. */
export class UpNextCard {
  readonly root: Locator;
  readonly title: Locator;
  readonly reason: Locator;
  readonly firstStep: Locator;
  readonly firstStepInput: Locator;
  readonly startButton: Locator;
  readonly clock: Locator;
  readonly aiSteps: Locator;
  readonly nextStepForm: Locator;

  constructor(private readonly page: Page) {
    this.root = page.getByTestId('up-next');
    this.title = this.root.locator('.next-title');
    this.reason = this.root.locator('.next-why');
    this.firstStep = this.root.locator('.step-text');
    this.firstStepInput = this.root.getByLabel("First, what's a 2-minute first move?");
    this.startButton = this.root.getByRole('button', { name: /^Start \d+ min$/ });
    this.clock = this.root.getByTestId('focus-clock');
    this.aiSteps = this.root.getByTestId('ai-steps');
    this.nextStepForm = this.root.getByTestId('next-step-form');
  }

  async expectSuggesting(title: string) {
    await expect(this.root.locator('.next-label')).toContainText('Up next');
    await expect(this.title).toHaveText(title);
  }

  button(name: string | RegExp) { return this.root.getByRole('button', { name, exact: typeof name === 'string' }); }

  /** Not now: passes for a few hours. The toast then offers "Not today" for the rest of the day. */
  async notNow() { await this.button('Not now').click(); }
  async notToday() { await this.notNow(); await this.page.getByTestId('toast').getByRole('button', { name: 'Not today' }).click(); }
  async didIt() { await this.root.getByRole('button', { name: /^(Did it today|Done)$/ }).click(); }

  async guess(label: '15m' | '30m' | '1h' | '2h+') {
    await this.root.getByRole('group', { name: 'Optional: guess how long this takes' }).getByRole('button', { name: label, exact: true }).click();
  }

  async saveFirstStep(text: string) {
    await this.firstStepInput.fill(text);
    await this.firstStepInput.press('Enter');
  }

  async start() { await this.startButton.click(); await expect(this.clock).toBeVisible(); }
  async stop() { await this.button('Stop (still counts)').click(); await expect(this.nextStepForm).toBeVisible(); }

  async saveNextStep(text: string) {
    await this.nextStepForm.getByLabel(/next tiny step/).fill(text);
    await this.nextStepForm.getByRole('button', { name: 'Save step' }).click();
  }

  async breakItDown() { await this.button('Break it down for me').click(); }
  aiStep(index: number) { return this.aiSteps.locator('li').nth(index); }

  /** The free route inside the breakdown box: copy a prompt for Claude, then paste its reply back. */
  get askClaude() { return this.aiSteps.getByTestId('ask-claude'); }
  async pasteClaudeReply(text: string) {
    await this.askClaude.getByLabel("Paste Claude's reply").fill(text);
    await this.askClaude.getByRole('button', { name: 'Turn into steps' }).click();
  }
}
