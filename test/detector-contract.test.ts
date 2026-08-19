import { describe, expect, it, vi } from 'vitest';
import {
  CriticalDetectorError,
  DETECTORS,
  detect,
  detectAsync,
  isCritical,
} from '../src/engine/index.js';
import { DetectionLane, hashText } from '../src/engine/lane.js';
import type { Detector, Finding } from '../src/engine/types.js';

/**
 * The Layer 3 prerequisites.
 *
 * Two of these pin defects that existed before Layer 3 was contemplated: the pipeline
 * cast promises away, and one detector throwing took down all detection. Both are
 * required by "a Layer 3 failure degrades to no semantic detection, never to no
 * detection", and both are worth having regardless.
 */

const finding = (text: string, over: Partial<Finding> = {}): Finding => ({
  start: 0,
  end: text.length,
  text,
  category: 'ORG',
  severity: 'medium',
  detector: 'test',
  ...over,
});

const asyncDetector = (name: string, out: Finding[], critical = false): Detector => ({
  name,
  critical,
  detect: async () => {
    await Promise.resolve();
    return out;
  },
});

const throwing = (name: string, critical: boolean): Detector => ({
  name,
  critical,
  detect: () => {
    throw new Error('boom');
  },
});

const PROMPT = 'Aadhaar 234567890124 for the office at Hazratganj';

describe('the promise cast, which used to corrupt silently', () => {
  it('carries an async detector findings intact on the async path', () => {
    // The regression: `d.detect(text) as Finding[]` spread the promise object into the
    // findings array, producing a finding with an undefined category and undefined
    // offsets. Garbage that no type checked and no test caught.
    const d = asyncDetector('semantic', [finding('Hazratganj office', { category: 'PLACE' })]);
    return detectAsync(PROMPT, [d]).then(({ findings, degraded }) => {
      expect(degraded).toEqual([]);
      expect(findings).toHaveLength(1);
      expect(findings[0]!.category).toBe('PLACE');
      expect(findings[0]!.text).toBe('Hazratganj office');
      expect(Number.isInteger(findings[0]!.start)).toBe(true);
    });
  });

  it('refuses a promise on the synchronous submit path instead of unwrapping it', () => {
    // The submit path cannot wait, so the honest response is to refuse and say so --
    // not to cast, and not to quietly await and delay a send.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { findings, degraded } = detect(PROMPT, [asyncDetector('semantic', [finding('x')])]);

    expect(findings).toEqual([]);
    expect(degraded).toHaveLength(1);
    expect(degraded[0]!.reason).toContain('promise');
    // And nothing resembling a finding was fabricated.
    for (const f of findings) expect(f.category).toBeDefined();
    spy.mockRestore();
  });

  it('never emits a finding with an undefined category', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { findings } = detect(PROMPT, [...DETECTORS, asyncDetector('semantic', [])]);
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      expect(f.category, JSON.stringify(f)).toBeTruthy();
      expect(Number.isInteger(f.start)).toBe(true);
    }
    spy.mockRestore();
  });
});

describe('failure isolation, in both directions', () => {
  it('drops a non-critical detector and keeps Layer 1 and Layer 2', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { findings, degraded } = detect(PROMPT, [...DETECTORS, throwing('semantic', false)]);

    // The whole point: protection degraded, not absent.
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.some((f) => f.category === 'AADHAAR')).toBe(true);
    expect(degraded).toEqual([{ detector: 'semantic', reason: 'boom' }]);
    expect(spy).toHaveBeenCalled(); // loud, never silent
    spy.mockRestore();
  });

  it('withholds when a critical detector fails', () => {
    // Unchanged from before: the detectors that constitute the guarantee fail closed.
    expect(() => detect(PROMPT, [throwing('layer1-ish', true)])).toThrow(CriticalDetectorError);
  });

  it('treats a detector with no critical field as critical', () => {
    // Fail-closed by default, so nobody makes protection best-effort by omission.
    const noFlag: Detector = {
      name: 'forgot-to-say',
      detect: () => {
        throw new Error('boom');
      },
    };
    expect(isCritical(noFlag)).toBe(true);
    expect(() => detect(PROMPT, [noFlag])).toThrow(CriticalDetectorError);
  });

  it('every shipped detector is critical', () => {
    // Nothing in the shipped stack is allowed to be best-effort.
    for (const d of DETECTORS) expect(isCritical(d), d.name).toBe(true);
  });

  it('isolates detectors from each other, not just from the caller', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = { name: 'good', critical: false, detect: () => [finding('kept')] };
    const { findings, degraded } = detect(PROMPT, [throwing('bad', false), good]);
    expect(findings.map((f) => f.text)).toContain('kept');
    expect(degraded.map((d) => d.detector)).toEqual(['bad']);
    spy.mockRestore();
  });
});

