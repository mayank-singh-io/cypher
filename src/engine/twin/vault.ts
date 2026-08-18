import type { Category } from '../types.js';

/**
 * The mapping between real values and placeholder tokens.
 *
 * C2: in-memory only. Never written to chrome.storage, localStorage, IndexedDB
 * or a cookie, and never persisted anywhere by any path. Cleared on unload.
 *
 * Scoped per conversation so that C6 (token consistency) holds across turns of
 * a thread and not merely within a single prompt -- which is where it actually
 * matters, because turn 2 refers to the person named in turn 1.
 */
export const MAX_TOKEN_LENGTH = 48;

export interface Mapping {
  /** token -> original. This is what restoration needs. */
  readonly reverse: Record<string, string>;
}

class ConversationVault {
  private readonly fwd = new Map<string, string>();
  private readonly rev = new Map<string, string>();
  private readonly counters = new Map<Category, number>();

  tokenFor(original: string, category: Category): string {
    const existing = this.fwd.get(original);
    if (existing) return existing;

    const n = (this.counters.get(category) ?? 0) + 1;
    this.counters.set(category, n);
    const token = `[${category}_${n}]`;

    this.fwd.set(original, token);
    this.rev.set(token, original);
    return token;
  }

  reverseMap(): Record<string, string> {
    return Object.fromEntries(this.rev);
  }

  get size(): number {
    return this.fwd.size;
  }
}

const PENDING = '__pending__';

export class Vault {
  private readonly byConversation = new Map<string, ConversationVault>();

  private get(id: string): ConversationVault {
    let v = this.byConversation.get(id);
    if (!v) {
      v = new ConversationVault();
      this.byConversation.set(id, v);
    }
    return v;
  }

  /** A prompt that starts a new conversation has no id yet. */
  forConversation(id: string | null): ConversationVault {
    return this.get(id ?? PENDING);
  }

  /**
   * The response tells us the id the server assigned to a conversation we
   * started blind. Adopt the pending vault under its real id so turn 2 finds
   * the same tokens.
   */
  adopt(realId: string): void {
    const pending = this.byConversation.get(PENDING);
    if (!pending || this.byConversation.has(realId)) return;
    this.byConversation.set(realId, pending);
    this.byConversation.delete(PENDING);
  }

  clear(): void {
    this.byConversation.clear();
  }
}
