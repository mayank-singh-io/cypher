import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line
// @ts-expect-error -- plain .mjs rule set, deliberately shared with the CLI.
import { COVERED_MATCHES, WARN_ONLY_MATCHES, scanManifest } from '../scripts/egress-rules.mjs';

/**
 * Planted violations for `scanManifest`, which had none.
 *
 * `test/egress-gate.test.ts` enforces one planted violation per source and HTML rule,
 * and asserts completeness against `GLOBAL_BANS` / `CONTEXT_BANS` / `HTML_BANS` — add a
 * rule without a planted violation and that test fails. The manifest rules were outside
 * that harness entirely: hand-written assertions, several of them untested, and a new
 * manifest rule could ship having never once been shown to fire.
 *
 * That gap matters more than it looks. The manifest rules are the only thing standing
 * between the audited artifact and "the engine runs somewhere nobody declared", and they
 * are the rules a build-time declared-host mechanism would extend.
 *
 * Completeness is checked by reading the rule set's own source rather than by keeping a
 * count here, because a hand-kept count is the thing that drifts. Every message is
 * normalised by replacing each `${...}` with `*`, so the key survives the concrete
 * values being different.
 */

const COVERED: string[] = COVERED_MATCHES as string[];
const WARN: string[] = WARN_ONLY_MATCHES as string[];

/** `manifest.json: unexpected permission -> ${perm}` -> `unexpected permission -> *` */
const normalise = (message: string): string =>
  message.replace(/^manifest\.json: /, '').replace(/\$\{[^}]*\}/g, '*');

/** Every message `scanManifest` can emit, read out of its source. */
async function messagesInSource(): Promise<string[]> {
  const source = await readFile('scripts/egress-rules.mjs', 'utf8');
  const body = source.slice(source.indexOf('export function scanManifest'));
  const found = [...body.matchAll(/out\.push\(\s*(?:`([^`]*)`|'([^']*)')/g)].map(
    (m) => m[1] ?? m[2] ?? '',
  );
  expect(found.length, 'no out.push messages found -- the extractor is broken').toBeGreaterThan(5);
  for (const message of found) {
    expect(message, 'a manifest message without the file prefix').toContain('manifest.json: ');
  }
  return [...new Set(found.map(normalise))].sort();
}

/** One manifest per rule that must trip it. */
const PLANTED: Record<string, unknown> = {
  'host_permission beyond the adapter list -> *': {
    host_permissions: ['https://not-an-ai-host.example.com/*'],
  },
  'externally_connectable is present': {
    externally_connectable: { matches: ['*://*/*'] },
  },
  'unexpected permission -> *': {
    permissions: ['storage', 'tabs'],
  },
  'CSP allows a remote origin': {
    content_security_policy: { extension_pages: "script-src 'self' http://cdn.example.com" },
  },
  'world MAIN declared for *': {
    content_scripts: [{ world: 'MAIN', js: ['content.js'], matches: [COVERED[0]] }],
  },
  'content script on an undeclared host -> *': {
    content_scripts: [{ js: ['content.js'], matches: ['https://undeclared.example.com/*'] }],
  },
  'one content script spans covered and uncovered hosts -> *': {
    content_scripts: [{ js: ['content.js'], matches: [COVERED[0], WARN[0]] }],
  },
  'undeclared bundle on a covered host -> *': {
    content_scripts: [{ js: ['rogue.js'], matches: [COVERED[0]] }],
  },
  // main-world.js in ISOLATED rather than content.js in MAIN, so this trips the
  // wrong-world rule without also tripping the MAIN-world rule above it.
  '* declared in the wrong world -> *': {
    content_scripts: [{ world: 'ISOLATED', js: ['main-world.js'], matches: [COVERED[0]] }],
  },
  '* runs on an uncovered host': {
    content_scripts: [{ js: ['content.js'], matches: [WARN[0]] }],
  },
  'warn-only.js runs on a covered host': {
    content_scripts: [{ js: ['warn-only.js'], matches: [COVERED[0]] }],
  },
};

describe('C1 gate — every manifest rule has a planted violation', () => {
  it('covers every message scanManifest can emit', async () => {
    // Adding a manifest rule without planting a violation for it fails here by name.
    expect(Object.keys(PLANTED).sort()).toEqual(await messagesInSource());
  });

  for (const [key, manifest] of Object.entries(PLANTED)) {
    it(`fires on: ${key}`, () => {
      const hits: string[] = scanManifest(manifest) as string[];
      expect(hits.length, 'the planted manifest produced no violation at all').toBeGreaterThan(0);
      // Compare on the literal fragments either side of each interpolation, since the
      // emitted line carries concrete values the key cannot.
      const joined = hits.join('\n');
      for (const fragment of key.split('*').filter((f) => f.trim().length > 0)) {
        expect(joined, `no emitted line contains "${fragment}"`).toContain(fragment.trim());
      }
    });
  }

  it('passes the manifest actually shipped', async () => {
    // The other direction: rules with teeth are worthless if they bite the real thing.
    const shipped = JSON.parse(await readFile('public/manifest.json', 'utf8')) as unknown;
    expect(scanManifest(shipped)).toEqual([]);
  });
});
