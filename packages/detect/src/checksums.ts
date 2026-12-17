/**
 * Checksums are not optional. A bare twelve-digit regex flags phone numbers and
 * order IDs, and that false-positive rate makes the product unusable.
 */

// Dihedral group D5 multiplication table.
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
] as const;

// Permutation table.
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
] as const;

const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9] as const;

function digits(s: string): number[] | null {
  const out: number[] = [];
  for (const ch of s) {
    const d = ch.charCodeAt(0) - 48;
    if (d < 0 || d > 9) return null;
    out.push(d);
  }
  return out.length > 0 ? out : null;
}

/** Verhoeff check, as used by Aadhaar. Input must be digits only, check digit last. */
export function verhoeff(numeric: string): boolean {
  const ds = digits(numeric);
  if (!ds) return false;
  let c = 0;
  for (let i = 0; i < ds.length; i++) {
    const digit = ds[ds.length - 1 - i]!;
    c = D[c]![P[i % 8]![digit]!]!;
  }
  return c === 0;
}

/** Produce the Verhoeff check digit for a base (no check digit). Used to build test fixtures. */
export function verhoeffCheckDigit(base: string): number {
  const ds = digits(base);
  if (!ds) throw new Error('verhoeffCheckDigit: non-numeric input');
  let c = 0;
  for (let i = 0; i < ds.length; i++) {
    const digit = ds[ds.length - 1 - i]!;
    c = D[c]![P[(i + 1) % 8]![digit]!]!;
  }
  return INV[c]!;
}

/** Luhn mod-10, as used by payment cards. */
export function luhn(numeric: string): boolean {
  const ds = digits(numeric);
  if (!ds || ds.length < 12) return false;
  let sum = 0;
  let double = false;
  for (let i = ds.length - 1; i >= 0; i--) {
    let d = ds[i]!;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** GSTIN mod-36 check character over the first 14 characters. */
export function gstinMod36(gstin: string): boolean {
  if (gstin.length !== 15) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = B36.indexOf(gstin[i]!);
    if (v < 0) return false;
    const factor = i % 2 === 0 ? 1 : 2;
    const p = v * factor;
    sum += Math.floor(p / 36) + (p % 36);
  }
  const expected = (36 - (sum % 36)) % 36;
  return B36[expected] === gstin[14];
}
