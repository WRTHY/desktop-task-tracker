import { test, expect, withData, useKeyStorage } from '../fixtures';
import { dayKey, noonDaysAgo } from '../support/seed';

// Phase 4 "Horizon": the Year tab that replaces the spreadsheet calendar, social stats (typed or
// imported from a CSV) and the AI weekly review chat. Number goals with a pace are on the Goals
// page now (goals.spec.ts).

const FAKE_KEY = 'sk-ant-e2e-0000000000000000';
const TODAY = dayKey(Date.now());

test.describe('year view', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    const weight = s.metric('Weight', { unit: 'lb', kind: 'latest' });
    s.log(weight, 182, 3);
    s.touchOn(s.item('Website', { section: 'Personal' }), [3]);
  }));

  test('shows the whole year, with what was logged and what moved on each day', async ({ nudge }) => {
    await nudge.goTo('Progress');
    await expect(nudge.year.yearPick).toHaveValue(TODAY.slice(0, 4));
    expect(await nudge.year.grid.locator('.yg-row').count()).toBeGreaterThanOrEqual(52);
    await expect(nudge.year.cell(TODAY)).toHaveClass(/today/);

    const day = dayKey(noonDaysAgo(3));
    test.skip(day.slice(0, 4) !== TODAY.slice(0, 4), 'three days ago was last year');
    await expect(nudge.year.cell(day)).toHaveText('182lb');
    await expect(nudge.year.cell(day)).toHaveAttribute('data-l', '2');
    await nudge.year.openDay(day);
    await expect(nudge.year.day).toContainText('Weight 182 lb');
    await expect(nudge.year.day).toContainText('Moved: Website');
  });

  test('a day takes a log and the week\'s journal, which show on the grid', async ({ nudge }) => {
    await nudge.goTo('Progress');
    await nudge.year.openDay(TODAY);
    await expect(nudge.year.day).toContainText('Nothing logged.');
    await nudge.year.log('Weight', 180);
    await expect(nudge.year.cell(TODAY)).toHaveText('180lb');

    const milestone = nudge.year.day.getByLabel('Milestone');
    await milestone.fill('First 5k');
    await milestone.blur();
    await expect(nudge.year.grid.locator('.yg-row.now .yg-note')).toHaveText('First 5k');

    // The same journal shows on This week.
    await nudge.goTo('Progress');
    await expect(nudge.thisWeek.root.getByTestId('journal').getByLabel('Milestone')).toHaveValue('First 5k');

    // Remove the entry again from the day.
    await nudge.goTo('Progress');
    await nudge.year.openDay(TODAY);
    await nudge.year.day.getByRole('button', { name: 'Remove Weight 180' }).click();
    await expect(nudge.year.day).toContainText('Nothing logged.');
  });
});

test.describe('social stats', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    s.social('youtube', 'YouTube subscribers', [[40, 900], [20, 950], [1, 1000]]);
  }));

  test('an account shows its number and 30-day growth, and takes today\'s number', async ({ nudge }) => {
    await nudge.goTo('Progress');
    await expect(nudge.social.value('YouTube subscribers')).toContainText('1,000');
    await expect(nudge.social.value('YouTube subscribers')).toContainText('+100 in 30 days');
    await expect(nudge.social.row('YouTube subscribers')).toContainText('YouTube');
    // Social numbers are kept out of the Measurements card.
    await expect(nudge.thisWeek.metric('YouTube subscribers')).toHaveCount(0);

    await nudge.social.logToday('YouTube subscribers', 1040);
    await expect(nudge.social.value('YouTube subscribers')).toContainText('+140 in 30 days');
  });

  test('add an account and import its history from a CSV', async ({ nudge }) => {
    await nudge.goTo('Progress');
    await nudge.social.addAccount('Instagram', 'Instagram followers');
    const d = (n: number) => dayKey(noonDaysAgo(n));
    await nudge.social.importCsv('Instagram followers', `Date,Followers\n${d(35)},"1,200"\n${d(10)},1300\n${d(2)},1350\nTotal,\n`);
    await nudge.toast.expectMessage('Imported 3 days (skipped 1 line).');
    await expect(nudge.social.value('Instagram followers')).toContainText('1,350');
    await expect(nudge.social.value('Instagram followers')).toContainText('+150 in 30 days');

    // Social numbers can be goals too.
    await nudge.goTo('Goals');
    await nudge.goals.add('2k followers');
    await nudge.goals.trackNumber('2k followers', { tracks: 'Instagram followers', target: 2000 });
    await expect(nudge.goals.numberText('2k followers')).toHaveText('1,350 of 2,000');
  });

  test('a duplicate name is refused', async ({ nudge }) => {
    await nudge.goTo('Progress');
    await nudge.social.root.getByRole('button', { name: '+ Account' }).click();
    await nudge.social.root.getByLabel('What to track').fill('YouTube subscribers');
    await nudge.social.root.getByRole('button', { name: 'Add', exact: true }).click();
    await nudge.toast.expectMessage("Couldn't save: There is already a measurement called YouTube subscribers");
    await expect(nudge.social.root.getByTestId('social-row')).toHaveCount(1);
  });
});

