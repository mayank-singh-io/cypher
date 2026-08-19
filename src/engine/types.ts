/**
 * The cut line. Every detector implements this and nothing else, so Layer 2
 * (and any later stage) is addable and removable without touching the pipeline.
 */

/** Severity drives whether a finding is surfaced, never whether it is protected. */
export type Severity = 'high' | 'medium' | 'low';

/**
 * Every category, once, at runtime -- and the type derived from it rather than beside it.
 *
 * This was a hand-written union with the same list duplicated in four other places: the
 * policy validator's allow-set, the corpus report's in-scope gate and evidence-class
 * maps, and the enumeration in prefs-cannot-disable that proves no setting can silence a
 * category. Nothing was a `Record<Category, …>`, so the compiler pointed at none of them,
 * and missing the last one would have weakened a security invariant while leaving every
 * test green. Adding a category is now one edit here.
 *
 * A name may contain only A-Z and underscores: `restore.ts` matches tokens with
 * /\[[A-Z][A-Z_]*_\d+\]/, so a digit in a category name would substitute a value and
 * then never restore it.
 */
export const ALL_CATEGORIES = [
  'AADHAAR',
  'PAN',
  'CARD',
  'GSTIN',
  'IFSC',
  'API_KEY',
  'PRIVATE_KEY',
  'JWT',
  'SECRET',
  'EMAIL',
  'PHONE',
  'FILE_NO',
  'PERSON',
  'ORG',
  'PLACE',
  'DESIGNATION',
] as const;

export type Category = (typeof ALL_CATEGORIES)[number];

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

  /**
   * Whether a failure here withholds the request.
   *
   * C4 says failure is loud and never open, and that stays true for the detectors
   * that constitute the guarantee: if Layer 1, Layer 2 or a department policy throws,
   * the prompt is withheld rather than sent half-checked.
   *
   * An additive detector is different. A semantic pass that crashes should cost the
   * user semantic detection and nothing else -- degrading to "no semantic detection",
   * never to "no detection". Its findings are dropped, the failure is logged loudly,
   * and the send proceeds on Layer 1 and Layer 2.
   *
   * Optional, and **absent means critical**. A new detector is fail-closed unless it
   * deliberately opts out, so nobody makes protection best-effort by forgetting a
   * field.
   */
  readonly critical?: boolean;

  /**
   * Never networked, on any path.
   *
   * `prior` carries findings from detectors that already ran, for a detector that
   * needs them -- co-occurrence needs Layer 2's ORG and PLACE spans and cannot
   * recompute them honestly. Layer 1 and Layer 2 ignore it, so adding it costs
   * existing detectors nothing and removability is unaffected.
   */
  detect(text: string, prior?: readonly Finding[]): Finding[] | Promise<Finding[]>;
}

/** Absent means critical: a detector is fail-closed unless it says otherwise. */
export const isCritical = (d: Detector): boolean => d.critical !== false;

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
