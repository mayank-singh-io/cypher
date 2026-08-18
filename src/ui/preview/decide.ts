import type { UserPrefs } from '../../engine/prefs/read.js';
import { isSurfaced, type Finding } from '../../engine/types.js';

/**
 * Which findings are worth putting in front of a person, and what to do with the
 * answer.
 *
 * Extracted from the content script so the rules can be tested without a DOM.
 * These two functions are where the product's stance on interruption lives, so
 * they should be arguable in a test rather than buried in an event handler.
 */

/**
 * Findings the user should be asked about.
 *
 * Two exclusions, both deliberate:
 *
 * - **Low severity.** Never surfaced anywhere, so never a question. Because the
 *   Privacy Twin restores values in the response, a false positive nobody sees
 *   costs nothing, so these are substituted silently.
 * - **Categories the user asked to always redact.** They already answered.
 */
export function selectReviewable(findings: Finding[], prefs: UserPrefs): Finding[] {
  return findings.filter((f) => isSurfaced(f) && !prefs.autoRedact.includes(f.category));
}

/**
 * Apply the user's answer.
 *
 * `redact` holds the ids the user wants replaced. Anything reviewable and absent
 * from it was explicitly marked send-as-typed, and is dropped from the
 * substitution set. Everything non-reviewable is untouched: the user was never
 * asked about it, so their answer cannot be read as consent to expose it.
 */
export function applyDecision(
  findings: Finding[],
  reviewable: Finding[],
  redact: ReadonlySet<number>,
): Finding[] {
  const sendAsTyped = new Set(reviewable.filter((_, i) => !redact.has(i)));
  return findings.filter((f) => !sendAsTyped.has(f));
}

/** The findings the user chose to send in the clear, for logging. */
export function sentAsTyped(reviewable: Finding[], redact: ReadonlySet<number>): Finding[] {
  return reviewable.filter((_, i) => !redact.has(i));
}
