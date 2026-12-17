# india-pii

Detect and redact Indian personal identifiers and API secrets in text, using the
real checksums rather than just regular expressions.

- Checksum-validated: **Aadhaar** (Verhoeff), **GSTIN** (mod-36), **payment cards** (Luhn)
- Format only, no published checksum: **PAN** (holder-type rule), **IFSC** and **UPI ID**
  (known payment-app suffix, or a nearby word such as "UPI")
- **API keys and secrets**: vendor-prefixed tokens, JWTs, PEM private keys, and unbranded secrets near a cue word
- **Email** and **phone**
- Zero runtime dependencies. ESM, CommonJS and TypeScript types. `sideEffects: false`, so it tree-shakes.
- Never touches the network.

This is the detection engine behind [Cypher](https://github.com/mayank-singh-io/cypher), a browser
extension that redacts prompts before they reach cloud AI tools.

## Install

```sh
npm install india-pii
```

## Detect

```ts
import { detect } from 'india-pii';

const findings = detect('Aadhaar 234567890124, PAN ABCPE1234F, mail asha@example.in');

for (const f of findings) {
  console.log(f.category, f.text, f.severity, f.validated);
}
// AADHAAR 234567890124 high true
// PAN ABCPE1234F high true
// EMAIL asha@example.in medium undefined
```

Each finding has `start` and `end` offsets into the text you passed, the matched `text`, its
`category`, a `severity`, and `validated: true` when a checksum or documented structural rule
confirmed it. Findings never overlap and come back in document order.

`severity` is advice about whether a person is worth interrupting. It is not a filter: a `low`
finding is still a finding, and `redact` replaces it anyway.

## Redact

```ts
import { redact } from 'india-pii';

const { redacted, reverse } = redact(
  'Aadhaar 234567890124, PAN ABCPE1234F, again 234567890124.',
);

console.log(redacted);
// Aadhaar [AADHAAR_1], PAN [PAN_1], again [AADHAAR_1].

console.log(reverse);
// { '[AADHAAR_1]': '234567890124', '[PAN_1]': 'ABCPE1234F' }
```

The same value gets the same token within one call. `reverse` maps each token back to its
original, so you can restore the text after the redacted version has made a round trip.

## Validate

The `validate` helpers apply the same test the detector does, to a value you already have:

```ts
import { validate } from 'india-pii';

validate.aadhaar('2345 6789 0124'); // true
validate.aadhaar('234567890123'); // false
validate.card('4111 1111 1111 1111'); // true
validate.gstin('27AAPFU0939F1ZV'); // true
validate.pan('ABCPE1234F'); // true
validate.pan('ABCXE1234F'); // false
validate.ifsc('HDFC0001234'); // true
validate.ifsc('HDFC1001234'); // false
```

These are two different strengths of check:

| Helper | What it tests | Strength |
|---|---|---|
| `aadhaar` | 12 digits, first digit 2-9, Verhoeff checksum | checksum |
| `card` | 12-19 digits, Luhn checksum | checksum |
| `gstin` | 15 characters, mod-36 check character | checksum |
| `pan` | `AAAAA9999A` shape, 4th character a documented holder type | **format only** |
| `ifsc` | `AAAA0XXXXXX` shape | **format only** |

`pan` and `ifsc` do **not** verify anything. Neither has a published checksum, so `true` means
"shaped like one". Even a checksum pass means only that the number is well-formed, not that it was
ever issued to anyone. The raw checksums are there too, for input you have already shaped:
`validate.verhoeff`, `validate.luhn` and `validate.gstinMod36`.

## CommonJS

```js
const { detect, redact } = require('india-pii');
```

## Categories and types

```ts
import { LAYER1_CATEGORIES, type Layer1Category, type Finding, type Severity } from 'india-pii';
```

`LAYER1_CATEGORIES` is a runtime array of every category this package emits, and `Layer1Category`
is derived from it. `Finding` is generic over its category (`Finding<C extends string = Layer1Category>`),
so code with detectors of its own can spread `LAYER1_CATEGORIES`, add its categories, and widen the
type instead of retyping the list.

`Layer1Detector`, `PATTERNS` and `resolveOverlaps` are exported for callers that want the raw,
unresolved findings or their own rule list.

## What it does not do

- It finds **identifiers and secrets**, not names, places or organisations. Those need a gazetteer
  and live in Cypher, not here.
- PAN has no published checksum, so a PAN-shaped string is only as certain as its shape plus a
  nearby cue word. Findings without that cue are demoted to `low`, never dropped.
- An unbranded secret with no cue word near it is not detected.
- It does not stop someone who is deliberately evading it. It exists to catch the accidental case:
  a value pasted without a second thought.

## Licence

MIT
