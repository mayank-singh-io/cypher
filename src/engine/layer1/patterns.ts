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
    re: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g,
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
    re: /\b\d(?:[ -]?\d){11,18}\b/g,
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
    re: /\b(?:\+?91[ -]?)?[6-9]\d{9}\b/g,
    severity: 'low',
  },
];
