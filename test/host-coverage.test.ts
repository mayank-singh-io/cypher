import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ADAPTER_HOSTS, adapterForHost } from '../src/adapters/registry.js';

/**
 * The manifest and the adapters have to agree about which hosts exist, and nothing
 * checked that they did.
 *
 * The drift that prompted this: `www.chatgpt.com` and `www.claude.ai` were claimed by
 * the adapters and matched by no manifest pattern. Chrome match patterns are exact, so
 * on those hosts no content script was injected at all -- no protection, and no warning
 * either, because the warning is itself a content script. A user on a host the code
 * believed it covered got silence. That is the exact failure the three-tier self-test
 * exists to prevent, arriving one layer below where the self-test can see it.
 *
 * Both directions are wrong in different ways, so both are asserted:
 *
 *   adapter host with no manifest entry  -> silent non-protection (the drift above)
 *   manifest entry with no adapter       -> the engine loads, `adapterForHost` returns
 *                                           null, every bundle no-ops, and the page
 *                                           looks covered
 *
 * The CI gate already audits the manifest against its own hand-maintained host lists.
 * This checks the manifest against the shipped code instead, which is the thing the gate
 * cannot see.
 */

interface ContentScript {
  matches: string[];
  js: string[];
  world?: string;
  run_at?: string;
}

interface Manifest {
  host_permissions: string[];
  content_scripts: ContentScript[];
  permissions: string[];
}

const manifest: Manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8')) as Manifest;

const WARN_BUNDLE = 'warn-only.js';

const covered = manifest.content_scripts.filter((c) => !c.js.includes(WARN_BUNDLE));
const warnOnly = manifest.content_scripts.filter((c) => c.js.includes(WARN_BUNDLE));

/** `https://chatgpt.com/*` -> `chatgpt.com` */
const hostOf = (pattern: string): string => pattern.replace(/^https:\/\//, '').replace(/\/\*$/, '');

const uniq = (xs: string[]): string[] => [...new Set(xs)].sort();

const coveredHosts = uniq(covered.flatMap((c) => c.matches).map(hostOf));
const warnOnlyHosts = uniq(warnOnly.flatMap((c) => c.matches).map(hostOf));

describe('manifest and adapters agree on hosts', () => {
  it('injects on every host an adapter claims', () => {
    // The direction that fails silently, and therefore the one that matters most.
    for (const host of ADAPTER_HOSTS) {
      expect(coveredHosts, `${host} is claimed by an adapter but matched by no manifest entry`).toContain(
        host,
      );
    }
  });

  it('has an adapter for every host it injects the engine on', () => {
    for (const host of coveredHosts) {
      expect(adapterForHost(host), `manifest covers ${host} but no adapter claims it`).not.toBeNull();
    }
  });

  it('gives every covered host the whole bundle set, not some of it', () => {
    // A host added to three of the four covered entries would run the engine without
    // the preview bundle. The engine waits for a preview ack it would never get, which
    // surfaces as a shape failure on a host that is actually fine.
    const bundles = uniq(covered.map((c) => c.js.join('+')));
    expect(bundles).toEqual(['content.js', 'main-world.js', 'preview.js', 'stats.js']);
    for (const entry of covered) {
      expect(uniq(entry.matches).map(hostOf), `${entry.js.join()} covers a different host set`).toEqual(
        coveredHosts,
      );
    }
  });

  it('never lists a host as both covered and warn-only', () => {
    // Both bundles on one host would render a "not supported" notice over a working
    // adapter -- a warning that is not true, which costs as much trust as a missed one.
    for (const host of warnOnlyHosts) {
      expect(coveredHosts, `${host} is both covered and warn-only`).not.toContain(host);
    }
  });

  it('has no adapter for any warn-only host', () => {
    for (const host of warnOnlyHosts) {
      expect(adapterForHost(host), `${host} shows the notice but an adapter claims it`).toBeNull();
    }
  });

  it('keeps host permissions and covered matches identical', () => {
    // A host permission without a covered content script grants network access to an
    // origin the engine never runs on. A covered content script without the permission
    // cannot read the response it is meant to restore.
    expect(uniq(manifest.host_permissions).map(hostOf)).toEqual(coveredHosts);
  });

  it('grants no host permission for a warn-only host', () => {
    // The notice bundle needs injection, not access. It is the one place the product
    // asks for less than it could, and the gate's warn-only rules depend on it.
    for (const host of warnOnlyHosts) {
      expect(manifest.host_permissions.map(hostOf), host).not.toContain(host);
    }
  });

  it('uses no wildcard in the host position of any pattern', () => {
    // A path wildcard is required. A host wildcard would make the audited artifact stop
    // describing where the engine runs.
    for (const pattern of [...manifest.host_permissions, ...manifest.content_scripts.flatMap((c) => c.matches)]) {
      expect(hostOf(pattern), pattern).not.toContain('*');
    }
  });
});
