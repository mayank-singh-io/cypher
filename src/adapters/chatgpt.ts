import type { FrameContext, SiteAdapter, TextTarget } from './types.js';
import { pathnameOf } from './url.js';

const HOSTS = new Set(['chatgpt.com', 'chat.openai.com', 'www.chatgpt.com']);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Content lives at /message/content/parts/N in every shape ChatGPT has shipped. */
const isContentPath = (p: string): boolean => p.includes('/content/parts');

function wholeTarget(arr: unknown[], i: number): TextTarget {
  return {
    mode: 'whole',
    get: () => String(arr[i]),
    set: (v) => {
      arr[i] = v;
    },
  };
}

function appendTarget(obj: Record<string, unknown>, key: string): TextTarget {
  return {
    mode: 'append',
    get: () => String(obj[key]),
    set: (v) => {
      obj[key] = v;
    },
  };
}

/** parts[] on a full message object: cumulative text, restored statelessly. */
function collectMessageParts(node: unknown, out: TextTarget[]): void {
  if (!isRecord(node)) return;
  const content = isRecord(node.content) ? node.content : undefined;
  const parts = content && Array.isArray(content.parts) ? content.parts : undefined;
  if (!parts) return;
  parts.forEach((p, i) => {
    if (typeof p === 'string') out.push(wholeTarget(parts, i));
  });
}

function walkResponse(node: unknown, out: TextTarget[], ctx: FrameContext): void {
  if (Array.isArray(node)) {
    for (const n of node) walkResponse(n, out, ctx);
    return;
  }
  if (!isRecord(node)) return;

  collectMessageParts(node.message, out);
  collectMessageParts(node, out);

  if (typeof node.p === 'string') {
    ctx.lastPathWasContent = isContentPath(node.p);
    if (ctx.lastPathWasContent) ctx.lastContentPath = node.p;
  }

  if (typeof node.v === 'string') {
    // A bare {"v": "..."} inherits the path established by an earlier frame.
    const isContent =
      typeof node.p === 'string' ? isContentPath(node.p) : ctx.lastPathWasContent === true;
    if (isContent) out.push(appendTarget(node, 'v'));
    return;
  }
  if (node.v !== undefined) walkResponse(node.v, out, ctx);
}

export const chatgptAdapter: SiteAdapter = {
  id: 'chatgpt',

  matchesHost: (host) => HOSTS.has(host),

  claimsRequest: (url, method) => {
    if (method.toUpperCase() !== 'POST') return false;
    const pathname = pathnameOf(url);
    return pathname !== null && /\/backend-api\/(?:f\/)?conversation$/.test(pathname);
  },

  promptTargets(body) {
    const out: TextTarget[] = [];
    if (!isRecord(body) || !Array.isArray(body.messages)) return out;
    for (const msg of body.messages) {
      if (!isRecord(msg)) continue;
      const role = isRecord(msg.author) ? msg.author.role : undefined;
      // Only user-authored text. System and tool messages are not ours to touch.
      if (role !== undefined && role !== 'user') continue;
      collectMessageParts(msg, out);
    }
    return out;
  },

  conversationId(body) {
    if (!isRecord(body)) return null;
    const id = body.conversation_id;
    return typeof id === 'string' && id.length > 0 ? id : null;
  },

  responseTargets(frame, ctx) {
    const out: TextTarget[] = [];
    walkResponse(frame, out, ctx);
    return out;
  },

  revealedConversationId(frame) {
    if (!isRecord(frame)) return null;
    const direct = frame.conversation_id;
    if (typeof direct === 'string' && direct.length > 0) return direct;
    if (isRecord(frame.v)) {
      const nested = frame.v.conversation_id;
      if (typeof nested === 'string' && nested.length > 0) return nested;
    }
    return null;
  },

  finalAppendFrame(text, ctx) {
    const payload = ctx.lastContentPath
      ? { p: ctx.lastContentPath, o: 'append', v: text }
      : { v: text };
    return `data: ${JSON.stringify(payload)}\n\n`;
  },
};
