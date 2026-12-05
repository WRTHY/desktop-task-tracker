import { test, expect, withData } from '../fixtures';
import { dayKey } from '../support/seed';

// Goals: north stars broken into cards, and a brainstorm for ideas that aren't goals yet.
test.describe('goals', () => {
  test.use(withData((s) => { s.withoutStarterRoutine(); }));

  const goals = (page: import('@playwright/test').Page) => page.getByTestId('view-goals');
  const goal = (page: import('@playwright/test').Page, title: string) =>
    goals(page).getByTestId('goal').filter({ has: page.locator(`.aim-title[value="${title}"]`) });

  test('a goal breaks into cards that show up on Today, and finishing them fills it in', async ({ nudge }) => {
    const page = nudge.page;
    await page.getByRole('tab', { name: 'Goals' }).click();
    await goals(page).getByLabel('New goal').fill('Release a 4-song EP');
    await goals(page).getByRole('button', { name: 'Add goal' }).click();
    const ep = goal(page, 'Release a 4-song EP');
    await expect(ep.getByTestId('goal-progress')).toContainText('No cards yet');

    for (const t of ['Song 1', 'Cover art']) {
      await ep.getByLabel('New card for Release a 4-song EP').fill(t);
      await ep.getByLabel('New card for Release a 4-song EP').press('Enter');
    }
    await expect(ep.getByTestId('aim-card')).toHaveText(['Song 1', 'Cover art']);
    await expect(ep.getByTestId('goal-progress')).toContainText('0 of 2 done');

    // A card opens on Today, where it's an ordinary card.
    await ep.getByRole('button', { name: 'Song 1' }).click();
    await expect(nudge.sections.row('Song 1', 'Music').getByTestId('task-edit')).toBeVisible();
    await nudge.sections.finish('Song 1');

    await page.getByRole('tab', { name: 'Goals' }).click();
    await expect(ep.getByTestId('goal-progress')).toContainText('1 of 2 done');
  });

  test('ideas wait in the brainstorm until one becomes a goal; deleting a goal can be undone', async ({ nudge }) => {
    const page = nudge.page;
    await page.getByRole('tab', { name: 'Goals' }).click();
    const bs = goals(page).getByTestId('brainstorm');
    await bs.getByLabel('New idea').fill('Monthly live set');
    await bs.getByLabel('New idea').press('Enter');
    await expect(bs.getByTestId('idea')).toHaveText([/Monthly live set/]);
    await bs.getByTestId('idea').getByRole('button', { name: 'Make it a goal' }).click();
    await expect(bs.getByTestId('idea')).toHaveCount(0);
    await expect(goal(page, 'Monthly live set')).toBeVisible();

    await goal(page, 'Monthly live set').getByRole('button', { name: 'Delete goal Monthly live set' }).click();
    await expect(goal(page, 'Monthly live set')).toHaveCount(0);
    await nudge.toast.undo();
    await expect(goal(page, 'Monthly live set')).toBeVisible();
  });

  test('a card made on Today can join a goal from its Goal picker', async ({ nudge }) => {
    const page = nudge.page;
    await page.getByRole('tab', { name: 'Goals' }).click();
    await goals(page).getByLabel('New goal').fill('Release a 4-song EP');
    await goals(page).getByRole('button', { name: 'Add goal' }).click();
    await page.getByRole('tab', { name: 'Today' }).click();
    await nudge.add('Mix song 3', { section: 'Music', kind: 'One-off' });
    const panel = await nudge.sections.edit('Mix song 3');
    await panel.getByLabel('Goal').selectOption({ label: 'Release a 4-song EP' });
    await page.getByRole('tab', { name: 'Goals' }).click();
    await expect(goal(page, 'Release a 4-song EP').getByTestId('aim-card')).toHaveText(['Mix song 3']);
  });
});

