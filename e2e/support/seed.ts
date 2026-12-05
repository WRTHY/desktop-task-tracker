// Builds a test's database before the app starts, using the app's own data layer (src/main/db.js),
// so seeded data always matches the real schema and migrations.
//
// The data layer takes a clock, so a seed can travel back in time: `s.on(3).touch(id)` logs work
// three days ago. That is how streaks, freezes, staleness and Trends are tested without waiting
// or mocking Date in the app.

import fs from 'node:fs';
import path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { openDatabase } = require('../../src/main/db') as { openDatabase: (file: string, o?: { now?: () => number }) => Promise<NudgeDb> };

export interface Section { id: number; name: string }
export interface NudgeDb {
  snapshot(): { sections: Section[]; items: Array<{ id: number; title: string; sectionId: number }> };
  addSection(name: string): number;
  addItem(item: { sectionId: number; title: string; kind?: 'project' | 'task'; priority?: number; repeatDays?: number[] | null }): number;
  updateItem(id: number, fields: Record<string, unknown>): void;
  touch(id: number): number;
  logStart(id: number): number;
  deleteItem(id: number): void;
  addMetric(m: Record<string, unknown>): number;
  logEntry(metricId: number, value: number, day: string, note?: string): number;
  skip(id: number): number;
  startSession(itemId: number, plannedMin: number, guessMin?: number): number;
  endSession(id: number): { earned: Array<{ label: string; size: string }> };
  setFelt(sessionId: number, text: string): void;
  markMoment(kind: 'launch' | 'winddown' | 'review', day: string): void;
  addStep(itemId: number, title: string, milestone?: boolean): number;
  toggleStep(id: number, done?: boolean): unknown;
  setEnergy(level: 'low' | 'ok' | 'high' | null): unknown;
  addGoal(g: Record<string, unknown>): number;
  addSocial(platform: string, name: string): number;
  importSocial(metricId: number, rows: Array<{ day: string; value: number }>): number;
  templates(): Array<{ id: number; trigger: string }>;
  updateTemplate(id: number, fields: Record<string, unknown>): void;
  addTemplate(t: Record<string, unknown>): number;
  useTemplate(id: number, arg?: string | string[]): number | number[];
  close(): void;
}

