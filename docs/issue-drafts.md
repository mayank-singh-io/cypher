# Issue drafts

Drafts only. Nothing here has been filed. Each one is written to be pasted into the matching
issue template (`.github/ISSUE_TEMPLATE`), and each repeats the one rule that applies to all
of them:

> **Synthetic values only.** No real Aadhaar, PAN, card, phone number, name or email in a
> capture, a fixture or an issue, including your own. See `CONTRIBUTING.md`.

Labels in brackets are suggestions.

---

## Site captures

Cypher covers ChatGPT and Claude. DeepSeek, Perplexity and Grok are on the warn-only list
today, which tells the user Cypher is not watching there. The first job for each is the
viability gate in `docs/capturing-a-host.md`, and **a "no" at the gate is a valid, useful
result**: it moves the host from "unknown" to "cannot be covered, and here is why".

### 1. Capture the request shape on DeepSeek (chat.deepseek.com)  `[adapter]` `[capture]`

**Template:** New site adapter.

**Context.** `chat.deepseek.com` is on the warn-only list. Nothing in the repository records
how its web app sends a prompt, so the transport, body format and stream shape are all
unknown.

**To do.** Follow `docs/capturing-a-host.md` with Cypher turned off, using the synthetic
prompt from that doc, and report:

- request URL and method;
- the request body, as *Copy as fetch*;
- the response `content-type`, and the first three or four stream frames plus the last;
- where the conversation id lives (body, path, or a response frame).

**Answer the gate.** (1) Is the transport `fetch`? (2) Is the body JSON? (3) Can the prompt
be found by field name?

**Done when.** The three answers are recorded in this issue. If all are yes, a follow-up
issue builds the adapter from `docs/adding-an-adapter.md`. If any is no, the issue closes
with the reason, and the host stays warn-only.

---

### 2. Capture the request shape on Perplexity (www.perplexity.ai)  `[adapter]` `[capture]`

**Template:** New site adapter.

**Context.** `www.perplexity.ai` is on the warn-only list. `docs/capturing-a-host.md` notes
that Perplexity has historically used a socket, which would end the process at gate question
1. That is a note, not a finding, and the site may have changed.

**To do.** As above. Check the transport first: in the Network tab, filter to `WS` as well as
`Fetch/XHR`, and say which one carries the prompt text.

**Done when.** The gate is answered with evidence. A WebSocket result is a complete and
useful outcome: record the endpoint and what travels over it, and close the issue.

---

### 3. Capture the request shape on Grok (grok.com)  `[adapter]` `[capture]`

**Template:** New site adapter.

**Context.** `grok.com` is on the warn-only list and its transport is unrecorded.

**To do.** As for DeepSeek. Pay particular attention to whether a request body carries the
prompt as a plain string field, and whether a single prompt makes more than one request (a
pre-flight and a completion), since only the one carrying the prompt should be claimed.

**Done when.** As for DeepSeek.

---

## Verify what is already built

### 4. Verify the Claude adapter on real claude.ai traffic  `[adapter]` `[verification]`

**Template:** New site adapter.

**Context.** `src/adapters/claude.ts` is a reconstruction. It was written from knowledge of
the API and is heavily tested, but it has never been run against real traffic. The README
says so, `docs/design.md` lists it under "Known gaps", and `docs/capturing-a-host.md` calls it a reconstruction.
ChatGPT was verified by hand on 2026-08-19, and Claude has had no equivalent check.

**To do.**

1. Capture a real prompt on claude.ai with Cypher **off** and the synthetic prompt from
   `docs/capturing-a-host.md`. Compare against what the adapter assumes:
   - the URL matches `/chat_conversations/:id/completion` (or `retry_completion`);
   - the prompt sits in `prompt`, or in `messages[].content`;
   - which stream shape is live, `completion` or `content_block_delta`. The adapter handles
     both, and which one ships has never been checked;
   - whether frames carry an `event:` line, which the synthetic flush frame reproduces.
2. Turn Cypher **on** and send the same prompt. In the Network tab, check the request body
   carries tokens, not the values, and that the reply is restored on screen.
3. Send a second turn in the same conversation and check the token numbering stays
   consistent.

**Done when.** Either `test/claude-real-shape.test.ts` freezes the observed shape, in the
style of `test/chatgpt-real-shape.test.ts` with a provenance comment giving the date, or
the differences are recorded and the adapter is corrected. The README and `docs/design.md` then stop calling the
adapter a reconstruction, and says when it was checked.

---

## Advanced design issues

These two fail the viability gate today, and nothing here is a small task. Each is a design
question first. Neither should start as a pull request.

### 5. Design: protecting Gemini (gemini.google.com)  `[design]`

