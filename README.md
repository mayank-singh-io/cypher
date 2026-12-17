# Cypher

Cypher is a browser extension that redacts names, ID numbers and other confidential values on your own device before a prompt reaches a cloud AI tool, then restores them locally in the answer.

<p align="center"><img src="docs/assets/redact-restore.gif" alt="Animation in five steps: a prompt naming a person, a place, an Aadhaar number and an email is written; Cypher highlights those four values on the device; the provider receives only placeholders such as [PERSON_1] and [AADHAAR_1]; it replies using the placeholders; and Cypher restores the real values in the reply on the device." width="720"></p>
<p align="center"><sub>Illustration, not a screen recording: the real Cypher detection, substitution and restore code running on a mock chat page. The provider's reply is scripted, and every value shown is synthetic.</sub></p>

**Works on:** ChatGPT (chatgpt.com), verified on real traffic. Claude (claude.ai), implemented but not yet verified on real traffic. Gemini, Copilot, DeepSeek, Perplexity and Grok are not covered, and Cypher says so with a notice on those sites rather than staying silent.

**Detects:**

- Indian identifiers: Aadhaar, PAN, GSTIN, IFSC and payment card numbers. Aadhaar, card and GSTIN are checked against their checksums; PAN and IFSC have none published, so they are matched by format.
- Credentials: API keys, JWTs, PEM private keys and other secrets.
- Email addresses and phone numbers.
- Names, organisations, places and official designations, matched against built-in word lists. A list cannot recognise a name it has never seen.
- A department's own file-number formats and codenames, supplied as a policy file (Government Mode).

Detection makes no network requests: there is no telemetry, no model download and no error reporting, and `npm run ci:no-egress` checks the built extension for it.

## Try it

1. Download the zip from the [latest release](https://github.com/mayank-singh-io/cypher/releases/latest) and unzip it.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (the one containing `manifest.json`).

**Build from source:** `npm install && npm run verify` (typecheck, tests, build, no-egress check). The extension is built into `dist/`.

## The detection engine, on its own

[![npm version](https://img.shields.io/npm/v/india-pii.svg)](https://www.npmjs.com/package/india-pii)

The Layer 1 engine behind Cypher is published as [`india-pii`](https://www.npmjs.com/package/india-pii): Aadhaar, PAN, GSTIN, IFSC, cards, API keys and other secrets, with real checksums where one exists. Zero dependencies, ESM and CommonJS. Its source is in [`packages/detect`](packages/detect).

```sh
npm install india-pii
```

Licensed under [MIT](LICENSE).

---

## Design notes

The reasoning behind Cypher is in [docs/design.md](docs/design.md): what it protects against and, as plainly, what it does not; the constraints it is built to (detection never touches the network, the mapping never persists, failure is loud and never open); how detection is measured on a committed, synthetic corpus with raw counts instead of a headline percentage; the three-tier self-test and its warnings; the two site adapters; and the known gaps. In short, Cypher protects against accidental exposure, not a determined insider, and anything not yet verified on real traffic, such as the Claude adapter, is called unverified.
