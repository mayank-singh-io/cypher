import { describe, expect, it } from 'vitest';
import { Layer1Detector } from '../src/engine/layer1/layer1.js';
import { resolveOverlaps } from '../src/engine/twin/overlap.js';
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
