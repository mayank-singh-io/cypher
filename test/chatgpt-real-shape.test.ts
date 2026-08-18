import { describe, expect, it } from 'vitest';
import { chatgptAdapter } from '../src/adapters/chatgpt.js';
import { DETECTORS, detect } from '../src/engine/index.js';
import { verhoeffCheckDigit } from '../src/engine/layer1/checksums.js';
import { substitute } from '../src/engine/twin/substitute.js';
import { Vault } from '../src/engine/twin/vault.js';
import { restoreWhole } from '../src/engine/twin/restore.js';

/**
 * The request shape confirmed against a real chatgpt.com session, 2026-08-19, by
 * inspecting the outbound payload in the Network tab.
 *
 * Every other adapter test in this suite uses a shape I reconstructed from
 * knowledge. This one encodes a shape that was actually observed on the wire, which
 * is the difference between "I believe this is right" and "this was right on a
 * particular day". Its job is to make a future ChatGPT redeploy break CI rather than
 * break silently in front of a user.
 *
 * No real identifier appears here. The Aadhaar-shaped value is computed so that it
 * satisfies Verhoeff, because a test fixture is a file that gets copied, pasted and
 * pushed, and this product exists to keep such values off other people's machines.
 */
const AADHAAR_BASE = '48237710224';
const AADHAAR = AADHAAR_BASE + String(verhoeffCheckDigit(AADHAAR_BASE));

/** The observed body shape: messages[0].content.parts[0]. */
const realRequestBody = (prompt: string) => ({
  action: 'next',
  messages: [
    {
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      author: { role: 'user' },
      create_time: 1_771_000_000,
      content: { content_type: 'text', parts: [prompt] },
      metadata: {},
    },
  ],
  conversation_id: '11111111-2222-3333-4444-555555555555',
  parent_message_id: '99999999-8888-7777-6666-555555555555',
  model: 'gpt-5',
  timezone_offset_min: -330,
  history_and_training_disabled: false,
});

describe('the request shape observed on chatgpt.com', () => {
  it('claims the conversation endpoint, in both spellings', () => {
    for (const path of ['/backend-api/conversation', '/backend-api/f/conversation']) {
      expect(chatgptAdapter.claimsRequest(`https://chatgpt.com${path}`, 'POST'), path).toBe(true);
    }
  });

  it('finds the prompt at messages[0].content.parts[0]', () => {
    const body = realRequestBody('Draft a note for Ramesh Kumar.');
    const targets = chatgptAdapter.promptTargets(body);
    expect(targets).toHaveLength(1);
    expect(targets[0]!.get()).toBe('Draft a note for Ramesh Kumar.');
  });

  it('reads the conversation id out of the body, where ChatGPT puts it', () => {
    const body = realRequestBody('x');
    expect(chatgptAdapter.conversationId(body)).toBe('11111111-2222-3333-4444-555555555555');
  });

  it('leaves an assistant message alone', () => {
    const body = realRequestBody('x');
    body.messages[0]!.author.role = 'assistant';
    expect(chatgptAdapter.promptTargets(body)).toEqual([]);
  });
});

describe('G1 as a regression test, on the observed shape', () => {
  it('puts only tokens on the wire and restores both values afterwards', () => {
    // The verified round trip: a name from Layer 2's surname gazetteer and a
    // Verhoeff-valid Aadhaar from Layer 1, in one prompt.
    const prompt = `Draft a note for Ramesh Kumar, Aadhaar ${AADHAAR} `;
    const body = realRequestBody(prompt);
    const target = chatgptAdapter.promptTargets(body)[0]!;

    const { findings } = detect(target.get(), DETECTORS);
    const result = substitute(target.get(), findings, new Vault(), chatgptAdapter.conversationId(body));
    target.set(result.sanitized);

    const onTheWire = JSON.stringify(body);

    // What the provider receives.
    expect(onTheWire).not.toContain('Ramesh Kumar');
    expect(onTheWire).not.toContain(AADHAAR);
    expect(body.messages[0]!.content.parts[0]).toMatch(/\[PERSON_1\]/);
    expect(body.messages[0]!.content.parts[0]).toMatch(/\[AADHAAR_1\]/);

    // What the user reads.
    expect(restoreWhole(result.sanitized, result.reverse)).toBe(prompt);

    // And the count the badge reports.
    expect(result.surfaced.length).toBe(2);
  });

  it('detects a spaced Aadhaar as readily as an unspaced one', () => {
    // Real prompts are typed by people, who group the digits.
    const spaced = `${AADHAAR.slice(0, 4)} ${AADHAAR.slice(4, 8)} ${AADHAAR.slice(8)}`;
    const { findings } = detect(`Aadhaar ${spaced} on file`, DETECTORS);
    const hit = findings.find((f) => f.category === 'AADHAAR');
    expect(hit?.text).toBe(spaced);
    expect(hit?.validated).toBe(true);
  });
});
