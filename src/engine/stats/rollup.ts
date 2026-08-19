import {
  RETENTION_DAYS,
  ROLLUP_VERSION,
  emptyCounts,
  emptyRollup,
  type CategoryCounts,
  type Rollup,
  type StatsDelta,
} from './types.js';

/**
 * Pure rollup arithmetic: merge, prune, and the views the page renders.
 *
 * Kept free of storage and DOM so the behaviour that matters -- that many events
 * collapse into one row and cannot be pulled apart again -- is testable directly
 * rather than inferred from a screenshot.
 */

/**
 * Fold one prompt's counts into the rollup.
 *
 * Returns a new object rather than mutating, so a caller cannot half-apply a
 * delta and persist the result. Merging is addition, which is what makes the
 * aggregation irreversible: once two findings in a day share a category, nothing
 * in the stored value distinguishes them or says which came first.
 */
export function merge(current: Rollup, delta: StatsDelta): Rollup {
  const days: Rollup['days'] = { ...current.days };
  const day: Record<string, CategoryCounts> = { ...(days[delta.date] ?? {}) };

  const bump = (category: string, mutate: (c: CategoryCounts) => void) => {
    const counts = { ...(day[category] ?? emptyCounts()) };
    mutate(counts);
    day[category] = counts;
  };

  for (const { category, severity } of delta.replaced) {
    bump(category, (c) => {
      c[severity] += 1;
    });
  }
  for (const category of delta.sentAsTyped) {
    bump(category, (c) => {
      c.sentAsTyped += 1;
    });
  }

  const withheldByDay = { ...current.withheldByDay };
  if (delta.withheld) {
    withheldByDay[delta.date] = (withheldByDay[delta.date] ?? 0) + 1;
  }

  const degradedByDay = { ...current.degradedByDay };
  if (delta.degraded) {
    degradedByDay[delta.date] = (degradedByDay[delta.date] ?? 0) + 1;
  }

  // A withheld request with no findings still needs its day to exist, so the
  // trend does not show a gap where a refusal happened.
  if (Object.keys(day).length > 0 || delta.withheld || delta.degraded) days[delta.date] = day;

  return { version: ROLLUP_VERSION, days, withheldByDay, degradedByDay };
}

/** Drop anything older than the retention window, counting back from `today`. */
export function prune(rollup: Rollup, today: string, days = RETENTION_DAYS): Rollup {
  const cutoff = shiftDate(today, -(days - 1));
  const keep = (date: string) => date >= cutoff;

  return {
    version: ROLLUP_VERSION,
    days: Object.fromEntries(Object.entries(rollup.days).filter(([d]) => keep(d))),
    withheldByDay: Object.fromEntries(
      Object.entries(rollup.withheldByDay).filter(([d]) => keep(d)),
    ),
    degradedByDay: Object.fromEntries(
      Object.entries(rollup.degradedByDay ?? {}).filter(([d]) => keep(d)),
    ),
  };
}

