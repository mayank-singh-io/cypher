/**
 * Submit-intent detection: the only place Cypher still watches the DOM.
 *
 * It is not used to intercept anything -- interception is at the transport. It
 * exists purely to arm tier 2 of the self-test, which needs to know that the
 * user tried to send something so it can notice when no prompt-bearing request
 * followed.
 *
 * Written to be tolerant rather than precise, because a missed submit weakens a
 * safety check while a spurious one only shortens a timer that a real request
 * then satisfies. So: any Enter in any composer, and any click on anything that
 * looks like a send control.
 */
const SEND_SELECTORS = [
  'button[data-testid*="send" i]',
  'button[aria-label*="send" i]',
  'button[title*="send" i]',
  'button[type="submit"]',
].join(',');

function isComposer(node: EventTarget | null): boolean {
  if (!(node instanceof Element)) return false;
  if (node instanceof HTMLTextAreaElement) return true;
  if (node instanceof HTMLInputElement) return node.type === 'text';
  return node instanceof HTMLElement && node.isContentEditable;
}

function looksLikeSend(node: EventTarget | null): boolean {
  if (!(node instanceof Element)) return false;
  try {
    return node.closest(SEND_SELECTORS) !== null;
  } catch {
    return false;
  }
}

export function watchForSubmit(root: Document, onSubmit: () => void): () => void {
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
    if (!isComposer(ev.target)) return;
    onSubmit();
  };

  const onClick = (ev: MouseEvent) => {
    if (looksLikeSend(ev.target)) onSubmit();
  };

  const onFormSubmit = () => onSubmit();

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
