import { onKeyChanged, readKey } from '../storage-read.js';
import type { ValidatedPolicy } from './types.js';
import { validatePolicy } from './validate.js';

/**
 * Where a department policy is read from.
 *
 * Read-only by design, through the single audited accessor in storage-read.ts. The
 * engine context can load rules and can never write anything, which is what keeps
 * C2 structural rather than a promise: no future edit can quietly start persisting
 * a mapping through the door the rules came in by.
 *
 * The policy is never fetched. A department puts the file on the machine; nothing
 * about Government Mode touches the network.
 */
export const POLICY_KEY = 'cypher.policy';

/**
 * Load and validate the policy.
 *
 * Returns null only when no policy is configured at all. A policy that exists but
 * is broken comes back validated-with-problems rather than as null, because the
 * department has to be told which of its rules is not running -- silently loading
 * zero rules from a file someone wrote is the config-file version of the silent
 * non-protection the self-test exists to catch.
 */
export async function loadPolicy(): Promise<ValidatedPolicy | null> {
  const raw = await readKey(POLICY_KEY);
  if (raw === undefined || raw === null) return null;

  const parsed = typeof raw === 'string' ? tryParse(raw) : raw;
  if (parsed === undefined) {
    return {
      policy: { version: 0, department: '' },
      rules: [],
      terms: [],
      allow: [],
      problems: [{ where: 'policy', message: 'stored policy is not valid JSON' }],
    };
  }
  return validatePolicy(parsed);
}

function tryParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

/** Re-read when the department updates the file. Detection stays local either way. */
export function watchPolicy(onChange: () => void): void {
  onKeyChanged(POLICY_KEY, onChange);
}
