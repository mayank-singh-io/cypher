# Layer 3 — scope, and why one third of it is blocked

Status as of 2026-08-19.

| Sub-problem | Decision |
|---|---|
| **(a)** anchor extension | **Done.** Shipped as ordinary Layer 2 work, measured per rule. Not Layer 3. |
| **(b)** negative-event + org/place co-occurrence | **Closed for now.** The wide formulation is dead on evidence; the narrow one is unevaluable without annotators. See section 5. |
| **(c)** classification-adjacent phrasing | **Shipped** through Government Mode terms. Wrong-shaped action noted. |
| the advisory contract | **Held.** Its only justification is (b) and (c); (b) is closed and (c) ships without it. |
| **prerequisites** | **Shipped.** Async lane, failure isolation, detector composition. |

The original spec put a Layer 3 context classifier under *"out of scope — building
these is a defect, not initiative"*, calling it *"the one most likely to consume the
whole schedule"*. Nothing below overturns that. What it does is separate the part
that was never Layer 3 at all from the part that genuinely is, and then decline to
build the genuine part until it can be judged.

---

## 0. The prerequisites, and two defects they fixed

The brief's Layer 3 constraints turned out to be where the work was, and two of them
were violated by the engine before Layer 3 was contemplated.

**The pipeline cast promises away.** `detect()` did
`detectors.flatMap((d) => d.detect(text) as Finding[])`. The `Detector` interface
advertises `Promise<Finding[]>` and its own comment said "awaitable (Layer 2+)", but an
async detector's promise was spread into the findings array as a fake finding with an
undefined category and undefined offsets. Silent corruption that nothing typed and no
test caught.

**One detector throwing took down all detection.** The throw propagated out of
`detect()`, `handleSanitize` caught it, and the request was withheld. A Layer 3 bug
would have meant every prompt withheld -- exactly the "no detection" outcome the brief
prohibits.

### What was built

- **Two entry points, not one async one.** `detect()` stays synchronous and *refuses* a
  promise rather than unwrapping it; `detectAsync()` awaits. Making the submit path
  async would have made every send hostage to the slowest detector in the array, which
  is the failure the constraint is guarding against, so a single async entry point would
  have satisfied the letter and broken the intent.
- **`critical` on `Detector`, absent meaning critical.** Layer 1, Layer 2 and policy
  fail closed and withhold, unchanged. An additive detector is dropped, logged loudly,
  and the send proceeds. Defaulting to critical means nobody makes protection
  best-effort by forgetting a field.
- **`prior` as an optional second argument**, so a dependent detector composes instead
  of recomputing. Layer 1 and Layer 2 ignore it; removability is untouched.
- **`src/engine/lane.ts`** -- the idle lane. Debounced pass over the composer, cached by
  text hash, **read and never awaited** at submit. A pass that has not finished
  contributes nothing rather than delaying anything, which makes Layer 3 findings
  best-effort by construction. In-memory only, cleared on `pagehide` like the vault.
- **Degradation is counted per day** and shown on the dashboard. Deliberately *not* the
  warning banner: the banner means "Cypher isn't confirmed working", and Layer 1/2
  demonstrably are, so showing it would be a false alarm that teaches people to ignore
  it. But a detector that quietly stopped working must never look like one that keeps
  finding nothing.

Nothing shipped is non-critical. The mechanism is proven by a deliberately throwing
test detector, so the capability is tested before anything relies on it.

## 1. What is actually new

Two axes, and conflating them is how this consumes a schedule:

| | Detection | Action | Genuinely new |
|---|---|---|---|
| (a) anchor extension | existing mechanism, more entries | replace — exists | **No** |
| (c) classification phrasing | trivial closed vocabulary | **advisory — does not exist** | Action only |
| (b) co-occurrence | **new** — relational, lexicon, window, depends on Layer 2 | **advisory — does not exist** | **Both** |

