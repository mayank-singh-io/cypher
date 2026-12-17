# Adding a site adapter

A site adapter holds everything Cypher knows about one AI site: which requests carry a
prompt, where the prompt text sits in the body, where the conversation id lives, and where
the model's reply puts text. The two that exist, `src/adapters/chatgpt.ts` and
`src/adapters/claude.ts`, are the worked examples for this guide.

Nothing outside `src/adapters` is allowed to know a URL path or a JSON shape. If you find
yourself editing the interceptor to suit one site, the adapter interface is what needs to
change, and that is worth an issue first.

## 0. Capture first, with synthetic values only

An adapter is written from a capture of what the site really sends, not from memory.
[`capturing-a-host.md`](capturing-a-host.md) is the procedure, and it ends in a viability
gate with three questions:

1. Is the transport `fetch`? WebSockets and `EventSource` are observed, not rewritten.
2. Is the request body `JSON.parse`-able?
3. Can the prompt be found by field name or by matching the text you typed, rather than by a
   hard-coded array position?

If any answer is no, **stop**. A positional adapter breaks whenever the vendor reshuffles an
array, and when it breaks the interceptor forwards the prompt in the clear and raises a
warning. A site that stays warn-only is honest; a fragile adapter is not.

**Capture with synthetic values only. Never a real Aadhaar, PAN, card, phone number or name,
including your own.** The capture becomes a committed test fixture, so whatever you type ends
up in the repository. Use a Verhoeff-valid invented number (the table in
`capturing-a-host.md`), `Ramesh Kumar`, and `r.kumar@example.invalid`. Turn Cypher off while
capturing, or you record its rewritten body instead of the site's own.

## 1. What an adapter implements

`SiteAdapter` in `src/adapters/types.ts` has eight members. Here is what each does and how the
two existing adapters answer it:

| Member | Question it answers | ChatGPT | Claude |
|---|---|---|---|
| `id`, `matchesHost(host)` | Is this page one of ours? | Host set `CHATGPT_HOSTS` | Host set `CLAUDE_HOSTS` |
| `claimsRequest(url, method)` | Does this request carry a prompt? | `POST` to `/backend-api/conversation` or `/backend-api/f/conversation` | `POST` to `/chat_conversations/:id/completion` or `retry_completion` |
| `promptTargets(body)` | Which strings in the body did the user write? | `messages[].content.parts[]`, user role only | `prompt`, and `messages[].content` or its text blocks, user role only |
| `conversationId(body, url?)` | Which conversation is this turn in? | `body.conversation_id` | The URL path. Never in the body. |
| `responseTargets(frame, ctx)` | Which strings in a response frame may contain tokens? | `message.content.parts[]`, and `v` values on content paths | `completion`, `delta.text`, `content_block.text`, `content[].text` |
| `revealedConversationId(frame)` | Does this frame tell us the server's id for a new conversation? | Reads `conversation_id` | `null`: the URL already had it |
| `finalAppendFrame(text, ctx)` | How do we flush text held back for token reassembly? | A JSON-patch `append` frame on the last content path | An `event: completion` plus `data:` frame |

Three things come up every time.

**Only touch what the user wrote.** Both adapters skip any message whose role is not `user`.
System and tool messages are not ours to rewrite.

**Pick `append` or `whole` for every target, and get it right.** A `TextTarget` has a mode:

- `append`: the value is a delta added to earlier ones, so a token can arrive split across
  frames (`[PER` then `SON_1]`) and restoration must buffer.
- `whole`: the value is the full text so far, so restoration is stateless, and buffering would
  duplicate text.

ChatGPT sends both (cumulative `parts` and `v` deltas); Claude's `completion` and `text_delta`
are appends and its full content blocks are whole. Getting this wrong corrupts the user's
answer, not just the protection.

**Find the conversation id where the site actually puts it.** `conversationId` takes the URL
as well as the body because Claude carries it in the path and ChatGPT in the body. A lookup
that quietly returns `null` gives every turn a fresh vault and breaks token consistency across
a thread, with no error anywhere.

Write defensively. Both adapters check `isRecord` and `Array.isArray` before reading anything.
Return an empty list for a shape you do not recognise rather than throwing: for a request, the interceptor reports "no prompt field
found" as a shape fault, which raises the warning.
Use `pathnameOf` from `src/adapters/url.ts` rather than `new URL(url, location.href)`: the
latter throws outside a browser, which made `claimsRequest` answer "no" in every test.

