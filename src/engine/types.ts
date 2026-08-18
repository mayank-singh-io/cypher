/**
 * The cut line. Every detector implements this and nothing else, so Layer 2
 * (and any later stage) is addable and removable without touching the pipeline.
 */

/** Severity drives whether a finding is surfaced, never whether it is protected. */
export type Severity = 'high' | 'medium' | 'low';

export type Category =
  | 'AADHAAR'
  | 'PAN'
  | 'CARD'
  | 'GSTIN'
  | 'IFSC'
  | 'API_KEY'
  | 'PRIVATE_KEY'
  | 'JWT'
  | 'EMAIL'
  | 'PHONE'
  | 'FILE_NO'
  | 'PERSON'
  | 'ORG'
  | 'PLACE'
  | 'DESIGNATION';

export interface Finding {
  /** Byte-agnostic character offsets into the scanned text. */
  start: number;
  end: number;
  /** The matched substring. Kept because offsets shift once we substitute. */
  text: string;
  category: Category;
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

export interface Detector {
  readonly name: string;
  /** Must be synchronous-fast (Layer 1) or awaitable (Layer 2+). Never networked. */
  detect(text: string): Finding[] | Promise<Finding[]>;
}

export const SEVERITY_RANK: Record<Severity, number> = { high: 3, medium: 2, low: 1 };

/**
 * Low-severity findings are substituted but never surfaced.
 *
 * This is the whole answer to "the user we must not annoy". Because the Privacy
 * Twin restores values in the response, a false positive on a low-severity
 * pattern costs the user nothing they can see: the token goes out, the answer
 * comes back, the real value is put back. The only real cost of an FP is a
 * surfaced FP. So we surface conservatively and substitute generously.
 */
export function isSurfaced(f: Finding): boolean {
  return f.severity !== 'low';
}
