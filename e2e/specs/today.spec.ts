import { test, expect, withData } from '../fixtures';

// Today in two sentences: the week bar, the one thing to do next, and your sections. Everything
// about the picked day (routines, due cards, the body log, what got done, this week's glance)
// sits in one day card, and anything in the Inbox waits on top of the sections it gets filed into.
test.describe('a calm Today', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    const ticket = s.item('Review QA-1423', { section: 'Work', kind: 'task' });
    s.touchOn(ticket, [0]);
    s.db.updateItem(ticket, { doneAt: Date.now() });
    s.touchOn(s.item('Portfolio case study', { section: 'Personal' }), [2, 4]);
    s.item('Beat tape', { section: 'Music' });
    s.item('Plan a trip', { section: 'Inbox', kind: 'task', nextStep: null });
  }));

  /** Today's top-level zones that are showing, by testid. */
  const zones = (page: import('@playwright/test').Page) => page.evaluate(() =>
    [...document.querySelectorAll('#view-today > *, #todayMain > *')]
      .filter((e) => !(e as HTMLElement).hidden && e.id !== 'todayMain' && (e as HTMLElement).offsetParent !== null)
      .map((e) => e.getAttribute('data-testid')));

  test('shows the week, Up next, the day card, the add box and the sections, and nothing else', async ({ nudge }) => {
    await nudge.page.setViewportSize({ width: 1280, height: 900 });
    await expect.poll(() => zones(nudge.page)).toEqual(['week-bar', 'up-next', 'day-card', 'add-form', 'inbox', 'sections']);

    // Done today and the glance are part of the day card, and the glance starts folded.
    const card = nudge.page.getByTestId('day-card');
    await expect(card.getByTestId('routines')).toBeVisible();
    await expect(card.getByTestId('done-today').getByTestId('done-chip')).toHaveText(['Review QA-1423']);
    await expect(card.getByTestId('week-glance').getByTestId('week-total')).toBeVisible();
    await expect(card.getByTestId('week-bars')).toBeHidden();
  });

  test('the Inbox sits in the sections column on a wide window', async ({ nudge }) => {
    await nudge.page.setViewportSize({ width: 1280, height: 900 });
    const inbox = (await nudge.inbox.boundingBox())!;
    const sections = (await nudge.page.getByTestId('sections').boundingBox())!;
    const next = (await nudge.page.getByTestId('up-next').boundingBox())!;
    expect(Math.round(inbox.x)).toBe(Math.round(sections.x));
    expect(inbox.y).toBeLessThan(sections.y);
    expect(next.x + next.width).toBeLessThanOrEqual(inbox.x);
    // Filing still works from there.
    await nudge.inbox.getByTestId('inbox-row').getByRole('button', { name: 'Personal' }).click();
    await expect(nudge.inbox).toBeHidden();
    await expect(nudge.sections.row('Plan a trip', 'Personal')).toBeVisible();
  });

  test('done today follows the day card: it shows on today only', async ({ nudge }) => {
    const done = nudge.page.getByTestId('done-today');
    await expect(done).toBeVisible();
    const days = nudge.page.getByTestId('week-bar').locator('.wk-day');
    const today = nudge.page.getByTestId('week-bar').locator('.wk-day.today');
    const other = (await today.getAttribute('data-day')) === (await days.first().getAttribute('data-day')) ? days.nth(1) : days.first();
    await other.click();
    await expect(done).toBeHidden();
    await today.click();
    await expect(done).toBeVisible();
  });

  test('the glance remembers being opened', async ({ nudge, relaunch }) => {
    const glance = nudge.page.getByTestId('week-glance');
    await glance.getByText('This week', { exact: true }).click();
    await expect(glance.getByTestId('week-bars')).toBeVisible();
    const again = await relaunch();
    await expect(again.page.getByTestId('week-glance').getByTestId('week-bars')).toBeVisible();
  });
});
