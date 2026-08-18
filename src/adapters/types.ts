/**
 * A site adapter holds everything Cypher knows about one AI host: which
 * requests carry a prompt, where the prompt text lives in the body, and where
 * tokens can appear in the response.
 *
 * Adapters are the fragile part of the product -- hosts redeploy -- so nothing
 * outside this folder is allowed to know a URL path or a JSON shape.
 */

export interface TextTarget {
  get(): string;
  set(value: string): void;
  /**
   * 'append' -- the value is a delta concatenated onto earlier ones, so a token
   *             can be split across frames and restoration must buffer.
   * 'whole'  -- the value is the complete text so far, so restoration is
   *             stateless and buffering would duplicate text.
   */
  mode: 'append' | 'whole';
}

/** Carried across frames of one response, because delta frames inherit paths. */
export interface FrameContext {
  lastContentPath?: string;
  lastPathWasContent?: boolean;
}

export interface SiteAdapter {
  readonly id: string;
  matchesHost(host: string): boolean;
  /** Does this request carry a prompt that must be sanitised before it leaves? */
  claimsRequest(url: string, method: string): boolean;
  /** Every user-authored span in the request body, mutable in place. */
  promptTargets(body: unknown): TextTarget[];
  /**
   * The conversation this prompt belongs to, or null if it starts a new one.
   *
   * Takes the url as well as the body, which the first version did not. ChatGPT
   * carries the id in the body; Claude carries it in the URL path. A body-only
   * signature could not answer for Claude at all -- it would have returned null for
   * every turn, given each one a fresh vault, and quietly broken token consistency
   * across a thread. Found by writing the second adapter, which is what a second
   * adapter is for.
   */
  conversationId(body: unknown, url?: string): string | null;
  /** Text leaves of one parsed response frame that may contain tokens. */
  responseTargets(frame: unknown, ctx: FrameContext): TextTarget[];
  /** The server-assigned conversation id, if this frame reveals it. */
  revealedConversationId(frame: unknown): string | null;
  /**
   * A frame carrying trailing text that was held back for token reassembly and
   * has no later frame to ride on. Shape must match the host's append protocol.
   */
  finalAppendFrame(text: string, ctx: FrameContext): string;
}
