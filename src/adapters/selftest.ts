import { trace, traceFault } from '../trace.js';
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
 * Any tier failing produces WARNING. Whether that warning is permanent depends on
 * what the tier actually claimed -- see PROVISIONAL below. C5 still forbids
 * reassurance: a retracted warning returns to SILENT, which says nothing. There is
 * no state that says everything is fine.
 */
export type UiState = 'silent' | 'finding' | 'warning';

export type Tier = 'liveness' | 'coverage' | 'shape' | 'uninspectable';

/**
 * Tiers differ in kind, and treating them alike produced a false warning that no
 * later evidence could clear.
 *
 * PROVISIONAL tiers assert something about what has NOT been seen yet -- "no request
 * passed through the hook", "no prompt-bearing request followed a submit". Later
 * evidence can disprove that outright, and when it does, continuing to warn is
 * simply a false statement on screen. This was observed: the banner read "not
 * confirmed working" while the Network tab showed a correctly sanitised payload and
 * the whole pipeline had completed.
 *
 * TERMINAL tiers assert something about a request that already went out -- a claimed
 * request forwarded in the clear, or a prompt sent over a channel that can never be
 * restored. Those are historical facts. A later success does not undo them, so they
 * are sticky for the life of the page, and a subsequent healthy pipeline must never
 * talk the user back into confidence about a prompt that already leaked.
 */
const PROVISIONAL: ReadonlySet<Tier> = new Set<Tier>(['liveness', 'coverage']);

