// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Banner } from '../src/ui/banner.js';
import type { SelfTestReport } from '../src/adapters/selftest.js';

/**
 * First coverage of the Banner, which had none.
 *
 * It is the surface the whole self-test exists to drive, and the reason it needs
 * testing now is specific: warnings used to be permanent, so there was only ever one
 * to collapse. Provisional warnings retract, which makes a *second* warning possible
 * on one page — and the collapse choice was a sticky field. Without a reset, a fresh
 * warning renders as the small pill the user never asked for and may not notice.
 * That is the same family of bug as the one that started this: the UI asserting
 * something about protection that is not true.
 *
 * The shadow root is `mode: 'closed'`, so `host.shadowRoot` is null from outside. The
 * root is captured by observing `attachShadow` rather than by reaching into a private
 * field, so these tests see exactly what the class built.
 */

const report = (over: Partial<SelfTestReport> = {}): SelfTestReport => ({
  state: 'silent',
  tier: null,
  reason: null,
  findings: 0,
  ...over,
});

const WARNING = report({
  state: 'warning',
  tier: 'coverage',
  reason: 'A prompt was submitted that Cypher never saw.',
});

let shadow: ShadowRoot;
let banner: Banner;
let attachShadow: typeof Element.prototype.attachShadow;

beforeEach(() => {
  document.body.innerHTML = '';
  attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init: ShadowRootInit): ShadowRoot {
    const root = attachShadow.call(this, init);
    shadow = root;
    return root;
  };
  banner = new Banner(document);
});

afterEach(() => {
  Element.prototype.attachShadow = attachShadow;
  vi.useRealTimers();
});

/** Everything the shadow root holds except the stylesheet. */
const cards = (): Element[] => [...shadow.children].filter((n) => n.tagName !== 'STYLE');
const html = (): string => cards().map((c) => c.outerHTML).join('');
const find = (selector: string): HTMLElement | null => shadow.querySelector(selector);

describe('Banner — what reaches the screen', () => {
  it('attaches a closed shadow root and shows nothing at rest', () => {
    expect(document.body.children).toHaveLength(1);
    expect(document.body.children[0]?.shadowRoot, 'closed, so unreachable from the page').toBeNull();
    banner.render(report());
    expect(cards()).toEqual([]);
  });

  it('shows the warning card, stating absence of confirmation rather than risk', () => {
    banner.render(WARNING);
    expect(find('.card.warning')).not.toBeNull();
    expect(find('.card.warning')?.getAttribute('role')).toBe('alert');
    expect(html()).toContain('isn’t confirmed working');
    expect(html()).toContain('A prompt was submitted');
  });

  it('shows the finding badge with a count, and never a status', () => {
    banner.render(report({ state: 'finding', findings: 3 }));
    expect(html()).toContain('Cypher replaced 3 values before sending.');
    banner.render(report({ state: 'finding', findings: 1 }));
    expect(html()).toContain('Cypher replaced 1 value before sending.');
  });

  it('says nothing for a finding of zero', () => {
    banner.render(report({ state: 'finding', findings: 0 }));
    expect(cards()).toEqual([]);
  });

  it('holds one card at a time, and the warning takes the slot', () => {
    banner.render(report({ state: 'finding', findings: 2 }));
    expect(cards()).toHaveLength(1);
    banner.render(WARNING);
    expect(cards()).toHaveLength(1);
    expect(find('.card.finding')).toBeNull();
    expect(find('.card.warning')).not.toBeNull();
  });
});

describe('Banner — a retracted warning leaves the screen', () => {
  it('clears the card when the state returns to silent', () => {
    banner.render(WARNING);
    expect(find('.card.warning')).not.toBeNull();

    // What a retraction produces. Nothing replaces it: silent says nothing.
    banner.render(report());
    expect(cards()).toEqual([]);
  });

  it('shows the findings that were waiting when the warning is withdrawn', () => {
    banner.render(WARNING);
    banner.render(report({ state: 'finding', findings: 3 }));
    expect(html()).toContain('replaced 3 values');
  });

  it('does not pre-collapse a NEW warning because an earlier one was collapsed', () => {
    // The reasoned-but-unverified fix, now verified. Collapsing is a choice about the
    // warning in front of the user, not a standing preference for every future one.
    banner.render(WARNING);
    find('.collapse')?.click();
    expect(find('.mark'), 'collapsed to the pill, as asked').not.toBeNull();

    banner.render(report()); // retraction
    expect(cards()).toEqual([]);

    banner.render(WARNING); // a second, different warning
    expect(find('.card.warning'), 'must be the full card, not the pill').not.toBeNull();
    expect(find('.mark')).toBeNull();
  });

  it('keeps the pill across re-renders of the SAME warning', () => {
    // The collapse must still stick while the warning it belongs to is showing,
    // otherwise dismissing is impossible and the notice becomes unusable.
    banner.render(WARNING);
    find('.collapse')?.click();
    banner.render(WARNING);
    expect(find('.mark')).not.toBeNull();
    expect(find('.card.warning')).toBeNull();
  });

  it('expands again when the pill is clicked', () => {
    banner.render(WARNING);
    find('.collapse')?.click();
    find('.mark')?.click();
    expect(find('.card.warning')).not.toBeNull();
    expect(find('.mark')).toBeNull();
  });
});

describe('Banner — only the finding fades', () => {
  it('clears a finding on its own', () => {
    vi.useFakeTimers();
    banner.render(report({ state: 'finding', findings: 2 }));
    vi.advanceTimersByTime(3200);
    expect(find('.card.finding')?.className).toContain('fading');
    vi.advanceTimersByTime(400);
    expect(cards()).toEqual([]);
  });

  it('never fades a warning out from under the user', () => {
    vi.useFakeTimers();
    banner.render(WARNING);
    vi.advanceTimersByTime(60_000);
    expect(find('.card.warning'), 'a warning is not dismissible by waiting').not.toBeNull();
  });

  it('does not let a stale fade timer wipe a warning that replaced it', () => {
    vi.useFakeTimers();
    banner.render(report({ state: 'finding', findings: 2 }));
    vi.advanceTimersByTime(3000); // fade armed, not yet fired
    banner.render(WARNING);
    vi.advanceTimersByTime(60_000);
    expect(find('.card.warning')).not.toBeNull();
  });
});
