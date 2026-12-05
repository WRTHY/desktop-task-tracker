import { expect, type Locator, type Page } from '@playwright/test';
import { UpNextCard } from './UpNextCard';
import { Sections } from './Sections';
import { AiHelper, BrainDump, Pulse, Toast } from './Panels';
import { EveningLaunch, WindDown, WeeklyReview, RhythmSettings } from './Rhythm';
import { ThisWeek, Trends } from './LifeViews';
import { MomentumSettings, StepsEditor } from './Momentum';
import { YearView, Social, AiReview } from './Horizon';
import { GoalsPage } from './Goals';
import { dragAndDrop } from '../support/drag';

type SettingsPane = 'General' | 'Evenings & rewards' | 'Look & badges' | 'AI helper' | 'Templates' | 'Data';
type Tab = 'Today' | 'Goals' | 'Progress';
type Kind = 'Ongoing' | 'One-off' | 'Repeats';

/**
 * The main Nudge window. Composes one object per area of the screen, so specs read as
 * what a person does: `nudge.upNext.start()`, `nudge.sections.dragRow(...)`.
 */
export class NudgePage {
  readonly upNext: UpNextCard;
  readonly sections: Sections;
  readonly pulse: Pulse;
  readonly toast: Toast;
  readonly brainDump: BrainDump;
  readonly aiHelper: AiHelper;
  readonly thisWeek: ThisWeek;
  readonly trends: Trends;
  readonly launch: EveningLaunch;
  readonly windDown: WindDown;
  readonly review: WeeklyReview;
  readonly rhythmSettings: RhythmSettings;
  readonly momentum: MomentumSettings;
  readonly year: YearView;
  readonly goals: GoalsPage;
  readonly social: Social;
  readonly aiReview: AiReview;
  readonly unlock: Locator;
  readonly insights: Locator;

  readonly energy: Locator;
  readonly inbox: Locator;
  readonly doneToday: Locator;
  readonly routines: Locator;
  readonly addInput: Locator;
  readonly addHint: Locator;
  readonly settings: Locator;

  constructor(readonly page: Page) {
    this.upNext = new UpNextCard(page);
    this.sections = new Sections(page);
    this.pulse = new Pulse(page);
    this.toast = new Toast(page);
    this.brainDump = new BrainDump(page);
    this.aiHelper = new AiHelper(page);
    this.thisWeek = new ThisWeek(page);
    this.trends = new Trends(page);
    this.launch = new EveningLaunch(page);
    this.windDown = new WindDown(page);
    this.review = new WeeklyReview(page);
    this.rhythmSettings = new RhythmSettings(page);
    this.momentum = new MomentumSettings(page);
    this.year = new YearView(page);
    this.goals = new GoalsPage(page);
    this.social = new Social(page);
    this.aiReview = new AiReview(page);
    this.unlock = page.getByTestId('unlock');
    this.insights = page.getByTestId('insights');
    this.energy = page.getByTestId('energy');
    this.inbox = page.getByTestId('inbox');
    this.doneToday = page.getByTestId('done-today');
    this.routines = page.getByTestId('routines');
    this.addInput = page.getByRole('combobox', { name: 'New item' });
    this.addHint = page.locator('#addHint');
    this.settings = page.getByTestId('settings');
  }

