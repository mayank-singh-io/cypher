/**
 * Shannon entropy, for the one rule that has no format to appeal to.
 *
 * Deliberately NOT in `checksums.ts`. A checksum confirms; this estimates, and putting
 * the two in one file would invite a reader to treat them as the same kind of evidence.
 * They are not: every checksum rule can discard a match outright, whereas a high
 * entropy score is only ever a reason to look at the words nearby.
 *
 * What this measures, and what it does not
 * ---------------------------------------
 * Shannon entropy over a string's own character frequencies measures **character
 * diversity**, not unpredictability. Those come apart badly, and there is a perfect
 * example in this repository: the mod-36 alphabet in `checksums.ts`,
 *
 *     0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ
 *
 * scores 5.17 bits per character -- higher than the real `sk-proj-` key in the test
 * corpus, which scores 5.07. It is a literal alphabet. Every character appears exactly
 * once, which is what maximises the measure, and nothing about it is secret.
 *
 * The measured consequence is worse than that. In `package-lock.json`, `sha512-`
 * integrity hashes score around 5.6 -- above every genuine secret measured. So there is
 * no threshold that admits real secrets and excludes integrity hashes, and any rule
 * built on entropy alone would be noise. Entropy is therefore used here only to
 * *narrow* a candidate set; the nearby cue is what does the actual deciding, and the
 * rule requires one.
 */

/**
 * Bits of entropy per character, over the string's own frequency distribution.
 *
 * Bounded above by log2(distinct characters), so the charset caps the score: a hex-only
 * string cannot exceed 4.0 however random it is, while base64 reaches 6.0. A single
 * threshold across both would silently exclude every hex secret, which is why the
 * shipped rule reasons about the charset as well as the score.
 */
export function shannon(s: string): number {
  if (s.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** Distinct characters. A long string built from three symbols is not a secret. */
export function distinctChars(s: string): number {
  return new Set(s).size;
}

/**
 * Hexadecimal, in either case.
 *
 * Worth knowing separately because the charset caps entropy at 4.0: a 40-character
 * SHA-1-shaped secret typically measures 3.6-3.9, so it fails any threshold set for
 * base64. The cost of a lower bar for hex is that git SHAs and content hashes sit in
 * exactly the same range -- which is what the cue requirement exists to handle.
 */
export function looksHex(s: string): boolean {
  return /^[0-9a-f]+$/i.test(s);
}

/**
 * The candidate shape, exported so the rule and the calibration script cannot disagree
 * about what a candidate is.
 *
 * They did disagree: the script kept its own copy, and when the rule's pattern was
 * corrected the script carried on measuring the old one and reported a false positive
 * that the engine could not produce. `calibrate-terms.mjs` avoids exactly this by
 * importing the sample text rather than restating it.
 *
 * `=` is trailing padding only, never interior, and deliberately absent from the
 * lookbehind. With `=` inside the class the match swallowed the cue itself --
 * `API_KEY=<secret>` was captured whole -- and with `=` in the lookbehind a secret
 * written the commonest way of all, straight after an equals sign, could never start a
 * candidate. `.` stays in both guards so a JWT segment or a path component cannot be
 * mistaken for a standalone token.
 */
export function secretCandidateRe(minLength: number): RegExp {
  return new RegExp(
    String.raw`(?<![A-Za-z0-9+/_.-])[A-Za-z0-9+/_-]{` +
      String(minLength) +
      String.raw`,}={0,2}(?![A-Za-z0-9+/_.-])`,
    'g',
  );
}
