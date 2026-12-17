# Declared hosts — how a department covers its own AI endpoint

Design only. No code has been written for this, deliberately: the host question had to be
decided before an implementation could be honest about what it does.

The ask was a Government-Mode-style policy extension letting a department declare
additional domains as "OpenAI-compatible shape" or "Anthropic-compatible shape", reusing
the existing adapter templates. Three parts of that framing did not survive contact with
the code:

1. **It cannot be a runtime policy extension.** MV3 does not let stored data grant host
   access, so the mechanism is a build-time input (§1), and keeping it there closes a hole
   rather than merely avoiding one (§2).
2. **There are no existing templates to reuse.** `chatgpt.ts` and `claude.ts` are *web
   app* adapters — private per-vendor envelopes — not API-shape adapters. A department's
   gateway speaks the documented API (§5).
3. **The relative cost was backwards.** Measured against `claude.ts` rather than
   `chatgpt.ts`, both API shapes share their prompt extraction; the new work is host
   parameterisation, not either shape (§5).

---

## 0. The decision

**Declared hosts are a build-time input. The runtime policy gains no host field.**

Chosen over two alternatives, both recorded in §4.

---

## 1. Why MV3 forces this

A department policy today is JSON in `chrome.storage.local` under `cypher.policy`
(`src/engine/policy/store.ts:16`), read through the single audited accessor in
`src/engine/storage-read.ts`. It can add detection rules, terms and allow entries. It
cannot add a host, and no amount of validation would let it:

- **Content scripts are static.** `public/manifest.json` declares five entries and there
  is no dynamic registration anywhere in the repo — no `chrome.scripting`, no
  `registerContentScripts`, no `permissions.request`. A host named only in storage gets no
  content script, so no code runs there at all.
- **`scripting` cannot be added quietly.** `ALLOWED_PERMISSIONS = ['storage']` in
  `scripts/egress-rules.mjs:262`, and anything else fails the build.
- **Host permissions are granted at install, not by the extension.** Stored data cannot
  grant them. Only a manifest edit, or a runtime consent prompt the user clicks, can.

So the choice is not "runtime or build-time". It is "build-time, or build-time plus a
consent-prompt mechanism that still needs the manifest to name the outer bound". The
plainest form is build-time.

## 2. What that buys, and it is more than convenience

The reason to prefer this is not that it is easier. It is that the alternative opens a
hole the test suite cannot see.

`test/prefs-cannot-disable.test.ts` is the invariant that no permitted setting can
disable protection. It earns that claim by pushing every lever to its limit and asserting
values are **still detected** — and it does so by calling `detect()` directly. It never
goes through `adapterForHost`.

A host or shape binding is a lever of a kind none of those tests cover. It does not
suppress findings; it changes whether the engine runs on a page and whether a request is
claimed at all. Concretely: bind `chatgpt.com` to an Anthropic shape and `claimsRequest`
looks for `/chat_conversations/:id/completion` on a host that serves
`/backend-api/conversation`. No request is ever claimed, no prompt is ever inspected, and
**zero findings are suppressed** — so every assertion in that file still passes while
protection is gone. The tier-2 coverage timer would warn, which is the right direction,
but a warning the user can click past is not the invariant the file claims to hold.

Keeping hosts out of runtime data means that lever never exists. That is a stronger
position than creating it and then guarding it, and it is why this is the recommended
option rather than merely the cheap one.

## 3. The C1 gate problem this creates

This is the part that needed a decision, not an implementation.

Today the gate's `COVERED_MATCHES` (`scripts/egress-rules.mjs:133`) is a **second,
independent, hand-maintained copy** of the manifest's covered hosts. The duplication is
the entire mechanism: two sources must agree, so editing one and not the other fails the
build. `ALLOWED_HOSTS` was a third copy; it is now `= COVERED_MATCHES`, because a host
permission with no covered content script and a covered content script with no host
permission are both always wrong.

If a build generates **both** the manifest and the gate's host list from one declaration
file, that check degrades into *the file agrees with itself*. It would pass by
construction and prove nothing — the same defect as banning the literal
`chrome.storage.local.set` while an aliased write sailed through, and the same defect as
the mockup's grid, where every check passed and none of them looked at layout.

So list-agreement has to be replaced, not regenerated. Four assertions survive a
data-driven host list:

**(a) Provenance.** The gate re-derives the expected manifest from the committed
declaration and byte-compares `dist/manifest.json`. This catches a hand-edited artifact
and a build that diverged from its input. It does not pretend to catch a wrong entry in
the input, and must not be described as if it did.

**(b) Artifact agreement instead of list agreement.** For every covered host in the
manifest, assert the host string is present in the built bundle — i.e. the shipped code
really does claim it. This is the check that has teeth, because it compares two artifacts
produced by different means rather than one file against itself. It is also the direction
that fails silently: a manifest covering a host no adapter claims loads the engine,
`adapterForHost` returns null, every bundle no-ops, and the page looks covered.

This check now exists for the built-in hosts, ahead of the feature, as
`test/host-coverage.test.ts` — written because that exact drift was already live
(`www.chatgpt.com` and `www.claude.ai` were claimed by the adapters and matched by no
manifest pattern, so those hosts had no protection and no warning). A declared-host
mechanism extends it rather than inventing it.

**(c) Structural rules that never mention a host.** Already present and unaffected: only
`main-world.js` in the MAIN world; no entry spanning covered and warn-only; every bundle
on a covered host declared with the right world; `warn-only.js` never on a covered host.
These are the rules worth leaning on, because a data-driven list cannot weaken them.

