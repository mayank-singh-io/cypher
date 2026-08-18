import type { Category, Severity } from '../types.js';

/**
 * Government Mode: a department supplies its own detections as data.
 *
 * File-number formats, tender reference structures and internal codenames are
 * the values a district office actually worries about, and no shipped rule can
 * know them. So they arrive as a JSON policy file the department writes and
 * holds, loaded from local storage, never fetched and never uploaded.
 *
 * Policy is untrusted input in the engineering sense: it is written by hand, in
 * a hurry, by someone who is not a programmer. Every field is validated and
 * every rejection is reported out loud, because a department that writes a
 * broken rule must be told it is broken rather than quietly left unprotected.
 */
export const POLICY_VERSION = 1;

/** Two-tier confirming cue, same shape and reasoning as the built-in rules. */
export interface PolicyContext {
  /** Regex source for the cue. */
  pattern: string;
  /** Characters either side of a match that count as nearby. */
  window?: number;
  /** Severity when the cue is in the text but outside the window. */
  distant?: Severity;
  /** Severity when the cue is nowhere in the text. */
  absent?: Severity;
}

export interface PolicyRule {
  id: string;
  category: Category;
  severity: Severity;
  /** Regex source. Validated for compilability, breadth and runtime cost. */
  pattern: string;
  /** Optional case-insensitive flag. Other flags are not accepted. */
  ignoreCase?: boolean;
  /** Free text shown to the department when this rule is the reason for a finding. */
  description?: string;
  context?: PolicyContext;
}

/** A literal string the department wants treated as sensitive: a codename, a project name. */
export interface PolicyTerm {
  id: string;
  category: Category;
  severity: Severity;
  literal: string;
  ignoreCase?: boolean;
}

export interface Policy {
  version: number;
  department: string;
  rules?: PolicyRule[];
  terms?: PolicyTerm[];
  /**
   * Literals the department never wants redacted -- its own name, a public
   * helpdesk address, a standard reference prefix.
   *
   * This is a SUPPRESSION rule, and the most dangerous kind in the product: it is
   * written by a department, applied to everything, and silences findings
   * outright rather than demoting them. It is therefore reported in the
   * suppression section with its own count of real findings removed, and every
   * entry has a minimum length so that a careless one-character entry cannot
   * blank the engine.
   */
  allow?: string[];
}

export interface PolicyProblem {
  where: string;
  message: string;
}

export interface ValidatedPolicy {
  policy: Policy;
  /** Rules and terms that survived validation. */
  rules: PolicyRule[];
  terms: PolicyTerm[];
  allow: string[];
  /** Everything rejected, and why. Never empty-and-ignored: this is surfaced. */
  problems: PolicyProblem[];
}
