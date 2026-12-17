# Design notes

The reasoning behind Cypher: what it protects against and what it does not, the constraints
it is built to, how detection is measured, the self-test, the adapters, the dashboard, the
tradeoffs taken on purpose, and the known gaps. It was the second half of the README until
it grew large enough to bury the part a new reader needs; the README now carries the
summary.

Redacts confidential values on your own device before a prompt reaches a cloud AI
tool, and restores them locally in the answer. The provider never receives the
identifiers.

**It protects against accidental exposure, not adversarial evasion.** Cypher assumes
the person typing does not want to leak anything and is about to anyway. It is not a
control against someone who does — see
[What this does not protect against](#what-this-does-not-protect-against), which names
the ways it can be defeated rather than leaving them to be discovered.

**Detection never touches the network.** No telemetry, no runtime model fetch, no
error reporting. `npm run ci:no-egress` enforces that against the built bundle,
and every rule in it has a planted-violation test — a gate that has never been
shown to fail is not evidence of anything.

`dist/` is **not committed** — it is build output. Run `npm run build` before loading
the extension.

## Status — M1 through M7 are in, and G1/G2 are verified on real traffic

**Verified by hand on chatgpt.com, 2026-08-19**, by inspecting the outbound payload
in the Network tab rather than by trusting the extension's own logs:

- **G1 — the round trip.** The request body carried
  `messages[0].content.parts[0] = "Draft a note for [PERSON_1], Aadhaar [AADHAAR_1] "`.
  Neither the real name nor the real Aadhaar number left the machine. The rendered
  answer had both values restored in place.
- **G2 — no egress.** Confirmed alongside, with `npm run ci:no-egress` covering the
  built bundle.
- The badge reported *"Cypher replaced 2 values before sending"* — the `finding`
  state, not the earlier false `warning`. That false warning was the one-phase
  preview handshake: a preview that never acknowledged was reported as a shape
  fault, which is what the two-phase handshake fixed.

`test/chatgpt-real-shape.test.ts` encodes the observed request shape so a ChatGPT
redeploy breaks CI instead of breaking silently. It computes its own Verhoeff-valid
Aadhaar rather than embedding the one used during verification — a fixture is a file
that gets copied and pushed, and this product exists to keep such values off other
people's machines.

**Claude is still unverified.** Its adapter is a reconstruction that has never been
run against real traffic, exactly as ChatGPT's was until this check. Treat it as
unproven until someone repeats the payload inspection on claude.ai.

| Milestone | State |
|---|---|
| M1 — transport interception, vault, substitution, stream restoration, ChatGPT adapter, Layer 1 | **done** |
| M2 — pre-send preview, per-finding accept/reject, local allowlist | **done** |
| M3 — three-state UI, three-tier self-test, tripwires, uncovered-host notice | **done** |
| M4 — 46-document corpus (163 labelled values), FP/FN report, per-KB latency budget | **done** |
| M5 — Layer 2 (gazetteer + designation triggers) | **done** |
| M6 — Government Mode policy files | **done** |
| M7 — Claude adapter | **done** |
| Dashboard — aggregate-only, local, manual export | **done** |
| Layer 3 — scoped; (1) shipped, (2) closed on evidence, (3) via policy, prerequisites in | **see `docs/layer3-scope.md`** |

## Run it

```sh
npm install
npm run verify     # typecheck + tests + build + egress gate
npm run corpus     # G3 detection report over the 46-document corpus
npm run calibrate  # measured basis for the codename-breadth threshold
npm run calibrate:entropy   # measured basis for the secret-entropy thresholds
npm run bench      # Layer 1 latency by input size
```

Then load `dist/` at `chrome://extensions` → Developer mode → **Load unpacked**.

## How it works

Interception is at the **transport**, not the DOM. A `world: "MAIN"` content
script owns `window.fetch` at `document_start`, rewrites the outgoing request
body, and rewrites the incoming SSE stream. The application is handed real
values, so React renders real values and the **Copy button copies real values** —
DOM patching would have failed all three of those, plus split tokens.

And because a patched `fetch` is just an async function, it can `await`. That is
where the pre-send preview lives: the request is held open inside the promise while
the dialog is up, with no synthetic-event replay.

```
submit
  -> patched fetch (MAIN)         reads body, extracts prompt
  -> bridge (postMessage)         to the extension's ISOLATED world
  -> Layer 1 detect + substitute  vault assigns [CATEGORY_N]
  -> native fetch                 sanitised body on the wire
  -> SSE restore transform        tokens -> real values, split-safe
  -> application renders          real names, working Copy button
```

## Constraints, as implemented

- **C1 — no network egress for detection.** `scripts/egress-rules.mjs`, enforced
  on `dist/` and unit-tested per rule.
- **C2 — the mapping never persists.** The vault lives only in the ISOLATED
  content script (`src/engine/twin/vault.ts`), dies on `pagehide`, and the gate
  forbids `localStorage` / `sessionStorage` / `indexedDB` / `document.cookie` /
  `chrome.storage` **writes** / `chrome.storage.sync` / `chrome.runtime.sendMessage`
  in that bundle. Storage *reads* are permitted since M6 so a department policy can
  be loaded — see the narrow relaxation below.
  *Reworded from the original spec, which said "never messaged to the service
  worker" and thereby forbade the offscreen document a bundled model needs. The
  intent is never persisted, never egressed.*
  Persisting **rules** (M2's allowlist, M6's policy files) is allowed — C2
  governs mappings, not rules — and the gate will be relaxed for that explicitly.
- **C4 — failure is loud and local.** An unresolved token stays visible as
  `[PERSON_1]`; text held back for reassembly is never dropped; and if the engine
  does not answer, the request is **withheld**, never sent in the clear.
- **C5 — no all-clear state.** The UI has exactly three states: silent, finding,
  warning (`src/ui/banner.ts`). There is never a fourth. The warning is
  collapsible but **not dismissible** by the user — dismissing it into silence
  would hand back the false all-clear by another route. It can be withdrawn by
  *evidence*, which is a different thing: see
  [provisional and terminal warnings](#a-warning-that-later-evidence-disproves).
- **C6 — token consistency.** Scoped per conversation, so it holds across turns
  and not merely within one prompt — which is where it actually matters, because
  turn 2 refers to the person named in turn 1. A new conversation's vault is
  adopted under the server-assigned id once the response reveals it.

## Measurement (G3)

`npm run corpus` scores the engine against 46 committed documents, holding 163 labelled
values, and writes
`test/corpus/report.txt` and `report.json`. Documents carry their labels inline as
`«CATEGORY:text»`, so ground truth cannot drift out of step with the text the way a
separate offsets file always does.

**No percentage is published.** A rate computed from forty-six documents is a claim
wearing evidence's clothes — someone reads "4.7%" in a procurement meeting as a
property of the software. Counts, plus the corpus itself, let a reader disagree
using our own inputs. Every false positive and every miss is listed by document.

No document is a real record. Collecting real notings to test a tool built to stop
them leaving the machine would refute the product's own thesis, so these are
synthetic, written to the shape of the real thing.

### Category groups are never summed together

| Group | Categories | Bounded by |
|---|---|---|
| Checksum-validated | AADHAAR, CARD, GSTIN | Verhoeff / Luhn / mod-36 |
| **Structure-only** | **PAN**, IFSC, PHONE | **nothing comparable** |
| Self-identifying | PRIVATE_KEY, API_KEY, JWT, EMAIL | PEM armour, vendor prefix, base64url triple |

Aadhaar false positives are bounded by Verhoeff — a wrong twelve-digit number is
rejected outright. **PAN false positives are bounded by nothing comparable**, because
PAN has no published checksum. One aggregate covering both would describe neither
and would flatter the weaker detector, so the three subtotals are reported apart
and never added. **PAN additionally gets its own section**, split by whether the
holder-type rule passed.

That grouping earned its keep on the first run: **PAN produced 11 of the 21 false
positives** — over half the noise from one detector. A blended number would have
hidden that.

### Detection rules and suppression rules are scrutinised separately

The report lists every **detection rule** with what it contributed, and then lists
every **suppression rule** — a rule that lowers a finding's severity rather than
producing one — in its own section, held to a harder standard:

> A detection rule that misfires produces noise, which is annoying. A suppression
> rule that misfires hides a real finding from the person who needed to see it,
> which is the failure this product exists to prevent.

So suppression rules are measured by four columns — `demoted`, `still shown`,
`noise silenced`, and **`REAL SILENCED`**, which must stay at zero. Findings carry
a `suppressedBy` field precisely so this can be measured rather than assumed.

**It found something on its first run.** The PAN context cue looked free when
judged only by the false positives it removed. Measured as a suppression rule, it
had silenced a *genuine* PAN — `ADEPS4521K`, row four of a verification table
whose `PAN` column header sits more than 120 characters away. The cue became
two-tier as a result:

| Cue distance | Severity | Effect |
|---|---|---|
| within 120 chars | unchanged | surfaced normally |
| elsewhere in the text | `medium` | still surfaced — a column header vouches for its rows |
| nowhere in the text | `low` | substituted silently |

`REAL SILENCED` is now zero on all three suppression rules, and
`test/corpus.test.ts` pins it there — including a check that the suppression rules
actually fire, so the invariant cannot pass by being vacuous.

### Two FP columns, and the one that matters

The report prints **FP** (every false positive) and **FP shown** (the ones a human
is actually interrupted by). The gap is deliberate — a demoted finding is still
substituted and still restored, so it costs the user nothing visible.

Current state, the Layer 1 groups (the rows are the report's own subtotals, still never
added together):

```
                    labelled  correct   FP  FP shown  missed
checksum-validated        24       24    2         2       0
structure-only            27       27   20         0       0
self-identifying          17       16    0         0       1
entropy heuristic          3        2    0         0       1
```

Two in-scope misses across those 71 values, and both are named rather than hidden. One
is an email address that the example department's own allow list removes on purpose
(`ee.div2.lko@nic.in`). The other is an unbranded secret with no cue word anywhere near
it, which the entropy rule cannot find by design. The whole corpus is 163 labelled
values; the other groups are below. The two surfaced FPs are one sixteen-digit internal
account number that happens to satisfy Luhn, appearing in two documents — nothing
distinguishes it from a card, and a one-in-ten collision is the honest price of
catching real cards.

### What the corpus changed in the engine

The first run showed a drawing register raising **five** alarms on a document
containing nothing sensitive, all of them PAN-shaped sheet codes. So PAN and IFSC
gained a **context cue**: without a nearby word like `PAN`, `permanent account`,
`assessee`, `IFSC` or `bank`, the match is demoted to low severity. It is still
detected, still substituted, still restored — only never surfaced.

Surfaced false positives on clean documents went **13 → 1**. Protection did not
change; the interruption did. This is the substitute-generously / surface-
conservatively principle applied with a measurement behind it rather than a guess.

### Layer 2 — gazetteer, not a model

Layer 2 covers what has no fixed format: PERSON, ORG, PLACE, DESIGNATION. It is
rules plus gazetteers behind the same `Detector` interface, so it is cuttable in
one line of `src/engine/index.ts`.

The reasoning was measured, not assumed. The spec's own worked example —
*"Inspector Sharma at the Hazratganj station"* — is exactly where a newswire-trained
NER model is weakest: it knows neither "Hazratganj" nor that "Inspector" is a rank,
and it degrades further on transliterated Hindi. The approach here is **anchor-first**:
a capitalised word proves nothing, because half a government noting is capitalised.
What counts is a closed-vocabulary anchor beside it — an honorific, a designation,
a known surname, an organisation tail, an administrative suffix. No anchor, no
finding, which is why Layer 2 reports misses rather than noise.

```
category      labelled  correct  mislab  FP  FP shown  missed
PERSON              33       33       0   3         0       0
ORG                 16       16       0   0         0       0
PLACE               22       22       0   0         0       0
DESIGNATION         12       11       1   2         0       0
```

Zero misses, zero surfaced false positives. Speed and size, measured on 2026-12-18 on one
Windows 10 machine with Node 24.18.0 (latency moves from run to run, so these are ranges
from that machine, not guarantees):

- **Latency per document.** Median **0.045–0.049 ms** across five runs of `npm run corpus`,
  over the 46 corpus documents (431 characters on average), for the whole engine: Layer 1,
  Layer 2 and the example department policy. The slowest document took 0.19–0.22 ms, at
  1.84 KB. Layer 1 on its own, from `npm run bench` on synthetic repeated text: mean
  0.07 ms at 1.1 KB, 0.69 ms at 16 KB and 2.71 ms at 64 KB.
- **Bundle size.** `src/engine/index.ts` — Layer 1, Layer 2 with every gazetteer, and the
  policy detector — bundled by esbuild the way the build does it, unminified, is
  **48 KB** (49,406 bytes; 1 KB = 1,024 bytes). Minified it is 26 KB, and 10 KB gzipped.
  The shipped `dist/content.js` is 87 KB because it adds the adapters, the self-test, the
  banner and the rest of the content script around the engine.

Either way the original spec's "bundled NER model inflates package size by an order of
magnitude" risk does not arise.

The honest limits: a list cannot generalise to a surname, place or office it has
never seen, and the lists here are a few hundred entries where a shipping product
would carry thousands. **Forty-six documents cannot produce a recall figure for Layer 2**
— they can only show it is not obviously broken. A real recall number needs a much
larger corpus, and that remains outstanding.

Six defects the corpus caught in Layer 2 within an hour of it existing, each now a
named regression test:

| Symptom | Cause |
|---|---|
| `PLACE "by the"` | a case-insensitive rule let the capitalised-word capture match lowercase prose |
| PERSON spanning a paragraph break | `\s+` between anchor and name crossed blank lines |
| `PERSON "Consultant Neurologist"` | a long designation backtracked to a short one plus a fake surname |
| `Gomti Nagar` read as a person | "Nagar" is in both the surname and place lists |
| `Joseph D'Souza` missed | the word pattern required a lowercase letter straight after the capital |
| `Tehsil Sadar` missed | the org rule only knew type-words that come *last* |

### Government Mode — departmental rules as data

A district office's file-number formats, tender reference structures and internal
codenames are the values it actually worries about, and no shipped rule can know
them. So they arrive as a JSON policy file the department writes and holds. Nothing
is fetched and nothing is uploaded. Worked example: `policies/pwd-lucknow.example.json`.

It closed the last uncovered category. `FILE_NO` scores **8 of 8** with zero false
positives and zero under-covered spans — where before Government Mode those file
numbers were caught only incidentally, as an ORG match on the department acronym
inside them, covering 14% of the span.

**Policy is treated as untrusted input**, because it is written by hand, in a hurry,
by someone who is not a programmer. Every rule is refused *and named* if it fails
any of these:

| Refused when | Why |
|---|---|
| does not compile | — |
| matches the empty string | would spin the scan loop forever |
| nests one unbounded quantifier in another | `(\d+)+` can hang the composer, and a department cannot be expected to reason about backtracking |
| over 300 characters | — |
| exceeds 15 ms on ~4 KB of sample office text | a department rule runs on every prompt, so its cost is the user's cost |
| matches over 400 times in that sample | not a detection, just a highlighter |
| duplicate id, unknown category, bad severity | — |

A bad rule never takes the others down with it, and problems are printed rather
than swallowed: **loading zero rules from a file someone wrote and saying nothing
is the config-file version of silent non-protection.**

Department rules honour the same two-tier cue tiers as the built-in ones, so an
ambiguous format like a measurement-book number can be declared without becoming
noise.

### Declared suppressions vs inferred suppressions

The department allow-list is a suppression, and the most dangerous kind: written by
a department, applied to every prompt, removing findings outright rather than
demoting them. But it must **not** be held to the same invariant as a cue rule, and
the report now separates the two:

- **Inferred** — the engine *guessed* a match does not matter. A wrong guess hides
  something real, so `REAL SILENCED` must be zero.
- **Declared** — the department *named an exact string*. Removing it is the intended
  behaviour, not a defect. There is no invariant to violate — but the report still
  lists exactly what each entry removed, because *intended* is not the same as *free*.

In the example policy, one allow entry removes one real EMAIL finding. That shows
up in three places on purpose: in the declared-suppression list with what it took,
in the miss list annotated `removed by the department allow list, not missed`, and
in a test asserting the allow-list accounts for **exactly** that one miss — so if a
second value starts disappearing, the suite fails.

Entries under four characters are refused outright: `PWD` would silence every
finding containing those three letters.

### The gate had never scanned HTML, because we had never shipped any

Worth recording as the fourth instance of the same defect class. `ci-no-egress`
scanned `dist/*.js` and the manifest. The dashboard is the first HTML the extension
ships, and the reference design names Inter — so a single
`<link href="https://fonts.googleapis.com/…">` would have been the product's first
network request, introduced by a stylesheet, in the one file class no rule could
see. A check that cannot look at a file class is not a check for that file class.

The gate now scans HTML for external and protocol-relative resources, inline
`<script>`, and import maps, each with a planted violation.

Two of my own bugs surfaced while wiring it up, both instructive:

- **`dashboard.js` legitimately contains `http://www.w3.org/2000/svg`.** An XML
  namespace URI is an identifier that nothing dereferences. It is now allow-listed
  by **exact match**, and tests assert that `https://…/svg`,
  `http://www.w3.org/2000/svg.evil.example` and a path traversal off it are all
  still refused — a prefix allowance would have been an escape hatch.
- **The inline-script rule flagged the page's own comment**, which explains that
  inline script is CSP-blocked: the regex ran from the word inside the comment to
  the real closing tag far below. Comments are stripped before scanning now. A rule
  that flags a sentence *about* a hazard as the hazard is worse than no rule,
  because it teaches whoever sees the failure to stop reading the output.

### The storage rule allow-lists shapes, because a name-based ban was bypassable

Worth recording, because the first version of this rule was worthless and looked
fine. It banned the literal `chrome.storage.local.set` in the engine bundle — and
the engine's own code aliased the area into a variable first
(`const store = chrome.storage.local; store.get(...)`), so the literal never
appeared. The gate passed by never matching, which is the same defect as a
self-test that only runs on requests it never receives.

The rule now **allow-lists the shapes** in which the engine may touch storage —
`storage?.local?.get`, `storage.local.get`, `storage.onChanged` — and refuses
everything else, including destructuring. Any new way of reaching storage fails the
build until it is justified. All access lives in one small file,
`src/engine/storage-read.ts`, so that review is cheap, and the bypasses are pinned
as tests:

```
const s = chrome.storage.local; s.set(…)        → refused
const { local } = chrome.storage; local.set(…)  → refused
chrome.storage.local.remove(…)                  → refused
chrome.storage.local.get(…)                     → allowed
```

### One narrow, tested relaxation of the C1 gate

Government Mode needs to **read** a policy from local storage. The blanket
`chrome.storage` ban in the engine bundle is therefore replaced by named bans on
the write APIs — `chrome.storage.*.set`, `.remove`, `.clear` — plus
`chrome.storage.sync`, which would take data off the machine.

Reads pass, writes fail the build. That keeps C2 structural rather than a promise:
no future edit can start persisting a mapping through the door the rules came in
by. All three cases are planted-violation tested, and `storage` is now the single
permitted entry in `manifest.permissions`, with anything else still failing.

### Unbranded secrets, and why the entropy threshold is not the interesting part

Layer 1 had four vendor prefixes and nothing else, so a self-hosted gateway key or a
custom token went through untouched. Two changes, deliberately separate.

**The prefixes first, because they are precise.** Google `AIza`, Supabase
`sb_secret_`/`sb_publishable_`, Slack, Stripe live keys, Anthropic, GitLab, HuggingFace
and npm. A published prefix needs no threshold, no cue and no calibration, and it cannot
fire on prose. This is also the honest answer to the case that prompted the work:
Supabase's legacy anon and service keys are JWTs, which `jwt` already caught, and the
current format is prefixed. Neither ever needed a heuristic.

**Then entropy, and the measurement changed the design rather than tuning it.** The
populations are not merely overlapping, they are **inverted**: in `package-lock.json`,
`sha512-` integrity hashes measure about 5.6 bits per character, above every genuine
secret measured — the corpus's real `sk-proj-` key included, at 5.07. No threshold admits
secrets while excluding integrity hashes.

There is a cleaner demonstration inside this repository. The mod-36 alphabet in
`checksums.ts`,

```
0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ
```

scores **5.17 bits/char**, higher than the real key. Every symbol appears exactly once,
which is what maximises the measure. Shannon entropy measures character diversity, not
unpredictability, and those come apart precisely where it matters.

So the rule is **a cue rule with an entropy filter**, not the reverse. A candidate is
only a finding when a word like `secret`, `token`, `credential` or `api_key` sits within
60 characters of it. Measured over 397 KB of real committed files, at every threshold
tested the cue requirement removes **100% of what entropy admitted** — 170 of 170 in the
lockfile. `npm run calibrate:entropy` prints the curve; the reasoning is recorded above
the constants in `packages/detect/src/patterns.ts`.

Two consequences worth stating rather than discovering:

- **A secret with no describing word near it is not detected.** That is the price of the
  cue requirement. The corpus carries a labelled example and `test/corpus.test.ts` names
  the miss, so a second value going quiet still fails the suite.
- **`absent: 'drop'` contradicts a documented policy on purpose.** Elsewhere a missing
  cue demotes rather than discards, because an unsurfaced finding is still substituted
  and restored, so a wrong guess costs nothing visible. That reasoning fails here: a
  pasted lockfile carries roughly two high-entropy candidates per KB, and substituting
  them replaces the hashes the question is *about*, so the answer silently gets worse.
  `distant` is `'drop'` too — a cue three paragraphs away vouches for nothing, and
  allowing it would turn every content hash in a code review into a finding.

`SECRET` is its own category and its own evidence class in the corpus report, never
summed with the vendor prefixes. Filing a guess under "the format itself is the evidence"
would flatter it with a clean record it did not earn.

**One structural fix came out of this.** The category list was a hand-written union
duplicated in four other places — the policy validator's allow-set, the corpus report's
scope gate and evidence maps, and the enumeration proving no setting can silence a
category. None was a `Record<Category, …>`, so the compiler pointed at none of them, and
missing the last would have weakened a security invariant with every test still green.
The union now derives from one runtime array, and a test ties the corpus registry to it.

### The codename-breadth threshold is a measured choice, not a boundary

`npm run calibrate` exists because the threshold started as a guess. It measures how
often plausible codenames and ordinary words occur in the validator's own sample and
in the corpus, and the honest result is that **there is no clean gap**: codenames
measure exactly `0.00` per KB while common words run continuously from `0.34`
("dated") to `16.49` ("the"). So the threshold is a coverage decision, and it is
recorded as one:

```
0.5/KB   catches 14 of 18 common words tested   <- shipped
1.0/KB   catches 12 of 18
2.0/KB   catches  9 of 18
```

Calibration also found the sample itself was the problem. The first version was a
dense block of reference numbers, in which `with`, `from` and `that` never appeared
at all — so a two-character literal matching them looked exactly as innocent as a
real codename, and the check could only catch the handful of words that happened to
be present. It is now representative prose at natural frequencies
(`src/engine/policy/sample-text.ts`).

**The residual limit, which no threshold fixes:** a literal that is common in the
world but absent from the sample cannot be caught here. The check is a net, not a
proof — and the direction where being wrong costs *protection* rather than *noise*
is guarded by the allow-list bounds instead.

### No combination of permitted settings can disable protection

The first version of this claim was much weaker than it looked: it asserted that
`autoSend` and similar settings are not in the preference shape. That says nobody
added the obvious footgun, not that the footgun cannot be assembled from the parts
that *are* allowed.

`test/prefs-cannot-disable.test.ts` tries to assemble it. One attempt succeeded:

> Allow-list matching ran in **both** directions, so a finding was silenced when it
> appeared *inside* a longer entry. Since the four-character rule is a floor, a whole
> sentence — or a pasted prompt — sailed past it and silenced every value in it at
> once.

Two bounds closed it. Matching is now one-way (the entry must be the whole finding or
appear inside it), and an allow entry has a **ceiling** of 120 characters as well as a
floor of 4: past that it is a passage, not a value. Both bounds are enforced at
validation, at write time, and again on read, so a hand-edited preferences blob cannot
bypass them.

The other lever is safe by construction: `autoRedact` only ever removes the
*question*, never the protection, so setting every category at once leaves nothing to
review and everything replaced.

### The corpus is a regression test too

`test/corpus.test.ts` pins what must not quietly get worse: no in-scope miss may
appear across the 163 labelled values beyond the two named in the Measurement section,
every labelled Aadhaar must be found with zero
invented ones, no PAN or IFSC false positive may become surfaced, no suppression
rule may silence a real finding, and no clean document may start interrupting
anybody beyond the one accepted Luhn collision.

It also asserts that a fractional overlap is never counted as protection. A file
number like `PWD/LKO/EST/2024/0871` overlaps an ORG finding of `PWD` — three
characters out of twenty-one. Reporting that as "protected, merely mislabelled"
would describe an eighteen-character leak as a naming problem, so the scorer has a
`partial` bucket with a 50% coverage floor and counts anything below it as a miss.

### Severity, and why false positives are cheaper than the spec assumed

Low-severity findings are **substituted but never surfaced**. Because the Privacy
Twin restores values in the response, a false positive the user never sees costs
them nothing: the token goes out, the answer comes back, the real value is put
back. The only expensive false positive is a *surfaced* one. So Cypher surfaces
conservatively and substitutes generously.

### What Layer 1 can and cannot confirm

- **Aadhaar** — Verhoeff, plus the documented rule that it never begins with 0
  or 1. Confirmed.
- **Card** — Luhn. Confirmed.
- **GSTIN** — mod-36 check character. Confirmed.
- **PAN** — **no published checksum.** The 10th character is a check digit but
  the algorithm is not public, so the only structural evidence is the 4th
  character's documented holder-type code. A PAN-shaped string with an
  undocumented holder type is kept at lower severity rather than discarded, and
  PAN therefore carries a structurally higher FP rate than Aadhaar.
- **IFSC** — no checksum exists. The regex is all the evidence there is.

## The three-tier self-test

Absence of a caught request is not evidence of safety. A shape check only runs on
a request that arrived, so if a site moves prompts to a transport Cypher does not
watch, nothing is caught, every check passes *by never running*, and the user sits
in front of a composer they believe is protected. Silence is therefore tested
positively (`src/adapters/selftest.ts`):

| Tier | Armed by | Fails when | Catches | Sticky? |
|---|---|---|---|---|
| 1 liveness | page load | no request of any kind passed through the hook | dead patch, page CSP, injection race, a WebSocket transport | provisional |
| 2 coverage | a submit-shaped DOM action | a submit happened but no prompt-bearing request arrived | prompts moved to another endpoint or channel | provisional |
| 3 shape | a claimed request | the body was not a shape the adapter can read | the host redeployed its API | terminal |
| XHR tripwire | a claimed `XMLHttpRequest` | always — `responseText` is read-only | a prompt that could never have been restored | terminal |

Tier 1 needs **no submit** — the host's own config calls satisfy it — and tier 2 is
the only place Cypher still watches the DOM (`src/adapters/submit.ts`), purely to
arm the check. Any tier failing shows:

> **Cypher isn't confirmed working on this page.**

Not "you're at risk", not "protected". The absence of confirmation, stated
plainly, so pasting anyway is an informed choice.

### A warning that later evidence disproves

A **terminal** warning is sticky for the page. Tier 3 and the XHR tripwire describe a
request that already went out — forwarded in the clear, or sent over a channel that
can never be restored — and a healthy pipeline afterwards must not talk anyone back
into confidence about a prompt that already leaked. Only a reload re-tests those.

Tiers 1 and 2 are **provisional**, and treating them as sticky was wrong. Each asserts
something about what has *not* been seen — "no request passed through the hook", "no
prompt-bearing request followed a submit" — and later evidence can disprove that
outright. It did: the banner read *"Cypher isn't confirmed working on this page"* while
the Network tab showed a correctly sanitised payload and the full pipeline had
completed. The message even named a cause the trace disproved.

So a provisional warning is now withdrawn by the evidence that falsifies it — a
liveness warning by a request passing through the hook, a coverage warning by the
prompt-bearing request being claimed. Withdrawal returns to **silent**, never to an
all-clear, so C5's three states are untouched; what changed is that a transition which
previously could not happen, can.

The retraction is deliberately narrow. **Only the submit that earned the warning can
clear it**: a claim arriving after a later submit cannot be the request that went
missing, and clearing on it would let one good send erase a warning earned by a
genuinely leaked prompt. Retractions are counted and logged, because a tier that keeps
firing and retracting is real information about detector noise rather than something to
sweep up.

Two causes were fixed alongside, since a retraction that merely papers over a bug is
not a fix:

- **The coverage window was unreachable.** It was 2500 ms, and **600 ms** on any host
  that had ever opened a socket. That sharpening conflated *this site uses sockets*
  with *this site sends prompts over sockets* — chatgpt.com does the former constantly
  — and no real page issues its conversation POST within 600 ms of a keypress when an
  auth pre-flight and a few hundred milliseconds of blocked main thread come first. The
  sharpening is gone and the window is generous, a flat 10 seconds; Cypher observes socket construction
  only and cannot tell a presence socket from a prompt socket, so it no longer pretends
  to.
- **A socket could beat the hook.** `socket-opened` arrives synchronously from a
  constructor while `patch-installed` waits on a postMessage hop, so on a page where
  the hook was fine the escalation could latch first. It still escalates immediately —
  waiting out the liveness timer buys nothing — but it is now correctable.

And the self-test had **no logging at all**: `signal()` never emitted a report, so a
tier firing produced no console output whatsoever. The happy path logged seven lines
and the failure logged none, which is why the first occurrence had to be found in a
screenshot rather than a trace. Every tier transition is now recorded with its tier and,
for coverage, the elapsed time since the submit that armed it.

Submit detection was tightened at the same time, because it is what arms tier 2. It
now requires a composer to actually contain text, matches "send" on a word boundary so
"Resend" no longer qualifies, and counts one user action once — Enter inside a form
fired both `keydown` and `submit`, arming twice. The old justification for being
tolerant, *"a spurious submit only shortens a timer that a real request then
satisfies"*, holds only when the real request lands inside the same window; a stray
event a few seconds early fired the tier on its own.

**`jsdom` was added as a dev dependency** to cover `src/ui/banner.ts` and the submit
wiring, neither of which had a single test. It earned itself immediately, twice. The
`collapsed` flag was sticky, so a warning that retracted and re-fired would have
appeared as the small pill nobody asked to collapse — a UI asserting something untrue
about protection, which is the family of bug this whole thread began with. And the
rewritten send predicate read `button.type`, which is `'submit'` for any `<button>`
with no type attribute because that is the HTML default: it matched nearly every button
on the page, making the click path *broader* than the substring match it replaced. Both
are now pinned, and both were confirmed by planting the regression and watching the
right test fail. `jsdom` never reaches `dist/` — the extension still ships with zero
runtime dependencies.

### Tripwires, and not crying wolf

`WebSocket` and `EventSource` constructors are patched to *observe*, never to
originate — the gate forbids Cypher opening either.

- A socket **plus a dead hook** escalates tier 1 immediately, with no wait.
- A socket **while the hook is demonstrably working** does *not* warn. Sites open
  sockets for presence and telemetry, and a banner that fires on those trains
  people to ignore it — the C5 failure mode inverted. It does not touch tier 2's
  window either. A socket used to shorten that window from 2.5 s to 600 ms; that
  sharpening was removed (see
  [the self-test section](#a-warning-that-later-evidence-disproves)) because a site
  that uses sockets says nothing about whether it sends prompts over them. The window
  is a flat 10 seconds.
- A prompt-bearing **XHR** warns immediately. That one is proof, not evidence:
  `responseText` is read-only, so it could not have been restored anyway.
- **Offline** silence does not warn. A page with no connection makes no requests,
  so silence says nothing about the hook; tier 1 keeps waiting instead.

### Recognised but uncovered hosts

`warn-only.js` runs on Gemini, Microsoft Copilot, DeepSeek, Perplexity and Grok and
does exactly one thing: says Cypher does not cover this site. An uncovered host is
a failure, not a clean prompt — staying silent there would be the same false
all-clear reached by omission. (Claude was on that list until M7 promoted it; this
sentence said so for longer than it was true.)

That bundle is injected without a host permission — it needs to display a notice, not
to read anything — so its defence is verifiable minimalism: the gate proves it contains
no fetch hook, no storage, and none of the engine (`warn-engine` rule). The gate also
enforces that only `main-world.js` may run in the MAIN world, and that the engine can
never be declared on an uncovered host.

### The manifest and the adapters have to agree, and nothing checked that they did

The gate audits the manifest against its own hand-maintained host lists. It could not
see the shipped code, so it missed a drift in the other direction: `www.chatgpt.com` and
`www.claude.ai` were claimed by the adapters' host sets and matched by no manifest
pattern. Chrome match patterns are exact, so on those hosts **nothing was injected — no
protection, and no warning either**, because the warning is itself a content script. A
host the code believed it covered returned silence, which is the failure the self-test
exists to prevent, one layer below where the self-test can look.

Both hosts are now in the manifest, and `test/host-coverage.test.ts` reads the shipped
manifest and asserts both directions: every host an adapter claims is injected on, and
every host the engine is injected on has an adapter. It also asserts each covered host
gets all four bundles rather than some of them — a host added to three entries would run
the engine with no preview bundle, which surfaces as a shape failure on a host that is
actually fine — and that no pattern carries a wildcard in the host position. Each of
those four cases was planted and shown to fail.

`ADAPTER_HOSTS` replaced `KNOWN_UNCOVERED_HOSTS`, which listed the hosts we do *not*
cover. Its comment claimed the self-test used it; nothing in `src/` ever imported it, and
it had drifted to naming `x.com` and a bare `perplexity.ai` that appear nowhere else. A
list nothing reads cannot stay true.

`scanManifest` also had no planted-violation harness. Every source and HTML rule has one,
enforced for completeness against the rule tables, but the manifest rules were
hand-asserted and several had never been shown to fire — in the one rule set that decides
where the engine is allowed to run. `test/manifest-rules.test.ts` closes that: it reads
`scanManifest`'s own source, normalises every message it can emit, and fails if any lacks
a planted violation.

## The pre-send preview

The original four components contained no human being, while the risk the spec
ranked highest was false positives and the mitigation offered for it was "severity
tiers". Tiers reduce noise; only a person can say *that is a drawing number, not a
PAN* — and only once, if we remember it.

**Every finding starts set to Replace.** Sending a value in the clear takes a
deliberate click, and the confirm button says what it will do. Each row offers two
memory options:

- *Never redact this value* — a persisted user allow-list entry, floored at four
  characters exactly like the department one.
- *Always redact this category, stop asking* — the **only** way to make the preview
  quieter.

There is deliberately **no setting that means "stop asking and send in the clear"**.
Silence can be bought with more protection, never with less; a setting like that
would let one impatient afternoon disable the product permanently. The preference
shape is asserted in a test so adding one would have to break it on purpose.

Cancelling, closing, pressing Escape, or clicking away all **withhold the request**.
An unanswered question is not consent.

Low-severity findings never appear in the dialog at all — they are substituted
silently, because a false positive nobody sees costs nothing. The reload caveat
(*"if you reload, earlier replies will show placeholders"*) is shown once and then
remembered.

`src/ui/preview/decide.ts` holds the two rules that decide all of this, extracted
from the content script so they are arguable in a test rather than buried in an
event handler.

### The dialog needs a human timeout, not a fault timeout

The MAIN-world hook withholds a request if the engine goes quiet for four seconds,
which is right for a dead engine and wrong for someone deciding whether a code is a
PAN. So the engine sends an interim `awaiting-user` notice and the hook re-arms on a
five-minute clock. **The timeout moves; it does not disappear** — if nobody ever
answers, the request is still withheld.

### Two bundles, because the writer must not hold the vault

The preview must **write**: "never redact this value" is a persisted rule. The
engine bundle must **never** write, because the vault lives there.

So the preview is its own bundle. `preview.js` may write to storage and is forbidden
from containing the vault, the twin, or a detector. `content.js` holds the vault and
may only read. Both halves are enforced by name in the CI gate, and both have
planted-violation tests.

```
content.js   vault + engine     reads storage,  never writes
preview.js   dialog + rules     writes storage, never holds the vault
```

## Two adapters, and what the second one broke

Cypher covers **ChatGPT and Claude**. Writing the second adapter was the point at
which `SiteAdapter` had to prove it was an abstraction rather than a description of
ChatGPT. Three of its four hooks transferred unchanged. Two things did not:

**`conversationId` needed the URL.** ChatGPT carries the conversation id in the
request body; Claude carries it in the URL path. A body-only signature could not
answer for Claude at all — it would have returned `null` for every turn, handed each
one a fresh vault, and **silently broken token consistency across a thread**, which
is exactly the guarantee C6 exists to provide. The signature is now
`conversationId(body, url?)`, and there is a regression test for it.

**`claimsRequest` was untestable, and therefore wrong.** Both adapters called
`new URL(url, location.href)` inside a `try` that returned `false` on failure. There
is no `location` outside a browser, so every `claimsRequest` answered "no" in tests —
the check that decides whether a prompt-bearing request is recognised at all could
not be exercised. Fixed in `src/adapters/url.ts`, and it was the Claude tests that
found it.

Claude's stream shape differs too — delta events rather than cumulative text, in two
versions (`completion` and `content_block_delta`), and frames that carry an `event:`
line the synthetic flush frame has to reproduce. All of that fit behind the existing
`TextTarget` `append`/`whole` modes without changing the interface, and both shapes
get the same **every-byte-boundary sweep** the ChatGPT stream gets.

## The dashboard

Opened from the toolbar. Answers one question — *is exposure falling?* — and is
built so that it **cannot** answer "what was this person doing at 11pm".

### The data shape is the constraint

An earlier visual concept for this product showed a dashboard of timestamped rows:
`Time | Category | Severity | Action`, one row per finding, `14:02:11`. That is a
behavioural record of a civil servant, and it is the surveillance risk Government
Mode exists to remove — the reason this component was deferred rather than built
early.

The defence is not that per-event rows are hidden. **There is no timestamp field,
no hostname field and no event array in the persisted type** (`src/engine/stats/types.ts`).
The finest grain that can be written down is a day and a category:

```ts
days: Record<"YYYY-MM-DD", Record<Category, {
  high; medium; low;      // values replaced, by severity
  sentAsTyped;            // the user overrode the redaction
}>>
withheldByDay: Record<"YYYY-MM-DD", number>
```

Merging is addition, which makes the aggregation irreversible.
`test/stats-aggregate-only.test.ts` asserts the properties that follow, so the
constraint fails a test rather than relying on anyone remembering it:

- no key anywhere matches `/time|stamp|host|origin|url|event|user/i`
- date keys contain no `T`, `:`, `Z` or offset
- **reversing the order of the prompts produces a byte-identical rollup**
- **one prompt with three findings and three prompts with one each are the same record** — so the rollup cannot double as a usage log

Retention is 90 days, pruned on every write: bounds growth and bounds the
historical surface together.

### Who is allowed to write

The engine bundle cannot write to storage — that ban is what keeps C2 structural.
So counting reuses the split the preview established:

```
content.js   vault + engine    emits a count delta, reads storage only
stats.js     writable          merges + prunes into chrome.storage.local
dashboard.js the page          reads, renders, exports
```

`stats.js` is gate-forbidden from containing the vault or the twin, exactly as
`preview.js` is. The bundle that can write still never holds the mapping.

### Local, with a manual export — so egress stays at zero

There is **no upload path**. The department receives this data because a human
clicks Export and hands over a JSON or CSV file. That keeps "no network egress"
literally true rather than nearly true, and the C1 gate needed no relaxation.

The export round-trips: `test/stats-aggregate-only.test.ts` reads the exported JSON
back through `coerce()` and asserts it reproduces the identical derived views, so
the file a department receives is demonstrably the data the page showed.

### Overrides are recorded, deliberately

"14 PAN values sent as typed" at day-and-category granularity reads as *this rule
misfires often enough to tune* — the only feedback loop the engine has from real
use. A category everyone overrides must not look identical to one that works.
At per-person, per-timestamp granularity the same number would be disciplinary,
which is precisely why that granularity does not exist.

### It is personal and local, not departmental

Worth stating plainly, because the naming invites the opposite reading. **Nothing on
this page requires Government Mode.** `stats.js` is injected on every covered host with
no policy reference, `record()` runs on every prompt, and the page reads
`chrome.storage.local`. A solo user with no policy file opens it from the toolbar and
sees everything a deployment would. "Department" describes only the **export**: a human
clicks Export and hands over a file. The data itself never leaves the machine.

That matters most for the degradation counter. If an additive detector is skipped, the
count reaches the person running Cypher standalone — it is not a department-only signal,
and `test/stats-aggregate-only.test.ts` asserts it works with no policy configured
rather than leaving that to be inferred from a missing import.

A note appears **above the tiles** whenever that count is non-zero, saying which
protection was unaffected and that a rising count means something is broken rather than
quiet. It was previously only in the footer meta line — small, grey, at the bottom:
present but not discoverable, which for a silent-failure signal is close to useless. It
is a note and not a tile on purpose, since a tile reading `0` most days would be a
status claim and C5 forbids reassurance.

**The residual limit, stated rather than glossed:** this is discoverable, not announced.
It still requires opening the dashboard. Reaching the user without that would mean a
toolbar badge, which needs service-worker messaging the C1 gate forbids from the engine
bundle — the tradeoff recorded further down.

### Two caveats on the page, not one

The reference design carried an honest note about receiving metadata only. That is
kept. A second was added, because this product needs it more:

> **This counts what was found. It cannot count what was missed.**

A dashboard reporting a big number invites the reading *we are covered* — the C5
failure mode arriving through a report instead of a green tick. The zero state says
"nothing recorded yet", never "you are protected".

### Style

Palette, typography, glass cards, the stat tile and the emerald callout come from
the reference. **Dropped:** drifting orbs, film grain, spotlight, scroll-driven
story, progress bar — a panel opened weekly to answer one question should read as
an instrument, not a landing page. The reference's per-finding log survives
visually with its rows re-pointed at **categories**.

The 30-day trend is hand-rolled inline SVG. No chart library: C1 forbids fetching
one and bundling one to draw thirty rectangles is weight with no argument behind it.

**To look at it without loading the extension**, open `dist/dashboard.html`
directly — it degrades to its zero state off-extension rather than throwing.

## Tradeoffs taken on purpose

These are decisions, not omissions. Each pays a real cost for a real property, and
the cost is stated so it can be re-argued rather than rediscovered.

### The UI is in-page only. There is no toolbar badge.

**The property bought.** A toolbar badge means `chrome.action`, which a content
script cannot call — it would have to message the service worker. That opens a
cross-context channel carrying detection state out of the one context the engine
lives in, and once such a channel exists, C2's guarantee stops being structural
and becomes a matter of what we remember not to put on it. Refusing the channel
outright is enforceable; the gate bans `chrome.runtime.sendMessage` from the
engine bundle and the ban is unit-tested. The service worker consequently never
learns that a detection even happened.

**The cost paid.** The warning lives in the page, so it is only visible while that
page is. **A user who submits and immediately switches tabs will not see it.** They
come back to a conversation that was never protected and to a banner they have to
notice after the fact. For a civil servant firing off a prompt and moving straight
to another window, that is a genuine miss — the warning is correct, timely, and
unseen.

**Why the trade still stands.** The badge would not have solved that case either:
a badge is a four-state affordance at best (grey / green / amber / red), and a
green-when-fine badge is precisely the persistent all-clear C5 forbids. A badge
restricted to warning-only would be a red dot with no explanation, which sends the
user hunting for a reason. So the honest options were an in-page explanation the
user might miss, or a cross-context channel plus an affordance that pushes toward
reassurance. We took the first.

**What would change the decision.** A `chrome.notifications` warning, or a
warning-only badge set from the service worker by a message carrying a single
enum and nothing else — no counts, no categories, no hostname — with the gate
narrowed to permit exactly that shape and a planted-violation test proving
anything richer fails the build. That is a defensible future relaxation. It is not
in M3 because "a channel that only ever carries one enum" is a promise, and the
current ban is a proof.

## Verifying it yourself

**G1 — the round trip.** Paste a prompt containing a checksum-valid Aadhaar
number and an email into ChatGPT. In devtools → Network, the request body to
`/backend-api/conversation` must contain only `[AADHAAR_1]` / `[EMAIL_1]`. The
rendered answer must contain the real values, and so must the **Copy** button's
output. Unit-level coverage: `test/roundtrip.test.ts`.

**G2 — no egress.** With devtools open across every extension context, run a full
detection cycle: zero network entries originate from Cypher. Then
`npm run ci:no-egress` on the built bundle.

**Signal coverage.** `test/signal-coverage.test.ts` types the verdict table as
`Record<Signal, Verdict>`, so adding a signal fails to compile until someone
decides whether it warns. It also reads `src/interceptor/main-world.ts` and
asserts that **every bail-out on a claimed request is preceded by a signal** —
re-introducing the M1 defect (a silent fall-through to `nativeFetch`) fails that
test by name. A prompt-bearing XHR is asserted to warn at least as strongly as a
fetch shape failure, and to stay warned after a later success.

**The self-test's own negative tests.** `test/selftest.test.ts` drives a fake
clock and asserts each tier fires on its own failure, that the socket tripwire
escalates with zero elapsed time, that a socket alone does *not* warn while the
hook works, and — the property the shape check alone could not provide — that a
healthy run finding nothing (`confirmed: true`) is distinguishable from a run
where the hook was never in the path (`confirmed: false`), even though both end
with zero findings and an empty screen.

**Stream correctness.** `test/stream.test.ts` replays a token-bearing SSE
response split at **every single byte boundary**, one character at a time, and in
one chunk, asserting the assembled text is identical each way. It also asserts
every emitted frame is still parseable JSON when a restored value contains
quotes, backslashes and newlines.

## What this does not protect against

**Cypher protects against accidental exposure. It does not protect against adversarial
evasion, and it is not built to.**

The threat model has one actor and it is not hostile: someone with a deadline pastes a
case file, a grievance, a bank instruction or a draft order into a chat window, and does
not stop to think that the third paragraph contains an Aadhaar number. That is the whole
target. Cypher exists to make the ordinary, distracted, well-intentioned paste safe.

It is not data-loss prevention, and it is not an enforcement control. Anyone who *wants*
a value to reach the provider can put it there, and nothing here stops them:

- **Change the separators.** Dot- and comma-grouped digits are deliberately not matched
  (`2345.6789.0124`), because `212.58.244.100` is also twelve digits beginning 2-9 and
  one in ten such addresses passes Verhoeff. That trade is
  [documented in the pattern table](../packages/detect/src/patterns.ts) and tested as a
  deliberate choice, not a bug to be fixed later.
- **Break the shape.** A letter `O` in place of a `0`, a Cyrillic `А` (U+0410) in place
  of an `A`, a stray letter mid-number. Every rule requires ASCII digits and ASCII
  letters, so a character that merely looks like one is not one: the character class
  rejects it, no candidate forms, and there is nothing for the checksum to be asked
  about. This is the cheapest defeat on the list and there is no version of pattern
  matching that survives it.
- **Split the value.** Half in one sentence, half in the next; or half in this turn and
  half in the following one. Nothing assembles a number across a newline — by design,
  since a matcher that did would invent identifiers out of adjacent table columns — and
  nothing carries a partial match between turns.
- **Encode it.** Base64, hex, digits spelled out in words, reversed, or described
  (`the usual number, last four are 0124`).
- **Bypass the text path entirely.** Paste a screenshot, attach a PDF through the
  provider's own uploader, or use a phone. Cypher reads the text of a prompt it can
  see in a composer it recognises.

None of these is a defect to be closed, and chasing them would make the product worse.
Each countermeasure costs false positives on ordinary documents, and false positives are
what make people switch a tool off — at which point protection against the accidental
case, the case that actually happens, goes to zero. Every one of them is also defeated
by a phone camera pointed at the screen, so the defence would be theatre bought with
real noise.

**What this means if you are deciding whether to deploy it.** Cypher is a credible
control against the accident rate and no kind of control against a determined insider.
It reduces how often confidential values reach a third party by mistake; it produces no
assurance that they did not reach one on purpose. A department that needs the second
thing needs a different mechanism, and should not read Cypher's counts as evidence
about it — the dashboard already says, in its own words, that it counts what was found
and cannot count what was missed.

### Where the line actually sits

The separator handling in Layer 1 is the clearest illustration, because it looks like
evasion work and is not. Aadhaar, card and phone matching now tolerates a doubled space,
a tab, a NO-BREAK SPACE, a SOFT HYPHEN, an EN DASH, a zero-width character and any digit
grouping, because those are what *accidents* look like: copying a number out of a PDF or
a Word table routinely yields U+00A0 between groups, a line-broken PDF yields U+00AD, and
an autocorrecting editor turns a hyphen into an en dash. Before this, `[ -]?` accepted one
ASCII space or hyphen at two fixed offsets, so an Aadhaar pasted out of a PDF produced no
candidate at all, and `98765 43210` — the ordinary way an Indian mobile is written — was
never detected.

That fix is worth having because those are misses on text a real person really typed. It
is not worth extending until it also catches someone who is trying, and the checksums are
why the first part was cheap: widening the regex only hands more candidates to Verhoeff,
Luhn and mod-36, which reject the rest. Measured on the corpus as it stood then (44 documents; it has 46 now), the
widening changed detections, false positives and misses by zero in every category — the
report is byte-identical apart from timing — while adding 26 tests, each of which fails if
the separator class is narrowed back.

## Known gaps

- **Only ChatGPT has been verified against real traffic.** The Claude adapter, and
  every response shape in the test suite other than the one noted above, are
  reconstructions. They are internally consistent and heavily tested; that is a
  weaker claim than "observed on the wire".

- **Submit detection is heuristic, and bounded.** It only arms tier 2 of the
  self-test; it intercepts nothing. Enter arms it when the composer being typed in holds
  text, and neither Shift nor an input-method composition is in play. A click arms it
  when the control is `type="submit"` or carries a `send` label on a word boundary (so
  *Resend* does not qualify), and a form `submit` event arms it regardless of the control;
  both also need some composer on the page to hold text. One user action arms once. What
  remains is still a guess: a send control with none of those markers is missed, which
  leaves tier 2 unarmed for that submit, and a send-shaped click with unrelated text in
  another composer can arm it spuriously. A spurious arm costs a warning only if no
  prompt-bearing request follows within the 10-second window. The earlier justification —
  a spurious submit only shortens a timer a real request then satisfies — was true only
  when the request landed in the same window, and is no longer relied on.
- **XHR is detected, not rewritten.** `responseText` is read-only, so restoration
  is impossible on that path. A claimed XHR raises the `uninspectable` warning
  immediately and permanently — a stronger verdict than a tier-3 shape failure,
  because it can never be satisfied later.
- **The MAIN-world script runs in the page's own context**, so the plaintext and
  this request's mapping are reachable by page script. That adds no exposure —
  the page composed the prompt and every original value is in the composer the
  user typed it into. Cypher's guarantee is that the provider's *server* never
  receives the identifiers; it is not a defence against hostile script already
  running on the AI host.
- **A reload loses restoration.** The provider stored tokens, and the mapping
  died with the page (C2: it is never persisted), so old turns read `[PERSON_1]`
  afterwards. The pre-send preview says so: the first time the preview appears it
  carries a one-line notice that real values come back only while the tab stays open,
  and the notice stops after the user's first decision (`reloadNoticeSeen`). If every
  category is set to redact without asking, no preview appears and the notice is never
  shown.