  /** The app has loaded its data and drawn the first render. */
  async ready() {
    // app.mjs sets <body data-ready> once its startup loads have all settled.
    await expect(this.page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    // Up next, or an evening card in its place.
    await expect(this.page.getByTestId('up-next').locator('.next-label')
      .or(this.page.getByTestId('evening-launch')).or(this.page.getByTestId('wind-down')).filter({ visible: true }).first()).toBeVisible();
    // The streak tile is drawn on every render (it lives on Progress, out of sight on Today).
    await expect(this.page.getByTestId('pulse').getByTestId('streak')).toBeAttached();
  }

  /** The gear opens Settings; each job has its own section. */
  /** Settings has three tabs; Look & badges and AI helper are parts of General. */
  async openSettings(pane: SettingsPane = 'General') {
    const tab = pane === 'Look & badges' || pane === 'AI helper' || pane === 'Templates' ? 'General' : pane;
    if (!(await this.settings.isVisible())) await this.page.getByTestId('settings-button').click();
    await this.settings.getByRole('tab', { name: tab, exact: true }).click();
    await expect(this.settings.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
    if (tab !== pane) await this.settings.getByRole('heading', { name: pane, exact: true }).scrollIntoViewIfNeeded();
  }
  async closeSettings() {
    await this.settings.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(this.settings).toBeHidden();
  }
  async setSetting(label: 'Next-up strip' | 'Energy check' | 'Time guesses', on: boolean) {
    await this.openSettings('General');
    await this.settings.getByLabel(label, { exact: true }).setChecked(on);
  }

  /** Settings → General → Focus length: what Start runs. Closes Settings again. */
  async chooseLength(minutes: 5 | 10 | 25) {
    await this.openSettings('General');
    await this.settings.getByRole('radiogroup', { name: 'Focus length in minutes' }).getByRole('button', { name: `${minutes} min`, exact: true }).click();
    await expect(this.lengthButton(minutes)).toHaveAttribute('aria-pressed', 'true');
    await this.closeSettings();
  }
  lengthButton(minutes: number) {
    return this.settings.getByRole('radiogroup', { name: 'Focus length in minutes' }).getByRole('button', { name: `${minutes} min`, exact: true });
  }

  async pickTheme(label: 'Auto' | 'Light' | 'Dark') {
    await this.openSettings('General');
    await this.page.getByRole('radiogroup', { name: 'Theme' }).getByRole('button', { name: label, exact: true }).click();
  }

  /** Review → Start the review. */
  /** The weekly review: offered on Today on review days, and from Progress any time. */
  async openReview() { await this.goTo('Progress'); await this.page.getByTestId('review-button').click(); }
  async newSection() { await this.page.getByTestId('new-section').click(); }
  async openQuickCapture() {
    await this.openSettings('General');
    await this.settings.getByRole('button', { name: 'Open quick capture' }).click();
  }
  /** Paste text into the add box, as from the clipboard. */
  /**
   * Paste into the add box without touching the real clipboard (it's shared between parallel tests).
   * A synthetic paste event has no default action, so this does what the browser would: if the app
   * doesn't take the paste over (preventDefault), the text goes into the box.
   */
  async pasteIntoAdd(text: string) {
    await this.addInput.focus();
    await this.addInput.evaluate((el, t) => {
      const data = new DataTransfer();
      data.setData('text/plain', t);
      const handled = !el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      if (!handled) document.execCommand('insertText', false, t);
    }, text);
  }

  /** The theme actually applied to the page: 'light' | 'dark' | undefined (following Windows). */
  async appliedTheme() { return this.page.locator('html').getAttribute('data-theme'); }

  async goTo(tab: Tab) {
    await this.page.getByRole('tab', { name: tab }).click();
    await expect(this.page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
  }

  async setEnergy(level: 'Low' | 'OK' | 'Charged') {
    await this.energy.getByRole('button', { name: level, exact: true }).click();
  }
  energyButton(level: 'Low' | 'OK' | 'Charged') { return this.energy.getByRole('button', { name: level, exact: true }); }

  /** Type into the smart adder and submit. Section and kind are optional overrides. */
  async add(text: string, opts: { section?: string; kind?: Kind } = {}) {
    await this.addInput.fill(text);
    if (opts.section) await this.page.getByTestId('add-form').getByRole('combobox', { name: 'Section' }).selectOption({ label: opts.section });
    if (opts.kind) await this.page.getByTestId('add-form').getByRole('button', { name: opts.kind, exact: true }).click();
    await this.page.getByTestId('add-form').getByRole('button', { name: 'Add', exact: true }).click();
  }

  /** The steps editor in a project's edit panel (opens the row first). */
  async steps(title: string) {
    const row = this.sections.row(title);
    if (!(await row.getByTestId('steps').isVisible())) await this.sections.edit(title);
    return new StepsEditor(row.getByTestId('steps'));
  }

  inboxRow(title: string) { return this.inbox.getByTestId('inbox-row').filter({ hasText: title }); }
  /** Drag an Inbox item by its grip. */
  async dragInboxItem(title: string, section: string) {
    await dragAndDrop(this.page, this.inboxRow(title).getByRole('button', { name: `Drag ${title} into a section` }), this.sections.section(section), (b) => ({ x: 40, y: b.height - 8 }));
  }
  async fileInboxItem(title: string, section: string) {
    await this.inboxRow(title).getByRole('button', { name: section, exact: true }).click();
  }
}
