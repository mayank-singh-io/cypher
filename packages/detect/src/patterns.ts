import type { Layer1Category } from './categories.js';
import type { Severity } from './types.js';
import { gstinMod36, luhn, verhoeff } from './checksums.js';
import { looksHex, secretCandidateRe, shannon } from './entropy.js';

export interface PatternRule {
  id: string;
  category: Layer1Category;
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
   * A heuristic that must never compete with a precise rule.
   *
   * `resolveOverlaps` scores a validated finding +4 against an unvalidated one's 0.3,
   * and every vendor-prefix rule here is unvalidated because a published prefix needs
   * no validator. So a heuristic that happens to use `validate` outranks all of them
   * and evicts them from any span they share. That is not hypothetical: an entropy
   * match on one base64 line inside a PEM block would evict the PRIVATE_KEY finding
   * that covers the whole block, and a partially covered label is scored as a leak.
   *
   * A supplementary finding is therefore dropped whenever it overlaps a
   * non-supplementary one. The precise rule always wins, whatever the scores say.
   */
  supplementary?: boolean;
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
    /**
     * Must NOT be global. `cueDistance` calls `test()` twice and nothing resets
     * `lastIndex`, so a `/g` cue would give different answers for different matches in
     * the same document.
     */
    re: RegExp;
    /** Characters either side of the match that count as "nearby". */
    window: number;
    /**
     * Severity when the cue appears somewhere in the text but not within the
     * window. Weaker evidence, but still evidence -- and the case that matters is
     * a table, where the column header vouches for every row while sitting far
     * outside any sensible window of row four.
     *
     * May also be 'drop', for a rule where a cue elsewhere in the document is not
     * evidence about this span at all. The table rationale above depends on structure --
     * a column header really does vouch for its rows -- and a rule with no structure to
     * appeal to has nothing to inherit. For the entropy rule, "the word key appears
     * three paragraphs away" would turn every content hash in a code review into a
     * surfaced finding.
     */
    distant: Severity | 'drop';
    /**
     * Severity when the cue appears nowhere in the text at all -- or `'drop'`, the one
     * case where a missing cue discards the finding instead of demoting it.
     *
     * Demoting is right wherever a silent substitution is free, which is the usual
     * case: the value is replaced, restored, and never surfaced, so a wrong guess
     * costs the user nothing they can see. It is NOT free when the flagged string is
     * something the prompt is *about*. A pasted lockfile carries roughly two
     * high-entropy candidates per KB; substituting those replaces the integrity hashes
     * the question concerns, so the model can no longer see them and the answer gets
     * worse for a reason the user cannot observe. `'drop'` exists for that case and
     * should stay rare -- it trades a missed bare secret for not corrupting ordinary
     * technical text.
     */
    absent: Severity | 'drop';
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
export const PAN_HOLDER_TYPES = new Set('ABCFGHJLPT'.split(''));

/**
 * The entropy heuristic's thresholds.
 *
 * These are measured, and what the measurement found is that the threshold is not the
 * important part of this rule. `npm run calibrate:entropy` reproduces all of it.
 *
 * There is no boundary to discover, and the populations are INVERTED. In
 * `package-lock.json`, `sha512-` integrity hashes measure around 5.6 bits per character
 * -- above every genuine secret measured, the corpus's real `sk-proj-` key included at
 * 5.07. So no threshold admits real secrets while excluding integrity hashes, and a rule
 * built on entropy alone would be noise whatever number it used. Entropy narrows the
 * candidate set; the nearby cue word is what actually decides. That is why the cue is
 * required rather than a bonus, and why both `distant` and `absent` are 'drop'.
 *
 * The coverage curve, over 397 KB of real committed files (clean corpus documents, this
 * repository's own source, and package-lock.json):
 *
 *     bar   candidates over bar   of those, cue-adjacent   positive shapes admitted
 *     3.0                   266                        0                    8 of 8
 *     3.2                   266                        0                    8 of 8   <- hex
 *     3.5                   262                        0                    7 of 8
 *     4.0                   182                        0                    5 of 8   <- base64
 *     4.5                   172                        0                    4 of 8
 *     5.0                   171                        0                    1 of 8
 *     5.5                    73                        0                    0 of 8
 *
 * Read the third column. At every threshold the cue requirement removes 100% of what
 * entropy admitted -- 170 of 170 in the lockfile alone. The bars below are therefore set
 * where they cost no true positives (8 of 8 synthetic secret shapes admitted) rather
 * than where they minimise candidates, because reducing candidates buys nothing the cue
 * has not already bought.
 *
 * Two thresholds, not one, because the charset caps the score: hex cannot exceed 4.0
 * bits/char, so a random 40-character hex secret lands near 3.7 and a single
 * base64-tuned bar rejects every hex credential outright. Planting that -- raising the
 * hex bar to 4.0 -- rejects all three hex shapes and fails the corpus.
 *
 * The limits, which no threshold fixes:
 *
 *   - The positives are synthetic shapes. A generated random string is high-entropy by
 *     construction, so that column is an upper bound on this rule, not evidence about
 *     secrets in the wild.
 *   - A secret with no cue word near it is not detected at all. The corpus carries a
 *     labelled example and `corpus.test.ts` names the miss, so the cost stays counted.
 *   - The negatives are real and committed, which beats invented text, but they are one
 *     project's worth of files.
 */
const SECRET_MIN_LENGTH = 28;
const SECRET_ENTROPY_MIN = 4.0;
const SECRET_ENTROPY_MIN_HEX = 3.2;

/**
 * The cue that has to be nearby, and it is the rule's real evidence.
 *
 * Non-global deliberately: `cueDistance` calls `test()` twice and never resets
 * `lastIndex`.
 */
const SECRET_CUE =
  /\b(?:secret|token|credential|password|passwd|bearer|auth|api[_-]?key|access[_-]?key|private[_-]?key|key)\b/i;

/** A candidate is only interesting if its character spread is unlike ordinary text. */
const hasSecretEntropy = (candidate: string): boolean =>
  shannon(candidate) >= (looksHex(candidate) ? SECRET_ENTROPY_MIN_HEX : SECRET_ENTROPY_MIN);

/**
 * UPI suffixes that are evidence on their own.
 *
 * A UPI ID has no checksum, so the suffix is the only structure there is. These are the
 * handles of widely used payment apps, taken from public lists that cite NPCI. The list is
 * deliberately partial, because a complete one would be out of date by the next release. A
 * suffix missing from it is not missed, it just needs a cue: see `upi-unlisted`. Being out
 * of date therefore costs an uncued detection, never a cued one.
 */
export const UPI_SUFFIXES = [
  // Google Pay
  'okaxis', 'okhdfcbank', 'okicici', 'oksbi',
  // PhonePe
  'ybl', 'ibl', 'axl',
  // Paytm
  'paytm', 'ptaxis', 'pthdfc', 'ptsbi', 'ptyes',
  // Amazon Pay
  'apl', 'yapl', 'rapl',
  // WhatsApp
  'waaxis', 'wahdfcbank', 'waicici', 'wasbi',
  // BHIM
  'upi',
];

/**
 * The part before the `@`, and what may not precede it.
 *
 * The lookbehind stops a match starting partway through something longer: the tail of an
 * email local part (`a+b@...`), a scoped package or a path.
 */
const UPI_NAME = String.raw`(?<![\w.%+@/-])[A-Za-z0-9][A-Za-z0-9._-]{1,255}`;

/**
 * What may not follow the suffix. This is what settles UPI against EMAIL: a suffix that
 * continues into `.com` is a domain, so `x@okaxis.com` is an email and never reaches
 * `resolveOverlaps`. A full stop ending a sentence is still allowed.
 */
const UPI_END = String.raw`(?![\w@]|[.-]\w)`;

const UPI_CUE =
  /\b(?:UPI|VPA|BHIM|GPay|Google\s+Pay|PhonePe|Paytm|virtual\s+payment\s+address)\b/i;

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
    id: 'upi',
    category: 'UPI',
    // Wins over `in-phone` for `98xxxxxxxx@ybl`, which is the commonest kind of UPI ID:
    // the two start together and this one is longer and more severe.
    re: new RegExp(`${UPI_NAME}@(?:${UPI_SUFFIXES.join('|')})${UPI_END}`, 'gi'),
    severity: 'medium',
  },
  {
    /*
     * Any other suffix, and only beside a cue.
     *
     * `name@word` is also `react@latest`, `root@localhost` and `deploy@staging`. Those are
     * often what the prompt is about, so substituting them silently is not free and an
     * uncued match is dropped, for the reason given on `context.absent`. `distant` is
     * dropped too: one mention of UPI in a README says nothing about its install command.
     *
     * npm's usual dist-tags are excluded outright, because `npm install upi-sdk@latest`
     * supplies its own cue.
     */
    id: 'upi-unlisted',
    category: 'UPI',
    re: new RegExp(
      `${UPI_NAME}@(?!(?:latest|next|beta|alpha|canary|localhost)\\b)[A-Za-z][A-Za-z0-9]{1,63}${UPI_END}`,
      'g',
    ),
    severity: 'medium',
    context: { re: UPI_CUE, window: 60, distant: 'drop', absent: 'drop' },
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
    /*
     * Generic secrets: the ones with no vendor prefix to appeal to.
     *
     * Supplementary in the strict sense -- it yields to every precise rule it overlaps
     * (see `supplementary`), so it can only ever add coverage that nothing else claims.
     *
     * The candidate shape requires a STANDALONE token rather than \b boundaries. `\b`
     * would happily match one segment of a JWT or one component of a path, and both
     * would then be fighting a precise rule for the span. Excluding a leading or
     * trailing `.` is what keeps it out of `eyJ….eyJ….sig` and `a/b/c`.
     *
     * `absent: 'drop'` is the unusual part and is the whole design: without a cue this
     * rule produces nothing. Entropy is a statement about character spread, and plenty
     * of things that are not secrets have more of it than secrets do -- integrity
     * hashes, git SHAs, content-addressed filenames, and (measured, in this repository)
     * the mod-36 alphabet in checksums.ts at 5.17 bits/char. Substituting those is not
     * the free action a demotion usually is: they are frequently the very thing a
     * question is about.
     */
    id: 'secret-entropy',
    category: 'SECRET',
    supplementary: true,
    re: secretCandidateRe(SECRET_MIN_LENGTH),
    validate: (m) => hasSecretEntropy(m),
    severity: 'high',
    context: { re: SECRET_CUE, window: 60, distant: 'drop', absent: 'drop' },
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
