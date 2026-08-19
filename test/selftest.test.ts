import { beforeEach, describe, expect, it } from 'vitest';
import { SelfTest, type SelfTestReport } from '../src/adapters/selftest.js';

/** Deterministic clock, so the tiers are tested rather than waited for. */
class Clock {
  now = 0;
  private queue: { at: number; fn: () => void; dead: boolean }[] = [];

  setTimer = (fn: () => void, ms: number): (() => void) => {
    const entry = { at: this.now + ms, fn, dead: false };
    this.queue.push(entry);
    return () => {
      entry.dead = true;
    };
  };

  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const due = this.queue
        .filter((e) => !e.dead && e.at <= target)
        .sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.dead = true;
      this.now = due.at;
      due.fn();
    }
    this.now = target;
  }
}

const LIVENESS = 6000;
const COVERAGE = 2500;

interface TraceLine {
  event: string;
  detail: Record<string, unknown>;
}

let clock: Clock;
let reports: SelfTestReport[];
let traces: TraceLine[];
let st: SelfTest;
let online: boolean;

const traced = (fragment: string): TraceLine | undefined =>
  traces.find((t) => t.event.includes(fragment));

function makeSelfTest(): SelfTest {
  return new SelfTest({
    livenessMs: LIVENESS,
    coverageMs: COVERAGE,
    isOnline: () => online,
    onReport: (r) => reports.push(r),
    setTimer: clock.setTimer,
    now: () => clock.now,
    onTrace: (event, detail) => traces.push({ event, detail }),
  });
}

beforeEach(() => {
  clock = new Clock();
  reports = [];
  traces = [];
  online = true;
  st = makeSelfTest();
});

describe('tier 1 — liveness', () => {
  it('warns when the hook never fires, without needing a submit', () => {
    st.start();
    clock.advance(LIVENESS);
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('liveness');
    expect(st.report.reason).toBeTruthy();
  });

  it('waits rather than crying wolf while the page is offline', () => {
    // No connection means the page has nothing to send, so silence proves
    // nothing about the hook. Warning here would be wrong AND would teach the
    // user to ignore the banner.
    online = false;
    st.start();
    clock.advance(LIVENESS * 5);
    expect(st.report.state).toBe('silent');
    expect(st.confirmed).toBe(false);

    // Once back online with still no request, it does warn.
    online = true;
    clock.advance(LIVENESS);
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('liveness');
  });

  it('stays silent once any request has passed through the hook', () => {
    st.start();
    st.signal('patch-installed');
    clock.advance(LIVENESS * 10);
    expect(st.report.state).toBe('silent');
    expect(reports).toEqual([]);
  });
});

describe('tier 2 — coverage', () => {
  it('warns when a submit is followed by no prompt-bearing request', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    clock.advance(COVERAGE);
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('coverage');
  });

  it('is satisfied by a claimed request', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    st.signal('claimed-request');
    clock.advance(COVERAGE * 10);
    expect(st.report.state).toBe('silent');
  });

  it('is satisfied by a completed sanitisation', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    st.signal('sanitised');
    clock.advance(COVERAGE * 10);
    expect(st.report.state).toBe('silent');
  });
});

describe('tier 3 — shape', () => {
  it('warns when a claimed request has a body it cannot read', () => {
    st.start();
    st.signal('patch-installed');
    st.signal('claimed-request');
    st.signal('shape-unrecognised');
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('shape');
  });
});

describe('tripwires', () => {
  it('escalates immediately when a socket opens and the hook never fired', () => {
    st.start();
    st.signal('socket-opened');
    // No clock advance at all: waiting out the liveness timer buys nothing here.
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('liveness');
    expect(clock.now).toBe(0);
  });

  it('does not cry wolf over a socket while the hook is demonstrably working', () => {
    // Sites open sockets for presence and telemetry. A banner that fires on
    // those trains people to ignore it, which is the C5 failure inverted.
    st.start();
    st.signal('patch-installed');
    st.signal('socket-opened');
    clock.advance(LIVENESS * 10);
    expect(st.report.state).toBe('silent');
  });

  it('does not shorten the coverage window because a socket exists', () => {
    // It used to drop the window to 600ms for the rest of the page. That premise --
    // a socket makes an unclaimed submit more likely -- conflated "this site uses
    // sockets" with "this site sends prompts over sockets". chatgpt.com opens sockets
    // constantly and sends prompts over fetch, and 600ms from keypress to POST is not
    // reachable there: an auth pre-flight and a few hundred milliseconds of blocked
    // main thread come first. The result was a warning on a page that was working.
    st.start();
    st.signal('patch-installed');
    st.signal('socket-opened');
    st.submitSeen();
    clock.advance(COVERAGE - 1);
    expect(st.report.state, 'the full window must still be available').toBe('silent');
    clock.advance(1);
    expect(st.report.tier).toBe('coverage');
  });

  it('warns on a prompt-bearing XHR, which is proof and not evidence', () => {
    st.start();
    st.signal('patch-installed');
    st.signal('xhr-claimed');
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('uninspectable');
  });
});

