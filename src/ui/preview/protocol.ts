import type { Category, Severity } from '../../engine/types.js';

/**
 * The engine <-> preview channel.
 *
 * The preview lives in its own bundle, and the split is structural rather than
 * tidy-minded. The preview must WRITE: "never redact this value again" is a
 * persisted user rule. The engine must never write, because the vault lives there
 * and C2 turns from a guarantee into a promise the moment that bundle can reach a
 * storage setter.
 *
 * So: the bundle that can write never holds the vault, and the bundle that holds
 * the vault can never write. The CI gate enforces both halves by name.
 */
export const PREVIEW_CHANNEL = 'cypher:preview:v1';

export interface PreviewFinding {
  /** Index into the engine's own finding list; the preview never sees offsets. */
  id: number;
  category: Category;
  severity: Severity;
  text: string;
  detector: string;
}

export type ToPreview = {
  kind: 'review';
  id: number;
  /** The prompt as typed, for context around each finding. */
  text: string;
  findings: PreviewFinding[];
  /** Whether the reload caveat has been shown before. */
  showReloadNotice: boolean;
};

export type FromPreview =
  | {
      kind: 'decision';
      id: number;
      /** Finding ids the user wants redacted. Anything absent goes out as typed. */
      redact: number[];
    }
  | {
      /**
       * The user closed the dialog without deciding. The request is withheld
       * rather than sent: an unanswered question is not consent.
       */
      kind: 'cancelled';
      id: number;
    };

export interface Envelope<T> {
  __cypherPreview: typeof PREVIEW_CHANNEL;
  dir: 'to-preview' | 'from-preview';
  msg: T;
}

export function post<T>(dir: Envelope<T>['dir'], msg: T): void {
  const env: Envelope<T> = { __cypherPreview: PREVIEW_CHANNEL, dir, msg };
  window.postMessage(env, location.origin);
}

export function read<T>(ev: MessageEvent, dir: Envelope<T>['dir']): T | null {
  if (ev.source !== window) return null;
  const env = ev.data as Envelope<T> | undefined;
  if (!env || env.__cypherPreview !== PREVIEW_CHANNEL || env.dir !== dir) return null;
  return env.msg;
}