test.describe('AI weekly review (Anthropic API mocked)', () => {
  const ids: Record<string, number> = {};
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    ids.report = s.item('Quarterly report', { section: 'Work' });
    s.touchOn(ids.report, [2]);
    ids.song = s.item('Finish the song', { section: 'Music' });
    s.touchOn(ids.song, [12]);
    ids.site = s.item('Website', { section: 'Personal' });
    s.touchOn(ids.site, [9]);
    const run = s.metric('Run', { unit: 'mi' });
    s.log(run, 10, 5);
    s.goal('Run 100 miles', { metricId: run, target: 100 });
  }));

  test('without a key there is no AI button', async ({ nudge }) => {
    await nudge.openReview();
    await expect(nudge.review.root).toBeVisible();
    await expect(nudge.aiReview.start).toHaveCount(0);
  });

  test('reads the week, talks it through and fills in the focus projects', async ({ app, nudge, anthropic }) => {
    await useKeyStorage(app);
    await nudge.openSettings('AI helper');
    await nudge.aiHelper.saveKey(FAKE_KEY);
    await expect(nudge.aiHelper.root).toBeHidden();

    await nudge.openReview();
    anthropic.replyWithReview('Work kept moving. Music went quiet, so let us give it a slot.', [
      { id: ids.song, step: 'Open the session' }, { id: ids.report, step: 'Outline section 2' }, { id: 999, step: 'not offered' },
    ]);
    await nudge.aiReview.start.click();
    await expect(nudge.aiReview.aiTurns()).toHaveText(['Work kept moving. Music went quiet, so let us give it a slot.']);
    await expect(nudge.aiReview.picks()).toHaveText(['Finish the song', 'Quarterly report']);

    // What the AI read: the week, the goals and the projects by id, and nothing it shouldn't.
    const first = anthropic.requests[0].body;
    expect(first.messages).toHaveLength(1);
    const context = first.messages[0].content as string;
    expect(context).toContain('Last 7 days: 1 thing moved');
    expect(context).toContain('- Run 100 miles: Behind, 10 of 100 mi');
    expect(context).toContain(`- ${ids.song}: Finish the song | Music | 12 days | Open the file`);
    expect(context).not.toContain(FAKE_KEY);

    anthropic.replyWithReview('Fair enough. Keep it to music and the site.', [
      { id: ids.song, step: 'Open the session' }, { id: ids.site, step: 'Sketch the home page' },
    ]);
    await nudge.aiReview.send('Work is slammed, keep it to personal stuff');
    await expect(nudge.aiReview.root.locator('.ar-you')).toHaveText(['Work is slammed, keep it to personal stuff']);
    await expect(nudge.aiReview.aiTurns()).toHaveCount(2);
    await expect(nudge.aiReview.picks()).toHaveText(['Finish the song', 'Website']);
    const second = anthropic.requests[1].body;
    expect(second.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(second.messages[0].content).toBe(context);

    await nudge.aiReview.usePicks();
    await expect(nudge.review.pick('Finish the song')).toHaveAttribute('aria-pressed', 'true');
    await expect(nudge.review.pick('Website')).toHaveAttribute('aria-pressed', 'true');
    await expect(nudge.review.pick('Quarterly report')).toHaveAttribute('aria-pressed', 'false');
    await expect(nudge.review.focusRow('Website').getByLabel('First step for Website')).toHaveValue('Sketch the home page');

    await nudge.review.finish();
    await nudge.toast.expectMessage('Fresh week. 2 focus projects set.');
    await expect(nudge.sections.row('Website')).toHaveAttribute('data-marks', /\bfocus\b/);
    await expect(nudge.sections.row('Finish the song')).toHaveAttribute('data-marks', /\bfocus\b/);
  });

  test('an API error shows in the chat and the review still works', async ({ app, nudge, anthropic }) => {
    await useKeyStorage(app);
    await nudge.openSettings('AI helper');
    await nudge.aiHelper.saveKey(FAKE_KEY);
    await expect(nudge.aiHelper.root).toBeHidden();

    await nudge.openReview();
    anthropic.replyWithError(429, 'rate limited');
    await nudge.aiReview.start.click();
    await expect(nudge.aiReview.root.locator('.ai-err')).toBeVisible();
    await nudge.review.pick('Website').click();
    await nudge.review.finish();
    await nudge.toast.expectMessage('Fresh week. 1 focus project set.');
  });
});
