import { describe, expect, it } from 'vitest';
import { Layer1Detector, looksHex, resolveOverlaps, shannon } from 'india-pii';
import { makeAadhaar } from './checksums.test.js';

const layer1 = new Layer1Detector();
const categories = (text: string) =>
  resolveOverlaps(layer1.detect(text)).map((f) => f.category);

describe('Layer 1 — Aadhaar', () => {
  it('catches a checksum-valid number, spaced or unspaced', () => {
    const flat = makeAadhaar('23456789012');
    const spaced = `${flat.slice(0, 4)} ${flat.slice(4, 8)} ${flat.slice(8)}`;
    expect(categories(`Aadhaar ${flat} on file`)).toContain('AADHAAR');
    expect(categories(`Aadhaar ${spaced} on file`)).toContain('AADHAAR');
  });

  it('does not flag a twelve-digit order ID that fails the checksum', () => {
    // This is the entire reason checksums are not optional: a bare twelve-digit
    // regex makes the product unusable.
    const bad = '234567890123';
    expect(makeAadhaar('23456789012')).not.toBe(bad);
    expect(categories(`Order ID ${bad} shipped`)).not.toContain('AADHAAR');
  });

  it('does not flag a number starting with 0 or 1', () => {
    // Documented rule, applied in the regex so it costs nothing.
    expect(categories('ref 123456789012 noted')).not.toContain('AADHAAR');
  });
});

describe('Layer 1 — PAN', () => {
  it('treats a documented holder-type code as validated and high severity', () => {
    const found = layer1.detect('PAN ABCPE1234F for the file').find((f) => f.category === 'PAN');
    expect(found?.validated).toBe(true);
    expect(found?.severity).toBe('high');
  });

  it('keeps a PAN-shaped string with an undocumented holder type, at lower severity', () => {
    // PAN has no published checksum, so we cannot discard -- only downgrade.
    const found = layer1
      .detect('PAN records: code ABCXE1234F here')
      .find((f) => f.category === 'PAN');
    expect(found?.validated).toBe(false);
    expect(found?.severity).toBe('medium');
  });

  it('demotes a PAN-shaped code with no nearby cue, but still protects it', () => {
    // A drawing sheet number is shaped exactly like a PAN. With no checksum to
    // appeal to, the surrounding words are the only evidence -- so it is
    // substituted silently rather than interrupting anyone.
    const found = layer1
      .detect('Sheet PWDLK2024A — general arrangement, approach road.')
      .find((f) => f.category === 'PAN');
    expect(found, 'still detected, so still substituted').toBeDefined();
    expect(found?.severity).toBe('low');
  });

  it('surfaces the same shape when the cue is present', () => {
    const found = layer1
      .detect('PAN of the proprietor is PWDLK2024A as furnished.')
      .find((f) => f.category === 'PAN');
    expect(found?.severity).toBe('high');
  });
});

describe('Layer 1 — UPI ID', () => {
  const upi = (text: string) =>
    resolveOverlaps(layer1.detect(text)).filter((f) => f.category === 'UPI').map((f) => f.text);

  it('catches a known suffix with no cue, in any case', () => {
    expect(upi('send it to r.kumar@okaxis today')).toEqual(['r.kumar@okaxis']);
    expect(upi('R.KUMAR@YBL')).toEqual(['R.KUMAR@YBL']);
    expect(upi('Pay r.kumar@oksbi.')).toEqual(['r.kumar@oksbi']);
  });

  it('covers the whole of a mobile-number UPI ID, not just the number', () => {
    const found = resolveOverlaps(layer1.detect('send it to 9876543210@ybl today'));
    expect(found.map((f) => [f.category, f.text])).toEqual([['UPI', '9876543210@ybl']]);
  });

  it('catches an unlisted suffix only beside a cue', () => {
    expect(upi('My UPI ID is r.kumar@examplebank')).toEqual(['r.kumar@examplebank']);
    expect(upi('ask r.kumar@examplebank about it')).toEqual([]);
    expect(upi(`UPI is supported. ${'x '.repeat(60)} run deploy@staging`)).toEqual([]);
  });

  it('leaves email addresses to the email rule', () => {
    for (const email of ['r.kumar@example.invalid', 'r.kumar@upi.example.invalid', 'a+b@paytm.invalid']) {
      expect(categories(`UPI support is at ${email}`), email).toEqual(['EMAIL']);
    }
  });

  it('does not flag mentions, package versions or hosts', () => {
    for (const text of [
      'thanks @paytm and @ybl',
      'npm install react@latest',
      'npm install upi-sdk@latest',
      'npm install upi-sdk@2.1.0',
      'npm install @scope/upi@next',
      'ssh root@localhost',
      'ssh deploy@staging',
    ]) {
      expect(upi(text), text).toEqual([]);
    }
  });
});

