import type { Detector, Finding, Severity } from '../types.js';
import type { PolicyContext, ValidatedPolicy } from './types.js';

const escapeLiteral = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Compiled {
  id: string;
  re: RegExp;
  category: Finding['category'];
  severity: Severity;
  cue?: { re: RegExp; window: number; distant: Severity; absent: Severity };
}

function compileContext(context: PolicyContext | undefined): Compiled['cue'] {
  if (!context) return undefined;
  try {
    return {
      re: new RegExp(context.pattern, 'i'),
      window: context.window ?? 120,
      distant: context.distant ?? 'medium',
      absent: context.absent ?? 'low',
    };
  } catch {
    // Already reported by validation; a bad cue must not take the rule down with
    // it, because the rule without a cue is still a working detection.
    return undefined;
  }
}

/**
 * Government Mode detections: departmental file-number formats, tender reference
 * structures and codenames, supplied as data rather than shipped as code.
 *
 * Sits behind the same Detector interface as everything else, so a department
 * policy is not a special path through the engine -- it is another detector, and
 * the corpus report scores it the same way.
 */
export class PolicyDetector implements Detector {
  readonly name = 'policy';
  private readonly compiled: Compiled[] = [];
  readonly allow: string[];

  constructor(validated: ValidatedPolicy) {
    for (const rule of validated.rules) {
      const cue = compileContext(rule.context);
      try {
        this.compiled.push({
          id: rule.id,
          re: new RegExp(rule.pattern, rule.ignoreCase ? 'gi' : 'g'),
          category: rule.category,
          severity: rule.severity,
          ...(cue === undefined ? {} : { cue }),
        });
      } catch {
        // Unreachable for a validated policy; skipped rather than thrown so one
        // bad rule can never disable the rest of the department's protection.
      }
    }

    for (const term of validated.terms) {
      this.compiled.push({
        id: term.id,
        re: new RegExp(`\\b${escapeLiteral(term.literal)}\\b`, term.ignoreCase ? 'gi' : 'g'),
        category: term.category,
        severity: term.severity,
      });
    }

    this.allow = validated.allow;
  }

  get ruleCount(): number {
    return this.compiled.length;
  }

  detect(text: string): Finding[] {
    const out: Finding[] = [];

    for (const rule of this.compiled) {
      rule.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.re.exec(text)) !== null) {
        if (m[0].length === 0) {
          rule.re.lastIndex++;
          continue;
        }
        let severity = rule.severity;
        let suppressedBy: string | undefined;

        if (rule.cue) {
          const from = Math.max(0, m.index - rule.cue.window);
          const to = Math.min(text.length, m.index + m[0].length + rule.cue.window);
          if (!rule.cue.re.test(text.slice(from, to))) {
            const distant = rule.cue.re.test(text);
            severity = distant ? rule.cue.distant : rule.cue.absent;
            suppressedBy = `${this.name}:${rule.id}/cue-${distant ? 'distant' : 'absent'}`;
          }
        }

        out.push({
          start: m.index,
          end: m.index + m[0].length,
          text: m[0],
          category: rule.category,
          severity,
          detector: `${this.name}:${rule.id}`,
          ...(suppressedBy === undefined ? {} : { suppressedBy }),
        });
      }
    }

    return out;
  }
}

/**
 * Apply a department allow-list.
 *
 * This is the most dangerous suppression in the product: written by a department,
 * applied to every prompt, and it removes findings outright instead of demoting
 * them. So it returns what it dropped rather than quietly dropping it, and the
 * corpus report counts those drops in the suppression section alongside the cue
 * rules -- a department that allow-lists something that matters should be able to
 * see the consequence, not discover it later.
 */
export function applyAllowList(
  findings: Finding[],
  allow: readonly string[],
): { kept: Finding[]; dropped: Finding[] } {
  if (allow.length === 0) return { kept: findings, dropped: [] };

  const lowered = allow.map((a) => a.toLowerCase());
  const kept: Finding[] = [];
  const dropped: Finding[] = [];

  for (const f of findings) {
    const text = f.text.toLowerCase();
    /**
     * Matching runs one way only: the entry must be the whole finding, or appear
     * inside it.
     *
     * The reverse direction -- silencing a finding because it appears inside a
     * longer entry -- was a way to disable protection using nothing but permitted
     * settings. Allow-listing one long string (a whole sentence, or a pasted
     * prompt) silenced every value inside it at once, and each such entry passed
     * the four-character floor easily because the floor is a minimum. Dropping
     * that direction means a long entry can only silence a finding that is longer
     * still, which is almost nothing.
     */
    const hit = lowered.some((a) => text === a || text.includes(a));
    (hit ? dropped : kept).push(f);
  }

  return { kept, dropped };
}
