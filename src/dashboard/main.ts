import { toCsv } from '../engine/stats/export.js';
import { coerce, summarise, type CategoryTotal, type Summary } from '../engine/stats/rollup.js';
import { STATS_KEY, emptyRollup, localDate, type Rollup } from '../engine/stats/types.js';

/**
 * The dashboard page.
 *
 * Reads the rollup, renders it, and offers an export. There is no upload path
 * anywhere in this file: a department receives this data when a human exports it
 * and hands the file over, which is what keeps "no network egress" literally true
 * rather than nearly true. The gate is unchanged as a result.
 *
 * Everything rendered below comes from day-and-category counts. There is no view
 * that could show a per-event row, because the data to draw one does not exist.
 */
const WINDOW_DAYS = 30;

const $ = (id: string) => document.getElementById(id)!;

/**
 * True inside the extension, false when the file is opened directly.
 *
 * Opening dist/dashboard.html from disk is the cheapest way to look at the design,
 * so the page degrades to its zero state there instead of throwing at module
 * scope. Guarding this also means the storage listener at the bottom of the file
 * cannot take the whole page down.
 */
const inExtension = (): boolean =>
  typeof chrome !== 'undefined' && typeof chrome.storage?.local?.get === 'function';

async function load(): Promise<Rollup> {
  if (!inExtension()) return emptyRollup();
  try {
    const got = await chrome.storage.local.get(STATS_KEY);
    return coerce(got[STATS_KEY]);
  } catch {
    return emptyRollup();
  }
}

// ---- rendering --------------------------------------------------------------

const nf = new Intl.NumberFormat();

/**
 * The degradation notice.
 *
 * Present only when something was actually skipped, which keeps it consistent with the
 * rest of the product: report findings, say nothing otherwise. Deliberately a note
 * rather than a tile, because a tile reading "0" every other day would be a status
 * claim, and C5 forbids reassurance.
 *
 * This page is local and per-user and needs no Government Mode, so a solo user sees
 * this exactly as a department deployment would. It previously appeared only in the
 * footer meta line, which is small, grey, and at the bottom -- present but not
 * discoverable, which for a silent-failure warning is close to useless.
 */
function renderDegraded(s: Summary): void {
  const host = $('degraded');
  if (s.degraded === 0) {
    host.replaceChildren();
    return;
  }

  const note = document.createElement('div');
  note.className = 'note degraded';

  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.setAttribute('aria-hidden', 'true');
  dot.style.color = 'var(--red)';
  dot.textContent = '!';

  const body = document.createElement('span');
  const lead = document.createElement('b');
  lead.textContent =
    s.degraded === 1
      ? 'On one prompt, an additional detector was skipped. '
      : `On ${nf.format(s.degraded)} prompts, an additional detector was skipped. `;
  body.append(
    lead,
    document.createTextNode(
      'Pattern and name detection were unaffected on those prompts — the values they ' +
        'find were still replaced. What is missing is whatever the skipped detector ' +
        'would have added, so treat those prompts as having had less checking than ' +
        'usual. If this count is rising, something is broken rather than quiet.',
    ),
  );

  note.append(dot, body);
  host.replaceChildren(note);
}

function renderTiles(s: Summary): void {
  const tiles: Array<{ n: string; l: string; cls?: string }> = [
    { n: nf.format(s.replaced), l: `Values replaced · ${s.windowDays} days` },
    { n: nf.format(s.high), l: 'High severity', cls: 'hi' },
    // Kept from the visual reference, which was right about it: a zero that is the
    // entire product rather than an absence of data.
    { n: '0', l: 'Bytes of content stored', cls: 'zero' },
    { n: nf.format(s.sentAsTyped), l: 'Sent as typed', cls: 'over' },
  ];

  $('tiles').replaceChildren(
    ...tiles.map(({ n, l, cls }) => {
      const el = document.createElement('div');
      // Deliberately not also .glass: .tile overrides its background and border
      // anyway, so all that survived was a heavy 80px drop shadow under a small box.
      el.className = `tile${cls ? ` ${cls}` : ''}`;
      const num = document.createElement('div');
      num.className = 'n';
      num.textContent = n;
      const lab = document.createElement('div');
      lab.className = 'l';
      lab.textContent = l;
      el.append(num, lab);
      return el;
    }),
  );
}

