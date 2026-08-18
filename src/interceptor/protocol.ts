/**
 * The MAIN <-> ISOLATED bridge.
 *
 * Threat-model note, stated plainly because it bounds what the product claims:
 * the MAIN-world script runs in the page's own JavaScript context, so the
 * plaintext prompt and this request's token mapping are reachable by page
 * script. That adds no exposure. The page composed the prompt, holds it in its
 * own state, and every original value is sitting in the composer the user typed
 * it into. Cypher's guarantee is that the provider's SERVER never receives the
 * identifiers. It is not, and cannot be, a defence against hostile script
 * already running on the AI host -- such a script could read the textarea with
 * or without Cypher installed.
 */
export const BRIDGE = 'cypher:v1';

export type Signal =
  /** Tier 1: the fetch hook fired at all on this page. Any request counts. */
  | 'patch-installed'
  /** Tier 2: a prompt-bearing request reached us. */
  | 'claimed-request'
  /** Tier 3: a claimed request arrived but its body was not a shape we know. */
  | 'shape-unrecognised'
  /** The full path completed: prompt read, substituted, sent. */
  | 'sanitised'
  /** Tripwire: evidence prompts may be leaving over a channel we do not watch. */
  | 'socket-opened'
  /** Proof: a prompt-bearing XHR, which cannot be restored on that path. */
  | 'xhr-claimed';

export type ToIsolated =
  | { kind: 'sanitize'; id: number; texts: string[]; conversationId: string | null }
  | { kind: 'adopt'; id: number; conversationId: string }
  | { kind: 'signal'; id: number; signal: Signal; detail?: string };

export type ToMain =
  | { kind: 'sanitized'; id: number; texts: string[]; reverse: Record<string, string> }
  /**
   * A person is now reading the pre-send preview.
   *
   * The fault timeout exists to catch an engine that died, and a few seconds is
   * the right length for that. It is the wrong length for someone deciding whether
   * a drawing number is a PAN, so this resets the clock to a human interval. The
   * request is still withheld if nobody ever answers -- the timeout moves, it does
   * not disappear.
   */
  | { kind: 'awaiting-user'; id: number }
  | { kind: 'unavailable'; id: number; reason: string };

export interface Envelope<T> {
  __cypher: typeof BRIDGE;
  dir: 'to-main' | 'to-isolated';
  msg: T;
}
