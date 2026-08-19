import type { Category, Severity } from '../types.js';
import { gstinMod36, luhn, verhoeff } from './checksums.js';

export interface PatternRule {
  id: string;
  category: Category;
  /** Must be global. Reset lastIndex before every scan. */
  re: RegExp;
  /**
   * Structural confirmation beyond the regex: a checksum, or a documented
   * format rule. Return true when the match is confirmed, false to discard it.
   * Absent means the regex is the only evidence we have.
   */
  validate?: (match: string) => boolean;
  /** Severity when validate() confirmed it (or when there is no validator). */
  severity: Severity;
  /** Severity when a validator exists, passes structurally, but is unconfirmable. */
  unvalidatedSeverity?: Severity;
  /**
   * A nearby cue that the match is what it looks like.
   *
   * For categories with no checksum, the surrounding words are the only evidence
   * left. A cue is never required to DETECT -- it only decides whether a finding
   * is worth showing a human. Without one the finding is demoted, which means it
   * is still substituted and still restored, and simply never surfaced. That
   * costs the user nothing they can see, and it is the difference between a
   * drawing register raising five alarms and raising none.
   */
  context?: {
    re: RegExp;
    /** Characters either side of the match that count as "nearby". */
    window: number;
    /**
     * Severity when the cue appears somewhere in the text but not within the
     * window. Weaker evidence, but still evidence -- and the case that matters is
     * a table, where the column header vouches for every row while sitting far
     * outside any sensible window of row four.
     */
    distant: Severity;
    /** Severity when the cue appears nowhere in the text at all. */
    absent: Severity;
  };
}

const onlyDigits = (s: string) => s.replace(/\D/g, '');

/**
 * Separators that may appear between the digit groups of a number.
 *
 * Stripping before the checksum was never the gap -- `onlyDigits` removes every
 * non-digit already, and Verhoeff's own digit parser fails closed on anything else.
 * The gap was that the regex never matched in the first place: `[ -]?` accepted a
 * single ASCII space or hyphen at two fixed offsets, so a doubled space, a
 * NO-BREAK SPACE (U+00A0), an EN DASH pasted by an autocorrecting editor, or any
 * grouping other than 4-4-4 produced no candidate at all -- nothing to strip and
 * nothing to check.
 *
 * The invisible members carry most of the value, and none of them is an evasion:
 * copying a number out of a PDF or a Word table routinely yields U+00A0 between
 * groups, and a line-broken PDF yields SOFT HYPHEN (U+00AD). That is the accidental
 * case, which is the case this product exists for.
 *
 * Bounded at two consecutive separators, not unbounded. Two covers the doubled space
 * and a space beside an invisible character; unbounded would let one match reach
 * across the whitespace gap between two columns of a table and assemble a number out
 * of parts of three unrelated ones.
 *
 * Newlines are excluded for the same reason, one step worse: a separator that crossed
 * lines would invent a number from two rows.
 *
 * Dots and commas are excluded deliberately, and this is the one place the widening
 * stops short of what an evader would use. They would cost real false positives:
 * `212.58.244.100` is twelve digits beginning 2-9, and one in ten such addresses
 * passes Verhoeff, while Indian digit grouping (`41,20,000`) collides the same way.
 * Cypher does not claim to stop someone who is trying -- see "What this does not
 * protect against" in the README -- so buying marginal evasion coverage with
 * everyday false positives is the wrong trade.
 */
const SEP = String.raw`[ \t\u00A0\u2007\u2009\u202F\u2010-\u2013\u00AD\u200B-\u200D\uFEFF-]`;

/**
 * PAN's 4th character encodes holder type. PAN has NO published checksum -- the
 * 10th character is a check digit but the algorithm is not public -- so this
 * documented rule is the only structural evidence available, and PAN therefore
 * carries a higher FP rate than Aadhaar by construction.
 */
const PAN_HOLDER_TYPES = new Set('ABCFGHJLPT'.split(''));