const SVG = 'http://www.w3.org/2000/svg';
const svg = <K extends keyof SVGElementTagNameMap>(name: K): SVGElementTagNameMap[K] =>
  document.createElementNS(SVG, name);

/**
 * A hand-rolled bar chart.
 *
 * No chart library: C1 forbids fetching one, and bundling one to draw thirty
 * rectangles would be weight with no argument behind it.
 */
function renderChart(s: Summary): void {
  const W = 960;
  const H = 132;
  const pad = { top: 8, bottom: 20 };
  const plot = H - pad.top - pad.bottom;
  const slot = W / s.trend.length;
  const barW = Math.max(3, slot * 0.62);
  const peak = Math.max(1, ...s.trend.map((d) => d.replaced));

  const root = svg('svg');
  root.setAttribute('class', 'chart');
  root.setAttribute('viewBox', `0 0 ${W} ${H}`);
  // No preserveAspectRatio="none": it stretched the date labels horizontally along
  // with the bars, which distorts the glyphs. Uniform scaling, and the CSS lets the
  // height follow from the viewBox aspect.
  root.setAttribute('role', 'img');
  root.setAttribute(
    'aria-label',
    `Values replaced per day over ${s.windowDays} days, ${s.from} to ${s.to}. Peak ${peak}.`,
  );

  s.trend.forEach((d, i) => {
    const h = d.replaced === 0 ? 2 : Math.max(3, (d.replaced / peak) * plot);
    const bar = svg('rect');
    bar.setAttribute('class', `bar${d.replaced === 0 ? ' none' : ''}`);
    bar.setAttribute('x', String(i * slot + (slot - barW) / 2));
    bar.setAttribute('y', String(pad.top + plot - h));
    bar.setAttribute('width', String(barW));
    bar.setAttribute('height', String(h));
    bar.setAttribute('rx', '2');
    // The tooltip is a date and a count. There is nothing else to put in it.
    const title = svg('title');
    title.textContent =
      `${d.date} — ${d.replaced} replaced` +
      (d.sentAsTyped ? `, ${d.sentAsTyped} sent as typed` : '') +
      (d.withheld ? `, ${d.withheld} withheld` : '');
    bar.append(title);
    root.append(bar);
  });

  const axis = svg('line');
  axis.setAttribute('class', 'axis');
  axis.setAttribute('x1', '0');
  axis.setAttribute('x2', String(W));
  axis.setAttribute('y1', String(pad.top + plot + 0.5));
  axis.setAttribute('y2', String(pad.top + plot + 0.5));
  root.append(axis);

  for (const [i, anchor] of [
    [0, 'start'],
    [s.trend.length - 1, 'end'],
  ] as const) {
    const t = svg('text');
    t.setAttribute('x', String(i === 0 ? 0 : W));
    t.setAttribute('y', String(H - 6));
    t.setAttribute('text-anchor', anchor);
    t.textContent = s.trend[i]!.date;
    root.append(t);
  }

  $('chart').replaceChildren(root);
  $('trendSub').textContent =
    s.empty
      ? 'Nothing recorded yet. One bar per day — there is nothing finer recorded.'
      : `Peak ${peak} in a day. One bar per day — there is nothing finer recorded.`;
}

/**
 * Direction without a verdict.
 *
 * The first version coloured a rise amber and a fall emerald, which asserts that
 * more redaction is worse -- exactly the judgement the caveat below the table says
 * cannot be made from these numbers. A rise may be more sensitive work or a better
 * detector. So the arrow shows which way it moved and the colour stays neutral.
 */
function deltaCell(row: CategoryTotal): { text: string; cls: string } {
  if (row.previous7 === 0 && row.last7 === 0) return { text: '—', cls: 'flat' };
  const change = row.last7 - row.previous7;
  if (change === 0) return { text: 'level', cls: 'flat' };
  return { text: `${change > 0 ? '▲' : '▼'} ${Math.abs(change)}`, cls: 'moved' };
}

