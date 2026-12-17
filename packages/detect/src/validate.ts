import { gstinMod36, luhn, verhoeff } from './checksums.js';
import { PAN_HOLDER_TYPES } from './patterns.js';

const onlyDigits = (s: string) => s.replace(/\D/g, '');

/**
 * Is this value well-formed, by the same test the detector applies?
 *
 * Two kinds of check live here, and they are not the same strength:
 *
 * - `aadhaar`, `card` and `gstin` verify a **checksum**. A random value passes one time in
 *   ten at most, so a pass is real evidence.
 * - `pan` and `ifsc` check **format only**. Neither has a published checksum, so a pass says
 *   the value is shaped like one, nothing more. A drawing sheet number can be shaped like a PAN.
 *
 * Even a checksum pass means only that the number is well-formed -- not that it was ever
 * issued to anyone, and not that it belongs to whoever you are looking at.
 */
export const validate = {
  /** Checksum. Twelve digits, first 2-9, Verhoeff-valid. Spaces, hyphens and the like are ignored. */
  aadhaar: (value: string): boolean => {
    const d = onlyDigits(value);
    return /^[2-9]\d{11}$/.test(d) && verhoeff(d);
  },

  /** Checksum. 12 to 19 digits passing Luhn. Separators are ignored. */
  card: (value: string): boolean => {
    const d = onlyDigits(value);
    return d.length >= 12 && d.length <= 19 && luhn(d);
  },

  /**
   * Format only -- this does not verify a PAN. Ten characters shaped AAAAA9999A whose fourth
   * is one of the documented holder-type codes. The tenth character is a check letter, but
   * its algorithm is not published, so there is nothing further to test.
   */
  pan: (value: string): boolean =>
    /^[A-Z]{5}\d{4}[A-Z]$/.test(value) && PAN_HOLDER_TYPES.has(value[3]!),

  /**
   * Format only -- this does not verify an IFSC. Eleven characters shaped AAAA0XXXXXX: four
   * letters, a literal zero, six alphanumerics. No checksum exists, and whether the branch
   * is real needs the RBI list, which this package does not carry.
   */
  ifsc: (value: string): boolean => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(value),

  /** Checksum. Fifteen characters in GSTIN shape with a correct mod-36 check character. */
  gstin: (value: string): boolean =>
    /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value) && gstinMod36(value),

  /** The raw checksums, for callers that have already stripped and shaped their input. */
  verhoeff,
  luhn,
  gstinMod36,
};