/** Accepts anything from storage and returns something safe to work with. */
export function coerce(raw: unknown): Rollup {
  if (typeof raw !== 'object' || raw === null) return emptyRollup();
  const r = raw as Partial<Rollup>;
  if (r.version !== ROLLUP_VERSION) return emptyRollup();

  const days: Rollup['days'] = {};
  for (const [date, cats] of Object.entries(r.days ?? {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (typeof cats !== 'object' || cats === null) continue;
    const clean: Record<string, CategoryCounts> = {};
    for (const [category, counts] of Object.entries(cats)) {
      const c = counts as Partial<CategoryCounts>;
      clean[category] = {
        high: num(c.high),
        medium: num(c.medium),
        low: num(c.low),
        sentAsTyped: num(c.sentAsTyped),
      };
    }
    days[date] = clean;
  }

  const perDay = (src: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (typeof src !== 'object' || src === null) return out;
    for (const [date, n] of Object.entries(src)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) out[date] = num(n);
    }
    return out;
  };

  return {
    version: ROLLUP_VERSION,
    days,
    withheldByDay: perDay(r.withheldByDay),
    degradedByDay: perDay(r.degradedByDay),
  };
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

// ---- derived views ----------------------------------------------------------

export interface DayTotal {
  date: string;
  replaced: number;
  sentAsTyped: number;
  withheld: number;
  degraded: number;
}

export interface CategoryTotal {
  category: string;
  last7: number;
  previous7: number;
  total: number;
  high: number;
  sentAsTyped: number;
}

export interface Summary {
  /** Every day in the window, including days with nothing, so a gap is visible. */
  trend: DayTotal[];
  categories: CategoryTotal[];
  replaced: number;
  high: number;
  sentAsTyped: number;
  withheld: number;
  /**
   * Prompts on which an additive detector was skipped.
   *
   * Surfaced so an outage is discoverable after the fact. It is deliberately NOT a
   * warning banner: the banner means Cypher is not confirmed working, and when
   * Layer 1 and Layer 2 are demonstrably working that would be a false alarm and
   * would teach people to ignore it.
   */
  degraded: number;
  /** True when there is nothing at all. Drives the zero state. */
  empty: boolean;
  windowDays: number;
  from: string;
  to: string;
}

const replacedIn = (c: CategoryCounts) => c.high + c.medium + c.low;

export function summarise(rollup: Rollup, today: string, windowDays = 30): Summary {
  const dates = windowOf(today, windowDays);
  const from = dates[0]!;

  const trend: DayTotal[] = dates.map((date) => {
    const cats = rollup.days[date] ?? {};
    let replaced = 0;
    let sentAsTyped = 0;
    for (const counts of Object.values(cats)) {
      replaced += replacedIn(counts);
      sentAsTyped += counts.sentAsTyped;
    }
    return {
      date,
      replaced,
      sentAsTyped,
      withheld: rollup.withheldByDay[date] ?? 0,
      degraded: rollup.degradedByDay?.[date] ?? 0,
    };
  });

  const cutoff7 = shiftDate(today, -6);
  const cutoff14 = shiftDate(today, -13);

  const byCategory = new Map<string, CategoryTotal>();
  for (const date of dates) {
    for (const [category, counts] of Object.entries(rollup.days[date] ?? {})) {
      const row =
        byCategory.get(category) ??
        { category, last7: 0, previous7: 0, total: 0, high: 0, sentAsTyped: 0 };
      const n = replacedIn(counts);
      row.total += n;
      row.high += counts.high;
      row.sentAsTyped += counts.sentAsTyped;
      if (date >= cutoff7) row.last7 += n;
      else if (date >= cutoff14) row.previous7 += n;
      byCategory.set(category, row);
    }
  }

  const categories = [...byCategory.values()].sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));

  const replaced = trend.reduce((n, d) => n + d.replaced, 0);
  const sentAsTyped = trend.reduce((n, d) => n + d.sentAsTyped, 0);
  const withheld = trend.reduce((n, d) => n + d.withheld, 0);
  const degraded = trend.reduce((n, d) => n + d.degraded, 0);
  const high = categories.reduce((n, c) => n + c.high, 0);

  return {
    trend,
    categories,
    replaced,
    high,
    sentAsTyped,
    withheld,
    degraded,
    empty: replaced === 0 && sentAsTyped === 0 && withheld === 0 && degraded === 0,
    windowDays,
    from,
    to: today,
  };
}

// ---- date helpers, deliberately string-based --------------------------------

/** Shift a "YYYY-MM-DD" by whole days. String in, string out: no clock, no zone. */
export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const shifted = new Date(t);
  return [
    shifted.getUTCFullYear(),
    String(shifted.getUTCMonth() + 1).padStart(2, '0'),
    String(shifted.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

/** The window ending on `today`, oldest first. */
export function windowOf(today: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => shiftDate(today, -(days - 1 - i)));
}
