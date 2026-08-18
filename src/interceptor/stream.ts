import type { FrameContext, SiteAdapter } from '../adapters/types.js';
import { StreamRestorer, restoreWhole } from '../engine/twin/restore.js';

/**
 * Restores real values into a Server-Sent Events response as it streams.
 *
 * The single highest-risk piece of code in the build. Two things can go wrong
 * and both are silent: a token split across frames is never reassembled, and a
 * replacement that is not JSON-escaped corrupts the frame so the host fails to
 * render anything. The first is handled by StreamRestorer's holdback; the second
 * by parsing each frame and re-serialising it with JSON.stringify rather than
 * doing text surgery on the raw wire bytes.
 */
export class SseRestorer {
  private buffer = '';
  private readonly ctx: FrameContext = {};
  private readonly restorer: StreamRestorer;

  constructor(
    private readonly adapter: SiteAdapter,
    private readonly reverse: Record<string, string>,
    private readonly onConversationId?: (id: string) => void,
  ) {
    this.restorer = new StreamRestorer(reverse);
  }

  transform(text: string): string {
    this.buffer += text;
    let out = '';
    for (;;) {
      const idx = this.findSeparator(this.buffer);
      if (idx === null) break;
      const event = this.buffer.slice(0, idx.end);
      this.buffer = this.buffer.slice(idx.end);
      out += this.processEvent(event);
    }
    return out;
  }

  flush(): string {
    let out = '';
    if (this.buffer.length > 0) {
      out += this.processEvent(this.buffer);
      this.buffer = '';
    }
    // C4: text held back for reassembly must never be dropped. If it never
    // resolved into a token it goes out verbatim, on a frame of its own.
    if (this.restorer.pending) {
      out += this.adapter.finalAppendFrame(this.restorer.flush(), this.ctx);
    }
    return out;
  }

  private findSeparator(s: string): { end: number } | null {
    const lf = s.indexOf('\n\n');
    const crlf = s.indexOf('\r\n\r\n');
    if (lf === -1 && crlf === -1) return null;
    if (crlf !== -1 && (lf === -1 || crlf < lf)) return { end: crlf + 4 };
    return { end: lf + 2 };
  }

  private processEvent(event: string): string {
    const eol = event.includes('\r\n') ? '\r\n' : '\n';
    return event
      .split(eol)
      .map((line) => this.processLine(line))
      .join(eol);
  }

  private processLine(line: string): string {
    if (!line.startsWith('data:')) return line;
    const payload = line.slice(5).trimStart();
    if (payload.length === 0 || payload === '[DONE]') return line;

    let frame: unknown;
    try {
      frame = JSON.parse(payload);
    } catch {
      // Not JSON, or a multi-line data field. Pass it through untouched rather
      // than risk mangling it.
      return line;
    }

    const revealed = this.adapter.revealedConversationId(frame);
    if (revealed) this.onConversationId?.(revealed);

    const targets = this.adapter.responseTargets(frame, this.ctx);
    if (targets.length === 0) return line;

    let changed = false;
    for (const t of targets) {
      const before = t.get();
      const after =
        t.mode === 'append' ? this.restorer.push(before) : restoreWhole(before, this.reverse);
      if (after !== before) {
        t.set(after);
        changed = true;
      }
    }
    return changed ? `data: ${JSON.stringify(frame)}` : line;
  }
}

/** Wraps a response body so the host application receives real values. */
export function restoreStream(
  body: ReadableStream<Uint8Array>,
  adapter: SiteAdapter,
  reverse: Record<string, string>,
  onConversationId?: (id: string) => void,
): ReadableStream<Uint8Array> {
  const sse = new SseRestorer(adapter, reverse, onConversationId);
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        const out = sse.transform(decoder.decode(chunk, { stream: true }));
        if (out) controller.enqueue(encoder.encode(out));
      },
      flush(controller) {
        const tail = sse.transform(decoder.decode());
        const out = tail + sse.flush();
        if (out) controller.enqueue(encoder.encode(out));
      },
    }),
  );
}
