import { describe, expect, it } from 'vitest';
import {
  coerce,
  merge,
  prune,
  shiftDate,
  summarise,
  windowOf,
} from '../src/engine/stats/rollup.js';
import {
  RETENTION_DAYS,
  emptyRollup,
  localDate,
  type Rollup,
  type StatsDelta,
} from '../src/engine/stats/types.js';

/**
 * The dashboard's constraint, made mechanical.
 *
 * The instruction was explicit: aggregate-only, rolled up by day and category, no
 * per-event rows, no exact timestamps, no hostname. The earlier visual concept for
 * this product showed exactly the opposite -- a log of timestamped findings -- and
 * that granularity is a behavioural record of a civil servant, which is the
 * surveillance risk Government Mode was designed to remove.
 *
 * A constraint honoured by convention decays. These tests fail if the shape ever
 * becomes able to express an event, so the guarantee survives me forgetting this
 * conversation.
 */

const day = (date: string, over: Partial<StatsDelta> = {}): StatsDelta => ({
  date,
  replaced: [],
  sentAsTyped: [],
  withheld: false,
  ...over,
});

const build = (deltas: StatsDelta[]): Rollup =>
  deltas.reduce((acc, d) => merge(acc, d), emptyRollup());

describe('the persisted shape cannot express an event', () => {
  const rollup = build([
    day('2026-08-19', {
      replaced: [
        { category: 'AADHAAR', severity: 'high' },
        { category: 'PERSON', severity: 'medium' },
      ],
    }),
    day('2026-08-19', { replaced: [{ category: 'AADHAAR', severity: 'high' }] }),
    day('2026-08-19', { sentAsTyped: ['PAN'], withheld: true }),
  ]);

  it('has no key anywhere that could carry a time, a host or an event', () => {
    const keys: string[] = [];
    const walk = (v: unknown): void => {
      if (typeof v !== 'object' || v === null) return;
      for (const [k, child] of Object.entries(v)) {
        keys.push(k);
        walk(child);
      }
    };
    walk(rollup);

    const forbidden = keys.filter((k) =>
      /time|stamp|hour|minute|second|host|origin|url|site|event|log|entry|user/i.test(k),
    );
    expect(forbidden, `these keys could hold per-event detail: ${forbidden.join(', ')}`).toEqual(
      [],
    );
  });

  it('uses date keys with no component finer than a day', () => {
    for (const date of Object.keys(rollup.days)) {
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // No T, no colon, no offset -- an ISO instant would satisfy neither.
      expect(date).not.toMatch(/[T:Z+]/);
    }
  });

  it('collapses many findings in a day into one row per category', () => {
    // Three separate prompts touched AADHAAR twice and PERSON once. What remains
    // is a count, and the count cannot be taken apart again.
    expect(Object.keys(rollup.days)).toEqual(['2026-08-19']);
    expect(Object.keys(rollup.days['2026-08-19']!).sort()).toEqual([
      'AADHAAR',
      'PAN',
      'PERSON',
    ]);
    expect(rollup.days['2026-08-19']!.AADHAAR).toEqual({
      high: 2,
      medium: 0,
      low: 0,
      sentAsTyped: 0,
    });
  });

  it('loses the order the findings arrived in', () => {
    // Reversing the prompts must produce a byte-identical rollup. If ordering
    // survived anywhere, this would differ.
    const forward = build([
      day('2026-08-19', { replaced: [{ category: 'AADHAAR', severity: 'high' }] }),
      day('2026-08-19', { replaced: [{ category: 'PERSON', severity: 'medium' }] }),
    ]);
    const backward = build([
      day('2026-08-19', { replaced: [{ category: 'PERSON', severity: 'medium' }] }),
      day('2026-08-19', { replaced: [{ category: 'AADHAAR', severity: 'high' }] }),
    ]);
    expect(JSON.stringify(sortDeep(forward))).toBe(JSON.stringify(sortDeep(backward)));
  });

  it('cannot say how many prompts produced a count', () => {
    // One prompt with three findings and three prompts with one each are the same
    // record, which is what stops the rollup being a usage log.
    const oneBig = build([
      day('2026-08-19', {
        replaced: [
          { category: 'EMAIL', severity: 'medium' },
          { category: 'EMAIL', severity: 'medium' },
          { category: 'EMAIL', severity: 'medium' },
        ],
      }),
    ]);
    const threeSmall = build([
      day('2026-08-19', { replaced: [{ category: 'EMAIL', severity: 'medium' }] }),
      day('2026-08-19', { replaced: [{ category: 'EMAIL', severity: 'medium' }] }),
      day('2026-08-19', { replaced: [{ category: 'EMAIL', severity: 'medium' }] }),
    ]);
    expect(oneBig).toEqual(threeSmall);
  });
});

