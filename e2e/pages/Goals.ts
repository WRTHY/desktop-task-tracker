import { expect, type Locator, type Page } from '@playwright/test';

type NumberKind = 'A measurement' | 'A group (e.g. 1000 lb club)';

/**
 * The Goals page: one goal system. A goal breaks into cards, tracks a number with a pace (the
 * old Targets from Progress), or both.
 */
export class GoalsPage {
  readonly root: Locator;
  constructor(private readonly page: Page) {
    this.root = page.getByTestId('view-goals');
  }

  /** A goal's tile, by its title. */
  goal(title: string) { return this.root.getByTestId('goal').filter({ has: this.page.locator(`.aim-title[value="${title}"]`) }); }
  /** The numbers a goal tracks (usually one). */
  numbers(title: string) { return this.goal(title).getByTestId('number'); }
  numberState(title: string) { return this.numbers(title).first().getByTestId('goal-state'); }
  numberText(title: string) { return this.numbers(title).first().getByTestId('goal-text'); }

  async add(title: string) {
    await this.root.getByLabel('New goal').fill(title);
    await this.root.getByRole('button', { name: 'Add goal' }).click();
    await expect(this.goal(title)).toBeVisible();
  }

  /** "Track a number" on a goal: a measurement (or a group of them) and the number to reach. */
  async trackNumber(title: string, n: { kind?: NumberKind; tracks: string; target: number }) {
    const goal = this.goal(title);
    await goal.getByRole('button', { name: /^Track (a|another) number$/ }).click();
    const form = goal.getByTestId('number-form');
    if (n.kind) await form.getByLabel('Tracks').selectOption({ label: n.kind });
    await form.getByLabel(n.kind?.startsWith('A group') ? 'Group' : 'Measurement').selectOption({ label: n.tracks });
    await form.getByLabel('Target').fill(String(n.target));
    await form.getByRole('button', { name: 'Track it' }).click();
    await expect(form).toBeHidden();
  }
}
