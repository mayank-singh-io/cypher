import type { StatsDelta } from '../../engine/stats/types.js';

/**
 * The engine -> stats channel.
 *
 * Same split as the preview, for the same reason. The engine bundle holds the
 * vault and therefore cannot write to storage; the counts have to be persisted by
 * something that can. So the engine sends a delta and forgets about it.
 *
 * What crosses this channel is counts: a date, a category, a severity. Never a
 * value, never a prompt, and -- because StatsDelta has no such field -- never a
 * time finer than the calendar date.
 */
export const STATS_CHANNEL = 'cypher:stats:v1';

export type ToStats = { kind: 'record'; delta: StatsDelta };

export interface Envelope {
  __cypherStats: typeof STATS_CHANNEL;
  msg: ToStats;
}

export function postStats(msg: ToStats): void {
  const env: Envelope = { __cypherStats: STATS_CHANNEL, msg };
  window.postMessage(env, location.origin);
}

export function readStats(ev: MessageEvent): ToStats | null {
  if (ev.source !== window) return null;
  const env = ev.data as Envelope | undefined;
  if (!env || env.__cypherStats !== STATS_CHANNEL) return null;
  return env.msg;
}
