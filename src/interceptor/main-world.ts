import { adapterForHost } from '../adapters/registry.js';
import type { SiteAdapter } from '../adapters/types.js';
import { restoreWhole } from '../engine/twin/restore.js';
import { trace, traceFault } from '../trace.js';
import { BRIDGE, type Envelope, type Signal, type ToIsolated, type ToMain } from './protocol.js';
import { restoreStream } from './stream.js';

/**
 * Runs in the page's own world at document_start, so it owns window.fetch
 * before the application captures a reference to it.
 *
 * Interception happens at the transport, not the DOM. That is what makes
 * restoration tractable: the application is handed real values, so React
 * renders real values, the Copy button copies real values, and a token split
 * across stream frames is our problem rather than the DOM's. And because a
 * patched fetch is simply an async function, it can await -- which is where the
 * pre-send preview (M2) will live, with no synthetic-event replay.
 */
(() => {
  const found = adapterForHost(location.host);
  if (!found) return;
  // Bind once so the closures below see a non-nullable adapter.
  const adapter: SiteAdapter = found;

  trace('fetch hook installing', { adapter: adapter.id, host: location.host });
  const nativeFetch = window.fetch.bind(window);
  const nativeWebSocket = window.WebSocket;
  const nativeEventSource = window.EventSource;
  let seq = 0;
  const pending = new Map<number, (m: ToMain) => void>();

  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.source !== window) return;
    const env = ev.data as Envelope<ToMain> | undefined;
    if (!env || env.__cypher !== BRIDGE || env.dir !== 'to-main') return;

    // The engine cannot know the request id when it reports that a person is now
    // in the loop, so an interim notice is broadcast to whatever is in flight.
    if (env.msg.kind === 'awaiting-user') {
      for (const [id, settle] of [...pending]) settle({ kind: 'awaiting-user', id });
      return;
    }

    const settle = pending.get(env.msg.id);
    if (!settle) return;
    pending.delete(env.msg.id);
    settle(env.msg);
  });

  function send(msg: ToIsolated): void {
    const env: Envelope<ToIsolated> = { __cypher: BRIDGE, dir: 'to-isolated', msg };
    window.postMessage(env, location.origin);
  }

  /** How long a stalled engine gets, and how long a thinking human gets. */
  const ENGINE_TIMEOUT_MS = 4000;
  const HUMAN_TIMEOUT_MS = 5 * 60_000;

  function ask(msg: ToIsolated, timeoutMs = ENGINE_TIMEOUT_MS): Promise<ToMain> {
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout>;

      const arm = (ms: number, reason: string) => {
        timer = setTimeout(() => {
          if (pending.delete(msg.id)) resolve({ kind: 'unavailable', id: msg.id, reason });
        }, ms);
      };

      const settle = (m: ToMain) => {
        // An interim reply means the engine is alive and a person is deciding.
        // Re-arm on a human timescale instead of resolving, and keep listening.
        if (m.kind === 'awaiting-user') {
          clearTimeout(timer);
          arm(HUMAN_TIMEOUT_MS, 'nobody answered the pre-send preview');
          pending.set(msg.id, settle);
          return;
        }
        clearTimeout(timer);
        resolve(m);
      };

      pending.set(msg.id, settle);
      arm(timeoutMs, 'engine did not answer');
      send(msg);
    });
  }

  const signal = (s: Signal, detail?: string) =>
    send({ kind: 'signal', id: ++seq, signal: s, ...(detail === undefined ? {} : { detail }) });

  // ---- request path ---------------------------------------------------------

  function urlOf(input: RequestInfo | URL): string {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.href;
    return input.url;
  }

  function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
    if (init?.method) return init.method;
    if (input instanceof Request) return input.method;
    return 'GET';
  }

  async function bodyTextOf(input: RequestInfo | URL, init?: RequestInit): Promise<string | null> {
    if (typeof init?.body === 'string') return init.body;
    if (init?.body != null) return null; // FormData / Blob / stream: not ours
    if (input instanceof Request) {
      try {
        return await input.clone().text();
      } catch {
        return null;
      }
    }
    return null;
  }

  async function restoreResponse(
    res: Response,
    reverse: Record<string, string>,
  ): Promise<Response> {
    if (!res.body || !res.ok) return res;

    const headers = new Headers(res.headers);
    // Length changes when tokens become real values again.
    headers.delete('content-length');
    const onConversationId = (id: string) =>
      send({ kind: 'adopt', id: ++seq, conversationId: id });

    const type = res.headers.get('content-type') ?? '';

    if (type.includes('text/event-stream')) {
      return new Response(restoreStream(res.body, adapter, reverse, onConversationId), {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    }

    if (type.includes('application/json') || type.includes('text/')) {
      const text = await res.text();
      return new Response(restoreWhole(text, reverse), {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    }

    return res;
  }

  window.fetch = async function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const url = urlOf(input);
    const method = methodOf(input, init);

    // Tier 1 of the self-test: prove the patch is in the request path at all.
    // Any request counts -- the host's own config calls are enough -- so this
    // fires without the user having to submit anything.
    signal('patch-installed', url);

    if (!adapter.claimsRequest(url, method)) {
      return nativeFetch(input as RequestInfo, init);
    }
    signal('claimed-request', url);
    trace('claimed a prompt-bearing request', { url });

    // Every path that gives up on a CLAIMED request is a tier-3 shape failure.
    // Falling through to the native fetch quietly here would send the prompt in
    // the clear and report nothing, which is the exact silent failure the
    // self-test exists to make impossible.
    const raw = await bodyTextOf(input, init);
    if (raw === null) {
      signal('shape-unrecognised', 'request body is not readable text');
      return nativeFetch(input as RequestInfo, init);
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      signal('shape-unrecognised', 'request body is not JSON');
      return nativeFetch(input as RequestInfo, init);
    }

    const targets = adapter.promptTargets(body);
    if (targets.length === 0) {
      signal('shape-unrecognised', 'no prompt field found in the request body');
      traceFault('claimed the request but found no prompt field in it', {
        bodyKeys: Object.keys(body as Record<string, unknown>),
        hint: 'the host has probably changed its request shape; the adapter needs updating',
      });
      return nativeFetch(input as RequestInfo, init);
    }
    trace('prompt extracted', { fields: targets.length });

    const verdict = await ask({
      kind: 'sanitize',
      id: ++seq,
      texts: targets.map((t) => t.get()),
      conversationId: adapter.conversationId(body, url),
    });

    if (verdict.kind !== 'sanitized') {
      // Fail loud, never open. Sending the plaintext because our own engine is
      // unreachable is exactly the silent non-protection the product exists to
      // prevent. Withholding one request on a fault path is not the same thing
      // as a tool that blocks access. M3 attaches the visible banner.
      const reason = verdict.kind === 'unavailable' ? verdict.reason : 'unexpected reply';
      traceFault('withholding the request', { reason });
      throw new Error(`Cypher withheld this request: ${reason}`);
    }

    verdict.texts.forEach((t, i) => targets[i]?.set(t));
    const newBody = JSON.stringify(body);
    signal('sanitised');

    const res =
      input instanceof Request && init?.body == null
        ? await nativeFetch(new Request(input, { body: newBody }))
        : await nativeFetch(input as RequestInfo, { ...init, method, body: newBody });

    trace('sanitised body sent', { bytes: newBody.length });
    return restoreResponse(res, verdict.reverse);
  };

  // ---- tripwires ------------------------------------------------------------

  // Cypher never opens either of these. Patching the constructors is purely so
  // that an app moving prompt traffic off fetch cannot do so unnoticed: it would
  // bypass everything above and every shape check would pass by never running.
  //
  // Observation only, and deliberately not a warning on its own -- plenty of
  // sites open a socket for presence or telemetry, and a banner that fires on
  // those teaches people to ignore it. The self-test decides what it means.
  function observeStreamingCtor<T>(
    name: 'WebSocket' | 'EventSource',
    native: new (...a: never[]) => T,
  ): void {
    try {
      const Patched = function (this: unknown, ...args: unknown[]) {
        signal('socket-opened', `${name}: ${String(args[0] ?? '')}`);
        return new (native as unknown as new (...a: unknown[]) => T)(...args);
      } as unknown as new (...a: never[]) => T;
      Patched.prototype = native.prototype;
      (window as unknown as Record<string, unknown>)[name] = Patched;
    } catch {
      // A page that has frozen the constructor is not worth breaking over.
    }
  }

  observeStreamingCtor('WebSocket', nativeWebSocket);
  observeStreamingCtor('EventSource', nativeEventSource);

  // XHR is detected, not rewritten: responseText is read-only, so restoration
  // is impossible on this path. A claimed XHR therefore means prompts are
  // escaping our coverage and must be reported, never silently handled.
  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  const seen = new WeakMap<XMLHttpRequest, { url: string; method: string }>();

  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    ...args: unknown[]
  ): void {
    seen.set(this, { method: String(args[0] ?? 'GET'), url: String(args[1] ?? '') });
    (nativeOpen as unknown as (...a: unknown[]) => void).apply(this, args);
  } as unknown as typeof XMLHttpRequest.prototype.open;

  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args: unknown[]): void {
    const meta = seen.get(this);
    if (meta && adapter.claimsRequest(meta.url, meta.method)) {
      signal('xhr-claimed', meta.url);
    }
    (nativeSend as unknown as (...a: unknown[]) => void).apply(this, args);
  } as unknown as typeof XMLHttpRequest.prototype.send;
})();
