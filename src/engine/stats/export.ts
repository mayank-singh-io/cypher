import type { Rollup } from './types.js';

/**
 * The export a department actually receives.
 *
 * Lives here rather than in the page so it can be tested. The first version put
 * the withheld-request count into the `sent_as_typed` column with a pseudo-category
 * of `WITHHELD_REQUESTS`, which meant anyone summing that column in a spreadsheet
 * would silently add refusals to overrides. A file handed to a department has to be
 * unambiguous without a covering note, so withheld gets its own column and its own
 * row shape.
 */
export const CSV_HEADER = [
  'date',
  'category',
  'high',
  'medium',
  'low',
  'sent_as_typed',
  'withheld_requests',
  'degraded_prompts',
] as const;

/**
 * Categories are drawn from a fixed union, so no value here can contain a comma or
 * begin with a spreadsheet formula character. Asserted in the tests rather than
 * assumed, because if categories ever become free text this needs quoting.
 */
export function toCsv(rollup: Rollup): string {
  const rows: string[][] = [[...CSV_HEADER]];

  for (const date of Object.keys(rollup.days).sort()) {
    for (const [category, c] of Object.entries(rollup.days[date]!).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      rows.push([date, category, c.high, c.medium, c.low, c.sentAsTyped, '', ''].map(String));
    }
  }

  // Withheld requests are per day and have no category, so they get a row with the
  // category column empty rather than a fake category.
  for (const date of Object.keys(rollup.withheldByDay).sort()) {
    const n = rollup.withheldByDay[date]!;
    if (n > 0) rows.push([date, '', '', '', '', '', String(n), '']);
  }

  // Its own column and its own row shape, for the reason withheld has one: a reader
  // summing a column must never pick up a different kind of event.
  for (const date of Object.keys(rollup.degradedByDay ?? {}).sort()) {
    const n = rollup.degradedByDay[date]!;
    if (n > 0) rows.push([date, '', '', '', '', '', '', String(n)]);
  }

  return rows.map((r) => r.join(',')).join('\n');
}