// One goal system: the Targets that used to sit on Progress are goals here that track a number.
// Seeded numbers run from 50 days ago to 50 days ahead, so today is exactly half way.
test.describe('goals that track a number', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    const run = s.metric('Run', { unit: 'mi' });
    s.log(run, 50, 10);
    s.goal('Run 100 miles', { metricId: run, target: 100 });
    const swim = s.metric('Swim', { unit: 'laps' });
    s.log(swim, 5, 10);
    s.goal('Swim 100 laps', { metricId: swim, target: 100 });
    for (const [n, v] of [['Squat', 315], ['Bench', 225], ['Deadlift', 405]] as const) s.log(s.metric(n, { unit: 'lb', kind: 'best', grp: '1000 lb club' }), v, 20);
    s.goal('1000 lb club', { kind: 'group', grp: '1000 lb club', target: 1000 });
    const ep = s.item('Finish the EP', { section: 'Music', nextStep: null });
    s.steps(ep, ['Write', 'Record']);
    s.goal('EP out', { kind: 'project', itemId: ep });
  }));

  test('old targets are goals now, each showing where it stands against an even pace', async ({ nudge }) => {
    await nudge.goTo('Progress');
    await expect(nudge.page.getByTestId('view-progress').getByText('Targets', { exact: true })).toHaveCount(0);

    await nudge.goTo('Goals');
    const g = nudge.goals;
    await expect(g.root.getByTestId('goal')).toHaveCount(4);
    await expect(g.numberState('Swim 100 laps')).toHaveText('Behind');
    await expect(g.numberState('Run 100 miles')).toHaveText('On pace');
    await expect(g.numberText('Run 100 miles')).toHaveText('50 of 100 mi');
    await expect(g.numbers('Run 100 miles')).toContainText(/About 7(\.\d)? mi a week gets you there\./);
    await expect(g.numbers('Run 100 miles').getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
    await expect(g.numberState('1000 lb club')).toHaveText('Ahead');
    await expect(g.numberText('1000 lb club')).toHaveText('945 of 1,000 lb across 3');
    // A number-only goal doesn't nag about cards.
    await expect(g.goal('Run 100 miles').getByTestId('goal-progress')).toHaveCount(0);
  });

  test('a project target became a goal with that project as its card, and still follows its steps', async ({ nudge }) => {
    await nudge.goTo('Goals');
    await expect(nudge.goals.goal('EP out').getByTestId('aim-card')).toHaveText(['Finish the EP']);
    await expect(nudge.goals.numberText('EP out')).toHaveText('0 of 2 steps');

    await nudge.goTo('Today');
    await nudge.upNext.expectSuggesting('Finish the EP');
    await nudge.upNext.root.getByRole('button', { name: 'Tick off this step' }).click();
    await nudge.goTo('Goals');
    await expect(nudge.goals.numberText('EP out')).toHaveText('1 of 2 steps');
  });

  test('a goal can track a number from today, and logging on Progress moves it', async ({ nudge }) => {
    await nudge.goTo('Goals');
    await nudge.goals.add('Run 200 miles');
    await nudge.goals.trackNumber('Run 200 miles', { tracks: 'Run', target: 200 });
    await nudge.toast.expectMessage('Run 200 miles tracks a number now');
    await expect(nudge.goals.numberText('Run 200 miles')).toHaveText('0 of 200 mi');
    // Cards and a number together: the card meter comes back once there are cards.
    const goal = nudge.goals.goal('Run 200 miles');
    await goal.getByLabel('New card for Run 200 miles').fill('Sign up for the half marathon');
    await goal.getByLabel('New card for Run 200 miles').press('Enter');
    await expect(goal.getByTestId('goal-progress')).toContainText('0 of 1 done');

    await nudge.goTo('Progress');
    await nudge.year.openDay(dayKey(Date.now()));
    await nudge.year.log('Run', 12);
    await nudge.goTo('Goals');
    await expect(nudge.goals.numberText('Run 200 miles')).toHaveText('12 of 200 mi');
    await expect(nudge.goals.numberText('Run 100 miles')).toHaveText('62 of 100 mi');
  });

  test('the number form explains what is wrong instead of saving it', async ({ nudge }) => {
    await nudge.goTo('Goals');
    const goal = nudge.goals.goal('Swim 100 laps');
    await goal.getByRole('button', { name: 'Track another number' }).click();
    const form = goal.getByTestId('number-form');
    await form.getByLabel('Target').fill('lots');
    await form.getByRole('button', { name: 'Track it' }).click();
    await nudge.toast.expectMessage('Give the goal a number to reach');
    await expect(nudge.goals.numbers('Swim 100 laps')).toHaveCount(1);
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toBeHidden();
  });

  test('achieving a goal achieves its number; deleting one takes its number and Undo brings both back', async ({ nudge }) => {
    await nudge.goTo('Goals');
    await nudge.goals.goal('Swim 100 laps').getByRole('button', { name: 'Mark achieved' }).click();
    await expect(nudge.goals.numberState('Swim 100 laps')).toHaveText('Achieved');

    await nudge.goals.goal('Run 100 miles').getByRole('button', { name: 'Delete goal Run 100 miles' }).click();
    await expect(nudge.goals.goal('Run 100 miles')).toHaveCount(0);
    await nudge.toast.undo();
    await expect(nudge.goals.numberState('Run 100 miles')).toHaveText('On pace');
  });

  test('a number can be dropped from a goal, and Undo puts it back', async ({ nudge }) => {
    await nudge.goTo('Goals');
    await nudge.goals.numbers('1000 lb club').getByRole('button', { name: 'Stop tracking 1000 lb club' }).click();
    await expect(nudge.goals.numbers('1000 lb club')).toHaveCount(0);
    await expect(nudge.goals.goal('1000 lb club')).toBeVisible();
    await nudge.toast.undo();
    await expect(nudge.goals.numberText('1000 lb club')).toHaveText('945 of 1,000 lb across 3');
  });
});
