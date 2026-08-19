import { describe, expect, it } from 'vitest';
import { CSV_HEADER, toCsv } from '../src/engine/stats/export.js';
import { coerce, merge, summarise } from '../src/engine/stats/rollup.js';
import { emptyRollup, type Rollup, type StatsDelta } from '../src/engine/stats/types.js';

/**
 * The export is the only thing a department ever receives, so it has to be
 * unambiguous without a covering note.
 *
 * The first version emitted withheld-request counts under a pseudo-category of
 * WITHHELD_REQUESTS, with the number in the `sent_as_typed` column. Anyone summing
 * that column in a spreadsheet would have silently added refusals to overrides --
 * two things that mean opposite things about a user.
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

const parse = (csv: string) => {
  const [head, ...rows] = csv.split('\n');
  const cols = head!.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [cols[i]!, v])));
};

const sample = build([
  day('2026-08-18', {
    replaced: [
      { category: 'AADHAAR', severity: 'high' },
      { category: 'PERSON', severity: 'medium' },
    ],
    sentAsTyped: ['PAN'],
  }),
  day('2026-08-19', { replaced: [{ category: 'EMAIL', severity: 'low' }], withheld: true }),
  day('2026-08-19', { withheld: true }),
]);

describe('CSV shape', () => {
  const rows = parse(toCsv(sample));

  it('gives withheld requests their own column', () => {
    expect(CSV_HEADER).toContain('withheld_requests');
    const withheld = rows.filter((r) => r.withheld_requests !== '');
    expect(withheld).toHaveLength(1);
    expect(withheld[0]!.date).toBe('2026-08-19');
    expect(withheld[0]!.withheld_requests).toBe('2');
  });

  it('never puts a withheld count in the overrides column', () => {
    // The bug this file exists for: summing sent_as_typed must not pick up refusals.
    const overrides = rows.reduce((n, r) => n + Number(r.sent_as_typed || 0), 0);
    expect(overrides).toBe(1);
  });

  it('leaves the category empty on a withheld row rather than inventing one', () => {
    const withheld = rows.find((r) => r.withheld_requests !== '')!;
    expect(withheld.category).toBe('');
    expect(rows.map((r) => r.category)).not.toContain('WITHHELD_REQUESTS');
  });

  it('emits one row per day and category, in a stable order', () => {
    const keys = rows.filter((r) => r.category !== '').map((r) => `${r.date}/${r.category}`);
    expect(keys).toEqual([
      '2026-08-18/AADHAAR',
      '2026-08-18/PAN',
      '2026-08-18/PERSON',
      '2026-08-19/EMAIL',
    ]);
  });

  it('carries no field finer than a day', () => {
    for (const row of rows) {
      expect(row.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(Object.keys(rows[0]!)).toEqual([...CSV_HEADER]);
  });

  it('needs no quoting, and says so by holding to it', () => {
    // Categories come from a fixed union. If that ever becomes free text, values
    // could contain a comma or a leading =/+/-/@ and this test is the tripwire.
    for (const row of rows) {
      if (row.category === '') continue;
      expect(row.category).toMatch(/^[A-Z][A-Z_]*$/);
    }
  });

  it('omits a day whose withheld count is zero', () => {
    const only = build([day('2026-08-19', { replaced: [{ category: 'PAN', severity: 'high' }] })]);
    expect(toCsv(only).split('\n')).toHaveLength(2); // header + one row
  });

  it('produces just a header for an empty rollup', () => {
    expect(toCsv(emptyRollup())).toBe(CSV_HEADER.join(','));
  });
});

describe('the JSON export is the same data the page showed', () => {
  it('round-trips to identical derived views', () => {
    const today = '2026-08-19';
    const reimported = coerce(JSON.parse(JSON.stringify(sample)) as unknown);
    expect(summarise(reimported, today, 30)).toEqual(summarise(sample, today, 30));
  });

  it('agrees with the CSV on every total', () => {
    // Two files, one dataset. If they ever disagree, one of them is lying to a
    // department that cannot check.
    const rows = parse(toCsv(sample));
    const s = summarise(sample, '2026-08-19', 30);

    const replaced = rows.reduce(
      (n, r) => n + Number(r.high || 0) + Number(r.medium || 0) + Number(r.low || 0),
      0,
    );
    const overrides = rows.reduce((n, r) => n + Number(r.sent_as_typed || 0), 0);
    const withheld = rows.reduce((n, r) => n + Number(r.withheld_requests || 0), 0);

    expect(replaced).toBe(s.replaced);
    expect(overrides).toBe(s.sentAsTyped);
    expect(withheld).toBe(s.withheld);
  });
});
