import { test, expect, withData } from '../fixtures';

// The glance at the foot of Today's day card: this week by day, and each section over 8 weeks.
// It's folded to one line (this week's total) until you open it.
test.describe('this week on Today', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    s.touchOn(s.item('Newsletter', { section: 'Work' }), [0]);
    s.touchOn(s.item('Website', { section: 'Personal' }), [20]);
    s.item('Beat tape', { section: 'Music' });
  }));

  test('shows moves by day and each section’s weeks, and updates on a tick', async ({ nudge }) => {
    const glance = nudge.page.getByTestId('week-glance');
    await expect(glance).toBeVisible();
    await expect(glance.getByTestId('week-total')).toContainText('1 move');
    await expect(glance.getByTestId('week-bars')).toBeHidden();
    await glance.getByText('This week', { exact: true }).click();
    await expect(glance.getByTestId('week-bars')).toBeVisible();
    const trend = (name: string) => glance.getByTestId('section-trend').filter({ hasText: name });
    await expect(trend('Work')).toContainText('1 day');
    await expect(trend('Personal')).toContainText('not yet');
    await expect(trend('Personal').getByRole('img')).toHaveAttribute('aria-label', /Personal: days active each week, oldest first: (\d, ){7}0/);
    await expect(trend('Music')).toContainText('not yet');

    await nudge.sections.tick('Website');
    await expect(glance.getByTestId('week-total')).toContainText('2 moves');
    await expect(trend('Personal')).toContainText('1 day');
  });
});

test.describe('this week with nothing yet', () => {
  test.use(withData((s) => { s.withoutStarterRoutine(); s.item('Beat tape', { section: 'Music' }); }));

  test('stays out of the way', async ({ nudge }) => {
    await expect(nudge.page.getByTestId('up-next')).toBeVisible();
    await expect(nudge.page.getByTestId('week-glance')).toBeHidden();
  });
});