## 2. Write the adapter

Create `src/adapters/<site>.ts`. Export the host list as a constant, as the existing adapters
do, so a test can check it against the manifest:

```ts
export const EXAMPLE_HOSTS = ['chat.example.com'];
const HOSTS = new Set<string>(EXAMPLE_HOSTS);

export const exampleAdapter: SiteAdapter = {
  id: 'example',
  matchesHost: (host) => HOSTS.has(host),
  // ...the six other members
};
```

Then register it in `src/adapters/registry.ts`: add it to `ADAPTERS` and spread its hosts into
`ADAPTER_HOSTS`.

## 3. Declare the host, in every place that names hosts

Chrome match patterns are exact, so `claude.ai` and `www.claude.ai` are two entries. A host
the adapter claims but the manifest does not inject on gets no protection and no warning, since
the warning is itself a content script. Three places must agree, and the build fails if they
do not:

1. `public/manifest.json`: add the host to `host_permissions` **and** to the `matches` of all
   four covered content-script entries (`content.js`, `preview.js`, `stats.js`,
   `main-world.js`). If the host was listed under the `warn-only.js` entry, remove it from
   there: one content script may not span covered and uncovered hosts.
2. `scripts/egress-rules.mjs`: add the match to `COVERED_MATCHES` (and remove it from
   `WARN_ONLY_MATCHES` if it was there). This is deliberately a second, hand-kept copy of the
   manifest, so editing only one fails the build.
3. The adapter's own `*_HOSTS` list, which `test/host-coverage.test.ts` checks against both.

A new `host_permissions` entry means existing users are asked to accept a changed permission
set when the extension updates. That is intended, and worth saying in the pull request.

## 4. Test it

Match the evidence you have, and say which it is.

- **A real-shape test** (`test/chatgpt-real-shape.test.ts` is the model). Freeze the captured
  request body and a few response frames, and put the provenance in a comment: the host, the
  date, and how it was observed. This is what makes a site redeploy fail CI instead of failing
  silently in front of a user. Compute any Aadhaar-shaped value with `verhoeffCheckDigit`
  rather than embedding a literal.
- **Adapter unit tests** (`test/claude.test.ts` is the model): `claimsRequest` on the real
  URL and on near-misses (wrong method, different path), `promptTargets` skipping non-user
  roles, `conversationId` from wherever it lives, and a stream restored through
  `restoreStream`.
- **A byte-boundary sweep.** `test/claude.test.ts` and `test/stream.test.ts` split every
  response at every chunk boundary and assert the restored text is identical. A token split
  anywhere must still be restored, and this is the test that finds the cases you did not
  think of.
- `test/host-coverage.test.ts` and the manifest tests already run over every adapter and
  fail if the three host lists disagree.

Then run `npm run verify`. It includes `ci:no-egress`, which scans the built bundle.

## 5. Verify on the real site, then say so

Unit tests prove the adapter agrees with your capture, not that the capture still matches the
site. Before calling an adapter done:

1. Build, load `dist/` unpacked, and turn Cypher **on**.
2. Send the synthetic prompt from the capture.
3. In devtools → Network, open the request and check the body carries tokens such as
   `[PERSON_1]` and `[AADHAAR_1]`, not the values. Check the page shows the values restored in
   the reply.
4. Reload and send a second turn in the same conversation, to check the token numbering stays
   consistent across the thread.

Record what you observed and when, in the real-shape test's comment and in the README's "Works on" line and in `docs/design.md`. Until
someone has done this, the adapter is a **reconstruction** and should be described as one.
Today that describes Claude, and the README says so on its "Works on" line and `docs/design.md` under "Known gaps".

## What happens when an adapter is wrong

If a claimed request arrives in a shape the adapter does not recognise, the interceptor
forwards it unmodified and raises a warning: the site has probably changed its request shape.
That is the fail-loud behaviour the product depends on, and the reason for keeping adapters
structural, because a warning that fires every few weeks teaches people to ignore warnings.

If you cannot meet the gate in section 0, the site should stay on the warn-only list, which
tells the user Cypher is not watching there.
