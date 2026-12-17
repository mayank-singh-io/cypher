import { SEVERITY_RANK, type Finding } from './types.js';

/**
 * Two rules can claim the same span -- a 12-digit Luhn-valid number is also
 * Aadhaar-shaped. Keep one, preferring the finding with the most evidence
 * behind it, then the most severe, then the longest.
 */
export function resolveOverlaps<F extends Finding<string>>(findings: F[]): F[] {
  const score = (f: Finding<string>) =>
    (f.validated === true ? 4 : 0) + SEVERITY_RANK[f.severity] * 0.1;

  const sorted = [...findings].sort(
    (a, b) =>
      a.start - b.start ||
      b.end - b.start - (a.end - a.start) ||
      score(b) - score(a),
  );

  const kept: F[] = [];
  for (const f of sorted) {
    const clash = kept.findIndex((k) => f.start < k.end && k.start < f.end);
    if (clash === -1) {
      kept.push(f);
      continue;
    }
    const incumbent = kept[clash]!;
    const better =
      score(f) - score(incumbent) ||
      f.end - f.start - (incumbent.end - incumbent.start);
    if (better > 0) kept[clash] = f;
  }
  return kept.sort((a, b) => a.start - b.start);
}
