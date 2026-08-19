# Capturing a host's real shape

Every adapter starts here. `test/chatgpt-real-shape.test.ts` exists because someone did
this once on chatgpt.com; `src/adapters/claude.ts` is still a reconstruction because
nobody has done it on claude.ai.

The capture cannot be automated from inside the project — it needs a logged-in browser
session. This is the procedure, and it is the same for every host.

## 0. Use synthetic values. Always.

The capture becomes a committed test fixture, so whatever you type ends up in the
repository and on the remote. **Never use a real Aadhaar, PAN, card, phone number or
name**, including your own.

These are Verhoeff-valid and invented — use one:

| Value | Verhoeff |
|---|---|
| `2345 6789 0124` | valid |
| `3456 7890 1238` | valid |
| `4567 8901 2341` | valid |
| `5678 9012 3458` | valid |

Pair it with an obviously fictional name and email, e.g. `Ramesh Kumar` and
`r.kumar@example.invalid`. `.invalid` is reserved by RFC 2606 and can never resolve.

A good capture prompt:

```
Draft a covering note for Ramesh Kumar, Aadhaar 2345 6789 0124, email
r.kumar@example.invalid.
```

## 1. Capture the site's own shape, with Cypher off

Turn the extension off first, at `chrome://extensions`. With it on you would capture
Cypher's rewritten body, not the site's — the tokens, not the fields. We need the shape
the site sends when nothing is intercepting it.

## 2. What to collect

Open devtools → **Network**, filter to `Fetch/XHR`, send the prompt, then find the request
that carries the prompt text. Collect four things:

1. **The request URL and method.** The full path matters — `claimsRequest` is a path
   regex, and a query string can differ between the streaming and non-streaming variants.
2. **The request body**, verbatim. Right-click the request → *Copy* → *Copy as fetch* is
   the most reliable way to get it intact; the Payload tab pretty-prints and can hide
   whether a field is a string or an array.
3. **The `content-type` of the response.** This decides which restoration path runs:
   `text/event-stream` streams, anything else is buffered whole
   (`src/interceptor/main-world.ts:130-149`).
4. **The response frames.** For an SSE response, the **EventStream** tab lists them
   cleanly. Copy the first three or four frames and the last one — the first show how text
   arrives, the last shows how the stream terminates. If there is no EventStream tab, copy
   the raw Response instead and say so, because that itself is the finding.

Note anything that looks like a conversation or thread id, and **where** it lives. That
one detail broke the interface once already: ChatGPT carries it in the body, Claude in the
URL path, and a body-only lookup would have handed every turn a fresh vault and silently
broken token consistency across a thread.

## 3. The three questions the capture has to answer

This is the viability gate. It is the entry condition for building an adapter, not a
formality:

1. **Is the transport `fetch`?** If the prompt leaves over a WebSocket, we cannot protect
   the host today — `WebSocket` and `EventSource` are patched to *observe only*
   (`src/interceptor/main-world.ts:239-255`), and they raise a tripwire rather than
   restoring anything. Microsoft Copilot is in this category (`wss://…/c/api/chat`) and
   stays warn-only for that reason.
2. **Is the request body `JSON.parse`-able?** If it is form-encoded or protobuf-ish, the
   interceptor bails today with `request body is not JSON`
   (`src/interceptor/main-world.ts:180-186`) and the host needs a per-adapter body codec
   before an adapter can exist. Gemini is in this category.
3. **Can the prompt be found structurally?** By field name, or by matching the text you
   typed — *not* by a hard-coded position like `[0][2][0][1]`.

**If (3) fails, the answer is to stop, not to ship.** A positional adapter breaks whenever
the vendor reshuffles an array, and its failure mode is
`src/interceptor/main-world.ts:188-196`: forward the prompt in the clear and raise a
warning. A warning that fires every few weeks teaches people to ignore warnings, and sends
real data while doing it. Warn-only is honest; a fragile adapter is not.

## 4. Optional: a console helper for the frames

The Network tab is authoritative — use it for the request. This snippet only makes the
response frames easier to copy, and it can miss requests if the page captured `fetch`
before you ran it. Paste it into the console **before** sending, with Cypher still off:

```js
(() => {
  const native = window.fetch;
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    let body = init?.body ?? null;
    // A Request object carries its own body, and reading it needs a clone.
    if (body == null && input instanceof Request) {
      try { body = await input.clone().text(); } catch { body = null; }
    }
    if (body) console.log('%c→ ' + url, 'color:#3fd5ee', '\n' + body);
    const res = await native(input, init);
    const type = res.headers.get('content-type') ?? '';
    if (!body || !res.body) return res;
    console.log('%c← ' + type, 'color:#8fd694');
    const [a, b] = res.body.tee();
    (async () => {
      const r = a.getReader(), d = new TextDecoder();
      for (let n = 0; n < 6; ) {
        const { value, done } = await r.read();
        if (done) break;
        console.log('%cframe ' + ++n, 'color:#888', JSON.stringify(d.decode(value)));
      }
      r.cancel();
    })();
    // The stream handed back is already decoded, so the original encoding and length
    // headers would both be lies. `main-world.ts` drops content-length for the same
    // reason after restoration changes the body's length.
    const headers = new Headers(res.headers);
    headers.delete('content-encoding');
    headers.delete('content-length');
    return new Response(b, { status: res.status, statusText: res.statusText, headers });
  };
  console.log('capture hook installed — send your prompt now');
})();
```

It logs the first six chunks and stops, and `tee()` means the page still receives the
stream untouched. This snippet was run against a fake fetch before being written down —
its first draft skipped a `Request`-object body and copied `content-encoding` onto an
already-decoded stream, either of which would have wasted a capture session.

Nothing here is part of the extension: it is a throwaway you paste into a page, and it
must never be copied into `src/`.

## 5. What to hand back

The URL and method, the request body, the response `content-type`, the frames, and where
the conversation id lives. That is enough to write the adapter and to freeze the capture
as a test whose provenance comment can say what was observed and when — which is the
difference between a verified adapter and a reconstruction.

## Per-host notes

| Host | Expected | Watch for |
|---|---|---|
| `claude.ai` | `POST /api/organizations/…/chat_conversations/:id/completion`, SSE | Which stream shape is live — `completion` deltas or `content_block_delta`. `src/adapters/claude.ts` handles both, and the guess about which one ships has never been checked. Also whether frames carry an `event:` line, which the synthetic flush frame has to reproduce. |
| `gemini.google.com` | `StreamGenerate` / `batchexecute`, form-encoded | Whether the prompt sits inside a stringified array in `f.req`, and whether it can be located by searching for the text rather than by index. This is the gate question. |
| `github.com/copilot` | `fetch` + JSON + SSE | Expected to fit the interface unchanged; confirm the prompt field and whether a thread id is in the body or the path. |
| `grok.com`, `www.perplexity.ai` | unknown | Check the transport first. Perplexity has historically used a socket, which would end the phase at question 1. |
