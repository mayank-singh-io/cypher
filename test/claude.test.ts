import { describe, expect, it } from 'vitest';
import { chatgptAdapter } from '../src/adapters/chatgpt.js';
import { claudeAdapter } from '../src/adapters/claude.js';
import { ADAPTERS, ADAPTER_HOSTS, adapterForHost } from '../src/adapters/registry.js';
import type { SiteAdapter } from '../src/adapters/types.js';
import { restoreStream } from '../src/interceptor/stream.js';

const REVERSE = {
  '[PERSON_1]': 'Inspector Sharma',
  '[PERSON_2]': 'Tehsildar Verma',
  '[AADHAAR_1]': '234567890128',
};

const ORG = 'a1b2c3d4-1111-2222-3333-444455556666';
const CONV = 'ffffeeee-dddd-cccc-bbbb-aaaa99998888';
const COMPLETION_URL = `https://claude.ai/api/organizations/${ORG}/chat_conversations/${CONV}/completion`;

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let out = '';
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    out += decoder.decode(chunk, { stream: true });
  }
  return out + decoder.decode();
}

/** Reassemble the assistant text the way the Claude client does. */
function assemble(sse: string): string {
  let text = '';
  for (const line of sse.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const frame = JSON.parse(payload) as Record<string, unknown>;
      if (typeof frame.completion === 'string') text += frame.completion;
      const delta = frame.delta as Record<string, unknown> | undefined;
      if (delta && typeof delta.text === 'string') text += delta.text;
    } catch {
      /* not JSON */
    }
  }
  return text;
}

const DELTAS = [
  'Noted. ',
  'I have written to [PERSON_1] ',
  'and copied [PERSON_2]. ',
  'The number [AADHAAR_1] is on file.',
];
const EXPECTED =
  'Noted. I have written to Inspector Sharma and copied Tehsildar Verma. ' +
  'The number 234567890128 is on file.';

const legacySse = (deltas: string[]) =>
  `${deltas
    .map((c) => `event: completion\ndata: ${JSON.stringify({ type: 'completion', completion: c })}\n\n`)
    .join('')}event: done\ndata: {"type":"done"}\n\n`;

const blockSse = (deltas: string[]) =>
  `${deltas
    .map(
      (t) =>
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: t },
        })}\n\n`,
    )
    .join('')}event: message_stop\ndata: {"type":"message_stop"}\n\n`;

describe('the adapter interface held for a second host', () => {
  it('registers Claude and stops warning about it', () => {
    expect(adapterForHost('claude.ai')).toBe(claudeAdapter);
    expect(ADAPTERS).toHaveLength(2);
    // That it is no longer WARNED about is asserted in test/host-coverage.test.ts,
    // which reads the manifest -- the only place the warn-only set actually lives.
    expect(ADAPTER_HOSTS).toContain('claude.ai');
  });

  it('gives both adapters the same shape', () => {
    const keys = (a: SiteAdapter) => Object.keys(a).sort();
    expect(keys(claudeAdapter)).toEqual(keys(chatgptAdapter));
  });

  it('claims only the completion endpoints, and only on POST', () => {
    expect(claudeAdapter.claimsRequest(COMPLETION_URL, 'POST')).toBe(true);
    expect(claudeAdapter.claimsRequest(`${COMPLETION_URL.replace('/completion', '/retry_completion')}`, 'POST')).toBe(true);
    expect(claudeAdapter.claimsRequest(COMPLETION_URL, 'GET')).toBe(false);
    expect(
      claudeAdapter.claimsRequest(`https://claude.ai/api/organizations/${ORG}/chat_conversations`, 'POST'),
    ).toBe(false);
  });
});

describe('the conversation id had to come from the URL, not the body', () => {
  // The one place the first interface was wrong. ChatGPT puts the id in the body,
  // Claude puts it in the path, so a body-only signature returned null for every
  // Claude turn -- giving each one a fresh vault and silently breaking C6 across a
  // thread. This is the regression test for that.
  it('reads the id out of the path', () => {
    expect(claudeAdapter.conversationId({}, COMPLETION_URL)).toBe(CONV);
  });

  it('returns null with no url rather than pretending', () => {
    expect(claudeAdapter.conversationId({ conversation_id: 'nope' })).toBe(null);
  });

  it('leaves ChatGPT reading the body, as before', () => {
    expect(chatgptAdapter.conversationId({ conversation_id: 'c-1' }, COMPLETION_URL)).toBe('c-1');
  });
});

