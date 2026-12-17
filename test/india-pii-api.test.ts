import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as api from 'india-pii';
import { detect, redact, validate, verhoeffCheckDigit } from 'india-pii';

const aadhaar = (base11: string) => base11 + String(verhoeffCheckDigit(base11));
const AADHAAR = aadhaar('23456789012');

describe('india-pii: detect', () => {
  it('returns resolved findings in document order', () => {
    const found = detect(`PAN ABCPE1234F, Aadhaar ${AADHAAR}`);
    expect(found.map((f) => f.category)).toEqual(['PAN', 'AADHAAR']);
    for (let i = 1; i < found.length; i++) expect(found[i]!.start).toBeGreaterThanOrEqual(found[i - 1]!.end);
  });

  it('returns nothing for ordinary text', () => {
    expect(detect('The meeting is at 3pm in room 4.')).toEqual([]);
  });
});

describe('india-pii: redact', () => {
  it('replaces each finding with a numbered token and can be reversed', () => {
    const text = `Aadhaar ${AADHAAR}, PAN ABCPE1234F, again ${AADHAAR}.`;
    const r = redact(text);
    expect(r.redacted).toBe('Aadhaar [AADHAAR_1], PAN [PAN_1], again [AADHAAR_1].');
    let restored = r.redacted;
    for (const [token, value] of Object.entries(r.reverse)) restored = restored.split(token).join(value);
    expect(restored).toBe(text);
  });

  it('numbers distinct values of one category separately', () => {
    const other = aadhaar('34567890123');
    const r = redact(`${AADHAAR} then ${other}`);
    expect(r.redacted).toBe('[AADHAAR_1] then [AADHAAR_2]');
  });

  it('leaves text with nothing in it untouched', () => {
    expect(redact('nothing to see').redacted).toBe('nothing to see');
  });
});

describe('india-pii: validate', () => {
  it('agrees with the detector on what counts as a validated value', () => {
    expect(validate.aadhaar(AADHAAR)).toBe(true);
    expect(validate.aadhaar(`${AADHAAR.slice(0, 4)} ${AADHAAR.slice(4, 8)} ${AADHAAR.slice(8)}`)).toBe(true);
    expect(validate.aadhaar('234567890123')).toBe(false);
    expect(validate.aadhaar('123456789012')).toBe(false); // first digit 1
    expect(validate.card('4111 1111 1111 1111')).toBe(true);
    expect(validate.card('4111 1111 1111 1112')).toBe(false);
    expect(validate.pan('ABCPE1234F')).toBe(true);
    expect(validate.pan('ABCXE1234F')).toBe(false); // X is not a holder-type code
    expect(validate.gstin('27AAPFU0939F1ZV')).toBe(true);
    expect(validate.gstin('27AAPFU0939F1ZA')).toBe(false);
    expect(validate.ifsc('HDFC0001234')).toBe(true);
    expect(validate.ifsc('HDFC1001234')).toBe(false); // fifth character must be 0
    expect(validate.ifsc('hdfc0001234')).toBe(false);
  });
});

/**
 * The published artefact is built by tsup, not by the aliases the rest of the suite uses,
 * so this builds it for real -- into a temp directory, leaving packages/detect/dist alone --
 * and loads the CommonJS output the way a consumer's require() would.
 */
describe('india-pii: built package', () => {
  const pkgDir = fileURLToPath(new URL('../packages/detect/', import.meta.url));
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  let out: string;

  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'india-pii-'));
    const tsup = createRequire(import.meta.url).resolve('tsup/dist/cli-default.js');
    execFileSync(process.execPath, [tsup, '--out-dir', out, '--no-dts', '--silent'], { cwd: pkgDir });
  }, 60_000);

  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('loads as CommonJS with the same behaviour as the source', () => {
    const cjs = createRequire(import.meta.url)(join(out, 'index.cjs'));
    expect(cjs.redact('PAN ABCPE1234F').redacted).toBe('PAN [PAN_1]');
    expect(cjs.validate.luhn('4111111111111111')).toBe(true);
    expect(Object.keys(cjs).sort()).toEqual(Object.keys(api).sort());
  });

  it('emits the files the exports map points at', () => {
    const built = readdirSync(out);
    expect(built).toContain(pkg.exports['.'].import.default.replace('./dist/', ''));
    expect(built).toContain(pkg.exports['.'].require.default.replace('./dist/', ''));
  });

  it('has no runtime dependencies, and tsup is a devDependency only', () => {
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.peerDependencies).toBeUndefined();
    expect(pkg.devDependencies.tsup).toBeDefined();
  });
});