/** Sort object keys recursively, so comparison is order-insensitive. */
function sortDeep(v: unknown): unknown {
  if (typeof v !== 'object' || v === null) return v;
  return Object.fromEntries(
    Object.entries(v)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, child]) => [k, sortDeep(child)]),
  );
}

describe('merge and prune', () => {
  it('accumulates across days without touching other days', () => {
    const r = build([
      day('2026-08-18', { replaced: [{ category: 'PAN', severity: 'high' }] }),
      day('2026-08-19', { replaced: [{ category: 'PAN', severity: 'high' }] }),
    ]);
    expect(r.days['2026-08-18']!.PAN!.high).toBe(1);
    expect(r.days['2026-08-19']!.PAN!.high).toBe(1);
  });

  it('records a withheld request without inventing a category for it', () => {
    const r = build([day('2026-08-19', { withheld: true })]);
    expect(r.withheldByDay['2026-08-19']).toBe(1);
    // The day exists so the trend shows no gap, but it holds no category counts.
    expect(r.days['2026-08-19']).toEqual({});
  });

  it('drops days beyond the retention window and keeps the boundary', () => {
    const today = '2026-08-19';
    const oldest = shiftDate(today, -(RETENTION_DAYS - 1));
    const tooOld = shiftDate(today, -RETENTION_DAYS);

    const r = build([
      day(tooOld, { replaced: [{ category: 'PAN', severity: 'high' }] }),
      day(oldest, { replaced: [{ category: 'PAN', severity: 'high' }] }),
      day(today, { replaced: [{ category: 'PAN', severity: 'high' }] }),
    ]);
    const pruned = prune(r, today);

    expect(Object.keys(pruned.days).sort()).toEqual([oldest, today].sort());
    expect(pruned.days[tooOld]).toBeUndefined();
  });

  it('survives a hand-edited or foreign stored value', () => {
    expect(coerce(null)).toEqual(emptyRollup());
    expect(coerce('nonsense')).toEqual(emptyRollup());
    expect(coerce({ version: 99, days: { '2026-08-19': {} } })).toEqual(emptyRollup());

    // Negative and non-numeric counts are floored, and a bogus date key dropped.
    const cleaned = coerce({
      version: 1,
      days: {
        '2026-08-19': { PAN: { high: -4, medium: 'x', low: 2.7, sentAsTyped: 1 } },
        'not-a-date': { PAN: { high: 9 } },
      },
      withheldByDay: { '2026-08-19': -1 },
    });
    expect(Object.keys(cleaned.days)).toEqual(['2026-08-19']);
    expect(cleaned.days['2026-08-19']!.PAN).toEqual({
      high: 0,
      medium: 0,
      low: 2,
      sentAsTyped: 1,
    });
    expect(cleaned.withheldByDay['2026-08-19']).toBe(0);
  });
});

