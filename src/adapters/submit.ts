/**
 * Submit-intent detection: the only place Cypher still watches the DOM.
 *
 * It is not used to intercept anything -- interception is at the transport. It
 * exists purely to arm tier 2 of the self-test, which needs to know that the
 * user tried to send something so it can notice when no prompt-bearing request
 * followed.
 *
 * It used to be tolerant on the reasoning that "a missed submit weakens a safety
 * check while a spurious one only shortens a timer that a real request then
 * satisfies". That justification does not hold: it is true only when the real
 * request arrives inside the same window. A stray submit-shaped event more than one
 * window before the real send fired tier 2 on its own, and the warning latched. So
 * the tolerance is now bounded in three ways, each cheap and each closing a case
 * that was observed or is obvious once looked for:
 *
 *   - nothing arms unless a composer actually has text in it, because an empty
 *     composer cannot be sending a prompt;
 *   - "send" matches on a word boundary, so "Resend" no longer qualifies;
 *   - one user action arms once, because Enter inside a form fires both `keydown`
 *     and `submit`, and a click on a `type=submit` button does the same.
 *
 * The predicates are exported and pure so they can be tested without a DOM. What is
 * left unexported is only the event wiring.
 */

/** Composer-shaped controls, used to answer "is there a prompt in progress". */
const COMPOSER_SELECTOR = 'textarea, input[type="text"], [contenteditable="true"], [contenteditable=""]';

const SEND_ATTRIBUTES = ['data-testid', 'aria-label', 'title'] as const;

/**
 * Word-boundary match, so a control that merely contains the letters is not a send
 * control. `*="send" i` matched "Resend" and "Unsend", and any of those firing on a
 * page with text in the composer armed tier 2 with no prompt behind it.
 */
export function isSendLabel(value: string | null): boolean {
  return value !== null && /\bsend\b/i.test(value);
}

/** Whether a composer's contents could plausibly be a prompt about to be sent. */
export function hasText(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * One user action must arm once.
 *
 * Enter inside a contenteditable that sits in a `<form>` fires `keydown` and then
 * `submit`; clicking a `button[type=submit]` fires `click` and then `submit`. Each
 * call re-armed a fresh deadline, so the same action was counted repeatedly and the
 * self-test's submit generation advanced more than once -- which now also matters,
 * because an extra generation makes a late claim look unattributable.
 */
export function makeGate(windowMs = 250): (now: number) => boolean {
  let last = Number.NEGATIVE_INFINITY;
  return (now: number) => {
    if (now - last < windowMs) return false;
    last = now;
    return true;
  };
}

function isComposer(node: EventTarget | null): node is HTMLElement {
  if (!(node instanceof Element)) return false;
  if (node instanceof HTMLTextAreaElement) return true;
  if (node instanceof HTMLInputElement) return node.type === 'text';
  return node instanceof HTMLElement && node.isContentEditable;
}

/** The text a composer currently holds, whichever kind of control it is. */
function composerText(el: Element): string {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return el.value;
  return el.textContent ?? '';
}

function looksLikeSend(node: EventTarget | null): boolean {
  if (!(node instanceof Element)) return false;
  try {
    // Ancestors, not descendants: a click lands on the icon or span inside the
    // button, so the button is found by walking up.
    const button = node.closest('button, [role="button"]');
    if (!button) return false;
    // The ATTRIBUTE, not the property. `button.type` reads 'submit' for any <button>
    // with no type attribute at all, because that is the HTML default -- so checking
    // the property matched nearly every button on the page and made this path broader
    // than the substring version it replaced. The original selector was
    // `button[type="submit"]`, which only ever matched an explicit declaration.
    if (button.getAttribute('type') === 'submit') return true;
    return SEND_ATTRIBUTES.some((attr) => isSendLabel(button.getAttribute(attr)));
  } catch {
    return false;
  }
}

export function watchForSubmit(root: Document, onSubmit: () => void): () => void {
  const gate = makeGate();

  /** Any composer on the page holding text. Cheap, and only on a send-shaped event. */
  const anyComposerHasText = (): boolean => {
    try {
      return Array.from(root.querySelectorAll(COMPOSER_SELECTOR)).some((el) =>
        hasText(composerText(el)),
      );
    } catch {
      // Cannot tell: arm rather than miss a real submit. Tier 2 is the safety net,
      // and a premature warning is now retractable.
      return true;
    }
  };

  const arm = (): void => {
    if (!gate(Date.now())) return;
    onSubmit();
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
    if (!isComposer(ev.target)) return;
    // The composer being sent from is right here, so ask it directly.
    if (!hasText(composerText(ev.target))) return;
    arm();
  };

  const onClick = (ev: MouseEvent) => {
    if (!looksLikeSend(ev.target)) return;
    if (!anyComposerHasText()) return;
    arm();
  };

  const onFormSubmit = () => {
    if (!anyComposerHasText()) return;
    arm();
  };

  // Capture phase, and never preventDefault: we observe, we do not intercept.
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('click', onClick, true);
  root.addEventListener('submit', onFormSubmit, true);

  return () => {
    root.removeEventListener('keydown', onKeyDown, true);
    root.removeEventListener('click', onClick, true);
    root.removeEventListener('submit', onFormSubmit, true);
  };
}