describe('Layer 1 — secrets', () => {
  it('catches a private key block across newlines', () => {
    const key = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEA1234567890',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n');
    expect(categories(`deploy with\n${key}\nthanks`)).toContain('PRIVATE_KEY');
  });

  it('catches AWS and GitHub credentials', () => {
    expect(categories('AKIAIOSFODNN7EXAMPLE')).toContain('API_KEY');
    expect(categories(`ghp_${'a'.repeat(36)}`)).toContain('API_KEY');
  });
});

describe('Layer 1 — severity and noise', () => {
  it('keeps an Indian mobile number at low severity so it is never surfaced', () => {
    const found = layer1.detect('call 9876543210 tomorrow').find((f) => f.category === 'PHONE');
    expect(found?.severity).toBe('low');
  });

  it('finds nothing in an ordinary memo', () => {
    const memo =
      'Please arrange for the inspection of the building on Monday and circulate the agenda.';
    expect(layer1.detect(memo)).toEqual([]);
  });
});

describe('Layer 1 — vendor-prefixed credentials', () => {
  // A published prefix is the strongest evidence a secret can carry: self-identifying,
  // no threshold, no cue, and it cannot fire on ordinary prose. There were four of
  // these rules; these are the ones that were missing.
  //
  // Every value below is invented. None is a real credential, and none needs to be:
  // the rule is the prefix plus a length, so a plausible tail is enough to exercise it.
  const CASES: ReadonlyArray<readonly [string, string]> = [
    ['anthropic-key', 'sk-ant-api03-Ab3xY9pQ2rT7uV1wZ5mN8kJ4hG6dF0sL'],
    ['openai-key', 'sk-proj-Ab3xY9pQ2rT7uV1wZ5mN8kJ4hG6dF0sL'],
    ['aws-access-key', 'AKIAIOSFODNN7EXAMPLE'],
    ['github-token', 'ghp_9xKq2mNpR7tWvZ4aB8cD1eF3gH5jL6nP0sQt'],
    ['google-api-key', 'AIza9xKq2mNpR7tWvZ4aB8cD1eF3gH5jL6nP0sQ'],
    ['supabase-key', 'sb_secret_9xKq2mNpR7tWvZ4aB8cD1eF3gH5jL6nP'],
    ['supabase-key', 'sb_publishable_9xKq2mNpR7tWvZ4aB8cD1eF3gH'],
    ['slack-token', 'xoxb-1234567890-1234567890-Ab3xY9pQ2rT7uV1wZ5mN8kJ4'],
    ['stripe-key', 'sk_live_9xKq2mNpR7tWvZ4aB8cD1eF3'],
    ['gitlab-token', 'glpat-9xKq2mNpR7tWvZ4aB8cD'],
    ['huggingface-token', 'hf_9xKq2mNpR7tWvZ4aB8cD1eF3gH5jL6nP0sQ'],
    ['npm-token', 'npm_9xKq2mNpR7tWvZ4aB8cD1eF3gH5jL6nP0sQt'],
  ];

  for (const [id, value] of CASES) {
    it(`catches a ${id}`, () => {
      const found = layer1.detect(`config: TOKEN=${value}`).find((f) => f.category === 'API_KEY');
      expect(found, value).toBeDefined();
      expect(found?.severity).toBe('high');
      // The whole credential, not a prefix of it: a partially covered span is a leak
      // wearing the clothes of a detection.
      expect(found?.text).toBe(value);
    });
  }

  it('names the vendor rule rather than a more general one where they overlap', () => {
    // `sk-ant-…` also satisfies openai-key's `sk-` shape. Both are API_KEY so the token
    // is identical, but the report should say which vendor it was.
    const found = resolveOverlaps(
      layer1.detect('ANTHROPIC_API_KEY=sk-ant-api03-Ab3xY9pQ2rT7uV1wZ5mN8kJ4hG6dF0sL'),
    ).filter((f) => f.category === 'API_KEY');
    expect(found, 'exactly one finding, not two overlapping ones').toHaveLength(1);
    expect(found[0]?.detector).toBe('layer1:anthropic-key');
  });

  it('needs the length, not just the prefix', () => {
    // A bare prefix in prose is not a credential. Someone writing about the format --
    // "keys now start with sb_secret_" -- must not trip an alarm.
    for (const near of [
      'AIzaShort',
      'hf_tooshort',
      'npm_9xKq2mNpR7tWvZ4aB8cD',
      'glpat-short',
      'sb_secret_short',
      'keys now start with sb_secret_ and are longer than the old ones',
      'the sk_test_9xKq2mNpR7tWvZ4aB8cD1eF3 key is not a live one',
    ]) {
      expect(categories(near), near).not.toContain('API_KEY');
    }
  });

  it('does not fire on ordinary prose that merely mentions the vendors', () => {
    const memo =
      'Please raise a ticket with Google and Slack about the npm registry outage, and ' +
      'ask GitLab whether the Stripe webhook was retried.';
    expect(layer1.detect(memo)).toEqual([]);
  });
});