export const isProvisional = (tier: Tier): boolean => PROVISIONAL.has(tier);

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
  /**
   * How long after a submit to wait for a prompt-bearing request.
   *
   * Deliberately generous. This was 2500ms, and 600ms on any host that had opened a
   * socket, which no real page can meet: chatgpt.com fires an auth pre-flight and
   * blocks its main thread for hundreds of milliseconds before the conversation POST
   * is issued. The cost of waiting longer is a later warning; a transport miss does
   * not become less true with time, and a premature fire is now retractable anyway.
   */
  coverageMs?: number;
  /**
   * Injected so tier 1 can tell "the hook is dead" from "the page has nothing to
   * send". A page with no connection makes no requests, and warning that Cypher
   * is out of the network path would be both wrong and a wolf-cry.
   */
  isOnline?: () => boolean;
  onReport(report: SelfTestReport): void;
  /** Injected so tests can drive time instead of waiting for it. */
  setTimer(fn: () => void, ms: number): () => void;
  /** Injected alongside setTimer so elapsed times are deterministic in tests. */
  now?(): number;
  /**
   * Every tier transition, recorded.
   *
   * This module had no logging at all, and `signal()` never emitted a report, so a
   * tier firing produced no console output whatsoever -- the happy path logged seven
   * lines and the failure logged none. The first occurrence had to be found in a
   * screenshot. Injected rather than hard-wired so tests assert on what was recorded
   * instead of hoping console was called.
   */
  onTrace?(event: string, detail: Record<string, unknown>, level?: 'info' | 'fault'): void;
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
  private readonly isOnline: () => boolean;
  private readonly onReport: (r: SelfTestReport) => void;
  private readonly setTimer: (fn: () => void, ms: number) => () => void;
  private readonly clock: () => number;
  private readonly onTrace: (
    event: string,
    detail: Record<string, unknown>,
    level?: 'info' | 'fault',
  ) => void;

  private patchLive = false;
  private awaitingClaim = false;
  private findings = 0;
  private state: UiState = 'silent';
  private tier: Tier | null = null;
  /**
   * Which submit the coverage warning belongs to.
   *
   * A claim can only retract the coverage warning if it could plausibly be the
   * request that submit was waiting for. Bumped on every submit, so a claim arriving
   * after a second submit is unattributable and leaves the warning standing.
   */
  private submitGeneration = 0;
  private warnedAtGeneration: number | null = null;
  private armedAt = 0;
  private retractionCount = 0;

  private cancelLiveness: (() => void) | null = null;
  private cancelCoverage: (() => void) | null = null;

  constructor(opts: SelfTestOptions) {
    this.livenessMs = opts.livenessMs ?? 6000;
    this.coverageMs = opts.coverageMs ?? 10_000;
    this.isOnline = opts.isOnline ?? (() => true);
    this.onReport = opts.onReport;
    this.setTimer = opts.setTimer;
    this.clock = opts.now ?? (() => Date.now());
    this.onTrace =
      opts.onTrace ??
      ((event, detail, level) => (level === 'fault' ? traceFault(event, detail) : trace(event, detail)));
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
    // A terminal warning ends the page's testing: a prompt already went out
    // unprotected and no later submit changes that. A provisional one re-arms,
    // because it is a statement about what had not happened yet.
    if (this.isTerminal) return;
    this.submitGeneration++;
    this.awaitingClaim = true;
    this.armedAt = this.clock();
    this.cancelCoverage?.();
    this.cancelCoverage = this.setTimer(() => {
      this.cancelCoverage = null;
      if (this.awaitingClaim) this.fail('coverage');
    }, this.coverageMs);
  }

  signal(signal: Signal): void {
    switch (signal) {
      case 'patch-installed':
        this.patchLive = true;
        this.cancelLiveness?.();
        this.cancelLiveness = null;
        // A request went through the hook, which is exactly what a liveness warning
        // claimed had not happened. This is what resolves the socket race: the
        // escalation below fires before `patchLive` can be set, because it arrives
        // synchronously from a constructor while `patch-installed` waits on a
        // postMessage hop.
        this.retract('liveness', 'a request passed through the hook');
        break;

      case 'claimed-request':
        this.awaitingClaim = false;
        this.cancelCoverage?.();
        this.cancelCoverage = null;
        this.retract('coverage', 'a prompt-bearing request was claimed');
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
        // Plenty of sites open sockets for presence and telemetry, so a socket
        // alone must not warn -- a banner that cries wolf trains people to
        // ignore it, which is the C5 failure mode inverted. But if the fetch
        // hook has never fired either, waiting out the liveness timer buys
        // nothing: escalate now.
        //
        // This used to also shorten every later coverage window to 600ms, on the
        // reasoning that a socket makes an unclaimed submit more likely. That
        // conflated "this site uses sockets" with "this site sends prompts over
        // sockets" -- chatgpt.com does the former constantly -- and 600ms from
        // keypress to POST is not reachable on a real page. The sharpening is gone;
        // Cypher observes socket construction only and cannot tell the two apart,
        // so it no longer pretends to.
        if (!this.patchLive) {
          this.cancelLiveness?.();
          this.cancelLiveness = null;
          this.fail('liveness');
        }
        break;

      case 'sanitised':
        this.awaitingClaim = false;
        this.retract('coverage', 'a prompt was sanitised and sent');
        break;
    }
  }

  /** Report what was substituted. Never a status; nothing is said when nothing was found. */
  found(count: number): void {
    if (count === 0) return;
    // After a terminal warning nothing surfaces: a prompt already left in the clear,
    // and "replaced 3 values" beside that would be reassurance about the wrong
    // request.
    if (this.isTerminal) return;
    this.findings += count;
    // A provisional warning is still on screen and about to be retracted by the
    // signal that follows. Accumulate, but let the retraction perform the
    // transition, so one recorded event explains the change.
    if (this.state === 'warning') return;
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

  /** How many provisional warnings later evidence disproved. */
  get retractions(): number {
    return this.retractionCount;
  }

  private get isTerminal(): boolean {
    return this.state === 'warning' && this.tier !== null && !isProvisional(this.tier);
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
    // A terminal warning is never replaced, and never downgraded to a provisional
    // one. A provisional warning may be superseded by a terminal one, because that
    // is new information about a request that already went out.
    if (this.isTerminal) return;
    if (this.state === 'warning' && isProvisional(tier)) return;

    this.state = 'warning';
    this.tier = tier;
    this.warnedAtGeneration = tier === 'coverage' ? this.submitGeneration : null;
    this.cancelLiveness?.();
    this.cancelCoverage?.();
    this.cancelLiveness = null;
    this.cancelCoverage = null;
    this.onTrace(
      'self-test failed',
      {
        tier,
        provisional: isProvisional(tier),
        ...(tier === 'coverage' ? { msSinceSubmit: this.clock() - this.armedAt } : {}),
      },
      'fault',
    );
    this.emit();
  }

  /**
   * Withdraw a provisional warning that later evidence has disproved.
   *
   * Returns to SILENT, or to FINDING if anything was substituted -- never to an
   * all-clear, so C5's three states are untouched. What changed is that a transition
   * which previously could not happen now can.
   */
  private retract(tier: Tier, because: string): void {
    if (this.state !== 'warning' || this.tier !== tier) return;

    // Only the submit that earned the warning can clear it. A claim arriving after a
    // later submit cannot be the request that went missing, and clearing on it would
    // let one successful send erase a warning earned by a genuinely leaked prompt.
    if (tier === 'coverage' && this.warnedAtGeneration !== this.submitGeneration) {
      this.onTrace('self-test warning stands, evidence not attributable', {
        tier,
        because,
        warnedAtSubmit: this.warnedAtGeneration,
        currentSubmit: this.submitGeneration,
      });
      return;
    }

    this.retractionCount++;
    this.state = this.findings > 0 ? 'finding' : 'silent';
    this.tier = null;
    this.warnedAtGeneration = null;
    // Counted and logged, not silently swept up: a tier that keeps firing and
    // retracting is real information about detector noise, and hiding it is how this
    // defect stayed invisible in the first place.
    this.onTrace('self-test warning retracted', {
      tier,
      because,
      retractions: this.retractionCount,
    });
    this.emit();
  }

  private emit(): void {
    this.onReport(this.report);
  }
}
