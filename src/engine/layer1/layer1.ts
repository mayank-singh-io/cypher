import type { Detector, Finding } from '../types.js';
import { PATTERNS, type PatternRule } from './patterns.js';

/** Layer 1: pattern matching with checksum validation. Synchronous, sub-5ms budget. */
export class Layer1Detector implements Detector {
  readonly name = 'layer1';

  constructor(private readonly rules: PatternRule[] = PATTERNS) {}

  detect(text: string): Finding[] {
    const out: Finding[] = [];
    for (const rule of this.rules) {
      rule.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.re.exec(text)) !== null) {
        // Guard against a zero-width match wedging the loop.
        if (m[0].length === 0) {
          rule.re.lastIndex++;
          continue;
        }
        const matched = m[0];
        let validated: boolean | undefined;
        let severity = rule.severity;

        if (rule.validate) {
          validated = rule.validate(matched);
          if (!validated) {
            // No fallback severity means the validator is authoritative: discard.
            if (!rule.unvalidatedSeverity) continue;
            severity = rule.unvalidatedSeverity;
          }
        }

        // Demote, never discard -- with one declared exception. An unsurfaced finding
        // is still substituted and still restored, so demoting on a missing cue
        // normally costs protection nothing and costs the user no interruption. The
        // exception is a rule whose only real evidence IS the cue, which declares
        // absent: 'drop'; see that field's comment for why substituting silently is
        // not free there.
        let suppressedBy: string | undefined;
        if (rule.context) {
          const cue = this.cueDistance(text, m.index, matched.length, rule.context);
          if (cue !== 'near') {
            const fallback = cue === 'distant' ? rule.context.distant : rule.context.absent;
            // The second drop path in this file, beside the authoritative validator
            // above. Only reachable for a rule that declares absent: 'drop', which is
            // the rule whose evidence IS the cue -- see the field's doc comment.
            if (fallback === 'drop') continue;
            severity = fallback;
            suppressedBy = `${this.name}:${rule.id}/cue-${cue}`;
          }
        }

        out.push({
          start: m.index,
          end: m.index + matched.length,
          text: matched,
          category: rule.category,
          severity,
          detector: `${this.name}:${rule.id}`,
          ...(validated === undefined ? {} : { validated }),
          ...(suppressedBy === undefined ? {} : { suppressedBy }),
        });
      }
    }
    return this.dropSupplementaryOverlaps(out);
  }

  /**
   * A supplementary rule never competes with a precise one.
   *
   * `resolveOverlaps` ranks a validated finding +4 above an unvalidated one, and every
   * vendor-prefix rule is unvalidated because a published prefix needs no validator. A
   * heuristic that uses `validate` therefore outranks all of them and takes any span
   * they share -- which would replace a precise attribution with a guess, and in one
   * measured case is worse than that: an entropy match on a single base64 line inside a
   * PEM block evicts the PRIVATE_KEY finding covering the whole block, leaving a
   * fractionally covered label that the corpus scorer counts as a leak.
   *
   * Resolving it here rather than by tuning scores keeps the property legible: the
   * heuristic yields, always, regardless of what either finding scores.
   *
   * Scope worth stating: this compares Layer 1's findings against each other. A
   * supplementary finding overlapping a Layer 2 finding is not covered, because this
   * detector cannot see Layer 2 -- in practice they do not collide, since a gazetteer
   * span is a name and this rule's candidates are long high-entropy tokens.
   */
  private dropSupplementaryOverlaps(found: Finding[]): Finding[] {
    const supplementary = new Set(
      this.rules.filter((r) => r.supplementary).map((r) => `${this.name}:${r.id}`),
    );
    if (supplementary.size === 0) return found;

    const precise = found.filter((f) => !supplementary.has(f.detector));
    if (precise.length === 0) return found;

    return found.filter(
      (f) =>
        !supplementary.has(f.detector) ||
        !precise.some((p) => f.start < p.end && p.start < f.end),
    );
  }

  /**
   * How far away the nearest confirming cue is.
   *
   * Three outcomes rather than two, because the first version of this rule was
   * measured only by the false positives it removed and turned out to be hiding a
   * genuine PAN: row four of a verification table, whose column header vouches for
   * every row from well outside any reasonable window. A cue anywhere in the text
   * is weaker evidence than a cue beside the match, but it is not no evidence.
   */
  private cueDistance(
    text: string,
    start: number,
    length: number,
    context: NonNullable<PatternRule['context']>,
  ): 'near' | 'distant' | 'absent' {
    const from = Math.max(0, start - context.window);
    const to = Math.min(text.length, start + length + context.window);
    if (context.re.test(text.slice(from, to))) return 'near';
    return context.re.test(text) ? 'distant' : 'absent';
  }
}