describe('Layer 1 — separators', () => {
  // Every one of these forms was undetected before. Not because the checksum
  // rejected them -- `onlyDigits` strips before validating, and always did -- but
  // because `[ -]?` allowed one ASCII space or hyphen at two fixed offsets, so no
  // candidate was ever produced to strip. A miss here sends a live Aadhaar.
  const SEPARATORS: ReadonlyArray<readonly [string, string]> = [
    ['ASCII space', ' '],
    ['ASCII hyphen', '-'],
    ['tab', '\t'],
    ['NO-BREAK SPACE', '\u00A0'],
    ['FIGURE SPACE', '\u2007'],
    ['THIN SPACE', '\u2009'],
    ['NARROW NO-BREAK SPACE', '\u202F'],
    ['HYPHEN', '\u2010'],
    ['NON-BREAKING HYPHEN', '\u2011'],
    ['FIGURE DASH', '\u2012'],
    ['EN DASH', '\u2013'],
    ['SOFT HYPHEN', '\u00AD'],
    ['ZERO WIDTH SPACE', '\u200B'],
    ['ZERO WIDTH NON-JOINER', '\u200C'],
    ['ZERO WIDTH JOINER', '\u200D'],
    ['ZERO WIDTH NO-BREAK SPACE', '\uFEFF'],
    ['doubled space', '  '],
    ['space beside an invisible', ' \u200B'],
  ];

  const grouped = (twelve: string, sep: string) =>
    `${twelve.slice(0, 4)}${sep}${twelve.slice(4, 8)}${sep}${twelve.slice(8)}`;

  for (const [name, sep] of SEPARATORS) {
    it(`catches an Aadhaar grouped with ${name}`, () => {
      const value = grouped(makeAadhaar('23456789012'), sep);
      const found = layer1.detect(`Aadhaar ${value} on file`).find((f) => f.category === 'AADHAAR');
      expect(found?.validated, 'the checksum still ran and passed').toBe(true);
      // The span must cover the separators too. A match that stopped at the first
      // one would leave `6789 0124` sitting in the outgoing text beside the token,
      // which is a leak that looks like a detection.
      expect(found?.text).toBe(value);
    });
  }

  it('accepts an irregular grouping, not only 4-4-4', () => {
    const flat = makeAadhaar('23456789012');
    const forms = [
      flat.replace(/(\d\d)(?=\d)/g, '$1 '), // 2-2-2-2-2-2
      flat.replace(/(\d{3})(?=\d)/g, '$1 '), // 3-3-3-3
      `${flat.slice(0, 5)} ${flat.slice(5)}`, // 5-7
      `${flat.slice(0, 6)}-${flat.slice(6)}`, // 6-6
    ];
    for (const form of forms) {
      expect(categories(`Aadhaar ${form} noted`), form).toContain('AADHAAR');
    }
  });

  it('still rejects a checksum-invalid number in every separator form', () => {
    // The point of widening the regex is to hand MORE candidates to the checksum,
    // never to trust the shape. If this test ever passes a number, the widening has
    // turned into a twelve-digit-number detector.
    const bad = '234567890123';
    expect(makeAadhaar('23456789012')).not.toBe(bad);
    for (const [name, sep] of SEPARATORS) {
      expect(categories(`Challan ${grouped(bad, sep)} paid`), name).not.toContain('AADHAAR');
    }
  });

  it('does not join groups across a newline or a wide column gap', () => {
    // Both would let one match assemble a number out of parts of three unrelated
    // ones -- a fabricated identifier, which is worse than a miss because it is
    // indistinguishable from a real finding.
    const flat = makeAadhaar('23456789012');
    for (const gap of ['\n', '\r\n', '   ', '    ', '\t\t\t']) {
      expect(categories(`col ${grouped(flat, gap)} col`), JSON.stringify(gap)).not.toContain(
        'AADHAAR',
      );
    }
  });

  it('leaves dot- and comma-separated digits alone, deliberately', () => {
    // Not an oversight. `212.58.244.100` is twelve digits beginning 2-9 and one in
    // ten such addresses passes Verhoeff; Indian digit grouping collides the same
    // way. This is the boundary of the accidental-exposure claim in docs/design.md, and
    // an evader who knows it can step over it.
    expect(categories('host 212.58.244.100 responded')).not.toContain('AADHAAR');
    expect(categories('sanctioned 41,20,000,1234 rupees')).not.toContain('AADHAAR');
  });

  it('catches a phone number written the way people write them', () => {
    // `[6-9]\d{9}` admitted no internal separator at all, so the commonest written
    // form of an Indian mobile was not detected.
    for (const form of ['98765 43210', '987-654-3210', '98765\u00A043210', '+91 98765 43210']) {
      expect(categories(`call ${form} tomorrow`), form).toContain('PHONE');
    }
  });

  it('does not mistake part of a grouped Aadhaar for a phone number', () => {
    // The phone rule got hungrier at the same time, and a ten-digit window inside a
    // grouped twelve-digit number is exactly where that would show up.
    const flat = makeAadhaar('23456789012');
    for (const sep of ['', ' ', '-', '\u00A0']) {
      expect(categories(`Aadhaar ${grouped(flat, sep)} on file`), sep).not.toContain('PHONE');
    }
  });

  it('catches a card number grouped with anything in the class', () => {
    for (const sep of [' ', '-', '\u00A0', '  ', '\u2013']) {
      const value = `4111${sep}1111${sep}1111${sep}1111`;
      const found = layer1.detect(`card ${value} charged`).find((f) => f.category === 'CARD');
      expect(found?.validated, sep).toBe(true);
      expect(found?.text).toBe(value);
    }
  });

  it('is not a backtracking target', () => {
    // Bounded quantifiers throughout, so this is a guard against someone later
    // relaxing {0,2} to * and making the submit path a denial-of-service surface.
    const nasty = [
      `2${' '.repeat(200)}3`,
      '23456789 '.repeat(200),
      `${'2'.repeat(400)}${'x'.repeat(400)}`,
      '2 '.repeat(2000),
      Array(200).fill('7').join(' '),
    ].join('\n');
    const started = performance.now();
    layer1.detect(nasty);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe('entropy', () => {
  it('scores character diversity, which is not the same as being secret', () => {
    expect(shannon('')).toBe(0);
    expect(shannon('a'.repeat(32))).toBe(0);
    expect(shannon('abababababababab')).toBeCloseTo(1, 5);
    // The trap that motivated the whole design: an alphabet is the least random string
    // there is and scores higher than a real key, because every symbol appears once.
    expect(shannon('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ')).toBeGreaterThan(5);
    expect(shannon('sk-proj-Ab3xY9pQ2rT7uV1wZ5mN8kJ4hG6dF0sL')).toBeLessThan(
      shannon('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
    );
  });

  it('knows hex from base64, because the charset caps the score', () => {
    expect(looksHex('e6f2b46e7a1efe15a1f7c1bd3f5fee0d3fd7dc3a')).toBe(true);
    expect(looksHex('E6F2B46E7A1EFE15')).toBe(true);
    expect(looksHex('qX7X6uAqvLfBS2mVIiE7B58rQmFVFCB0hmyC1CGb')).toBe(false);
    // A random hex string cannot exceed 4 bits/char however secret it is, which is why
    // one threshold for both charsets would reject every hex credential.
    expect(shannon('e6f2b46e7a1efe15a1f7c1bd3f5fee0d3fd7dc3a')).toBeLessThan(4);
  });
});

describe('Layer 1 — unbranded secrets', () => {
  const B64 = 'qX7X6uAqvLfBS2mVIiE7B58rQmFVFCB0hmyC1CGb';
  const HEX = 'e6f2b46e7a1efe15a1f7c1bd3f5fee0d3fd7dc3a';
  const secrets = (text: string) =>
    layer1.detect(text).filter((f) => f.category === 'SECRET');

  it('catches a vendorless secret when a word nearby says what it is', () => {
    const found = secrets(`gateway API_KEY=${B64} in staging`);
    expect(found).toHaveLength(1);
    expect(found[0]?.text).toBe(B64);
    expect(found[0]?.severity).toBe('high');
    expect(found[0]?.validated).toBe(true);
  });

  it('catches a hex HMAC, which a base64 threshold would have rejected', () => {
    expect(secrets(`webhook signing secret ${HEX} rotated`)).toHaveLength(1);
  });

  it('finds nothing when no cue is near, even at maximum entropy', () => {
    // The cost of the design, asserted rather than described. The corpus carries a
    // labelled example of this so the miss is counted every run.
    expect(secrets(`the value ${B64} appears on its own line`)).toEqual([]);
  });

  it('does not accept a cue from elsewhere in the document', () => {
    // `distant` is 'drop' for this rule. A cue three paragraphs away vouches for
    // nothing: allowing it would turn every content hash in a code review into a
    // finding, because such documents always mention a key somewhere.
    const far = `Please rotate the API key next week.\n\n${'filler. '.repeat(20)}\n\nBundle ${B64} shipped.`;
    expect(secrets(far)).toEqual([]);
  });

  it('is not fooled by high-diversity strings that are not secrets', () => {
    // Every one of these is over the entropy bar. The cue requirement is what stops
    // them, which is the point: this is a cue rule with an entropy filter.
    const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    expect(shannon(alphabet), 'over the bar, so entropy is not what saves us').toBeGreaterThan(4);
    for (const text of [
      `the check-digit table is ${alphabet} in the validator`,
      'commit 9f6e16a4c2b81de3057af6c9e1d84b2073fa5c6e on the release branch',
      'trace id 3f2a9c14-7b85-4e03-9d61-c8a475e2b09f from the log',
      'bundle main.9f2ac41e7b83d05c.js and vendor.4e18b7c02a95df36.js',
    ]) {
      expect(secrets(text), text.slice(0, 40)).toEqual([]);
    }
  });

  it('yields to a precise rule rather than competing with it', () => {
    // resolveOverlaps ranks a validated finding +4 above an unvalidated one, and every
    // vendor rule is unvalidated. Without the supplementary filter this heuristic would
    // outrank and evict them all.
    const ghp = 'ghp_9xKq2mNpR7tWvZ4aB8cD1eF3gH5jL6nP0sQt';
    const found = layer1.detect(`GITHUB_TOKEN=${ghp}`);
    expect(found.filter((f) => f.category === 'SECRET')).toEqual([]);
    expect(found.filter((f) => f.detector === 'layer1:github-token')).toHaveLength(1);
  });

  it('never takes a span inside a PEM block', () => {
    // The measured failure this guards: one base64 line inside the armour would evict
    // the PRIVATE_KEY finding covering the whole block, and a fractionally covered
    // label is scored as a leak, not as protection.
    const pem = [
      '-----BEGIN OPENSSH PRIVATE KEY-----',
      'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gt',
      'ZWQyNTUxOQAAACBxTkqvR2mJ8dW4pL9sZ0nC7vB3xF6hG1yU5aQ2rT8uVwAAAJhSt6UH',
      '-----END OPENSSH PRIVATE KEY-----',
    ].join('\n');
    const found = resolveOverlaps(layer1.detect(`private key follows\n${pem}`));
    expect(found.filter((f) => f.category === 'SECRET')).toEqual([]);
    const pk = found.filter((f) => f.category === 'PRIVATE_KEY');
    expect(pk).toHaveLength(1);
    expect(pk[0]?.text.startsWith('-----BEGIN'), 'the whole armoured block, not one line').toBe(
      true,
    );
  });

  it('never takes a segment of a JWT', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkbWluIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const found = resolveOverlaps(layer1.detect(`bearer token ${jwt}`));
    expect(found.filter((f) => f.category === 'SECRET')).toEqual([]);
    expect(found.filter((f) => f.category === 'JWT')).toHaveLength(1);
  });
});

describe('overlap resolution', () => {
  it('keeps the checksum-validated finding when two rules claim one span', () => {
    // A Luhn-valid 16-digit card is also long enough for the card rule alone,
    // but overlapping claims must collapse to exactly one substitution.
    const found = resolveOverlaps(layer1.detect('card 4111111111111111 charged'));
    const spans = found.filter((f) => f.text.includes('4111'));
    expect(spans).toHaveLength(1);
    expect(spans[0]?.validated).toBe(true);
  });

  it('never returns two findings covering the same character', () => {
    const aadhaar = makeAadhaar('23456789012');
    const text = `Aadhaar ${aadhaar}, card 4111111111111111, pan ABCPE1234F, ph 9876543210`;
    const found = resolveOverlaps(layer1.detect(text));
    for (let i = 1; i < found.length; i++) {
      expect(found[i]!.start).toBeGreaterThanOrEqual(found[i - 1]!.end);
    }
  });
});
