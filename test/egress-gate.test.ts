import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs rule set, deliberately shared with the CLI.
import { CONTEXT_BANS, GLOBAL_BANS, scanManifest, scanSource } from '../scripts/egress-rules.mjs';

/**
 * A gate that has never been shown to fail is not evidence of anything.
 *
 * This is the same defect the self-test had before it grew a liveness tier: a
 * check that only runs on input it never receives passes by never running. So
 * every rule gets a planted violation, and the real bundle gets scanned too.
 */

interface Ban {
  id: string;
  re?: RegExp;
  fn?: (source: string) => string[];
  why: string;
}

/** One source snippet per rule id that must trip it. */
const PLANTED: Record<string, { file: string; source: string }> = {
  'absolute-url': { file: 'content.js', source: 'const u = "https://telemetry.example.com/x";' },
  'send-beacon': { file: 'content.js', source: 'navigator.sendBeacon("/x", d);' },
  'event-source': { file: 'content.js', source: 'const s = new EventSource(p);' },
  'import-scripts': { file: 'background.js', source: 'importScripts(p);' },
  'computed-import': { file: 'content.js', source: 'await import(base + "/m.js");' },
  'local-storage': { file: 'content.js', source: 'localStorage.setItem("map", j);' },
  'session-storage': { file: 'content.js', source: 'sessionStorage.setItem("map", j);' },
  'indexed-db': { file: 'content.js', source: 'indexedDB.open("cypher");' },
  cookie: { file: 'content.js', source: 'document.cookie = "map=" + j;' },
  // The bypass that made the old name-based rule useless: alias the area, then
  // write through the alias. The literal "chrome.storage.local.set" never appears.
  'storage-shape': {
    file: 'content.js',
    source: 'const store = chrome.storage.local; await store.set({ map: j });',
  },
  'storage-sync': { file: 'content.js', source: 'chrome.storage.sync.get("policy");' },
  'engine-fetch': { file: 'content.js', source: 'fetch(u);' },
  'sw-message': { file: 'content.js', source: 'chrome.runtime.sendMessage({ map: j });' },
  'sw-fetch': { file: 'background.js', source: 'fetch(u);' },
  'sw-xhr': { file: 'background.js', source: 'new XMLHttpRequest();' },
  'own-socket': { file: 'main-world.js', source: 'const s = new WebSocket(u);' },
  'preview-fetch': { file: 'preview.js', source: 'fetch(u);' },
  'preview-xhr': { file: 'preview.js', source: 'new XMLHttpRequest();' },
  'preview-sync': { file: 'preview.js', source: 'chrome.storage.sync.get("prefs");' },
  'preview-vault': { file: 'preview.js', source: 'const t = conv.tokenFor(v, c);' },
  'warn-fetch': { file: 'warn-only.js', source: 'fetch(u);' },
  'warn-xhr': { file: 'warn-only.js', source: 'new XMLHttpRequest();' },
  'warn-storage': { file: 'warn-only.js', source: 'localStorage.setItem("k", v);' },
  'warn-engine': { file: 'warn-only.js', source: 'const v = new Vault();' },
};

const allBans: Ban[] = [
  ...(GLOBAL_BANS as Ban[]),
  ...Object.values(CONTEXT_BANS as Record<string, Ban[]>).flat(),
];

describe('C1 gate — every rule has teeth', () => {
  it('covers every declared rule with a planted violation', () => {
    expect(Object.keys(PLANTED).sort()).toEqual([...new Set(allBans.map((b) => b.id))].sort());
  });

  for (const ban of allBans) {
    it(`trips on ${ban.id}`, () => {
      const planted = PLANTED[ban.id]!;
      const hits = scanSource(planted.file, planted.source) as string[];
      expect(hits.join('\n'), `${ban.id} was not caught`).toContain(ban.why);
    });
  }

  it('passes clean source', () => {
    expect(scanSource('content.js', 'const x = 1; console.info(x);')).toEqual([]);
  });

  it('permits a storage WRITE in the preview bundle, which owns the user rules', () => {
    // The asymmetry is the whole design: the writer never holds the vault.
    expect(scanSource('preview.js', 'await chrome.storage.local.set({ prefs: p });')).toEqual([]);
  });

  it('permits the audited storage READ forms in the engine context', () => {
    // The narrowing is the point: reads are allowed so a department policy can be
    // loaded, writes stay banned so the mapping cannot leave by the same door.
    expect(scanSource('content.js', 'await chrome.storage.local.get("cypher.policy");')).toEqual(
      [],
    );
    expect(scanSource('content.js', 'chrome.storage?.local?.get(k)')).toEqual([]);
    expect(scanSource('content.js', 'chrome.storage.onChanged.addListener(cb)')).toEqual([]);
  });

  it('refuses to be walked around by aliasing the storage area', () => {
    // This is the case the previous name-based rule missed entirely.
    for (const bypass of [
      'const s = chrome.storage.local; s.set({ a: 1 });',
      'const { local } = chrome.storage; local.set({ a: 1 });',
      'const area = chrome.storage["local"];',
      'await chrome.storage.local.remove("k");',
      'await chrome.storage.local.set({ k: 1 });',
    ]) {
      expect(scanSource('content.js', bypass), bypass).not.toEqual([]);
    }
  });
});

