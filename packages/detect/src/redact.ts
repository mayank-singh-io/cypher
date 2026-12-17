import type { Layer1Category } from './categories.js';
import { Layer1Detector } from './layer1.js';
import { resolveOverlaps } from './overlap.js';
import type { Finding } from './types.js';

// Built on first use, not at import, so importing this package constructs nothing and a
// bundler that never reaches detect() or redact() can drop all of it.
let defaultDetector: Layer1Detector | undefined;
const layer1 = (): Layer1Detector => (defaultDetector ??= new Layer1Detector());

/**
 * Find Indian identifiers and credentials in `text`.
 *
 * Overlaps are already resolved, so no two findings share a character. Findings come
 * back in document order. This is Layer 1 only: patterns and checksums, no names or
 * places.
 */
export function detect(text: string): Finding[] {
  return resolveOverlaps(layer1().detect(text));
}

export interface RedactResult {
  /** `text` with every finding replaced by a `[CATEGORY_N]` token. */
  redacted: string;
  /** What was replaced, in document order. */
  findings: Finding[];
  /** token -> original value, so the redaction can be undone. */
  reverse: Record<string, string>;
}

/**
 * Replace every finding with a `[CATEGORY_N]` token.
 *
 * The same value always gets the same token within one call, so a repeated Aadhaar
 * number stays recognisably the same number. Numbering is per category, from 1, in
 * order of first appearance.
 *
 * Every finding is replaced, whatever its severity. Severity is advice about whether
 * to interrupt a person, never about whether to protect the value.
 */
export function redact(text: string): RedactResult {
  const findings = detect(text);
  const tokenByValue = new Map<string, string>();
  const counts = new Map<Layer1Category, number>();
  const reverse: Record<string, string> = {};

  const pieces: string[] = [];
  let cursor = 0;
  for (const f of findings) {
    if (f.start > cursor) pieces.push(text.slice(cursor, f.start));
    const key = `${f.category}\u0000${f.text}`;
    let token = tokenByValue.get(key);
    if (token === undefined) {
      const n = (counts.get(f.category) ?? 0) + 1;
      counts.set(f.category, n);
      token = `[${f.category}_${n}]`;
      tokenByValue.set(key, token);
      reverse[token] = f.text;
    }
    pieces.push(token);
    cursor = f.end;
  }
  pieces.push(text.slice(cursor));

  return { redacted: pieces.join(''), findings, reverse };
}
