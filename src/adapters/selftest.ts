import type { Signal } from '../interceptor/protocol.js';

/**
 * The three-tier self-test.
 *
 * Absence of a caught request is not evidence of safety. A shape check only runs
 * on a request that arrived, so if the app uses a transport we do not watch,
 * nothing is caught, every check passes by never running, and the failure is
 * silent -- the user sits in front of a composer they believe is protected. That
 * is the worst screen this product can show, so silence is tested positively:
 *
 *   Tier 1  liveness  -- did the fetch hook fire AT ALL on this page? Armed on
 *                        load; the host's own config calls satisfy it, so no
 *                        submit is required.
 *   Tier 2  coverage  -- a submit happened; did a prompt-bearing request reach
 *                        us? Armed by a submit-shaped DOM action.
 *   Tier 3  shape     -- a claimed request arrived but its body was not the
 *                        shape the adapter knows.
 *
 * Any tier failing produces WARNING, and WARNING is sticky for the page: C5
 * forbids reassurance, so we never follow a warning with an all-clear. Only a
 * reload re-tests.
 */
export type UiState = 'silent' | 'finding' | 'warning';

export type Tier = 'liveness' | 'coverage' | 'shape' | 'uninspectable';

export interface SelfTestReport {
  state: UiState;
  tier: Tier | null;
  reason: string | null;
  /** Count for the 'finding' state. Never a status, only a report. */
  findings: number;
}

export interface SelfTestOptions {
  /** How long to wait for any request at all before calling the hook dead. */
  livenessMs?: number;
  /** How long after a submit to wait for a prompt-bearing request. */
  coverageMs?: number;
  /** Shortened coverage window once a socket has been seen. */
  socketCoverageMs?: number;
  /**
   * Injected so tier 1 can tell "the hook is dead" from "the page has nothing to
   * send". A page with no connection makes no requests, and warning that Cypher
   * is out of the network path would be both wrong and a wolf-cry.
   */
  isOnline?: () => boolean;
  onReport(report: SelfTestReport): void;
  /** Injected so tests can drive time instead of waiting for it. */
  setTimer(fn: () => void, ms: number): () => void;
}

const REASONS: Record<Tier, string> = {
  liveness:
    'Cypher is not in this page’s network path, so nothing you send here is being checked.',
  coverage:
    'A prompt was submitted that Cypher never saw. This site may have moved prompts to a channel Cypher does not watch.',
  shape:
    'This site changed the shape of its requests, so Cypher could not read the prompt out of one.',
  uninspectable:
    'This site sent a prompt over a channel Cypher cannot read or restore.',
};

export class SelfTest {
  private readonly livenessMs: number;
  private readonly coverageMs: number;
  private readonly socketCoverageMs: number;
  private readonly isOnline: () => boolean;
  private readonly onReport: (r: SelfTestReport) => void;
  private readonly setTimer: (fn: () => void, ms: number) => () => void;

  private patchLive = false;
  private socketSeen = false;
  private awaitingClaim = false;
  private findings = 0;
  private state: UiState = 'silent';
  private tier: Tier | null = null;

  private cancelLiveness: (() => void) | null = null;
  private cancelCoverage: (() => void) | null = null;

  constructor(opts: SelfTestOptions) {
    this.livenessMs = opts.livenessMs ?? 6000;
    this.coverageMs = opts.coverageMs ?? 2500;
    this.socketCoverageMs = opts.socketCoverageMs ?? 600;
    this.isOnline = opts.isOnline ?? (() => true);
    this.onReport = opts.onReport;
    this.setTimer = opts.setTimer;
  }

  /** Arms tier 1. Call once, on page load. */
  start(): void {
    this.armLiveness();
  }

  private armLiveness(): void {
    this.cancelLiveness = this.setTimer(() => {
      this.cancelLiveness = null;
      if (this.patchLive) return;
      // Silence while offline means the page has nothing to send, not that the
      // hook is missing. Keep waiting instead of crying wolf.
      if (!this.isOnline()) {
        this.armLiveness();
        return;
      }
      this.fail('liveness');
    }, this.livenessMs);
  }

  /** Arms tier 2. Call when the page shows a submit-shaped action. */
  submitSeen(): void {
    if (this.state === 'warning') return;
    this.awaitingClaim = true;
    this.cancelCoverage?.();
    // A socket on an AI host does not prove prompts are escaping, but it makes
    // an unclaimed submit far more likely -- so it sharpens this window rather
    // than warning on its own.
    const window = this.socketSeen ? this.socketCoverageMs : this.coverageMs;
    this.cancelCoverage = this.setTimer(() => {
      this.cancelCoverage = null;
      if (this.awaitingClaim) this.fail('coverage');
    }, window);
  }

  signal(signal: Signal): void {
    switch (signal) {
      case 'patch-installed':
        this.patchLive = true;
        this.cancelLiveness?.();
        this.cancelLiveness = null;
        break;

      case 'claimed-request':
        this.awaitingClaim = false;
        this.cancelCoverage?.();
        this.cancelCoverage = null;
        break;

      case 'shape-unrecognised':
        this.awaitingClaim = false;
        this.fail('shape');
        break;

      case 'xhr-claimed':
        // Proof, not evidence: responseText is read-only, so a prompt-bearing
        // XHR is a request we could not have restored even if we saw it.
        this.awaitingClaim = false;
        this.fail('uninspectable');
        break;

      case 'socket-opened':
        this.socketSeen = true;
        // Plenty of sites open sockets for presence and telemetry, so a socket
        // alone must not warn -- a banner that cries wolf trains people to
        // ignore it, which is the C5 failure mode inverted. But if the fetch
        // hook has never fired either, waiting out the liveness timer buys
        // nothing: escalate now.
        if (!this.patchLive) {
          this.cancelLiveness?.();
          this.cancelLiveness = null;
          this.fail('liveness');
        }
        break;

      case 'sanitised':
        this.awaitingClaim = false;
        break;
    }
  }

  /** Report what was substituted. Never a status; nothing is said when nothing was found. */
  found(count: number): void {
    if (this.state === 'warning' || count === 0) return;
    this.findings += count;
    this.state = 'finding';
    this.tier = null;
    this.emit();
  }

  /**
   * True when every armed tier has been satisfied. Exists so that "no findings"
   * is provably distinguishable from "no protection" -- the distinction the
   * shape check alone could not make.
   */
  get confirmed(): boolean {
    return this.state !== 'warning' && this.patchLive && !this.awaitingClaim;
  }

  get report(): SelfTestReport {
    return {
      state: this.state,
      tier: this.tier,
      reason: this.tier ? REASONS[this.tier] : null,
      findings: this.findings,
    };
  }

  private fail(tier: Tier): void {
    if (this.state === 'warning') return; // Sticky: never downgrade a warning.
    this.state = 'warning';
    this.tier = tier;
    this.cancelLiveness?.();
    this.cancelCoverage?.();
    this.cancelLiveness = null;
    this.cancelCoverage = null;
    this.emit();
  }

  private emit(): void {
    this.onReport(this.report);
  }
}
