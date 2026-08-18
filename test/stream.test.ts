import { describe, expect, it } from 'vitest';
import { chatgptAdapter } from '../src/adapters/chatgpt.js';
import { StreamRestorer } from '../src/engine/twin/restore.js';
import { restoreStream } from '../src/interceptor/stream.js';

const REVERSE = {
  '[PERSON_1]': 'Inspector Sharma',
  '[PERSON_2]': 'Tehsildar Verma',
  '[AADHAAR_1]': '234567890128',
};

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

/** Concatenate every appended delta, which is what the host application does. */
function assembleDeltas(sse: string): string {
  let text = '';
  for (const line of sse.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]' || payload.length === 0) continue;
    try {
      const frame = JSON.parse(payload) as Record<string, unknown>;
      if (typeof frame.v === 'string') text += frame.v;
    } catch {
      /* not a JSON frame */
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

function sseFor(deltas: string[]): string {
  const frames = deltas.map((v, i) =>
    i === 0
      ? `data: ${JSON.stringify({ p: '/message/content/parts/0', o: 'append', v })}\n\n`
      : `data: ${JSON.stringify({ v })}\n\n`,
  );
  return frames.join('') + 'data: [DONE]\n\n';
}

describe('StreamRestorer — holdback', () => {
  it('reassembles a token split across pushes', () => {
    const r = new StreamRestorer(REVERSE);
    const out = r.push('to [PER') + r.push('SON_1] today') + r.flush();
    expect(out).toBe('to Inspector Sharma today');
  });

  it('reassembles a token split one character at a time', () => {
    const r = new StreamRestorer(REVERSE);
    let out = '';
    for (const ch of 'call [PERSON_2] now') out += r.push(ch);
    out += r.flush();
    expect(out).toBe('call Tehsildar Verma now');
  });

  it('releases a long bracketed run rather than stalling on it', () => {
    const r = new StreamRestorer(REVERSE);
    const prose = `[${'x'.repeat(80)}`;
    const out = r.push(prose) + r.flush();
    expect(out).toBe(prose);
  });

  it('emits an unresolved token verbatim at end of stream (C4)', () => {
    const r = new StreamRestorer(REVERSE);
    const out = r.push('signed by [PERSON') + r.push('_9]') + r.flush();
    expect(out).toBe('signed by [PERSON_9]');
  });
});

describe('SSE restoration — every chunk boundary', () => {
  const raw = sseFor(DELTAS);

  it('is correct however the bytes happen to be split in two', async () => {
    for (let i = 0; i <= raw.length; i++) {
      const out = await readAll(
        restoreStream(streamOf([raw.slice(0, i), raw.slice(i)]), chatgptAdapter, REVERSE),
      );
      expect(assembleDeltas(out), `split at ${i}`).toBe(EXPECTED);
    }
  });

  it('is correct when delivered one character at a time', async () => {
    const out = await readAll(restoreStream(streamOf([...raw]), chatgptAdapter, REVERSE));
    expect(assembleDeltas(out)).toBe(EXPECTED);
  });

  it('is correct when the whole body arrives in one chunk', async () => {
    const out = await readAll(restoreStream(streamOf([raw]), chatgptAdapter, REVERSE));
    expect(assembleDeltas(out)).toBe(EXPECTED);
  });

  it('flushes trailing held-back text onto a final frame', async () => {
    // A token ends the stream, so the holdback has no later frame to ride on.
    const trailing = sseFor(['The officer is ', '[PERSON_1]']);
    const out = await readAll(restoreStream(streamOf([trailing]), chatgptAdapter, REVERSE));
    expect(assembleDeltas(out)).toBe('The officer is Inspector Sharma');
  });

  it('leaves [DONE] and non-JSON lines untouched', async () => {
    const out = await readAll(restoreStream(streamOf([raw]), chatgptAdapter, REVERSE));
    expect(out).toContain('data: [DONE]');
  });

  it('re-serialises through JSON so a value needing escapes cannot corrupt a frame', async () => {
    const reverse = { '[ORG_1]': 'the "Public Works" dept.\\Div 2\nline two' };
    const sse = sseFor(['Sent to ', '[ORG_1]', ' today.']);
    const out = await readAll(restoreStream(streamOf([sse]), chatgptAdapter, reverse));
    // Every emitted data line must still be parseable JSON.
    for (const line of out.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]' || !payload) continue;
      expect(() => JSON.parse(payload), payload).not.toThrow();
    }
    expect(assembleDeltas(out)).toBe(`Sent to ${reverse['[ORG_1]']} today.`);
  });
});

describe('SSE restoration — cumulative parts frames', () => {
  it('restores a full message frame without duplicating text', async () => {
    const frames = [
      `data: ${JSON.stringify({ message: { content: { parts: ['Hello [PERSON_1]'] } } })}\n\n`,
      `data: ${JSON.stringify({
        message: { content: { parts: ['Hello [PERSON_1], regards [PERSON_2]'] } },
      })}\n\n`,
      'data: [DONE]\n\n',
    ].join('');

    const out = await readAll(restoreStream(streamOf([frames]), chatgptAdapter, REVERSE));
    const parts = [...out.matchAll(/"parts":\["([^"]*)"\]/g)].map((m) => m[1]);
    expect(parts).toEqual([
      'Hello Inspector Sharma',
      'Hello Inspector Sharma, regards Tehsildar Verma',
    ]);
  });
});

describe('conversation id adoption', () => {
  it('reports the id the server assigned', async () => {
    const seen: string[] = [];
    const sse = `data: ${JSON.stringify({ conversation_id: 'conv-42', v: 'hi' })}\n\ndata: [DONE]\n\n`;
    await readAll(restoreStream(streamOf([sse]), chatgptAdapter, REVERSE, (id) => seen.push(id)));
    expect(seen).toContain('conv-42');
  });
});