**(d) Shape of the declaration itself.** No wildcard in the host position — build-time
hosts are exact, and a host wildcard would make the audited artifact stop describing
where the engine runs. A cap on declared hosts. A non-empty `justification` per entry, so
the reviewable diff is the audit. And the host table printed in `npm run verify` output,
because a build's coverage should be visible rather than inferred from a JSON file.

Two existing gaps must close alongside, since this feature leans on `scanManifest`:

- **`optional_permissions` and `optional_host_permissions` are not inspected at all.** A
  future edit could add either and the gate would say nothing. This is a hole today,
  independent of this feature.
- **`scanManifest` had no planted-violation harness.** Now fixed by
  `test/manifest-rules.test.ts`, which reads `scanManifest`'s own source and fails if any
  message it can emit lacks a planted violation. Without that, the rules this feature adds
  could ship never having fired.

## 4. Alternatives considered

**Suffix bound plus runtime binding.** The build declares one narrow suffix
(`https://*.nic.in/*`); the runtime policy names hosts inside it and picks a template. A
department covers a new internal endpoint by editing JSON. Rejected because it reopens §2:
the binding is runtime data, so the lever exists again, and the audited artifact stops
naming the origins the engine runs on. It also breaks (d)'s no-host-wildcard rule by
design. It remains the best option if same-day coverage without a rebuild ever becomes a
hard requirement — the cost is a new invariant test that goes through `adapterForHost`,
and the honest admission that the gate's upper bound became a suffix rather than a list.

**Full runtime permissions.** Add `scripting` and `optional_host_permissions`, register
content scripts dynamically. Rejected: it converts "where does the engine run" from a
property of the audited artifact into a property of runtime data, which is what the C1
gate exists to make checkable. It also needs a Chrome consent click per domain, so the
silent departmental deployment that motivates it does not work anyway — and an
enterprise force-install that pre-grants the permission removes the consent prompt, which
was the only guardrail the approach had.

## 5. The two templates

Both are **API shapes** — self-hosted gateways. The "a consumer web app might
coincidentally match one of these" idea is dropped: nothing observed supports it, and the
two shipped adapters share no path and no field, which is evidence against it rather than
for it.

**This is cheaper than first estimated, and the earlier estimate was wrong.** Comparing
against `chatgpt.ts` suggested the OpenAI template was mostly new work. Comparing against
`claude.ts` shows otherwise:

- `claude.ts:94-110` already walks `body.messages[]`, skips `role !== 'user'`, and handles
  `content` as a string **or** an array of `{text}` blocks. That is the Anthropic Messages
  API prompt shape, and the OpenAI Chat Completions prompt shape lands on the same code.
- `walkResponse` (`claude.ts:55-60`) already handles `delta.text` and
  `content_block.text` — the Anthropic API stream shapes.

So:

- **Anthropic template first.** Path `/v1/messages`. Prompt extraction and stream
  restoration reuse `claude.ts` almost wholesale.
- **OpenAI template second, flagged separately.** Path `/v1/chat/completions`. Prompt
  extraction is shared. New: `choices[].delta.content` as append,
  `choices[].message.content` as whole, and a matching `finalAppendFrame`.

The genuinely new work is neither shape. It is **host parameterisation** — an adapter
whose `matchesHost` comes from build input rather than a hard-coded `Set` — plus the
manifest generation and the gate rules in §3.

**Ordering note, not a dependency.** The Anthropic template's reuse is only trustworthy
once `claude.ts` has been run against real traffic; the README and `docs/design.md`
currently say to treat it as unproven. That verification is separate work and is not part of this document.

## 6. Four questions this design has to answer before code

**C6 has no conversation id.** Both APIs are stateless. Nothing in the body or the URL
identifies a thread, so `conversationId` returns null for every request — unlike the two
web-app adapters, one of which reads the body and one the URL path. The vault scope for a
template host must therefore be defined explicitly, and the consequence stated: token
consistency becomes **per page**, so a reload or a second tab produces different tokens
for the same value. That is a documented narrowing of C6 for these hosts, not a silent
one, and it belongs next to the existing reload caveat in the known gaps.

**`body.system` can carry sensitive text.** Both APIs accept a system prompt, and a
department's gateway may put case context there. Neither shipped adapter has an equivalent
field. Decide whether templates scan it; leaving it unscanned would be a leak that looks
like coverage.

**Built-in hosts must never be rebindable.** Even though the mechanism is build-time, a
declaration naming `chatgpt.com` must be refused rather than merged, because the failure
in §2 is available to a careless build input as well as a hostile runtime one. Cheap to
enforce, so enforce it.

**Badge honesty.** A template host's shape is declared, never observed against that
vendor. The confirmation must make a weaker claim than a verified adapter's — the shape
was asserted by whoever wrote the declaration, and a mismatch surfaces as a tier-3 shape
failure that forwards the prompt and warns. This stays inside C5's three states; it is a
different *reason string*, not a fourth state.

## 7. What is already done, and what is not

Done, ahead of the feature, because the gaps were live:

- `test/host-coverage.test.ts` — the §3(b) check, for built-in hosts. Four planted drifts.
- `test/manifest-rules.test.ts` — planted violations for all eleven `scanManifest` rules,
  with completeness read from source.
- `www.chatgpt.com` / `www.claude.ai` added to the manifest; `ADAPTER_HOSTS` replaced the
  dead `KNOWN_UNCOVERED_HOSTS`; `ALLOWED_HOSTS` collapsed into `COVERED_MATCHES`.

Not done, and not started: the declaration file format, manifest generation, the
provenance check, the two templates, host parameterisation, and the
`optional_*` permission rules.
