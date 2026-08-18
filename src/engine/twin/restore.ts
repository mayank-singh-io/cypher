import { MAX_TOKEN_LENGTH } from './vault.js';

/**
 * Matches our token grammar: [CATEGORY_N], where CATEGORY may itself contain
 * underscores (FILE_NO). A match is only ever replaced if it is in the mapping,
 * so a model that writes "[STEP_1]" on its own is left alone.
 */
const TOKEN_RE = /\[[A-Z][A-Z_]*_\d+\]/g;

/**
 * C4: an unresolved token stays visible as [PERSON_1]. Never guess, never drop
 * it silently, never substitute a plausible value.
 */
export function restoreWhole(text: string, reverse: Record<string, string>): string {
  if (!text.includes('[')) return text;
  return text.replace(TOKEN_RE, (m) => reverse[m] ?? m);
}

/**
 * Restoration over a stream of appended chunks.
 *
 * A token can arrive split across chunks -- "[PER" in one, "SON_1]" in the next
 * -- and a naive per-chunk replace sees neither. So we hold back any trailing
 * run that could still become a token, and release it once the next chunk
 * proves it either is or is not one.
 *
 * The holdback is bounded: once more than MAX_TOKEN_LENGTH characters have
 * accumulated after an unclosed "[", it cannot be one of our tokens and is
 * released. Prose full of brackets therefore never stalls.
 */
export class StreamRestorer {
  private carry = '';

  constructor(private readonly reverse: Record<string, string>) {}

  push(chunk: string): string {
    const buffer = this.carry + chunk;
    const restored = restoreWhole(buffer, this.reverse);

    const open = restored.lastIndexOf('[');
    const holdFrom =
      open !== -1 &&
      restored.indexOf(']', open) === -1 &&
      restored.length - open <= MAX_TOKEN_LENGTH
        ? open
        : -1;

    if (holdFrom === -1) {
      this.carry = '';
      return restored;
    }
    this.carry = restored.slice(holdFrom);
    return restored.slice(0, holdFrom);
  }

  /** Stream ended. Emit whatever is still held, restored if it resolved. */
  flush(): string {
    const out = restoreWhole(this.carry, this.reverse);
    this.carry = '';
    return out;
  }

  get pending(): boolean {
    return this.carry.length > 0;
  }
}
