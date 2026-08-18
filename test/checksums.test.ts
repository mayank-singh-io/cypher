import { describe, expect, it } from 'vitest';
import { gstinMod36, luhn, verhoeff, verhoeffCheckDigit } from '../src/engine/layer1/checksums.js';

/** Build a Verhoeff-valid 12-digit Aadhaar-shaped number from an 11-digit base. */
export function makeAadhaar(base11: string): string {
  return base11 + String(verhoeffCheckDigit(base11));
}

/** Find the single base-36 character that completes a valid GSTIN. */
export function makeGstin(base14: string): string {
  const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const valid = [...B36].filter((c) => gstinMod36(base14 + c));
  expect(valid).toHaveLength(1);
  return base14 + valid[0]!;
}

describe('verhoeff', () => {
  it('accepts the canonical published example', () => {
    expect(verhoeff('2363')).toBe(true);
  });

  it('rejects a single-digit corruption anywhere in the number', () => {
    const aadhaar = makeAadhaar('23456789012');
    expect(verhoeff(aadhaar)).toBe(true);

    for (let i = 0; i < aadhaar.length; i++) {
      const wrong = ((Number(aadhaar[i]) + 1) % 10).toString();
      const corrupted = aadhaar.slice(0, i) + wrong + aadhaar.slice(i + 1);
      expect(verhoeff(corrupted), `corrupting index ${i} should fail`).toBe(false);
    }
  });

  it('rejects a transposition of adjacent digits', () => {
    const aadhaar = makeAadhaar('98765432101');
    for (let i = 0; i < aadhaar.length - 1; i++) {
      if (aadhaar[i] === aadhaar[i + 1]) continue;
      const swapped =
        aadhaar.slice(0, i) + aadhaar[i + 1] + aadhaar[i] + aadhaar.slice(i + 2);
      expect(verhoeff(swapped), `swapping ${i}/${i + 1} should fail`).toBe(false);
    }
  });

  it('rejects non-numeric input rather than throwing', () => {
    expect(verhoeff('2363A')).toBe(false);
    expect(verhoeff('')).toBe(false);
  });
});

describe('luhn', () => {
  it('accepts published test card numbers', () => {
    for (const card of ['4111111111111111', '5500000000000004', '378282246310005']) {
      expect(luhn(card), card).toBe(true);
    }
  });

  it('rejects a corrupted card number', () => {
    expect(luhn('4111111111111112')).toBe(false);
  });

  it('rejects anything shorter than a card', () => {
    expect(luhn('18')).toBe(false);
  });
});

describe('gstinMod36', () => {
  it('accepts exactly one check character for a given base', () => {
    // 2 state digits + a PAN-shaped block + entity digit + Z.
    expect(makeGstin('27ABCDE1234F1Z')).toHaveLength(15);
  });

  it('rejects the wrong length', () => {
    expect(gstinMod36('27ABCDE1234F1Z')).toBe(false);
  });
});
