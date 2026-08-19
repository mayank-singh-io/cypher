/**
 * The C1 rule set, separated from the CLI so it can be tested.
 *
 * A gate that has never been shown to fail is not evidence of anything. Every
 * rule here has a planted-violation test in test/egress-gate.test.ts.
 */

/**
 * URLs that are identifiers rather than destinations.
 *
 * An XML namespace URI is required by document.createElementNS and is never
 * dereferenced by anything -- no browser fetches it, and there is no code path in
 * which it becomes a request. It is allow-listed by EXACT match rather than by
 * prefix, so a real URL that merely begins with it is still refused.
 */
const URL_IDENTIFIERS = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
]);

const absoluteUrlViolations = (source) =>
  [...(source.match(/https?:\/\/[^\s'"`)<>]+/g) ?? [])].filter((u) => !URL_IDENTIFIERS.has(u));

/** Forbidden everywhere in the shipped JavaScript. */
export const GLOBAL_BANS = [
  { id: 'absolute-url', fn: absoluteUrlViolations, why: 'absolute URL literal (nothing is fetched at runtime)' },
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
  /**
   * The stats bundle. Writes counts to storage, which is its job, and must never
   * hold the vault or the twin -- the same trade that makes the preview bundle's
   * write permission safe.
   */
  'stats.js': [
    { id: 'stats-fetch', re: /\bfetch\s*\(/g, why: 'fetch in the stats bundle' },
    { id: 'stats-xhr', re: /\bXMLHttpRequest\b/g, why: 'XHR in the stats bundle' },
    { id: 'stats-sync', re: /chrome\s*\.\s*storage\s*\.\s*sync\b/g, why: 'chrome.storage.sync, which leaves the machine (C1)' },
    { id: 'stats-vault', re: /\btokenFor\b|\breverseMap\b|\bclass Vault\b|\bsubstitute\s*\(/g, why: 'the vault or the twin leaked into the stats bundle (C2)' },
  ],
  /**
   * The dashboard page. Reads and writes counts, and has no business fetching
   * anything: a department receives this data because a human exported it, not
   * because the page posted it somewhere.
   */
  'dashboard.js': [
    { id: 'dash-fetch', re: /\bfetch\s*\(/g, why: 'fetch in the dashboard' },
    { id: 'dash-xhr', re: /\bXMLHttpRequest\b/g, why: 'XHR in the dashboard' },
    { id: 'dash-sync', re: /chrome\s*\.\s*storage\s*\.\s*sync\b/g, why: 'chrome.storage.sync, which leaves the machine (C1)' },
    { id: 'dash-vault', re: /\btokenFor\b|\breverseMap\b|\bclass Vault\b/g, why: 'the vault leaked into the dashboard (C2)' },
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
  'stats.js': 'ISOLATED',
  'main-world.js': 'MAIN',
};

/**
 * Hosts the fetch hook and engine may run on.
 *
 * Hand-maintained on purpose. This is a second, independent copy of what the manifest
 * says, and the duplication is the whole point: two sources must agree, so editing one
 * fails the build. Generating both from one file would turn the check into the file
 * agreeing with itself.
 */
export const COVERED_MATCHES = [
  'https://chatgpt.com/*',
  'https://www.chatgpt.com/*',
  'https://chat.openai.com/*',
  'https://claude.ai/*',
  'https://www.claude.ai/*',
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

/**
 * Host permissions allowed in the manifest.
 *
 * Deliberately the same list as COVERED_MATCHES rather than a third copy of it: a host
 * permission with no covered content script would grant network access to an origin the
 * engine never runs on, and a covered content script with no host permission cannot
 * read the response it is meant to restore. Neither is ever wanted, so they are one
 * list, and `test/host-coverage.test.ts` asserts the manifest keeps them equal.
 */
export const ALLOWED_HOSTS = COVERED_MATCHES;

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

/**
 * HTML rules.
 *
 * Added with the dashboard, because until then the extension shipped no HTML and
 * the gate scanned none. That was a real hole rather than a theoretical one: the
 * visual reference for this page names Inter, and a single
 * `<link href="https://fonts.googleapis.com/...">` would have been the product's
 * first network request, introduced by a stylesheet, in the one file none of the
 * rules above could see. A check that cannot look at a file class is not a check
 * for that file class.
 */
export const HTML_BANS = [
  { id: 'html-absolute-url', re: /(?:src|href)\s*=\s*["']https?:\/\/[^"']*/gi, why: 'external resource in HTML (C1)' },
  { id: 'html-protocol-relative', re: /(?:src|href)\s*=\s*["']\/\/[^"']*/gi, why: 'protocol-relative resource in HTML (C1)' },
  { id: 'html-inline-script', re: /<script(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?<\/script>/gi, why: 'inline script (blocked by the extension CSP anyway, so it would silently not run)' },
  { id: 'html-import-map', re: /<script[^>]*type\s*=\s*["']importmap/gi, why: 'import map in HTML' },
];

/** @returns {string[]} one line per violation, empty when clean. */
export function scanHtml(file, source) {
  // Comments are stripped first. The initial version of this scan did not, and the
  // dashboard's own comment -- which explains that inline <script> is blocked by
  // the extension CSP -- was matched as an inline script, because the regex ran
  // from the word inside the comment to the real closing tag much later in the
  // file. A rule that flags a sentence about a hazard as the hazard is worse than
  // no rule: it trains whoever sees the failure to stop reading the output.
  const live = source.replace(/<!--[\s\S]*?-->/g, '');

  const out = [];
  for (const { re, why } of HTML_BANS) {
    re.lastIndex = 0;
    const hits = live.match(re);
    if (hits) out.push(`${file}: ${why} -> ${[...new Set(hits)].slice(0, 2).join(', ')}`);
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