**Context.** Gemini is expected to fail gate question 2. Per `docs/capturing-a-host.md` it is
believed to use a `batchexecute` / `StreamGenerate` request, form-encoded, with the prompt
inside a stringified array in `f.req`. The interceptor currently bails on a body that is not
JSON (`request body is not JSON`), so it needs a per-adapter body codec before an adapter can
exist.

**The hard part is gate question 3, not the codec.** A prompt reached by array position
(`[0][2][0][1]`) is exactly the kind of adapter the project refuses to ship: it breaks when
the layout shifts, and when it breaks the prompt goes out in the clear with a warning that
will fire every few weeks.

**Questions to answer first.**

- Can the prompt be located structurally, by searching the decoded structure for the text the
  user typed, rather than by index? What happens when the prompt text appears twice?
- What does the `SiteAdapter` interface need: a codec hook on `promptTargets`, or a separate
  decode step in the interceptor?
- What does restoration look like on a response that is itself a nested, length-prefixed
  frame format?
- What is the failure mode if the structural search finds nothing: does the host stay
  warn-only?

**Done when.** A written design (in the style of `docs/declared-hosts.md`) that answers the
above, a decision whether to build it, and a capture to base it on.

---

### 6. Design: Microsoft Copilot (copilot.microsoft.com)  `[design]`

**Context.** `docs/capturing-a-host.md` records that Copilot sends prompts over a WebSocket
(`wss://…/c/api/chat`) and fails gate question 1. `WebSocket` and `EventSource` are patched to
*observe only* today: they raise a tripwire and restore nothing. Copilot stays warn-only for
that reason. (The same doc lists `github.com/copilot` separately, as expected to fit the
interface unchanged. That is a different host and a capture task rather than a design one.)

**Questions to answer first.**

- Can outgoing WebSocket messages be rewritten safely, given a socket is a long-lived channel
  with no request/response pairing?
- How would restoration work on server-pushed frames, and how does the vault know which
  conversation a frame belongs to?
- Is the message framing JSON, and can the prompt be found by field name?
- What would `SiteAdapter` need to express a socket rather than a request?
- Does an interceptor that rewrites sockets widen what `ci:no-egress` has to check?

**Done when.** A written design and a decision. "Not worth building, and here is why" is an
acceptable outcome, and the host stays warn-only.

---

## New patterns for india-pii

All four go in `packages/detect`. Use the **New identifier pattern** template and the steps in
`CONTRIBUTING.md`. For each one, the issue should settle three things before code:

- **the evidence class**, which decides how it is reported. None of these four is expected to
  have a published checksum, so each would be *format only*, like PAN and IFSC, and needs a
  context cue to avoid being surfaced on every match;
- **the look-alikes**, which are the real cost of the pattern;
- **a corpus**: labelled examples and trap documents, so the false-positive rate is measured
  rather than guessed.

Specifications below are starting points to be **confirmed against the issuing authority**
in the issue, not settled facts.

### 7. Voter ID (EPIC)  `[pattern]`

**Starting format.** Three letters followed by seven digits.

**Look-alikes to check.** Part and drawing codes, vehicle-style references, and any
three-letter-prefix serial number. A bare match is probably weak evidence, so expect a cue
requirement (words like *voter*, *EPIC*, *electoral*).

**Open question.** Whether there is any published structure beyond the shape.

### 8. Passport number  `[pattern]`

**Starting format.** One letter followed by seven digits.

**Look-alikes to check.** This is a very short, common shape: many reference and part
numbers look the same. Expect it to need a cue (*passport*, *travel document*) to be worth
surfacing at all, and measure how often it fires on the existing clean corpus documents
before choosing a severity.

**Open question.** Whether to ship it demoted by default, so it is substituted but never
surfaced without a cue.

### 9. UPI ID (VPA)  `[pattern]`

**Starting format.** A handle, an `@`, and a payment-provider suffix, for example
`name@provider`.

**Look-alikes to check.** This overlaps the existing email rule, since a UPI ID has no dot
after the `@` and an email usually does. Settle which rule wins, and how
`resolveOverlaps` ranks them. Also check usernames and `@`-mentions in ordinary text.

**Open question.** How to keep a provider-suffix list current, and what to do for a suffix
that is not on it.

### 10. Vehicle registration number  `[pattern]`

**Starting format.** State code, district number, series letters and a four-digit number,
for example `XX00XX0000`, plus the newer Bharat series format.

**Look-alikes to check.** Part and model codes, drawing sheet numbers, and anything
alphanumeric of similar length. This is the same class of problem as PAN, where the shape
alone is weak. A valid-state-code check would add real evidence, and the issue should decide
whether to carry that list.

**Open question.** Whether a state-code list is worth its maintenance cost, and where its
authority comes from.