describe('composition through prior findings', () => {
  it('hands a dependent detector what already ran', () => {
    let seen: readonly Finding[] = [];
    const dependent: Detector = {
      name: 'cooccurrence-shaped',
      critical: false,
      detect: (_text, prior = []) => {
        seen = prior;
        return [];
      },
    };
    detect(PROMPT, [...DETECTORS, dependent]);

    // It sees Layer 2's ORG/PLACE spans, which it could not honestly recompute.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((f) => f.category === 'PLACE' || f.category === 'ORG')).toBe(true);
  });

  it('leaves everything identical when the dependent detector is removed', () => {
    const withOut = detect(PROMPT, DETECTORS).findings;
    const dependent: Detector = { name: 'noop', critical: false, detect: () => [] };
    const withIn = detect(PROMPT, [...DETECTORS, dependent]).findings;
    expect(withIn).toEqual(withOut);
  });
});

describe('the lane never delays a send', () => {
  /** Let the lane's await chain settle. Deeper than a couple of microtasks. */
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const clock: Array<() => void> = [];
  const setTimer = (fn: () => void) => {
    clock.push(fn);
    return () => {
      const i = clock.indexOf(fn);
      if (i >= 0) clock.splice(i, 1);
    };
  };

  it('returns nothing for text it has not finished, rather than waiting', () => {
    const never: Detector = { name: 'never', critical: false, detect: () => new Promise(() => {}) };
    const lane = new DetectionLane({ detectors: [never], setTimer });

    lane.observe(PROMPT);
    clock.forEach((fn) => fn()); // start the pass; it will never settle

    // The submit path reads. A miss is a miss, not a hang.
    expect(lane.readyFor(PROMPT)).toEqual({ findings: [], degraded: [] });
  });

  it('serves findings once a pass has finished', async () => {
    const d = asyncDetector('semantic', [finding('Hazratganj office', { category: 'PLACE' })]);
    const lane = new DetectionLane({ detectors: [d], setTimer });

    lane.observe(PROMPT);
    clock.forEach((fn) => fn());
    await settle();

    expect(lane.readyFor(PROMPT).findings.map((f) => f.text)).toContain('Hazratganj office');
  });

  it('serves nothing for different text', async () => {
    const d = asyncDetector('semantic', [finding('x')]);
    const lane = new DetectionLane({ detectors: [d], setTimer });
    lane.observe(PROMPT);
    clock.forEach((fn) => fn());
    await settle();
    expect(lane.readyFor(`${PROMPT} and more`).findings).toEqual([]);
  });

  it('is inert with no additive detectors, which is the shipped default', () => {
    const lane = new DetectionLane({ detectors: [] });
    expect(lane.enabled).toBe(false);
    lane.observe(PROMPT);
    expect(lane.readyFor(PROMPT).findings).toEqual([]);
  });

  it('forgets everything on clear, like the vault', async () => {
    const d = asyncDetector('semantic', [finding('x')]);
    const lane = new DetectionLane({ detectors: [d], setTimer });
    lane.observe(PROMPT);
    clock.forEach((fn) => fn());
    await settle();
    lane.clear();
    expect(lane.readyFor(PROMPT).findings).toEqual([]);
  });

  it('keys on the exact text', () => {
    expect(hashText('abc')).toBe(hashText('abc'));
    expect(hashText('abc')).not.toBe(hashText('abd'));
    expect(hashText('abc')).not.toBe(hashText('abc '));
  });
});