describe('prompt extraction', () => {
  it('finds the classic single prompt string', () => {
    const body = { prompt: 'Aadhaar 234567890128 please', parent_message_uuid: 'x' };
    const targets = claudeAdapter.promptTargets(body);
    expect(targets).toHaveLength(1);
    expect(targets[0]!.get()).toBe('Aadhaar 234567890128 please');
    targets[0]!.set('Aadhaar [AADHAAR_1] please');
    expect(body.prompt).toBe('Aadhaar [AADHAAR_1] please');
  });

  it('finds text blocks in the newer messages shape', () => {
    const body = {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'not ours' }] },
      ],
    };
    expect(claudeAdapter.promptTargets(body).map((t) => t.get())).toEqual(['first', 'second']);
  });

  it('finds a plain string message content', () => {
    const body = { messages: [{ role: 'user', content: 'hello' }] };
    expect(claudeAdapter.promptTargets(body).map((t) => t.get())).toEqual(['hello']);
  });

  it('claims nothing from a body it does not recognise', () => {
    expect(claudeAdapter.promptTargets({ attachments: [] })).toEqual([]);
  });
});

describe('restoration over the Claude stream, at every byte boundary', () => {
  for (const [name, build] of [
    ['legacy completion events', legacySse],
    ['content_block_delta events', blockSse],
  ] as const) {
    describe(name, () => {
      const raw = build(DELTAS);

      it('is correct however the bytes are split in two', async () => {
        for (let i = 0; i <= raw.length; i++) {
          const out = await readAll(
            restoreStream(streamOf([raw.slice(0, i), raw.slice(i)]), claudeAdapter, REVERSE),
          );
          expect(assemble(out), `split at ${i}`).toBe(EXPECTED);
        }
      });

      it('is correct one character at a time', async () => {
        const out = await readAll(restoreStream(streamOf([...raw]), claudeAdapter, REVERSE));
        expect(assemble(out)).toBe(EXPECTED);
      });

      it('keeps the event lines intact', async () => {
        const out = await readAll(restoreStream(streamOf([raw]), claudeAdapter, REVERSE));
        expect(out).toContain('event: ');
      });
    });
  }

  it('flushes trailing held-back text on a frame the client will accept', async () => {
    // A token ends the stream, so the holdback has no later frame to ride on. The
    // synthetic frame must carry an event line as well as a data line, which is
    // where the ChatGPT shape would not have worked.
    const raw = legacySse(['The officer is ', '[PERSON_1]']);
    const out = await readAll(restoreStream(streamOf([raw]), claudeAdapter, REVERSE));
    expect(assemble(out)).toBe('The officer is Inspector Sharma');
    expect(out).toContain('event: completion');
  });

  it('restores a whole content block without duplicating it', async () => {
    const raw =
      `event: content_block_start\ndata: ${JSON.stringify({
        type: 'content_block_start',
        content_block: { type: 'text', text: 'Hello [PERSON_1]' },
      })}\n\n`;
    const out = await readAll(restoreStream(streamOf([raw]), claudeAdapter, REVERSE));
    expect(out).toContain('Hello Inspector Sharma');
    expect(out).not.toContain('[PERSON_1]');
  });

  it('re-serialises through JSON so a value needing escapes cannot corrupt a frame', async () => {
    const reverse = { '[ORG_1]': 'the "Public Works" dept.\\Div 2\nline two' };
    const raw = legacySse(['Sent to ', '[ORG_1]', ' today.']);
    const out = await readAll(restoreStream(streamOf([raw]), claudeAdapter, reverse));
    for (const line of out.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      expect(() => JSON.parse(payload), payload).not.toThrow();
    }
    expect(assemble(out)).toBe(`Sent to ${reverse['[ORG_1]']} today.`);
  });
});
