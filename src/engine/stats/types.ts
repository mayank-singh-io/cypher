import type { Category, Severity } from '../types.js';

/**
 * The persisted shape of what the dashboard knows.
 *
 * Read this as the constraint rather than as a data model. The earlier visual
 * concept for this product showed a dashboard of timestamped rows -- time,
 * category, severity, action, one row per finding -- and that granularity is a
 * behavioural record of a civil servant: when they used AI, how often, at what
 * hour. It is the surveillance risk Government Mode was designed to remove, and
 * the reason the dashboard was deferred rather than built early.
 *
 * So the defence is not "we choose not to display events". There is no timestamp
 * field, no hostname field, and no event array anywhere below. The finest grain
 * that can be written down is a day and a category. A future edit cannot drift
 * back toward per-event logging without changing this file, and
 * test/stats-aggregate-only.test.ts fails when it does.
 *
 * What a department gets to ask is "is exposure falling". What it cannot ask is
 * "what was Sharma doing at 11pm".
 */
export const ROLLUP_VERSION = 1;

/** Days kept. Bounds growth, and bounds the historical surface with it. */
export const RETENTION_DAYS = 90;

export const STATS_KEY = 'cypher.rollup';

export interface CategoryCounts {
  /** Values replaced, by the severity they were replaced at. */
  high: number;
  medium: number;
  low: number;
  /**
   * Values the user chose to send as typed, overriding the redaction.
   *
   * Recorded deliberately. At this granularity "14 PAN values sent as typed"
   * reads as a rule that misfires often enough to be worth tuning -- which is the
   * only feedback loop the engine has from real use. A category everyone
   * overrides must not look identical to one that works.
   */
  sentAsTyped: number;
}

export interface Rollup {
  version: typeof ROLLUP_VERSION;
  /** "YYYY-MM-DD" -> category -> counts. */
  days: Record<string, Record<string, CategoryCounts>>;
  /**
   * Requests withheld, per day: a cancelled send, or a fault the engine refused
   * to send through. Not per category, because a withheld request has no findings
   * to attribute -- that is the point of withholding it.
   */
  withheldByDay: Record<string, number>;
  /**
   * Prompts on which an additive detector failed and was skipped, per day.
   *
   * A non-critical failure degrades protection without withholding anything, which
   * is deliberate -- but it must not be invisible. A detector that quietly stops
   * working would otherwise look exactly like one that keeps finding nothing, and
   * that is the confusion this whole product is built to avoid. Counted per day and
   * never per detector-per-event, for the same reason nothing else here is.
   */
  degradedByDay: Record<string, number>;
}

/**
 * One prompt's worth of counts, on its way from the engine to the writer.
 *
 * Also has no timestamp: the engine sends the local calendar date and nothing
 * finer, so the finer value never exists to be persisted by accident.
 */
export interface StatsDelta {
  /** Local calendar date, "YYYY-MM-DD". */
  date: string;
  replaced: Array<{ category: Category; severity: Severity }>;
  sentAsTyped: Category[];
  withheld: boolean;
  /** True when an additive detector failed on this prompt and was skipped. */
  degraded?: boolean;
}

export const emptyCounts = (): CategoryCounts => ({
  high: 0,
  medium: 0,
  low: 0,
  sentAsTyped: 0,
});

export const emptyRollup = (): Rollup => ({
  version: ROLLUP_VERSION,
  days: {},
  withheldByDay: {},
  degradedByDay: {},
});

/** Local calendar date, not UTC: a day should mean the user's day. */
export function localDate(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