describe('C5 — three states, and a terminal warning never downgrades', () => {
  it('reports findings without ever reporting status', () => {
    st.start();
    st.signal('patch-installed');
    st.found(0);
    expect(st.report.state).toBe('silent');
    expect(reports).toEqual([]);

    st.found(2);
    expect(st.report.state).toBe('finding');
    expect(st.report.findings).toBe(2);
  });

  it('never follows a TERMINAL warning with reassurance', () => {
    // A claimed request was forwarded in the clear. That is a fact about a prompt
    // that already left, and a healthy pipeline afterwards must not talk the user
    // back into confidence about it.
    st.start();
    st.signal('shape-unrecognised');
    st.found(5);
    st.signal('patch-installed');
    st.signal('claimed-request');
    st.signal('sanitised');
    clock.advance(LIVENESS * 10);
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('shape');
    expect(st.report.findings, 'nothing surfaces after a terminal warning').toBe(0);
    expect(st.retractions).toBe(0);
  });

  it('never follows a terminal warning with reassurance on the XHR path either', () => {
    st.start();
    st.signal('patch-installed');
    st.signal('xhr-claimed');
    st.submitSeen();
    st.signal('claimed-request');
    st.signal('sanitised');
    st.found(3);
    expect(st.report.tier).toBe('uninspectable');
    expect(st.retractions).toBe(0);
  });

  it('retracting returns to silent, never to an all-clear', () => {
    // The only new transition. There is still no state that says everything is fine.
    st.start();
    clock.advance(LIVENESS);
    expect(st.report.state).toBe('warning');
    st.signal('patch-installed');
    expect(st.report.state).toBe('silent');
    expect(st.report.tier).toBeNull();
    expect(st.report.reason).toBeNull();
  });
});

describe('provisional warnings are retracted by the evidence that disproves them', () => {
  it('clears a liveness warning when a request does pass through the hook', () => {
    // This is the socket race. `socket-opened` arrives synchronously from a
    // constructor; `patch-installed` waits on a postMessage hop, so the escalation
    // can beat it and latch on a page where the hook is fine.
    st.start();
    st.signal('socket-opened');
    expect(st.report.tier).toBe('liveness');
    expect(clock.now, 'still escalates immediately').toBe(0);

    st.signal('patch-installed');
    expect(st.report.state).toBe('silent');
    expect(st.retractions).toBe(1);
    expect(traced('retracted')?.detail.tier).toBe('liveness');
  });

  it('clears a coverage warning when the claim was only late', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    clock.advance(COVERAGE);
    expect(st.report.tier).toBe('coverage');

    st.signal('claimed-request');
    expect(st.report.state).toBe('silent');
    expect(st.retractions).toBe(1);
  });

  it('keeps a coverage warning when the claim cannot be attributed to it', () => {
    // The case that must NOT clear. A prompt genuinely went missing on submit one;
    // submit two succeeded. Clearing here would let one good send erase a warning
    // earned by a leak.
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    clock.advance(COVERAGE);
    expect(st.report.tier).toBe('coverage');

    st.submitSeen();
    st.signal('claimed-request');

    expect(st.report.state, 'the earlier miss still stands').toBe('warning');
    expect(st.report.tier).toBe('coverage');
    expect(st.retractions).toBe(0);
    expect(traced('not attributable')).toBeDefined();
  });

  it('surfaces findings that arrived while a provisional warning was showing', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    clock.advance(COVERAGE);
    st.found(3);
    expect(st.report.state, 'the warning still wins the screen').toBe('warning');

    st.signal('sanitised');
    expect(st.report.state).toBe('finding');
    expect(st.report.findings).toBe(3);
  });

  it('lets a terminal warning supersede a provisional one, and then locks', () => {
    st.start();
    clock.advance(LIVENESS);
    expect(st.report.tier).toBe('liveness');

    st.signal('shape-unrecognised');
    expect(st.report.tier).toBe('shape');

    st.signal('patch-installed');
    st.signal('claimed-request');
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('shape');
  });

  it('re-arms coverage after a retraction, and never after a terminal warning', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    clock.advance(COVERAGE);
    st.signal('claimed-request');
    expect(st.report.state).toBe('silent');

    // Provisional: testing continues.
    st.submitSeen();
    clock.advance(COVERAGE);
    expect(st.report.tier).toBe('coverage');
    st.signal('claimed-request');
    expect(st.retractions).toBe(2);

    // Terminal: testing stops.
    st.signal('xhr-claimed');
    st.submitSeen();
    clock.advance(COVERAGE * 10);
    expect(st.report.tier).toBe('uninspectable');
  });

  it('records every transition, because none of this was observable before', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    clock.advance(COVERAGE);

    const failed = traced('failed');
    expect(failed?.detail.tier).toBe('coverage');
    expect(failed?.detail.provisional).toBe(true);
    expect(failed?.detail.msSinceSubmit, 'the number that made this diagnosable').toBe(COVERAGE);
  });
});

describe('no findings must be distinguishable from no protection', () => {
  // The property the shape check alone could not provide: both runs below end
  // with zero findings and an empty screen, and they must not look alike to the
  // rest of the system.
  it('confirms a healthy run that simply found nothing', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    st.signal('claimed-request');
    st.signal('sanitised');
    st.found(0);
    clock.advance(LIVENESS * 10);

    expect(st.report.state).toBe('silent');
    expect(st.report.findings).toBe(0);
    expect(st.confirmed).toBe(true);
  });

  it('refuses to confirm a run where the hook was never in the path', () => {
    st.start();
    st.submitSeen();
    clock.advance(LIVENESS * 10);

    expect(st.report.findings).toBe(0);
    expect(st.confirmed).toBe(false);
    expect(st.report.state).toBe('warning');
  });

  it('refuses to confirm while a submit is still unaccounted for', () => {
    st.start();
    st.signal('patch-installed');
    st.submitSeen();
    expect(st.confirmed).toBe(false);
    st.signal('claimed-request');
    expect(st.confirmed).toBe(true);
  });
});