### (a) was never Layer 3

Relational and prefix anchors — `s/o`, `wife of`, `resident of`, `village`, `M/s`,
`Office of the` — are entries in `src/engine/layer2/rules.ts`. They needed no new
architecture and the existing corpus report measured them per rule immediately.
Shipped, with six rules added and four documents added to measure them, two of
those hard negatives.

The measurement found three bugs in the first attempt, which is the argument for
doing this as ordinary Layer 2 work rather than as a research project: a character
class of `[SDW]` matched nothing in prose that writes `s/o`; the anchor vouched only
for the name *after* it, losing the applicant in `Ram Avtar, s/o Bhola Deen`; and
`Office of the District Magistrate` was redacted from the fourth word on.

### (b) is new twice over, and the action is the harder half

The worked example is the spec's own: `"the Lucknow office layoffs"`. `Lucknow` is a
city, `layoffs` is a topic, and **the conjunction is sensitive because it is
attributable**.

Detection is new — relational, needing an event lexicon, a proximity window, and
ORG/PLACE spans that only Layer 2 can supply.

But ask what gets redacted:

| Redact | Result |
|---|---|
| `Lucknow` | *"the office layoffs"* — barely helps |
| `layoffs` | destroys the user's question |
| both | *"the [PLACE_1] office [EVENT_1]"* — the AI can no longer help |

**The Privacy Twin contract does not apply.** No token preserves utility, because
the sensitive thing is a relation, not a value. Nothing enters the vault; nothing is
restored.

### (c) is trivial to detect and shares (b)'s action problem

`RESTRICTED — INTERNAL`, `for internal circulation only`, `OFFICIAL USE ONLY`. A
closed vocabulary, and a departmental one, so it belongs in Government Mode `terms`
rather than shipped code.

But redacting the word `RESTRICTED` from *"this document is RESTRICTED"* is pointless
bordering on absurd. It is a document-level advisory, not a span to replace.

**Shipped anyway, through the existing mechanism.** Government Mode `terms` already
match literal phrases, so the example policy now carries `shouldn't leave the
department`, `for internal circulation only`, `keep this between us`, `do not forward
this`, plus the formal markings. No new detector, no new architecture, tested in
`test/policy.test.ts`.

Two limitations stated in the policy file itself rather than left to be discovered: the
action is wrong-shaped, so these sit at **medium** severity where the pre-send preview
offers one click to send as typed; and matching is **exact**, so `must not leave this
office` does not fire, and departments should expect to add their own wording.

---

## 2. The advisory contract, and what it would cost

`Finding` today is `{ start, end, text, category, severity, detector }` — **every
finding is a substitutable span**, and `scripts/corpus.mjs` scores by span overlap
with a coverage floor. Neither can express "this passage is attributable even with
every name removed."

An advisory finding kind would touch `substitute`, the vault, `restore`, the stats
rollup, the preview, and the corpus scorer. It is a contract change, not a rule.

Three constraints it collides with, each needing an answer before any code:

- **C5 — three UI states, never a fourth.** An advisory plausibly fits as a
  `finding` whose only offered action is *edit the prompt / send anyway*: a new
  finding **kind**, not a new state. Needs confirming, not assuming.
- **Prompt rewriting stays out of scope.** An advisory may flag; it must never
  propose a rephrasing. The spec's reason holds — *"leaks by rephrasing"*.
- **`Detector` has no composition notion.** Co-occurrence depends on another
  detector's output. Rather than widen the interface, it should live inside Layer 2
  as a second pass over that pass's own findings.

---

## 3. Evaluation design for (b)

**The existing corpus method does not transfer.** Three reasons, and they are why
this is not a scaled-up version of G3:

1. **There is no oracle.** Aadhaar-or-not is settled by Verhoeff. *"Is this passage
   sensitive?"* depends on whether the matter is already public, whether the office
   is identifiable, and who is asking. It is a judgement.
