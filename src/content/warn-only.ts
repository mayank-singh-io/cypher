import { Banner } from '../ui/banner.js';

/**
 * Runs on AI hosts Cypher recognises but does not yet cover.
 *
 * An uncovered host is a failure, not a clean prompt. Staying silent here would
 * let someone paste a case note into a tool Cypher has no adapter for while
 * believing the extension is watching, which is the same false all-clear C5
 * exists to prevent -- arrived at by omission instead of by a green tick.
 *
 * This bundle has no fetch hook, no engine and no vault. It only says so.
 */
new Banner(document).render({
  state: 'warning',
  tier: 'liveness',
  reason:
    'Cypher does not support this site yet, so nothing you send here is being checked. ' +
    'It currently covers ChatGPT and Claude.',
  findings: 0,
});
