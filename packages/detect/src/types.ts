import type { Layer1Category } from './categories.js';

/** Severity drives whether a finding is surfaced, never whether it is protected. */
export type Severity = 'high' | 'medium' | 'low';

export const SEVERITY_RANK: Record<Severity, number> = { high: 3, medium: 2, low: 1 };

/**
 * One detected span.
 *
 * Generic over the category so a consumer that adds detectors of its own can widen it
 * (`Finding<MyCategory>`) and still hand its findings to anything here that accepts
 * `Finding<string>`.
 */
export interface Finding<C extends string = Layer1Category> {
  /** Byte-agnostic character offsets into the scanned text. */
  start: number;
  end: number;
  /** The matched substring. Kept because offsets shift once we substitute. */
  text: string;
  category: C;
  severity: Severity;
  /** Which detector produced this, for the FP report and for debugging. */
  detector: string;
  /**
   * Why it matched. Present when a checksum or documented structural rule
   * confirmed it, so the FP report can separate "regex only" from "validated".
   */
  validated?: boolean;
  /**
   * Set when a SUPPRESSION rule lowered this finding's severity below what the
   * detection rule asked for.
   *
   * Recorded because a suppression rule needs at least as much scrutiny as a
   * detection rule, and in one respect more: a detection rule that is wrong makes
   * noise, whereas a suppression rule that is wrong hides a real finding from the
   * person who needed to see it. Carrying the rule id here is what lets the
   * corpus report measure that cost instead of assuming it is zero.
   */
  suppressedBy?: string;
}