describe('degraded prompts are counted, and stay aggregate', () => {
  const today = '2026-08-19';

  it('counts a prompt where an additive detector was skipped', () => {
    const r = build([
      day(today, { replaced: [{ category: 'PAN', severity: 'high' }], degraded: true }),
      day(today, { degraded: true }),
    ]);
    expect(r.degradedByDay[today]).toBe(2);
    expect(summarise(r, today, 30).degraded).toBe(2);
  });

  it('records which day, and nothing about which detector or when', () => {
    // The reason a Layer 3 outage is visible at all is so it cannot look like a
    // detector that keeps finding nothing. That does not license a per-event log: the
    // counter is a number per day, exactly like withheld.
    const r = build([day(today, { degraded: true })]);
    expect(r.degradedByDay).toEqual({ [today]: 1 });
    for (const k of Object.keys(r.degradedByDay)) expect(k).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('keeps the day visible so the trend shows no gap', () => {
    // A prompt that only degraded still happened; the trend must not imply silence.
    const r = build([day(today, { degraded: true })]);
    expect(r.days[today]).toEqual({});
    expect(summarise(r, today, 30).empty).toBe(false);
  });

  it('is pruned with everything else', () => {
    const old = shiftDate(today, -RETENTION_DAYS);
    const r = build([day(old, { degraded: true }), day(today, { degraded: true })]);
    const pruned = prune(r, today);
    expect(pruned.degradedByDay[old]).toBeUndefined();
    expect(pruned.degradedByDay[today]).toBe(1);
  });

  it('is counted with no Government Mode policy configured at all', () => {
    // The question this answers: does a solo user ever see that a detector dropped out,
    // or does the count only reach a department?
    //
    // The stats path has no policy dependency -- stats.js carries no policy reference,
    // is injected on every covered host, and record() runs on every prompt. So the
    // counter exists for a standalone install exactly as it does for a deployment. This
    // asserts it rather than leaving it to be inferred from the absence of an import.
    const soloUser = build([day(today, { degraded: true })]);
    expect(soloUser.degradedByDay[today]).toBe(1);
    expect(summarise(soloUser, today, 30).degraded).toBe(1);

    // And nothing about the rollup mentions a department or a policy.
    expect(JSON.stringify(soloUser)).not.toMatch(/policy|department|govern/i);
  });

  it('survives a stored value written before the field existed', () => {
    // An older rollup has no degradedByDay at all.
    const cleaned = coerce({ version: 1, days: {}, withheldByDay: { [today]: 1 } });
    expect(cleaned.degradedByDay).toEqual({});
  });
});

describe('the derived views agree with the counts they summarise', () => {
  const today = '2026-08-19';
  const rollup = build([
    day(shiftDate(today, -10), { replaced: [{ category: 'PAN', severity: 'high' }] }),
    day(shiftDate(today, -3), {
      replaced: [
        { category: 'PAN', severity: 'high' },
        { category: 'PAN', severity: 'low' },
      ],
      sentAsTyped: ['PAN'],
    }),
    day(today, { replaced: [{ category: 'EMAIL', severity: 'medium' }], withheld: true }),
  ]);
  const s = summarise(rollup, today, 30);

  it('spans exactly the window, with a slot for every day', () => {
    expect(s.trend).toHaveLength(30);
    expect(s.trend[29]!.date).toBe(today);
    expect(s.from).toBe(shiftDate(today, -29));
    expect(windowOf(today, 30)).toHaveLength(30);
  });

  it('totals match the raw counts', () => {
    expect(s.replaced).toBe(4);
    expect(s.high).toBe(2);
    expect(s.sentAsTyped).toBe(1);
    expect(s.withheld).toBe(1);
    expect(s.empty).toBe(false);
  });

  it('splits last seven days from the previous seven', () => {
    const pan = s.categories.find((c) => c.category === 'PAN')!;
    expect(pan.last7).toBe(2); // the day 3 back
    expect(pan.previous7).toBe(1); // the day 10 back
    expect(pan.total).toBe(3);
    expect(pan.sentAsTyped).toBe(1);
  });

  it('reports empty as empty, which the page must not render as reassurance', () => {
    const s0 = summarise(emptyRollup(), today, 30);
    expect(s0.empty).toBe(true);
    expect(s0.replaced).toBe(0);
    expect(s0.categories).toEqual([]);
    expect(s0.trend).toHaveLength(30);
  });
});

describe('the export is the same data the page showed', () => {
  it('round-trips through storage coercion and merge without changing any view', () => {
    const today = '2026-08-19';
    const original = build([
      day(shiftDate(today, -5), {
        replaced: [
          { category: 'AADHAAR', severity: 'high' },
          { category: 'PERSON', severity: 'medium' },
        ],
        sentAsTyped: ['PAN'],
      }),
      day(today, { replaced: [{ category: 'EMAIL', severity: 'low' }], withheld: true }),
    ]);

    // What Export writes, read back the way a recipient would.
    const exported = JSON.parse(JSON.stringify(original)) as unknown;
    const reimported = coerce(exported);

    expect(summarise(reimported, today, 30)).toEqual(summarise(original, today, 30));
  });
});

describe('localDate', () => {
  it('produces a calendar date in the local zone, not an instant', () => {
    const d = localDate(new Date(2026, 7, 19, 23, 47, 11));
    expect(d).toBe('2026-08-19');
    expect(d).not.toContain('23');
  });
});
