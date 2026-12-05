import { test, expect, withData } from '../fixtures';
import { dayKey, noonDaysAgo } from '../support/seed';

// The week bar on Today: Monday to Sunday, one click to any day, and the day's plan under it.

const p2 = (n: number) => String(n).padStart(2, '0');
/** "YYYY-MM-DDTHH:MM", `days` from today at `hour`. */
const due = (days: number, hour: number) => { const d = new Date(noonDaysAgo(-days)); return `${dayKey(d.getTime())}T${p2(hour)}:00`; };
/** This week's Monday, as YYYY-MM-DD. */
const monday = () => { const d = new Date(noonDaysAgo(0)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayKey(d.getTime()); };
const nextWeekDay = () => { const d = new Date(`${monday()}T12:00:00`); d.setDate(d.getDate() + 9); return dayKey(d.getTime()); }; // next Wednesday

test.describe('the week bar', () => {
  test.use(withData((s) => {
    s.withoutStarterRoutine();
    s.db.updateItem(s.item('Fix flaky login test', { section: 'Work', kind: 'task' }), { due: due(0, 23) });
    s.db.updateItem(s.item('Write regression plan', { section: 'Work', kind: 'task' }), { due: due(-1, 9) });
    s.db.updateItem(s.item('Send the EP to mastering', { section: 'Music' }), { due: `${nextWeekDay()}T18:00` });
  }));

  test('shows Monday to Sunday with today picked, and today holds what is due and what slipped', async ({ nudge }) => {
    const bar = nudge.page.getByTestId('week-bar');
    await expect(bar.locator('[data-day]')).toHaveCount(7);
    await expect(bar.locator('[data-day]').first()).toHaveAttribute('data-day', monday());
    await expect(bar.getByRole('button', { pressed: true })).toHaveAttribute('data-day', dayKey(Date.now()));
    const day = nudge.page.getByTestId('routines');
    await expect(day.getByTestId('day-title')).toContainText('Today');
    await expect(day.getByTestId('day-task')).toHaveText([/from yesterday 9 AM\s*Write regression plan/, /11 PM\s*Fix flaky login test/]);
  });

  test('another week is one click away, and its days show what falls on them', async ({ nudge }) => {
    const bar = nudge.page.getByTestId('week-bar');
    await bar.getByRole('button', { name: 'Next week' }).click();
    await bar.locator(`[data-day="${nextWeekDay()}"]`).click();
    const day = nudge.page.getByTestId('routines');
    await expect(day.getByTestId('day-task')).toHaveText([/6 PM\s*Send the EP to mastering/]);
    await expect(day.getByTestId('day-log')).toHaveCount(0); // nothing to log on a day still to come
    await bar.getByRole('button', { name: 'This week' }).click();
    await expect(bar.getByRole('button', { pressed: true })).toHaveAttribute('data-day', dayKey(Date.now()));
  });

  test('Start on the day panel starts the card', async ({ nudge }) => {
    await nudge.page.getByTestId('routines').getByRole('button', { name: 'Start Fix flaky login test' }).click();
    await expect(nudge.sections.meter('Fix flaky login test').getByRole('radio', { checked: true })).toHaveText('Ongoing');
  });
});

test.describe('the body log', () => {
  test.use(withData((s) => { s.withoutStarterRoutine(); }));

  test('Monday asks for the weigh-in and the first workout is bench; logging creates the measurements', async ({ nudge }) => {
    await nudge.page.getByTestId('week-bar').locator(`[data-day="${monday()}"]`).click();
    const log = nudge.page.getByTestId('day-log');
    await log.getByLabel('Weigh-in in lb').fill('182.4');
    await log.getByTestId('log-weight').getByRole('button', { name: 'Log' }).click();
    await nudge.toast.expectMessage('Logged 182.4 lb to Weight');
    await expect(log.getByTestId('log-weight')).toContainText('182.4 lb');

    await expect(log.getByTestId('log-lift')).toContainText('Bench');
    await log.getByLabel('Bench in lb').fill('225');
    await log.getByLabel('Bench in lb').press('Enter');
    await expect(log.getByTestId('log-lift')).toContainText('225 lb');
    await log.getByLabel('Run in mi').fill('2');
    await log.getByLabel('Run in mi').press('Enter');
    await expect(log.getByTestId('log-run')).toContainText('2 mi');

    // The next workout day owes the deadlift.
    const tuesday = new Date(`${monday()}T12:00:00`); tuesday.setDate(tuesday.getDate() + 1);
    if (dayKey(tuesday.getTime()) <= dayKey(Date.now())) {
      await nudge.page.getByTestId('week-bar').locator(`[data-day="${dayKey(tuesday.getTime())}"]`).click();
      await expect(log.getByTestId('log-lift')).toContainText('Deadlift');
      await expect(log.getByTestId('log-weight')).toHaveCount(0);
    }
    await nudge.page.getByTestId('week-bar').locator(`[data-day="${monday()}"]`).click();
    await log.getByTestId('log-weight').getByRole('button', { name: /Remove Weigh-in/ }).click();
    await expect(log.getByLabel('Weigh-in in lb')).toBeVisible();
  });
});

test.describe('Mix Monday', () => {
  test('goes out at 6 AM Monday with its four steps', async ({ nudge }) => {
    await nudge.page.getByTestId('week-bar').locator(`[data-day="${monday()}"]`).click();
    await expect(nudge.page.getByTestId('routines').getByTestId('routine')).toContainText(['Record a MM6 am · Every Mon']);
    expect(await nudge.sections.nextStep('Record a MM')).toBe('Download music');
  });

  test('is a simple card: when it comes round, a tick, and a Start that opens without ticking it off', async ({ nudge }) => {
    const row = nudge.sections.row('Record a MM', 'Music');
    await expect(row.getByTestId('cadence')).toHaveText(/Every Mon · 6 AM|from Mon/);
    await nudge.sections.start('Record a MM');
    await expect(row.getByRole('button', { name: 'Did it today' })).not.toHaveClass(/\bon\b/);

    const panel = await nudge.sections.edit('Record a MM');
    await expect(panel.getByRole('group', { name: 'Repeat on' }).getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByLabel('Time')).toHaveValue('06:00');
    await expect(panel.getByTestId('step-row')).toHaveCount(4);
    await panel.getByRole('button', { name: 'Stop repeating' }).click();
    await nudge.toast.expectMessage('Record a MM no longer repeats');
    await expect(nudge.sections.meter('Record a MM')).toBeVisible();
    await nudge.toast.undo();
    await expect(row.getByTestId('cadence')).toBeVisible();
  });
});