export const PATTERNS: PatternRule[] = [
  {
    id: 'aadhaar',
    category: 'AADHAAR',
    // Aadhaar never begins with 0 or 1 (documented). Free FP filter, so it is
    // in the regex rather than the validator.
    // Twelve digits in any grouping, rather than 4-4-4 with one separator at each
    // seam. Verhoeff still gates every candidate, so the breadth costs at most a
    // tenth of whatever new runs it admits.
    re: new RegExp(String.raw`\b[2-9](?:${SEP}{0,2}\d){11}\b`, 'g'),
    validate: (m) => verhoeff(onlyDigits(m)),
    severity: 'high',
  },
  {
    id: 'pan',
    category: 'PAN',
    re: /\b[A-Z]{5}\d{4}[A-Z]\b/g,
    validate: (m) => PAN_HOLDER_TYPES.has(m[3]!),
    severity: 'high',
    unvalidatedSeverity: 'medium',
    // A PAN-shaped string is also the shape of a drawing sheet number, a runner
    // label and a machine part code. With no checksum to fall back on, the word
    // next to it is the only thing separating the two.
    context: {
      re: /\b(?:PAN|permanent\s+account|income\s*tax|assessee|IT\s+return)\b/i,
      window: 120,
      distant: 'medium',
      absent: 'low',
    },
  },
  {
    id: 'gstin',
    category: 'GSTIN',
    re: /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g,
    validate: (m) => gstinMod36(m),
    severity: 'high',
  },
  {
    id: 'card',
    category: 'CARD',
    re: new RegExp(String.raw`\b\d(?:${SEP}{0,2}\d){11,18}\b`, 'g'),
    validate: (m) => luhn(onlyDigits(m)),
    severity: 'high',
  },
  {
    id: 'ifsc',
    category: 'IFSC',
    // No checksum exists. The regex plus a nearby banking cue is all there is.
    re: /\b[A-Z]{4}0[A-Z0-9]{6}\b/g,
    severity: 'medium',
    context: {
      re: /\b(?:IFSC|NEFT|RTGS|branch\s+code|bank|account|remit)\b/i,
      window: 120,
      distant: 'medium',
      absent: 'low',
    },
  },
  {
    id: 'private-key',
    category: 'PRIVATE_KEY',
    re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z]+ )?PRIVATE KEY-----/g,
    severity: 'high',
  },
  /*
   * Vendor-prefixed credentials.
   *
   * A published prefix is the strongest evidence available for a secret: it is
   * self-identifying, needs no threshold and no nearby cue, and cannot false-positive
   * on ordinary text. So the answer to "we miss unbranded secrets" is first to stop
   * missing the branded ones -- there were four rules here and the list below is what
   * was actually absent.
   *
   * Supabase is worth spelling out because it prompted this. Its legacy anon and
   * service_role keys are JWTs, so `jwt` already caught them; the current format is
   * `sb_publishable_` / `sb_secret_`, which is a prefix. Neither case ever needed a
   * heuristic.
   */
  {
    // Before openai-key, which would otherwise claim the same span via `sk-`. Both are
    // API_KEY so the token is identical either way; what is at stake is only which
    // detector the corpus report names.
    id: 'anthropic-key',
    category: 'API_KEY',
    re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
    severity: 'high',
  },
  {
    id: 'openai-key',
    category: 'API_KEY',
    re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
    severity: 'high',
  },
  {
    id: 'aws-access-key',
    category: 'API_KEY',
    re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    severity: 'high',
  },
  {
    id: 'github-token',
    category: 'API_KEY',
    re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
    severity: 'high',
  },
  {
    // Fixed length, not open-ended: a Google API key is AIza plus exactly 35.
    id: 'google-api-key',
    category: 'API_KEY',
    re: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    severity: 'high',
  },
  {
    id: 'supabase-key',
    category: 'API_KEY',
    re: /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{20,}\b/g,
    severity: 'high',
  },
  {
    id: 'slack-token',
    category: 'API_KEY',
    re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    severity: 'high',
  },
  {
    // Live keys only. A test key (sk_test_) is not a secret worth interrupting anyone
    // over, and flagging it would train people to dismiss the preview.
    id: 'stripe-key',
    category: 'API_KEY',
    re: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/g,
    severity: 'high',
  },
  {
    id: 'gitlab-token',
    category: 'API_KEY',
    re: /\bglpat-[0-9A-Za-z_-]{20,}\b/g,
    severity: 'high',
  },
  {
    id: 'huggingface-token',
    category: 'API_KEY',
    re: /\bhf_[A-Za-z0-9]{30,}\b/g,
    severity: 'high',
  },
  {
    id: 'npm-token',
    category: 'API_KEY',
    re: /\bnpm_[A-Za-z0-9]{36}\b/g,
    severity: 'high',
  },
  {
    id: 'jwt',
    category: 'JWT',
    re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    severity: 'high',
  },
  {
    id: 'email',
    category: 'EMAIL',
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g,
    severity: 'medium',
  },
  {
    id: 'in-phone',
    category: 'PHONE',
    // Deliberately low: substituted silently, never surfaced. An FP here is
    // invisible to the user because the value is restored in the response.
    // `[6-9]\d{9}` admitted no internal separator, so `98765 43210` -- the ordinary
    // way an Indian mobile is written -- was not detected at all. No checksum exists
    // for these, but the category is silent and low, so a wrong match costs nothing
    // visible while a miss sends a live number.
    re: new RegExp(String.raw`\b(?:\+?91${SEP}{0,2})?[6-9](?:${SEP}{0,2}\d){9}\b`, 'g'),
    severity: 'low',
  },
];
