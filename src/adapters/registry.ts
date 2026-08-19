import { CHATGPT_HOSTS, chatgptAdapter } from './chatgpt.js';
import { CLAUDE_HOSTS, claudeAdapter } from './claude.js';
import type { SiteAdapter } from './types.js';

export const ADAPTERS: SiteAdapter[] = [chatgptAdapter, claudeAdapter];

export function adapterForHost(host: string): SiteAdapter | null {
  return ADAPTERS.find((a) => a.matchesHost(host)) ?? null;
}

/**
 * Every host any adapter claims, in one place.
 *
 * This replaces KNOWN_UNCOVERED_HOSTS, which listed the hosts we do NOT cover. Its doc
 * comment said the self-test used it to warn rather than sit silent, but nothing in
 * src/ ever imported it -- the warning is driven entirely by the manifest's warn-only
 * entry -- and it had drifted accordingly, naming `x.com` and a bare `perplexity.ai`
 * that appear nowhere else in the product. A list nothing reads cannot stay true.
 *
 * The uncovered direction was already audited: the CI gate checks the manifest's
 * warn-only matches. What was missing was this direction -- the hosts an adapter
 * claims, which must all be hosts the manifest injects on. `test/host-coverage.test.ts`
 * checks both.
 */
export const ADAPTER_HOSTS: readonly string[] = [...CHATGPT_HOSTS, ...CLAUDE_HOSTS];
