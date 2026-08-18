import { adapterForHost } from '../adapters/registry.js';
import { coerce, merge, prune } from '../engine/stats/rollup.js';
import { STATS_KEY, emptyRollup, type Rollup } from '../engine/stats/types.js';
import { trace } from '../trace.js';
import { readStats } from '../ui/stats/protocol.js';

/**
 * The stats bundle: the second and last place in the extension permitted to write
 * to storage.
 *
 * It exists for the same reason the preview bundle does. The engine holds the
 * vault, so the engine cannot be allowed a storage setter -- that is what keeps C2
 * structural rather than a promise. Counting therefore happens over here, in a
 * bundle that has never heard of the vault and that the CI gate forbids from
 * importing it.
 *
 * It writes counts and nothing else. There is no code path here that could record
 * a value even if someone sent it one, because the only thing it accepts is a
 * StatsDelta and that type has no field for one.
 */
(() => {
  if (!adapterForHost(location.host)) return;
  trace('stats bundle loaded');

  // Writes are serialised through one promise chain. Two prompts finishing at
  // once would otherwise both read the old rollup and one would lose its counts.
  let queue: Promise<void> = Promise.resolve();

  async function readRollup(): Promise<Rollup> {
    try {
      const got = await chrome.storage.local.get(STATS_KEY);
      return coerce(got[STATS_KEY]);
    } catch {
      return emptyRollup();
    }
  }

  window.addEventListener('message', (ev: MessageEvent) => {
    const msg = readStats(ev);
    if (!msg || msg.kind !== 'record') return;

    const { delta } = msg;
    const touched = delta.replaced.length + delta.sentAsTyped.length;
    if (touched === 0 && !delta.withheld) return;

    queue = queue
      .then(async () => {
        const next = prune(merge(await readRollup(), delta), delta.date);
        await chrome.storage.local.set({ [STATS_KEY]: next });
        trace('counts recorded', {
          date: delta.date,
          replaced: delta.replaced.length,
          sentAsTyped: delta.sentAsTyped.length,
          withheld: delta.withheld,
        });
      })
      .catch(() => {
        // A failed count must never affect a send. The prompt has already gone.
      });
  });
})();