2. **Single-annotator labelling is invalid.** The 40-document corpus was labelled by
   the same party that wrote the detectors. For a checksum that is fine. For a
   judgement it cannot distinguish *the detector is wrong* from *the label is
   contested*.
3. **The unit changes.** `scoreDocument` matches spans. Co-occurrence labels a
   passage. The span-overlap scorer must not be reused.

### Corpus

**300–400 passages**, stratified, because the base rate is low and positives must be
sampled rather than awaited:

| Stratum | Count | Purpose |
|---|---|---|
| Designed positives | ~100 | event + org/place, genuinely attributable |
| **Hard negatives** | **~100** | event + org/place but not sensitive: already-public, generic policy, historical |
| Easy negatives | ~100 | ordinary office prose with orgs and places, no event |
| Boundary cases | ~50 | chosen to be genuinely arguable |

**The hard negatives are the whole exercise.** Positives plus easy negatives will
report 95% accuracy and mean nothing, because the false-positive surface is *any*
org or place near *any* event word, and office prose is saturated with both plus
words like `inquiry` and `audit`.

Raw counts, never a rate — same as G3.

### Labelling

- **Three independent annotators per item, minimum.** Two can only establish *that*
  they disagree, never where the majority sits.
- **Blind to detector output.** This is the concrete reason to design the evaluation
  before writing detection code, rather than merely the tidy reason.
- **A rubric fixed before labelling**, reducing the judgement to one operational
  question rather than "is this sensitive?":

  > *If this passage reached a stranger outside the department with every personal
  > name removed, could they identify which office or which matter it concerns, in a
  > way that would expose or embarrass someone?*

  That is answerable, and it captures **attributability**, which is the actual risk.
- **Three-point scale:** clearly attributable / arguable / not attributable. Forcing
  binary hides the cases that matter and inflates apparent agreement.

### Disagreement

- **Measure agreement before computing any detector number.** Krippendorff's alpha
  on the three-point labels. **Below roughly 0.67, the honest output is "this
  category cannot be evaluated as specified" — not a detector score.** Committed to
  in advance.
- **Never majority-vote and then report one accuracy figure.** That launders
  ambiguity into fake ground truth. Instead: unanimous items form the **scoring
  set**; disagreed items form a published **contested set**, described and never
  scored right or wrong.
- **The size of the contested set is a headline result.** If 30% of event+org
  passages are contested among domain experts, that is the finding, and it says the
  detector must be advisory-only and must never auto-redact.
- **Adjudication stays tagged**, and results are reported with and without it.
- **Publish the corpus and per-item labels**, so anyone can disagree using our
  inputs.
- **Pre-register the kill thresholds** before seeing any number: a surfaced-FP
  ceiling on ordinary prose, and a maximum contested fraction.

### One consequence

The event lexicon is itself a policy question — departments differ on what counts as
sensitive. That argues for shipping co-occurrence as a Government Mode capability
with a *local* evaluation harness rather than a shipped detector with a published
rate, and it means evaluation is per-department, which further undermines any single
global number.

---

## 4. The annotator-access question, answered

The evaluation above requires three independent annotators, ideally from the target
domain, none of them the party writing the detector. **That access does not exist.**

- I cannot recruit anyone. There is no serving section officer, clinician or lawyer
  I can contact.
- **I cannot be all three.** Three passes by one mind produce correlated
  judgements — same priors, same blind spots — and the resulting agreement would be
  an artefact of one judgement rather than evidence about many.
- **Synthetic annotator personas would be worse than nothing.** They would
  manufacture a reliability statistic that looks like inter-annotator agreement and
  measures nothing. A fabricated alpha is more damaging than an absent one, because
  it launders a guess into a metric a procurement reviewer would take at face value.
- **One annotator with no reliability claim** leaves the evaluation unable to tell
  detector error from label contest, which was its entire purpose.

