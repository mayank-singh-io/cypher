// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasText, isSendLabel, makeGate, watchForSubmit } from '../src/adapters/submit.js';

/**
 * Coverage of the submit predicates AND the event wiring, neither of which had any.
 *
 * These arm tier 2 of the self-test, so a false positive here produced a warning with
 * no prompt behind it — which then latched, because a warning used to be permanent.
 * The predicates are pure and tested directly; the wiring is exercised through jsdom,
 * added specifically to close this gap.
 */

describe('isSendLabel', () => {
  it('accepts genuine send controls', () => {
    for (const label of ['send', 'Send', 'SEND', 'send-button', 'Send message', 'composer-send']) {
      expect(isSendLabel(label), label).toBe(true);
    }
  });

  it('rejects labels that merely contain the letters', () => {
    // The old predicate was `*="send" i`, a substring match. Every one of these armed
    // tier 2, and on a page with text in the composer that is a warning with no
    // prompt behind it.
    for (const label of ['Resend', 'resend', 'Unsend', 'unsend message', 'Sender', 'ascending']) {
      expect(isSendLabel(label), label).toBe(false);
    }
  });

  it('treats a missing attribute as not a send control', () => {
    expect(isSendLabel(null)).toBe(false);
  });
});

describe('hasText', () => {
  it('requires something other than whitespace', () => {
    // An empty composer cannot be sending a prompt, so Enter in one must not arm.
    for (const empty of ['', '   ', '\n', '\t\n ', null, undefined]) {
      expect(hasText(empty), JSON.stringify(empty)).toBe(false);
    }
  });

  it('accepts real content', () => {
    for (const text of ['a', ' hi ', 'Aadhaar 2345 6789 0124']) {
      expect(hasText(text), text).toBe(true);
    }
  });
});

describe('makeGate — one user action arms once', () => {
  it('swallows the second event of the same action', () => {
    const gate = makeGate(250);
    expect(gate(1000)).toBe(true);
    expect(gate(1002)).toBe(false);
    expect(gate(1100)).toBe(false);
  });

  it('allows a genuine second send', () => {
    const gate = makeGate(250);
    expect(gate(1000)).toBe(true);
    expect(gate(1250)).toBe(true);
    expect(gate(5000)).toBe(true);
  });

  it('arms on the very first event', () => {
    // Guards against initialising `last` to 0, which would swallow the first submit
    // on a page whose clock happens to be near zero in a test.
    expect(makeGate(250)(0)).toBe(true);
  });
});

describe('watchForSubmit — the wiring', () => {
  let armed: number;
  let stop: () => void;

  beforeEach(() => {
    document.body.innerHTML = '';
    armed = 0;
    stop = watchForSubmit(document, () => {
      armed++;
    });
  });

  // Without this, each test's watcher stays attached to `document` and keeps
  // incrementing the shared counter, so every later test counts every earlier
  // watcher too. Found by this suite reporting 2 where it expected 1.
  afterEach(() => {
    stop();
  });

  const composer = (value: string): HTMLTextAreaElement => {
    const el = document.createElement('textarea');
    el.value = value;
    document.body.append(el);
    return el;
  };

  const button = (attrs: Record<string, string>): HTMLButtonElement => {
    const el = document.createElement('button');
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    document.body.append(el);
    return el;
  };

  const pressEnter = (target: Element, over: KeyboardEventInit = {}): void => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...over }));
  };

  it('arms on Enter in a composer that has text', () => {
    pressEnter(composer('draft a note for Ramesh Kumar'));
    expect(armed).toBe(1);
  });

  it('does not arm on Enter in an empty composer', () => {
    // The change that matters most: an empty composer cannot be sending a prompt, and
    // arming here started a deadline nothing could satisfy.
    pressEnter(composer(''));
    pressEnter(composer('   '));
    expect(armed).toBe(0);
  });

  it('does not arm on Shift+Enter, which inserts a newline', () => {
    pressEnter(composer('still typing'), { shiftKey: true });
    expect(armed).toBe(0);
  });

  it('does not arm while an IME is composing', () => {
    pressEnter(composer('こんにちは'), { isComposing: true });
    expect(armed).toBe(0);
  });

  it('arms on a click on a real send button', () => {
    composer('a prompt');
    button({ 'aria-label': 'Send message' }).click();
    expect(armed).toBe(1);
  });

  it('does not arm on a click on Resend', () => {
    composer('a prompt');
    button({ 'aria-label': 'Resend' }).click();
    expect(armed).toBe(0);
  });

  it('does not arm on a send click while every composer is empty', () => {
    composer('');
    button({ 'aria-label': 'Send' }).click();
    expect(armed).toBe(0);
  });

  it('does not treat every plain button as a submit control', () => {
    // `<button>` with no type attribute has `.type === 'submit'`, because that is the
    // HTML default. Reading the property instead of the attribute made this path match
    // nearly every button on the page — broader than the substring match it was meant
    // to replace. A settings dialog's "OK" would have armed tier 2.
    composer('a prompt');
    const plain = document.createElement('button');
    plain.textContent = 'OK';
    document.body.append(plain);
    expect(plain.type, 'the trap: the property defaults to submit').toBe('submit');
    plain.click();
    expect(armed).toBe(0);
  });

  it('still arms on an explicitly declared submit button', () => {
    composer('a prompt');
    button({ type: 'submit' }).click();
    expect(armed).toBe(1);
  });

  it('arms when the click lands on an icon inside the button', () => {
    // Clicks land on the svg or span, so the button is found by walking up.
    composer('a prompt');
    const send = button({ 'data-testid': 'send-button' });
    const icon = document.createElement('span');
    send.append(icon);
    icon.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(armed).toBe(1);
  });

  it('counts one action once when keydown and submit both fire', () => {
    // Enter inside a form fires keydown, then the form's submit. Both used to arm,
    // advancing the self-test's submit generation twice — which now also makes a late
    // claim look unattributable and keeps a warning that should have been withdrawn.
    const form = document.createElement('form');
    const el = document.createElement('textarea');
    el.value = 'a prompt';
    form.append(el);
    document.body.append(form);

    pressEnter(el);
    form.dispatchEvent(new Event('submit', { bubbles: true }));

    expect(armed).toBe(1);
  });

  it('sees a contenteditable composer, not only a textarea', () => {
    // ChatGPT's composer is a contenteditable div, so the text check has to reach it.
    const div = document.createElement('div');
    div.setAttribute('contenteditable', 'true');
    div.textContent = 'a prompt';
    document.body.append(div);
    button({ 'aria-label': 'Send' }).click();
    expect(armed).toBe(1);
  });

  it('stops listening when torn down', () => {
    stop();
    pressEnter(composer('a prompt'));
    expect(armed).toBe(0);
  });
});