describe('C1 gate — manifest rules', () => {
  it('rejects a host permission outside the adapter list', () => {
    const hits = scanManifest({ host_permissions: ['https://*/*'] }) as string[];
    expect(hits.join()).toContain('beyond the adapter list');
  });

  it('rejects externally_connectable', () => {
    expect((scanManifest({ externally_connectable: {} }) as string[]).join()).toContain(
      'externally_connectable',
    );
  });

  it('rejects a remote origin in the extension CSP', () => {
    const hits = scanManifest({
      content_security_policy: { extension_pages: "script-src 'self' http://x" },
    }) as string[];
    expect(hits.join()).toContain('remote origin');
  });

  it('accepts the shipping manifest', () => {
    expect(
      scanManifest({
        host_permissions: [
          'https://chatgpt.com/*',
          'https://chat.openai.com/*',
          'https://claude.ai/*',
        ],
        permissions: ['storage'],
      }),
    ).toEqual([]);
  });

  it('still rejects a permission nobody justified', () => {
    const hits = scanManifest({ permissions: ['storage', 'tabs'] });
    expect(hits.join()).toContain('unexpected permission -> tabs');
  });
});

describe('C1 gate — content script placement', () => {
  const COVERED = ['https://chatgpt.com/*'];
  const UNCOVERED = ['https://gemini.google.com/*'];

  it('allows only the interceptor into the MAIN world', () => {
    const hits = scanManifest({
      content_scripts: [{ matches: COVERED, js: ['content.js'], world: 'MAIN' }],
    }) as string[];
    expect(hits.join()).toContain('world MAIN declared for content.js');
  });

  it('rejects a content script on a host that is not declared at all', () => {
    const hits = scanManifest({
      content_scripts: [{ matches: ['https://evil.example/*'], js: ['content.js'] }],
    }) as string[];
    expect(hits.join()).toContain('undeclared host');
  });

  it('refuses to let the engine run on a host we do not cover', () => {
    const hits = scanManifest({
      content_scripts: [{ matches: UNCOVERED, js: ['content.js'], world: 'ISOLATED' }],
    }) as string[];
    expect(hits.join()).toContain('runs on an uncovered host');
  });

  it('refuses to let one entry span covered and uncovered hosts', () => {
    const hits = scanManifest({
      content_scripts: [{ matches: [...COVERED, ...UNCOVERED], js: ['warn-only.js'] }],
    }) as string[];
    expect(hits.join()).toContain('spans covered and uncovered hosts');
  });

  it('refuses to let the notice bundle stand in for the engine', () => {
    const hits = scanManifest({
      content_scripts: [{ matches: COVERED, js: ['warn-only.js'], world: 'ISOLATED' }],
    }) as string[];
    expect(hits.join()).toContain('warn-only.js runs on a covered host');
  });

  it('rejects a bundle nobody declared on a covered host', () => {
    const hits = scanManifest({
      content_scripts: [{ matches: COVERED, js: ['mystery.js'], world: 'ISOLATED' }],
    }) as string[];
    expect(hits.join()).toContain('undeclared bundle');
  });

  it('rejects a declared bundle placed in the wrong world', () => {
    const hits = scanManifest({
      content_scripts: [{ matches: COVERED, js: ['preview.js'], world: 'MAIN' }],
    }) as string[];
    expect(hits.join()).toContain('wrong world');
  });

  it('accepts the shipping content script layout', () => {
    expect(
      scanManifest({
        content_scripts: [
          { matches: COVERED, js: ['content.js'], world: 'ISOLATED' },
          { matches: COVERED, js: ['preview.js'], world: 'ISOLATED' },
          { matches: COVERED, js: ['main-world.js'], world: 'MAIN' },
          { matches: UNCOVERED, js: ['warn-only.js'], world: 'ISOLATED' },
        ],
      }),
    ).toEqual([]);
  });
});

describe('C1 gate — the real bundle', () => {
  it('finds no egress in dist/, when dist/ has been built', async () => {
    let files: string[];
    try {
      files = (await readdir('dist')).filter((f) => f.endsWith('.js'));
    } catch {
      return; // Not built in this run; the CLI covers it in npm run verify.
    }
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(scanSource(file, await readFile(join('dist', file), 'utf8')), file).toEqual([]);
    }
  });
});