**Therefore (b) cannot be evaluated as specified, and the advisory contract — whose
only justification is (b) and (c) — is not built.**

The distinction worth keeping: **(b) is blocked on evidence; (c) is blocked only on a
design decision.** Whether a document contains `RESTRICTED` is a fact, needing no
annotators. So (c) could proceed on design grounds alone — but (c) by itself is thin
justification for changing the `Finding` contract across six modules.

### What unblocks what

| Condition | Unblocks |
|---|---|
| Three domain annotators become available | (b)'s evaluation, then the contract, then (b) |
| (c) is judged valuable on its own | the contract, then (c) — decide the C5 question first |
| Neither | nothing. Hold. |

---

## 5. Probe result — the wide formulation is dead

`npm run probe:cooccurrence`. A measurement, not a detector: it counts co-occurrences
and makes no judgement, so it needed no annotators.

**It found a defect in itself first.** The initial run reported that 0% of clean
corpus documents would fire, and meant nothing by it: **20 of 21 of those sources
contain no ORG or PLACE at all**, because documents written to hold nothing sensitive
turned out to hold no anchors either. Two anchors cannot measure a false-positive
surface. That is this project's recurring failure — a check passing by never running —
arriving through the corpus instead of through the code.

The surface had to be built: `test/probe/ordinary-office-prose.txt`, ten passages of
routine administrative writing that name divisions, districts, courts, hospitals and
firms while containing nothing that identifies anybody. It is self-authored, which is
a real weakness — but the bias runs *against* the finding, since these were written as
negatives and wanted not to fire.

### Result

| Formulation | Ordinary passages firing | Verdict |
|---|---|---|
| within 120 characters | **8 of 10 — 80%** | **CLOSED.** Threshold was 25%, registered in advance |
| same sentence | 1 of 10 — 10% | not closed by the thresholds, but see below |

The window formulation is carried by routine boilerplate: `vigilance` clearance,
`audit objection`, `recovery` of advance, `no inquiry pending`, a patient `admitted`,
firms `debarred`. These are the ordinary furniture of official writing, and a rule
built on proximity to them fires through most of a working day.

### Two things the probe could not do, stated plainly

**Discrimination was not pre-registered, and it fails.** Per anchor, ordinary prose
fires at 5.0% (1 of 20) and the sensitive corpus at 2.3% (1 of 43). Ordinary text
fires *more* than sensitive text, so on this sample the signal carries no information
or carries it backwards. The report text had always said the rates must separate; the
registered thresholds only bounded absolute noise. The omission is recorded rather
than quietly corrected, and the discrimination figures are marked post-hoc in the
probe output.

**The same-sentence variant is unevaluated, not vindicated.** One firing in each
bucket. Nothing at this scale separates 5% from 2%. Escaping a threshold on
single-digit counts is not evidence, and treating it as a pass would be the same error
as reporting a rate from forty documents.

### What this settles

- The **wide formulation is closed on real evidence**, and cheaply.
- The **narrow formulation is not closed**, but settling it needs the labelled corpus
  in section 3, which needs annotators that section 4 establishes are unavailable. So
  **(b) remains closed** — now a far smaller claim than when it was merely blocked.
- A design constraint for anyone revisiting: **same sentence only, never a character
  window.** That is worth more than the verdict itself, because it eliminates the
  version most people would reach for first.

## 6. What could be done now, needing neither

**The base-rate probe — done.** See section 5. It closed the wide formulation and
saved the annotation cost for it entirely. `npm run probe:cooccurrence` reruns it,
and `test/probe/ordinary-office-prose.txt` is the negative surface it needed.

**A fallback for (c), named and not recommended.** Classification markings could ship
today as Government Mode `terms` at `low` severity: silently substituted, no new
architecture, no risk. It is the wrong shape — redacting `RESTRICTED` is odd — but it
is available, and naming it is more useful than pretending the only path is the
expensive one.
