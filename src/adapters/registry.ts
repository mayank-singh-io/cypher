import { chatgptAdapter } from './chatgpt.js';
import { claudeAdapter } from './claude.js';
import type { SiteAdapter } from './types.js';

export const ADAPTERS: SiteAdapter[] = [chatgptAdapter, claudeAdapter];

export function adapterForHost(host: string): SiteAdapter | null {
  return ADAPTERS.find((a) => a.matchesHost(host)) ?? null;
}

/**
 * Hosts we recognise as AI tools but do not yet cover. Used by the self-test to
 * warn rather than sit silent -- an uncovered host is a failure, not a clean
 * prompt, and C5 forbids only reassurance, not warnings.
 */
export const KNOWN_UNCOVERED_HOSTS = [
  'gemini.google.com',
  'copilot.microsoft.com',
  'chat.deepseek.com',
  'perplexity.ai',
  'www.perplexity.ai',
  'grok.com',
  'x.com',
];
