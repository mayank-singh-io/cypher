import { detectAsync, type DetectorFailure } from './index.js';
import type { Detector, Finding } from './types.js';

/**
 * The idle-time lane: where a detector that cannot answer immediately runs.
 *
 * The constraint it exists to satisfy is that an additive pass must never hold up a
 * send. Two readings of that are possible and only one of them protects anybody:
 *
 *   - run at submit without blocking -> the prompt is already gone when the answer
 *     arrives, so the finding is useless. This is the reading to avoid.
 *   - run AHEAD of submit, while the user is still typing, and have the answer waiting
 *     -> protection most of the time, and a send is never delayed.
 *
 * So this observes the composer, debounces, and caches by text. At submit the caller
 * *reads* the cache and never awaits it: if a pass has not finished, its findings are
 * simply absent. Best-effort by construction, which is a property to state rather than
 * discover later.
 *
 * The cache holds findings derived from the prompt, so it is in-memory only and dies
 * with the page, exactly like the vault. Nothing here writes to storage, and the CI
 * gate forbids this bundle from doing so.
 */
export interface LaneOptions {
  /** The additive detectors. Should be non-critical: a failure here must not withhold. */
  detectors: Detector[];
  allow?: readonly string[];
  /** How long the text must be still before a pass starts. */
  debounceMs?: number;
  /** Injected so tests drive time rather than wait for it. */
  setTimer?: (fn: () => void, ms: number) => () => void;
  /** How many texts to remember. Small: only the current composer content matters. */
  cacheSize?: number;
}

/**
 * A cheap deterministic string hash (FNV-1a).
 *
 * Not cryptographic and does not need to be -- it keys an in-memory cache that never
 * leaves the page. A crypto digest would be async, which would defeat the point of a
 * cache the submit path can read synchronously.
 */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}:${text.length}`;
}

interface Entry {
  findings: Finding[];
  degraded: DetectorFailure[];
}

export class DetectionLane {
  private readonly detectors: Detector[];
  private readonly allow: readonly string[];
  private readonly debounceMs: number;
  private readonly cacheSize: number;
  private readonly setTimer: (fn: () => void, ms: number) => () => void;

  private readonly cache = new Map<string, Entry>();
  private cancelPending: (() => void) | null = null;
  private inFlight: string | null = null;

  constructor(opts: LaneOptions) {
    this.detectors = opts.detectors;
    this.allow = opts.allow ?? [];
    this.debounceMs = opts.debounceMs ?? 600;
    this.cacheSize = opts.cacheSize ?? 4;
    this.setTimer =
      opts.setTimer ??
      ((fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => clearTimeout(id);
      });
  }

  /** Nothing to do when there are no additive detectors, which is the shipped default. */
  get enabled(): boolean {
    return this.detectors.length > 0;
  }

  /**
   * Note that the composer now holds this text.
   *
   * Supersedes any pending pass, so a fast typist schedules one pass rather than one
   * per keystroke. `prior` is the synchronous findings, handed on so a dependent
   * detector composes instead of recomputing.
   */
  observe(text: string, prior: readonly Finding[] = []): void {
    if (!this.enabled || text.trim().length === 0) return;

    const key = hashText(text);
    if (this.cache.has(key) || this.inFlight === key) return;

    this.cancelPending?.();
    this.cancelPending = this.setTimer(() => {
      this.cancelPending = null;
      void this.run(text, key, prior);
    }, this.debounceMs);
  }

  private async run(text: string, key: string, prior: readonly Finding[]): Promise<void> {
    this.inFlight = key;
    try {
      const { findings, degraded } = await detectAsync(text, this.detectors, this.allow, prior);
      // Only what these detectors added; `prior` is already on the submit path.
      const priorKeys = new Set(prior.map((f) => `${f.start}:${f.end}:${f.category}`));
      this.remember(key, {
        findings: findings.filter((f) => !priorKeys.has(`${f.start}:${f.end}:${f.category}`)),
        degraded,
      });
    } catch (err) {
      // detectAsync only throws for a critical detector, which must not be in this
      // lane. Recorded rather than swallowed so a misconfiguration is visible.
      this.remember(key, {
        findings: [],
        degraded: [{ detector: 'lane', reason: err instanceof Error ? err.message : String(err) }],
      });
    } finally {
      if (this.inFlight === key) this.inFlight = null;
    }
  }

  private remember(key: string, entry: Entry): void {
    this.cache.set(key, entry);
    while (this.cache.size > this.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  /**
   * What is ready for exactly this text. Never awaits, never throws.
   *
   * A miss returns nothing and is not an error: it means the user submitted before the
   * lane finished, which is the expected case for a short-lived prompt.
   */
  readyFor(text: string): Entry {
    return this.cache.get(hashText(text)) ?? { findings: [], degraded: [] };
  }

  /** Cleared with the page, like the vault. */
  clear(): void {
    this.cancelPending?.();
    this.cancelPending = null;
    this.cache.clear();
  }
}
