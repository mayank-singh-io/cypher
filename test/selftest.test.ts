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
const SOCKET_COVERAGE = 600;

let clock: Clock;
let reports: SelfTestReport[];
let st: SelfTest;
let online: boolean;

function makeSelfTest(): SelfTest {
  return new SelfTest({
    livenessMs: LIVENESS,
    coverageMs: COVERAGE,
    socketCoverageMs: SOCKET_COVERAGE,
    isOnline: () => online,
    onReport: (r) => reports.push(r),
    setTimer: clock.setTimer,
  });
}

beforeEach(() => {
  clock = new Clock();
  reports = [];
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

  it('but sharpens the coverage window once a socket has been seen', () => {
    st.start();
    st.signal('patch-installed');
    st.signal('socket-opened');
    st.submitSeen();
    clock.advance(SOCKET_COVERAGE);
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('coverage');
    expect(clock.now).toBeLessThan(COVERAGE);
  });

  it('warns on a prompt-bearing XHR, which is proof and not evidence', () => {
    st.start();
    st.signal('patch-installed');
    st.signal('xhr-claimed');
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('uninspectable');
  });
});

describe('C5 — three states, and warning never downgrades', () => {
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

  it('never follows a warning with reassurance', () => {
    st.start();
    st.signal('shape-unrecognised');
    st.found(5);
    st.signal('patch-installed');
    st.signal('claimed-request');
    st.signal('sanitised');
    clock.advance(LIVENESS * 10);
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('shape');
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
