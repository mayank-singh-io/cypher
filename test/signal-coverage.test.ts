import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { SelfTest, type SelfTestReport } from '../src/adapters/selftest.js';
import type { Signal } from '../src/interceptor/protocol.js';

/**
 * Guards the exact regression class that M1 shipped and M3 fixed: a code path
 * that gives up on a prompt-bearing request, lets it proceed, and reports
 * nothing. The prompt leaves in the clear and the screen stays silent, which is
 * indistinguishable from a clean prompt.
 *
 * Two guards here. The first asserts every signal has a decided verdict, so a
 * new signal cannot be added without someone choosing what it means. The second
 * reads the interceptor and asserts no give-up path in it is silent.
 */

type Verdict = 'warns' | 'never-warns' | 'conditional';

/**
 * Typed as Record<Signal, Verdict>, so adding a member to the Signal union
 * fails to compile until its verdict is decided here.
 */
const VERDICTS: Record<Signal, Verdict> = {
  'patch-installed': 'never-warns',
  'claimed-request': 'never-warns',
  sanitised: 'never-warns',
  // Read but unreadable: the prompt proceeds (withholding would brick the site
  // on every host redeploy), so the warning is the only thing standing between
  // the user and a silent leak.
  'shape-unrecognised': 'warns',
  // Proof, not evidence. Stronger than tier 3: immediate, no timer, and it can
  // never be satisfied later because that transport cannot be restored at all.
  'xhr-claimed': 'warns',
  // Depends on whether the fetch hook is alive. Both branches asserted below.
  'socket-opened': 'conditional',
};

function make(): { st: SelfTest; reports: SelfTestReport[] } {
  const reports: SelfTestReport[] = [];
  const st = new SelfTest({
    onReport: (r) => reports.push(r),
    setTimer: () => () => {},
  });
  return { st, reports };
}

describe('every signal has a decided verdict', () => {
  it('covers the whole Signal union', () => {
    // Compile-time completeness is enforced by Record<Signal, Verdict>; this
    // asserts nothing has been left as a stub at runtime either.
    expect(Object.values(VERDICTS).every((v) => v.length > 0)).toBe(true);
    expect(Object.keys(VERDICTS)).toHaveLength(6);
  });

  for (const [signal, verdict] of Object.entries(VERDICTS) as [Signal, Verdict][]) {
    if (verdict === 'conditional') continue;

    it(`${signal} ${verdict === 'warns' ? 'raises a warning' : 'does not warn on its own'}`, () => {
      const { st } = make();
      st.start();
      st.signal('patch-installed');
      st.signal(signal);
      expect(st.report.state).toBe(verdict === 'warns' ? 'warning' : 'silent');
      if (verdict === 'warns') expect(st.report.reason).toBeTruthy();
    });
  }

  it('socket-opened warns only when the hook is not alive', () => {
    const live = make();
    live.st.start();
    live.st.signal('patch-installed');
    live.st.signal('socket-opened');
    expect(live.st.report.state).toBe('silent');

    const dead = make();
    dead.st.start();
    dead.st.signal('socket-opened');
    expect(dead.st.report.state).toBe('warning');
  });
});

describe('XHR escalates the same way fetch does', () => {
  it('produces a warning that a later success cannot clear', () => {
    const { st } = make();
    st.start();
    st.signal('patch-installed');
    st.signal('xhr-claimed');
    expect(st.report.state).toBe('warning');
    expect(st.report.tier).toBe('uninspectable');
    expect(st.confirmed).toBe(false);

    // A subsequent healthy fetch must not talk the user back into confidence.
    st.signal('claimed-request');
    st.signal('sanitised');
    st.found(3);
    expect(st.report.state).toBe('warning');
    expect(st.confirmed).toBe(false);
  });

  it('warns at least as strongly as a fetch shape failure', () => {
    const rank = { silent: 0, finding: 1, warning: 2 } as const;
    const forSignal = (s: Signal) => {
      const { st } = make();
      st.start();
      st.signal('patch-installed');
      st.signal(s);
      return rank[st.report.state];
    };
    expect(forSignal('xhr-claimed')).toBeGreaterThanOrEqual(forSignal('shape-unrecognised'));
  });
});

describe('no give-up path in the interceptor is silent', () => {
  const SOURCE = 'src/interceptor/main-world.ts';

  it('signals before every bail-out on a claimed request', async () => {
    const src = await readFile(SOURCE, 'utf8');

    // The region of patchedFetch after the request has been claimed. Every exit
    // from here forwards a prompt we did not sanitise.
    const from = src.indexOf("signal('claimed-request'");
    const to = src.indexOf('// ---- tripwires');
    expect(from, 'claimed-request signal not found').toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);

    const region = src.slice(from, to);
    const lines = region.split('\n');
    const bailouts = lines
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => line.includes('return nativeFetch('));

    expect(bailouts.length, 'expected bail-out paths to exist').toBeGreaterThan(0);

    // Presence since the previous bail-out, not a fixed line distance. The first
    // version looked back exactly four lines and broke the moment a log statement
    // was added between the signal and the return -- flagging code that was
    // correct. What matters is that no bail-out is reached without a signal on the
    // way to it, so each one is checked against the span since the last.
    let cursor = 0;
    for (const { line, i } of bailouts) {
      const span = lines.slice(cursor, i).join('\n');
      expect(
        span,
        `silent bail-out at "${line.trim()}" — it forwards an unsanitised prompt`,
      ).toContain("signal('shape-unrecognised'");
      cursor = i + 1;
    }
  });

  it('signals on a prompt-bearing XHR', async () => {
    const src = await readFile(SOURCE, 'utf8');
    const send = src.slice(src.indexOf('XMLHttpRequest.prototype.send = function'));
    expect(send).toContain('adapter.claimsRequest(');
    expect(send).toContain("signal('xhr-claimed'");
  });

  it('withholds rather than forwards when the engine itself is unreachable', async () => {
    const src = await readFile(SOURCE, 'utf8');
    // The one case where blocking is right: transient and retryable, unlike a
    // shape failure, which would brick the site on every host redeploy.
    expect(src).toContain('Cypher withheld this request');
  });
});
