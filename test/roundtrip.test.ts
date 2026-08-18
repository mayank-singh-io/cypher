import { describe, expect, it } from 'vitest';
import { Layer1Detector } from '../src/engine/layer1/layer1.js';
import { restoreWhole } from '../src/engine/twin/restore.js';
import { substitute } from '../src/engine/twin/substitute.js';
import { Vault } from '../src/engine/twin/vault.js';
import { makeAadhaar } from './checksums.test.js';

const layer1 = new Layer1Detector();

function sanitize(text: string, vault: Vault, conversationId: string | null = 'c1') {
  return substitute(text, layer1.detect(text), vault, conversationId);
}

describe('G1 — the round trip', () => {
  it('substitutes out, restores back, and lands on the original', () => {
    const aadhaar = makeAadhaar('23456789012');
    const original =
      `Draft a reply about Aadhaar ${aadhaar}, PAN ABCPE1234F, ` +
      `card 4111111111111111, contact clerk@nic.in on 9876543210.`;

    const { sanitized, reverse } = sanitize(original, new Vault());

    // Nothing identifying survives into the request body.
    for (const value of [aadhaar, 'ABCPE1234F', '4111111111111111', 'clerk@nic.in', '9876543210']) {
      expect(sanitized, `${value} must not be on the wire`).not.toContain(value);
    }
    expect(sanitized).toMatch(/\[AADHAAR_1\]/);

    // The answer comes back readable.
    expect(restoreWhole(sanitized, reverse)).toBe(original);
  });

  it('restores tokens embedded in prose the model wrote around them', () => {
    const vault = new Vault();
    const aadhaar = makeAadhaar('23456789012');
    const { reverse } = sanitize(`Write to Aadhaar holder ${aadhaar}.`, vault);
    const modelSaid =
      'I have drafted the letter. Please confirm the number [AADHAAR_1] before dispatch.';
    expect(restoreWhole(modelSaid, reverse)).toContain(aadhaar);
  });
});

describe('C6 — token consistency', () => {
  it('gives one value one token however many times it appears', () => {
    const vault = new Vault();
    const { sanitized, applied } = sanitize(
      'Mail clerk@nic.in, then remind clerk@nic.in, then cc clerk@nic.in.',
      vault,
    );
    expect(applied).toHaveLength(3);
    expect(sanitized.match(/\[EMAIL_1\]/g)).toHaveLength(3);
    expect(sanitized).not.toContain('EMAIL_2');
  });

  it('gives distinct values distinct tokens', () => {
    const { sanitized } = sanitize('cc a@nic.in and b@nic.in and c@nic.in', new Vault());
    expect(sanitized).toContain('[EMAIL_1]');
    expect(sanitized).toContain('[EMAIL_2]');
    expect(sanitized).toContain('[EMAIL_3]');
  });

  it('holds across turns of the same conversation, which is where it matters', () => {
    const vault = new Vault();
    const turn1 = sanitize('Note for clerk@nic.in about the tender.', vault, 'conv-7');
    const turn2 = sanitize('What did clerk@nic.in ask for again?', vault, 'conv-7');
    expect(turn1.sanitized).toContain('[EMAIL_1]');
    expect(turn2.sanitized).toContain('[EMAIL_1]');
    expect(restoreWhole(turn2.sanitized, turn2.reverse)).toContain('clerk@nic.in');
  });

  it('adopts the server-assigned id so a new conversation keeps its tokens', () => {
    const vault = new Vault();
    // Turn 1 is sent before any conversation id exists.
    const turn1 = sanitize('Ping clerk@nic.in', vault, null);
    vault.adopt('conv-assigned');
    const turn2 = sanitize('Ping clerk@nic.in again', vault, 'conv-assigned');
    expect(turn1.sanitized).toBe('Ping [EMAIL_1]');
    expect(turn2.sanitized).toBe('Ping [EMAIL_1] again');
  });
});

describe('C4 — failure is loud and local', () => {
  it('leaves an unresolved token visible rather than guessing', () => {
    expect(restoreWhole('Signed by [PERSON_9] on Tuesday.', {})).toBe(
      'Signed by [PERSON_9] on Tuesday.',
    );
  });

  it('leaves bracketed text the model invented alone', () => {
    const { reverse } = sanitize('Mail clerk@nic.in', new Vault());
    expect(restoreWhole('Follow [STEP_1] then [STEP_2].', reverse)).toBe(
      'Follow [STEP_1] then [STEP_2].',
    );
  });
});

describe('surfacing', () => {
  it('protects a low-severity match but does not surface it', () => {
    const { applied, surfaced } = sanitize('call 9876543210', new Vault());
    expect(applied.map((f) => f.category)).toContain('PHONE');
    expect(surfaced).toHaveLength(0);
  });
});
