import type { Finding } from '../types.js';
import { isSurfaced } from '../types.js';
import { resolveOverlaps } from './overlap.js';
import type { Vault } from './vault.js';

export interface SubstitutionResult {
  /** What actually goes on the wire. */
  sanitized: string;
  /** token -> original, for this request only. */
  reverse: Record<string, string>;
  /** Findings that were substituted, in document order. */
  applied: Finding[];
  /** The subset worth showing a human. Low severity is protected but silent. */
  surfaced: Finding[];
}

/**
 * Replace every finding with its token.
 *
 * Built in a single forward pass rather than by splicing the string once per
 * finding: a pasted tender document can produce four figures of findings, and
 * repeated slicing on a large string is quadratic.
 */
export function substitute(
  text: string,
  findings: Finding[],
  vault: Vault,
  conversationId: string | null,
): SubstitutionResult {
  const applied = resolveOverlaps(findings);
  const conv = vault.forConversation(conversationId);

  const pieces: string[] = [];
  let cursor = 0;
  for (const f of applied) {
    if (f.start > cursor) pieces.push(text.slice(cursor, f.start));
    pieces.push(conv.tokenFor(f.text, f.category));
    cursor = f.end;
  }
  pieces.push(text.slice(cursor));
  const sanitized = pieces.join('');

  return {
    sanitized,
    reverse: conv.reverseMap(),
    applied,
    surfaced: applied.filter(isSurfaced),
  };
}
