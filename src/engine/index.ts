import { Layer1Detector } from './layer1/layer1.js';
import { Layer2Detector } from './layer2/rules.js';
import { applyAllowList } from './policy/detector.js';
import { resolveOverlaps } from './twin/overlap.js';
import type { Detector, Finding } from './types.js';

/**
 * The engine as one entry point, so measurement tooling scores exactly what the
 * extension runs -- including overlap resolution and the allow list, both of which
 * change how many findings a document actually produces.
 */
export const layer1 = new Layer1Detector();
export const layer2 = new Layer2Detector();

/**
 * The shipped detector stack, in order. Layer 2 is cuttable: removing one entry
 * here removes it entirely, which is the whole point of the Detector interface
 * being the only thing the pipeline knows about. A department policy detector is
 * appended at runtime by the same mechanism.
 */
export const DETECTORS: Detector[] = [layer1, layer2];

export interface DetectionResult {
  findings: Finding[];
  /**
   * Findings removed by a department allow list.
   *
   * Returned rather than discarded so the consequence of an allow-list entry is
   * visible. This is a declared suppression -- the department named the string --
   * but declared is not the same as free, and the report shows what each entry
   * actually removed.
   */
  allowListDropped: Finding[];
}

export function detect(
  text: string,
  detectors: Detector[] = DETECTORS,
  allow: readonly string[] = [],
): DetectionResult {
  const raw = detectors.flatMap((d) => d.detect(text) as Finding[]);
  const { kept, dropped } = applyAllowList(raw, allow);
  return { findings: resolveOverlaps(kept), allowListDropped: dropped };
}

/** Convenience wrapper for callers that only want the findings. */
export function detectAndResolve(text: string, detectors: Detector[] = DETECTORS): Finding[] {
  return detect(text, detectors).findings;
}

export { Layer1Detector, Layer2Detector, resolveOverlaps };
export { PolicyDetector, applyAllowList } from './policy/detector.js';
export { validatePolicy } from './policy/validate.js';
export { loadPolicy, watchPolicy, POLICY_KEY } from './policy/store.js';
export type { Detector, Finding };
export type { Policy, PolicyRule, PolicyTerm, ValidatedPolicy } from './policy/types.js';
