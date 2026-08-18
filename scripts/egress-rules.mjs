/**
 * The C1 rule set, separated from the CLI so it can be tested.
 *
 * A gate that has never been shown to fail is not evidence of anything. Every
 * rule here has a planted-violation test in test/egress-gate.test.ts.
 */

/** Forbidden everywhere in the shipped JavaScript. */
export const GLOBAL_BANS = [
  { id: 'absolute-url', re: /https?:\/\/[^\s'"`)]+/g, why: 'absolute URL literal (nothing is fetched at runtime)' },
  { id: 'send-beacon', re: /navigator\s*\.\s*sendBeacon/g, why: 'sendBeacon' },
  { id: 'event-source', re: /new\s+EventSource/g, why: 'EventSource' },
  { id: 'import-scripts', re: /importScripts\s*\(/g, why: 'importScripts (remote code)' },
  { id: 'computed-import', re: /\bimport\s*\(\s*[^)]*\+/g, why: 'dynamic import with a computed specifier' },
];

/**
 * Forbidden in the engine's own contexts. main-world.js is exempt from the fetch
 * ban because owning window.fetch is its entire job: it calls the native
 * reference it captured and never originates a request of its own.
 */
export const CONTEXT_BANS = {
  'content.js': [
    { id: 'local-storage', re: /\blocalStorage\b/g, why: 'localStorage (C2: the mapping never persists)' },
    { id: 'session-storage', re: /\bsessionStorage\b/g, why: 'sessionStorage (C2)' },
    { id: 'indexed-db', re: /\bindexedDB\b/g, why: 'indexedDB (C2)' },
    { id: 'cookie', re: /document\s*\.\s*cookie/g, why: 'cookie (C2)' },
    /**
     * Every use of storage in the engine bundle must be one of a tiny set of
     * READ forms, checked by what follows the word rather than by looking for
     * write calls.
     *
     * Banning `chrome.storage.local.set` by name was worthless: the first version
     * of this bundle aliased the area into a local variable (`const store =
     * chrome.storage.local; store.get(...)`), so the literal never appeared and
     * the rule passed by never matching. A ban that can be walked around by
     * introducing a variable is not a ban.
     *
     * Allow-listing the shapes instead means any new form -- an alias, a
     * destructure, a write -- fails the build until someone justifies it here.
     */
    { id: 'storage-shape', fn: storageShapeViolations, why: 'storage used in a form that is not an audited read (C2)' },
    { id: 'storage-sync', re: /chrome\s*\.\s*storage\s*\.\s*sync\b/g, why: 'chrome.storage.sync, which leaves the machine (C1)' },
    { id: 'engine-fetch', re: /\bfetch\s*\(/g, why: 'fetch in the engine context' },
    { id: 'sw-message', re: /chrome\s*\.\s*runtime\s*\.\s*sendMessage/g, why: 'messaging the service worker (C2)' },
  ],
  'background.js': [
    { id: 'sw-fetch', re: /\bfetch\s*\(/g, why: 'fetch in the service worker' },
    { id: 'sw-xhr', re: /\bXMLHttpRequest\b/g, why: 'XHR in the service worker' },
  ],
  'main-world.js': [
    { id: 'own-socket', re: /\bnew\s+WebSocket\b/g, why: 'originating a WebSocket (the tripwire only observes)' },
  ],
  /**
   * The preview bundle is the ONE place permitted to write to storage, because the
   * user's own rules ("never redact this value") have to persist somewhere.
   *
   * The trade that makes that safe is enforced here: it must never contain the
   * vault, the twin, or a detector. The bundle that can write never holds the
   * mapping, and the bundle that holds the mapping can never write.
   */
  'preview.js': [
    { id: 'preview-fetch', re: /\bfetch\s*\(/g, why: 'fetch in the preview bundle' },
    { id: 'preview-xhr', re: /\bXMLHttpRequest\b/g, why: 'XHR in the preview bundle' },
    { id: 'preview-sync', re: /chrome\s*\.\s*storage\s*\.\s*sync\b/g, why: 'chrome.storage.sync, which leaves the machine (C1)' },
    { id: 'preview-vault', re: /\btokenFor\b|\breverseMap\b|\bclass Vault\b|\bsubstitute\s*\(/g, why: 'the vault or the twin leaked into the writable bundle (C2)' },
  ],
  // The warn-only bundle runs on hosts we do NOT cover, so the user grants it
  // access to those sites purely to be told we are not watching. Its whole
  // defence is verifiable minimalism: no hook, no engine, no vault, no storage.
  'warn-only.js': [
    { id: 'warn-fetch', re: /\bfetch\s*\(/g, why: 'fetch in the warn-only bundle' },
    { id: 'warn-xhr', re: /\bXMLHttpRequest\b/g, why: 'XHR in the warn-only bundle' },
    { id: 'warn-storage', re: /chrome\s*\.\s*storage|\blocalStorage\b|\bindexedDB\b/g, why: 'storage in the warn-only bundle' },
    { id: 'warn-engine', re: /\btokenFor\b|\bverhoeff\b|\bLayer1Detector\b|\bVault\b/g, why: 'the detection engine leaked into the warn-only bundle' },
  ],
};

/** Bundles allowed on a covered host, and which world each belongs in. */
export const COVERED_BUNDLES = {
  'content.js': 'ISOLATED',
  'preview.js': 'ISOLATED',
  'main-world.js': 'MAIN',
};

/** Hosts the fetch hook and engine may run on. */
export const COVERED_MATCHES = [
  'https://chatgpt.com/*',
  'https://chat.openai.com/*',
  'https://claude.ai/*',
];

/** Hosts that get the notice bundle only. */
export const WARN_ONLY_MATCHES = [
  'https://gemini.google.com/*',
  'https://copilot.microsoft.com/*',
  'https://chat.deepseek.com/*',
  'https://www.perplexity.ai/*',
  'https://grok.com/*',
];

/**
 * The only shapes in which the engine bundle may touch storage. Read-only, and
 * spelled out so that an alias cannot smuggle a writer past the check.
 */
const AUDITED_STORAGE_READS = [
  /^\??\.\s*local\s*\??\.\s*get\b/,
  /^\??\.\s*onChanged\b/,
];

export function storageShapeViolations(source) {
  const out = [];

  // Only property accesses named `storage` are candidates. Anchoring on the dot
  // keeps the bundler's own path comments (src/engine/storage-read.ts) out of it
  // without weakening the rule, since every real access goes through a dot.
  const access = /(?:\?\.|\.)\s*storage\b/g;
  for (let m = access.exec(source); m !== null; m = access.exec(source)) {
    const after = m.index + m[0].length;
    const tail = source.slice(after, after + 40);
    if (!AUDITED_STORAGE_READS.some((shape) => shape.test(tail))) {
      out.push(`.storage${tail.slice(0, 24)}`);
    }
  }

  // Destructuring reaches the same area without ever writing `.storage.local`,
  // so it is refused outright rather than shape-checked.
  const destructure = /\{[^{}]*\bstorage\b[^{}]*\}\s*=/g;
  for (let m = destructure.exec(source); m !== null; m = destructure.exec(source)) {
    out.push(`destructured: ${m[0].slice(0, 32)}`);
  }

  return out;
}

export const ALLOWED_HOSTS = [
  'https://chatgpt.com/*',
  'https://chat.openai.com/*',
  'https://claude.ai/*',
];

/** @returns {string[]} one line per violation, empty when clean. */
export function scanSource(file, source) {
  const bans = [...GLOBAL_BANS, ...(CONTEXT_BANS[file] ?? [])];
  const out = [];
  for (const ban of bans) {
    // A ban is either a pattern to find, or a function that returns what it found.
    // The second form exists because some rules cannot be expressed as "does this
    // string appear" without being trivially bypassed.
    const hits = ban.fn ? ban.fn(source) : source.match(ban.re);
    if (hits && hits.length > 0) {
      out.push(`${file}: ${ban.why} -> ${[...new Set(hits)].slice(0, 3).join(', ')}`);
    }
    if (ban.re) ban.re.lastIndex = 0;
  }
  return out;
}

/** @returns {string[]} one line per violation, empty when clean. */
export function scanManifest(manifest) {
  const out = [];
  for (const host of manifest.host_permissions ?? []) {
    if (!ALLOWED_HOSTS.includes(host)) {
      out.push(`manifest.json: host_permission beyond the adapter list -> ${host}`);
    }
  }
  if (manifest.externally_connectable) {
    out.push('manifest.json: externally_connectable is present');
  }
  // "storage" is required by Government Mode to read a department policy file.
  // Anything beyond it needs its own justification and its own gate entry.
  const ALLOWED_PERMISSIONS = ['storage'];
  for (const perm of manifest.permissions ?? []) {
    if (!ALLOWED_PERMISSIONS.includes(perm)) {
      out.push(`manifest.json: unexpected permission -> ${perm}`);
    }
  }
  if (manifest.content_security_policy?.extension_pages?.includes('http')) {
    out.push('manifest.json: CSP allows a remote origin');
  }

  for (const entry of manifest.content_scripts ?? []) {
    const js = entry.js ?? [];
    const matches = entry.matches ?? [];

    // Only the interceptor may leave the extension's own world.
    if (entry.world === 'MAIN' && js.some((f) => f !== 'main-world.js')) {
      out.push(`manifest.json: world MAIN declared for ${js.join(', ')}`);
    }

    for (const m of matches) {
      if (![...COVERED_MATCHES, ...WARN_ONLY_MATCHES].includes(m)) {
        out.push(`manifest.json: content script on an undeclared host -> ${m}`);
      }
    }

    // The notice bundle must never be the thing running on a covered host, and
    // the engine must never be the thing running on an uncovered one.
    const onCovered = matches.some((m) => COVERED_MATCHES.includes(m));
    const onWarnOnly = matches.some((m) => WARN_ONLY_MATCHES.includes(m));
    if (onCovered && onWarnOnly) {
      out.push(`manifest.json: one content script spans covered and uncovered hosts -> ${js.join(', ')}`);
    }
    for (const f of js) {
      if (onCovered && !Object.prototype.hasOwnProperty.call(COVERED_BUNDLES, f)) {
        out.push(`manifest.json: undeclared bundle on a covered host -> ${f}`);
      } else if (onCovered && COVERED_BUNDLES[f] !== (entry.world ?? 'ISOLATED')) {
        out.push(`manifest.json: ${f} declared in the wrong world -> ${entry.world}`);
      }
    }

    if (onWarnOnly && js.some((f) => f !== 'warn-only.js')) {
      out.push(`manifest.json: ${js.join(', ')} runs on an uncovered host`);
    }
    if (onCovered && js.includes('warn-only.js')) {
      out.push('manifest.json: warn-only.js runs on a covered host');
    }
  }

  return out;
}