function renderTable(s: Summary): void {
  const host = $('table');

  if (s.categories.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tbl empty';
    const big = document.createElement('span');
    big.className = 'big';
    // Not "you are protected". The absence of counts is the absence of counts.
    big.textContent = 'Nothing recorded yet';
    empty.append(
      big,
      document.createTextNode(
        'Counts appear here after Cypher replaces a value. An empty page means nothing has been counted — it is not a statement that anything was safe.',
      ),
    );
    host.replaceChildren(empty);
    return;
  }

  const tbl = document.createElement('div');
  tbl.className = 'tbl';

  const head = document.createElement('div');
  head.className = 'th';
  for (const h of [
    'Category',
    'Last 7',
    'Prev 7',
    'Change',
    `${s.windowDays}d total`,
    'As typed',
  ]) {
    const el = document.createElement('span');
    el.textContent = h;
    head.append(el);
  }
  tbl.append(head);

  for (const row of s.categories) {
    const tr = document.createElement('div');
    tr.className = 'tr';
    const d = deltaCell(row);

    const cells: Array<[string, string]> = [
      [row.category, 'cat'],
      [nf.format(row.last7), 'num'],
      [nf.format(row.previous7), 'num'],
      [d.text, `num delta ${d.cls}`],
      [nf.format(row.total), 'num'],
      // A column, not a tooltip. This is the tuning signal the counts exist for,
      // and a hover title is invisible on a touch device and to anyone skimming.
      [nf.format(row.sentAsTyped), `num over${row.sentAsTyped === 0 ? ' none' : ''}`],
    ];
    for (const [text, cls] of cells) {
      const el = document.createElement('span');
      el.className = cls;
      el.textContent = text;
      tr.append(el);
    }
    if (row.sentAsTyped > 0) {
      tr.title = `${row.sentAsTyped} of these were sent as typed — a category overridden often is a rule worth tuning`;
    }
    tbl.append(tr);
  }

  host.replaceChildren(tbl);
}

function renderFooter(s: Summary, rollup: Rollup): void {
  const days = Object.keys(rollup.days).length;
  const degradedNote =
    s.degraded > 0
      ? `${s.degraded} prompt${s.degraded === 1 ? '' : 's'} where an additive detector was skipped · `
      : '';

  $('footer').textContent =
    `${days} day${days === 1 ? '' : 's'} of counts retained · ` +
    `${s.withheld} request${s.withheld === 1 ? '' : 's'} withheld in the window · ` +
    degradedNote +
    'includes low-severity values replaced silently, which the in-page badge does not count · ' +
    'no timestamps, no hostnames, no content';
  $('range').textContent = `${s.from} → ${s.to}`;
}

// ---- export ----------------------------------------------------------------

/**
 * Downloads are constructed here rather than fetched, so there is no network
 * request even for the export. The blob URL is revoked immediately after.
 */
function download(name: string, mime: string, body: string): void {
  const url = URL.createObjectURL(new Blob([body], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// ---- boot ------------------------------------------------------------------

async function render(): Promise<void> {
  const rollup = await load();
  const summary = summarise(rollup, localDate(new Date()), WINDOW_DAYS);

  renderDegraded(summary);
  renderTiles(summary);
  renderChart(summary);
  renderTable(summary);
  renderFooter(summary, rollup);

  $('exportJson').onclick = () =>
    download(
      `cypher-counts-${summary.to}.json`,
      'application/json',
      `${JSON.stringify(rollup, null, 2)}\n`,
    );

  $('exportCsv').onclick = () =>
    download(`cypher-counts-${summary.to}.csv`, 'text/csv', `${toCsv(rollup)}\n`);

  $('clear').onclick = async () => {
    // Its own history, deleted by the person it belongs to. No confirmation
    // dialog beyond this one, and nothing to recover it from afterwards.
    if (!inExtension()) return;
    if (!confirm('Delete all retained counts? This cannot be undone.')) return;
    await chrome.storage.local.remove(STATS_KEY);
    void render();
  };
}

void render();

// Re-render when a prompt in another tab adds counts, so an open dashboard is not
// quietly stale.
if (inExtension()) {
  chrome.storage.onChanged.addListener((changes) => {
    if (Object.prototype.hasOwnProperty.call(changes, STATS_KEY)) void render();
  });
}
