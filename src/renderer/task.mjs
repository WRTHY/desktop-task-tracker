// The simple task card: title, description, status, due date and time, a Start link, delete.
// Pure helpers, so they're easy to test.

const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');

/** A due value ("YYYY-MM-DDTHH:MM", local) as a Date, or null. */
export function dueDate(due) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(due ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) : null;
}

/** A Date as the value a datetime-local input takes. */
export const toDueValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "6 AM", "6:30 PM". */
export function timeShort(d) {
  const h = d.getHours() % 12 || 12;
  return `${h}${d.getMinutes() ? `:${pad(d.getMinutes())}` : ''} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
}

/**
 * How a due date reads on a collapsed card, and how urgent it is:
 * 'overdue' (passed, and read as "from yesterday 3 PM"), 'soon' (within a day), 'week' (within 7 days) or 'later'.
 */
export function dueLabel(due, now = Date.now()) {
  const d = dueDate(due);
  if (!d) return null;
  const days = Math.round((startOfDay(d) - startOfDay(new Date(now))) / DAY);
  const t = timeShort(d);
  const text = days === 0 ? `Today ${t}`
    : days === 1 ? `Tomorrow ${t}`
    : days === -1 ? `Yesterday ${t}`
    : days > 1 && days < 7 ? `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${t}`
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
  const ms = d.getTime() - now;
  const state = ms < 0 ? 'overdue' : ms < DAY ? 'soon' : days < 7 ? 'week' : 'later';
  // A passed due date is carried forward, like a routine's "from Mon": no red, no "overdue".
  return { text: state === 'overdue' ? `from ${text.replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())}` : text, state, full: d.toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) };
}

/** A short name for what Start opens: the site for a link, else the file or folder name. */
export function linkName(w) {
  if (!w) return '';
  if (/^https?:\/\//i.test(w)) { try { return new URL(w).hostname.replace(/^www\./, ''); } catch { return w; } }
  return String(w).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || w;
}

/** Minutes before a due time to remind: the choices in Settings (0 = off). */
export const REMIND_CHOICES = [0, 10, 30, 60];
export const REMIND_DEFAULT = 30;

/**
 * Cards to remind about now: open, with a due time `lead` minutes away or less (and not passed),
 * not reminded yet for that due time. `sent` holds "id|due" keys already sent. Pure, for tests.
 */
export function remindersDue(items, now = Date.now(), lead = REMIND_DEFAULT, sent = new Set()) {
  if (!lead) return [];
  return items.filter((i) => {
    if (i.doneAt || i.parked || !i.due || sent.has(`${i.id}|${i.due}`)) return false;
    const d = dueDate(i.due);
    const ms = d ? d.getTime() - now : -1;
    return ms > 0 && ms <= lead * 60000;
  });
}

/** The notification for a card coming due. */
export function reminderCopy(item, now = Date.now()) {
  const d = dueDate(item.due);
  const mins = Math.max(1, Math.round((d.getTime() - now) / 60000));
  return { title: `${item.title}: due at ${timeShort(d)}`, body: `In ${mins >= 60 ? `${Math.round(mins / 60)} h` : `${mins} min`}.${item.work ? ` Start opens ${linkName(item.work)}.` : ''}` };
}
