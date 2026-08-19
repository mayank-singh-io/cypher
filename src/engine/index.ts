import { Layer1Detector } from './layer1/layer1.js';
import { Layer2Detector } from './layer2/rules.js';
import { applyAllowList } from './policy/detector.js';
import { resolveOverlaps } from './twin/overlap.js';
import { isCritical, type Detector, type Finding } from './types.js';

/**
 * The engine as one entry point, so measurement tooling scores exactly what the
 * extension runs -- including overlap resolution and the allow list, both of which
 * change how many findings a document actually produces.
 *
 * There are deliberately TWO entry points, not one async one.
 *
 * The submit path must never wait on a detector: a slow pass that holds up a send is
 * the failure mode, not the fix, so `detect()` stays synchronous and refuses anything
 * that cannot answer immediately. An additive pass that needs time runs in its own
 * lane ahead of submit, through `detectAsync()`, and whatever it has ready is used.
 *
 * The alternative -- one async entry point that everything awaits -- would make every
 * send hostage to the slowest detector in the array.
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

/** A detector that failed, or that could not be honoured on the path it ran on. */
export interface DetectorFailure {
  detector: string;
  reason: string;
}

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
  /**
   * Non-critical detectors that failed and were skipped.
   *
   * Empty on a clean run. Non-empty means protection is degraded but present: the
   * caller has Layer 1 and Layer 2 findings and is missing whatever these would have
   * added. A critical failure never appears here, because it throws instead.
   */
  degraded: DetectorFailure[];
}

const isPromise = (v: unknown): v is Promise<unknown> =>
  typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';

/**
 * Thrown when a detector that constitutes the guarantee fails.
 *
 * Distinct from an ordinary error so the caller can tell "the engine is broken, withhold
 * the request" from any other exception on the path.
 */
export class CriticalDetectorError extends Error {
  constructor(
    readonly detector: string,
    readonly reason: string,
  ) {
    super(`critical detector ${detector} failed: ${reason}`);
    this.name = 'CriticalDetectorError';
  }
}

/**
 * How a failure is handled depends only on whether the detector is critical.
 *
 * C4 (fail loud, never open) and "a Layer 3 failure must degrade to no semantic
 * detection, never to no detection" pull in opposite directions, and both are right.
 * The criticality flag is where that tension is resolved rather than argued about:
 * the detectors that are the guarantee fail closed; an additive one is dropped.
 */
function handleFailure(
  detector: Detector,
  reason: string,
  degraded: DetectorFailure[],
): void {
  if (isCritical(detector)) throw new CriticalDetectorError(detector.name, reason);
  // Loud, because a silently absent detector is indistinguishable from one that
  // found nothing -- the defect this project keeps finding in other guises.
  console.error(`[cypher] detector ${detector.name} failed and was skipped: ${reason}`);
  degraded.push({ detector: detector.name, reason });
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The submit path. Synchronous, and every detector is isolated from every other.
 *
 * A detector that returns a promise here is refused rather than unwrapped, because
 * this path cannot wait for it. The previous version cast the result to Finding[],
 * which spread the promise object into the findings array as a fake finding with an
 * undefined category and undefined offsets -- silent corruption rather than an error.
 */
export function detect(
  text: string,
  detectors: Detector[] = DETECTORS,
  allow: readonly string[] = [],
): DetectionResult {
  const raw: Finding[] = [];
  const degraded: DetectorFailure[] = [];

  for (const d of detectors) {
    try {
      const out = d.detect(text, raw);
      if (isPromise(out)) {
        handleFailure(
          d,
          'returned a promise on the synchronous submit path; it belongs in the async lane',
          degraded,
        );
        continue;
      }
      raw.push(...out);
    } catch (err) {
      handleFailure(d, messageOf(err), degraded);
    }
  }

  const { kept, dropped } = applyAllowList(raw, allow);
  return { findings: resolveOverlaps(kept), allowListDropped: dropped, degraded };
}

/**
 * The lane. Awaits, and is never called from the submit path.
 *
 * `prior` is how a dependent detector composes: co-occurrence needs Layer 2's ORG and
 * PLACE spans and cannot honestly recompute them, so it receives them. Findings this
 * produces are best-effort by construction -- if the lane has not finished by the time
 * the user submits, they are simply absent.
 */
export async function detectAsync(
  text: string,
  detectors: Detector[],
  allow: readonly string[] = [],
  prior: readonly Finding[] = [],
): Promise<DetectionResult> {
  const raw: Finding[] = [...prior];
  const degraded: DetectorFailure[] = [];

  for (const d of detectors) {
    try {
      raw.push(...(await d.detect(text, raw)));
    } catch (err) {
      handleFailure(d, messageOf(err), degraded);
    }
  }

  const { kept, dropped } = applyAllowList(raw, allow);
  return { findings: resolveOverlaps(kept), allowListDropped: dropped, degraded };
}

/** Convenience wrapper for callers that only want the findings. */
export function detectAndResolve(text: string, detectors: Detector[] = DETECTORS): Finding[] {
  return detect(text, detectors).findings;
}

export { Layer1Detector, Layer2Detector, resolveOverlaps };
export { PolicyDetector, applyAllowList } from './policy/detector.js';
export { validatePolicy } from './policy/validate.js';
export { loadPolicy, watchPolicy, POLICY_KEY } from './policy/store.js';
export { isCritical } from './types.js';
export type { Detector, Finding };
export type { Policy, PolicyRule, PolicyTerm, ValidatedPolicy } from './policy/types.js';
