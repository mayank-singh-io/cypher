# Contributing to Cypher

Cypher redacts confidential values on the user's own device before a prompt reaches a cloud
AI tool. The contributions that help most are the ones that widen what it can protect
without weakening what it already promises: a new site adapter, or a new identifier
pattern.

## Set up

```sh
git clone https://github.com/mayank-singh-io/cypher.git
cd cypher
npm install
npm run verify
```

`npm run verify` is the whole gate: typecheck, tests, build, and the no-egress check. It must
pass before a pull request is opened, and CI runs the same thing. To try the extension, load
`dist/` at `chrome://extensions` with **Developer mode** on and **Load unpacked**.

Node 24 is what the project is developed and tested on.

## Where things live

| Path | What it is |
|---|---|
| `packages/detect` | The Layer 1 engine, published to npm as [`india-pii`](https://www.npmjs.com/package/india-pii): patterns, checksums, overlap resolution. |
| `src/engine` | Everything else the engine does: Layer 2 (gazetteer and designation triggers), department policy, the vault and substitution. |
| `src/adapters` | One file per AI site. The only code allowed to know a URL path or a JSON shape. |
| `src/interceptor` | The fetch hook that runs in the page's own context. |
| `public/manifest.json` | Which hosts the extension runs on. |
| `test/corpus` | The synthetic corpus the false-positive report is measured on. |
| `docs` | Design notes and procedures. |

`india-pii` resolves to `packages/detect/src` through a tsconfig path, a vitest alias and an
esbuild alias (`scripts/aliases.mjs`), so nothing has to be built before the tests run.

## Two ways to contribute

### A new site adapter

Read [`docs/capturing-a-host.md`](docs/capturing-a-host.md) first, then
[`docs/adding-an-adapter.md`](docs/adding-an-adapter.md). The capture has a viability gate:
if the site sends prompts over a WebSocket, or in a body that cannot be found by field name,
the right outcome is to stop, not to ship a fragile adapter. Open a "New site adapter" issue
with what you captured before writing code.

### A new identifier pattern

Patterns live in `packages/detect/src/patterns.ts`. Open a "New identifier pattern" issue
first. The questions that decide whether a pattern belongs are in the issue form: is there a
checksum, what else is the same shape, and what nearby words would confirm it.

To add one:

1. Add the rule to `PATTERNS`. Prefer a checksum as the validator. Where none exists, use a
   `context` cue so a bare match is demoted rather than surfaced.
2. If it is a new category, add it to `LAYER1_CATEGORIES` in `packages/detect/src/categories.ts`.
   A name may contain only `A-Z` and underscores, because restoration matches tokens like
   `[CATEGORY_1]` and a digit in the name would be substituted but never restored.
3. Register it in `scripts/corpus.mjs` (`COVERED`, `EVIDENCE_CLASS`, `EVIDENCE_NOTE`).
   `test/corpus.test.ts` fails if a category is missing, so a new one cannot ship unreported.
4. Add unit tests in `test/layer1.test.ts`, including values that look right and must **not**
   match.
5. Add corpus documents: some that contain the value, labelled inline as `«CATEGORY:text»`,
   and some "trap" documents that contain things of the same shape that are not it. Then run
   `npm run corpus` and commit the regenerated report.
6. Update `packages/detect/README.md` if the public surface changes. Its examples are run by
   `test/readme-examples.test.ts`.

## Never use real values

**Every value you type, paste, capture or commit must be synthetic.** This applies to test
fixtures, corpus documents, issue descriptions, screenshots, and network captures of a live
site. No real Aadhaar, PAN, card number, phone number, name or email, including your own.

A capture or fixture is a file that gets copied, pushed and indexed. A product built to keep
these values off other people's machines cannot be tested with them.

- Compute valid-looking numbers rather than inventing them: `verhoeffCheckDigit` from
  `india-pii` completes a Verhoeff-valid Aadhaar from eleven digits, and the tests do this
  instead of embedding a literal.
- Use obviously fictional names, and the `.invalid` TLD for email, which is reserved and can
  never resolve: `Ramesh Kumar`, `r.kumar@example.invalid`.
- Redact before you attach. If a screenshot or HAR file might contain anything real, do not
  attach it.

## Standards

- **Claims need evidence, and unverified things are called unverified.** The Claude adapter
  is described as a reconstruction until someone has inspected real claude.ai traffic. Do not
  write "verified" in a comment, test or README unless you observed it, and say when.
- **A suppression rule needs as much scrutiny as a detection rule.** A wrong detection makes
  noise; a wrong suppression hides a real finding from the person who needed it. Record why,
  and measure it in the corpus report.
- **Detection never touches the network.** No telemetry, no runtime fetch, no error
  reporting. `npm run ci:no-egress` checks the built bundle, and every rule in it has a
  planted-violation test. If you add a rule, add the planted violation too.
- **Fail loud, never open.** If something cannot be protected, the user is told. A silent
  pass-through is the worst outcome this product can produce.
- **Do not change detection behaviour in a refactor.** `test/corpus/report.json` is the
  reference: if it changes, the diff must be explained by the change you meant to make.
- Comments explain *why*, including what was tried and what it cost. This codebase keeps its
  reasoning next to the code, and new code should too.

## Pull requests

- One logical change per pull request.
- Run `npm run verify`, and `npm run corpus` if you touched detection.
- Say what you tested by hand, and on which site and date for anything adapter-related.
- Do not commit `dist/`, which is build output.

By contributing you agree that your contribution is licensed under the [MIT](LICENSE) licence.
