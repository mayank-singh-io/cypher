import type { FrameContext, SiteAdapter, TextTarget } from './types.js';
import { pathnameOf } from './url.js';

/**
 * Claude adapter.
 *
 * Written second, and therefore the first real test of whether the SiteAdapter
 * interface was an abstraction or just a description of ChatGPT. Three of the four
 * hooks transferred without change. One did not, and the interface had to widen:
 * ChatGPT carries the conversation id in the request BODY, Claude carries it in the
 * URL PATH, so `conversationId` now receives the url as well. That is recorded here
 * rather than worked around, because it is the kind of assumption a second adapter
 * exists to find.
 */
export const CLAUDE_HOSTS = ['claude.ai', 'www.claude.ai'];

const HOSTS = new Set<string>(CLAUDE_HOSTS);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function objectTarget(
  obj: Record<string, unknown>,
  key: string,
  mode: TextTarget['mode'],
): TextTarget {
  return {
    mode,
    get: () => String(obj[key]),
    set: (v) => {
      obj[key] = v;
    },
  };
}

/**
 * Claude streams deltas rather than cumulative text, in two shapes across versions:
 *
 *   {"type":"completion","completion":" text"}
 *   {"type":"content_block_delta","delta":{"type":"text_delta","text":" text"}}
 *
 * Both are append semantics, so both need the cross-frame holdback -- a token split
 * as "[PER" / "SON_1]" arrives exactly the same way here as it does on ChatGPT.
 */
function walkResponse(node: unknown, out: TextTarget[]): void {
  if (Array.isArray(node)) {
    for (const n of node) walkResponse(n, out);
    return;
  }
  if (!isRecord(node)) return;

  if (typeof node.completion === 'string') {
    out.push(objectTarget(node, 'completion', 'append'));
  }
  if (isRecord(node.delta) && typeof node.delta.text === 'string') {
    out.push(objectTarget(node.delta, 'text', 'append'));
  }
  // A full content block, sent whole rather than as a delta.
  if (isRecord(node.content_block) && typeof node.content_block.text === 'string') {
    out.push(objectTarget(node.content_block, 'text', 'whole'));
  }
  if (Array.isArray(node.content)) {
    for (const block of node.content) {
      if (isRecord(block) && typeof block.text === 'string') {
        out.push(objectTarget(block, 'text', 'whole'));
      }
    }
  }
}

const CONVERSATION_IN_PATH = /\/chat_conversations\/([0-9a-f-]{8,})/i;

export const claudeAdapter: SiteAdapter = {
  id: 'claude',

  matchesHost: (host) => HOSTS.has(host),

  claimsRequest: (url, method) => {
    if (method.toUpperCase() !== 'POST') return false;
    const pathname = pathnameOf(url);
    return pathname !== null && /\/chat_conversations\/[^/]+\/(?:retry_)?completion$/.test(pathname);
  },

  promptTargets(body) {
    const out: TextTarget[] = [];
    if (!isRecord(body)) return out;

    // The classic shape: one prompt string.
    if (typeof body.prompt === 'string') {
      out.push(objectTarget(body, 'prompt', 'whole'));
    }

    // The newer shape: a messages array of content blocks.
    if (Array.isArray(body.messages)) {
      for (const msg of body.messages) {
        if (!isRecord(msg)) continue;
        if (msg.role !== undefined && msg.role !== 'user') continue;
        if (typeof msg.content === 'string') {
          out.push(objectTarget(msg, 'content', 'whole'));
          continue;
        }
        if (Array.isArray(msg.content)) {
          for (const block of msg.content) {
            if (isRecord(block) && typeof block.text === 'string') {
              out.push(objectTarget(block, 'text', 'whole'));
            }
          }
        }
      }
    }

    return out;
  },

  // The hook that broke the original interface. Claude never puts the conversation
  // id in the body, so a body-only signature could not answer this at all -- it
  // would have silently returned null and given every turn a fresh vault, quietly
  // breaking C6 across a thread.
  conversationId(_body, url) {
    const match = url ? CONVERSATION_IN_PATH.exec(url) : null;
    return match?.[1] ?? null;
  },

  responseTargets(frame, _ctx: FrameContext) {
    const out: TextTarget[] = [];
    walkResponse(frame, out);
    return out;
  },

  revealedConversationId() {
    // Already known from the URL before the request was sent.
    return null;
  },

  finalAppendFrame(text) {
    // Claude frames carry an event line as well as a data line, so a synthetic
    // frame has to carry both or the client ignores it.
    const payload = { type: 'completion', completion: text };
    return `event: completion\ndata: ${JSON.stringify(payload)}\n\n`;
  },
};