const DAY = 86_400_000;
/** Local noon, `daysAgo` days back: far from midnight, so the day never flips mid-test. */
export const noonDaysAgo = (daysAgo: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d.getTime() - daysAgo * DAY;
};
export const dayKey = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export class Seeder {
  private clock = Date.now();
  constructor(readonly db: NudgeDb) {}
  get now() { return this.clock; }

  /** Run the next writes as if it were `minutes` minutes ago. Chainable; `on(0)` comes back to now. */
  minutesAgo(minutes: number) { this.clock = Date.now() - minutes * 60_000; return this; }

  /** A finished focus session on `id` that ran `minutes` long and ended just now. Returns its id. */
  session(id: number, minutes: number, felt?: string) {
    const keep = this.clock;
    this.minutesAgo(minutes);
    const sid = this.db.startSession(id, 10);
    this.on(0);
    this.db.endSession(sid);
    if (felt) this.db.setFelt(sid, felt);
    this.clock = keep;
    return sid;
  }

  /** Pass on an item with "Not now" `times` times today. */
  skip(id: number, times = 1) { for (let i = 0; i < times; i++) this.db.skip(id); return this; }

  /** Run the next writes as if it were `daysAgo` days ago (0 = right now). Chainable. */
  on(daysAgo: number) { this.clock = daysAgo === 0 ? Date.now() : noonDaysAgo(daysAgo); return this; }

  section(name: string): number {
    const found = this.db.snapshot().sections.find((s) => s.name === name);
    return found ? found.id : this.db.addSection(name);
  }

  /** Add an item. Defaults to an ongoing project with a ready first step, created 30 days ago. */
  item(title: string, opts: { section?: string; kind?: 'project' | 'task'; priority?: boolean; nextStep?: string | null; repeatDays?: number[]; createdDaysAgo?: number } = {}) {
    const keep = this.clock;
    this.on(opts.createdDaysAgo ?? 30);
    const id = this.db.addItem({
      sectionId: this.section(opts.section ?? 'Work'),
      title,
      kind: opts.kind ?? 'project',
      priority: opts.priority ? 1 : 0,
      repeatDays: opts.repeatDays ?? null,
    });
    const step = opts.nextStep === undefined ? (opts.kind === 'task' ? null : 'Open the file') : opts.nextStep;
    if (step) this.db.updateItem(id, { nextStep: step });
    this.clock = keep;
    return id;
  }

  touch(id: number) { this.db.touch(id); return this; }

  /** Log work on `id` on each of these days (counted back from today). */
  touchOn(id: number, daysAgo: number[]) {
    const keep = this.clock;
    for (const d of daysAgo) { this.on(d); this.db.touch(id); }
    this.clock = keep;
    return this;
  }

  /** Press Start on `id` on each of these days (counted back from today): the starting streak. */
  startOn(id: number, daysAgo: number[]) {
    const keep = this.clock;
    for (const d of daysAgo) { this.on(d); this.db.logStart(id); }
    this.clock = keep;
    return this;
  }

  /** Log work on `id` at this hour of the day (0-23), on each of these days back. For learning and insights. */
  touchAtHour(id: number, daysAgo: number[], hour: number) {
    const keep = this.clock;
    for (const d of daysAgo) { this.on(d); this.clock += (hour - 12) * 3_600_000; this.db.touch(id); }
    this.clock = keep;
    return this;
  }

  /** Add steps to a project. A title starting with "*" is a milestone; "x " in front means already done. */
  steps(id: number, titles: string[]): number[] {
    return titles.map((raw) => {
      const done = raw.startsWith('x ');
      const t = raw.replace(/^x /, '');
      const sid = this.db.addStep(id, t.replace(/^\*/, ''), t.startsWith('*'));
      if (done) this.db.toggleStep(sid, true);
      return sid;
    });
  }

  /** A measurement (This week): 'sum' adds up, 'latest' keeps the last value, 'best' keeps the highest. */
  metric(name: string, opts: { unit?: string; kind?: 'sum' | 'latest' | 'best'; grp?: string } = {}) {
    return this.db.addMetric({ name, unit: opts.unit ?? '', kind: opts.kind ?? 'sum', grp: opts.grp ?? null });
  }

  /** Log a value for a measurement, `daysAgo` days back (0 = today). */
  log(metricId: number, value: number, daysAgo = 0) {
    this.db.logEntry(metricId, value, dayKey(noonDaysAgo(daysAgo)));
    return this;
  }

  /**
   * A life goal running from `startedDaysAgo` days back to `dueInDays` days ahead. With the defaults
   * today is exactly half way, so half the target is on pace.
   */
  goal(title: string, g: { kind?: 'metric' | 'group' | 'project'; metricId?: number; grp?: string; itemId?: number; target?: number; dir?: 'up' | 'down'; startedDaysAgo?: number; dueInDays?: number }) {
    return this.db.addGoal({
      title, kind: g.kind ?? 'metric', metricId: g.metricId, grp: g.grp, itemId: g.itemId, target: g.target, dir: g.dir ?? 'up',
      starts: dayKey(noonDaysAgo(g.startedDaysAgo ?? 50)), due: dayKey(noonDaysAgo(-(g.dueInDays ?? 50))),
    });
  }

  /** A social account (a "latest" measurement in the Social group), with optional history: [daysAgo, value]. */
  social(platform: string, name: string, history: Array<[number, number]> = []) {
    const id = this.db.addSocial(platform, name);
    if (history.length) this.db.importSocial(id, history.map(([d, value]) => ({ day: dayKey(noonDaysAgo(d)), value })));
    return id;
  }

  /** Remove the starter "Record a MM" routine so suggestions are predictable. */
  withoutStarterRoutine() {
    const mm = this.db.snapshot().items.find((i) => i.title === 'Record a MM');
    if (mm) this.db.deleteItem(mm.id);
    return this;
  }
}

export type SeedFn = (s: Seeder) => void | Promise<void>;

export async function seedDatabase(dataDir: string, build: SeedFn) {
  fs.mkdirSync(dataDir, { recursive: true });
  let seeder: Seeder | null = null;
  const db = await openDatabase(path.join(dataDir, 'tracker.sqlite'), { now: () => (seeder ? seeder.now : Date.now()) });
  seeder = new Seeder(db);
  await build(seeder);
  db.close();
}

export function writeSettings(dataDir: string, settings: Record<string, unknown>) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(settings, null, 2));
}

export function readSettings(dataDir: string): Record<string, unknown> {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')); } catch { return {}; }
}
