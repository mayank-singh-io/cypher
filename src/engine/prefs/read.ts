import { onKeyChanged, readKey } from '../storage-read.js';
import type { Category } from '../types.js';

/**
 * The engine's read-only view of the user's own rules.
 *
 * Deliberately a separate module from the writer. If reading and writing lived in
 * one file, importing the reader would pull the writer into the engine bundle and
 * the CI gate would be enforcing nothing.
 */
export const PREFS_KEY = 'cypher.prefs';

export interface UserPrefs {
  /**
   * Values the user has said are not sensitive. A declared suppression, exactly
   * like the department allow list, and it earns the same reporting.
   */
  allow: string[];
  /**
   * Categories the user has asked to be redacted without being asked each time.
   *
   * This is the ONLY way to make the preview quieter. There is deliberately no
   * setting that means "stop asking and send it in the clear": silence can be
   * bought with more protection, never with less. One impatient afternoon should
   * not be able to disable the product permanently.
   */
  autoRedact: Category[];
  /** Whether the reload caveat has already been shown once. */
  reloadNoticeSeen: boolean;
}

export const DEFAULT_PREFS: UserPrefs = {
  allow: [],
  autoRedact: [],
  reloadNoticeSeen: false,
};

/**
 * Bounds on a user allow entry, matching the department ones.
 *
 * The floor stops a short entry silencing everything. The ceiling stops a long one
 * doing the same by a different route: an entry that is a whole sentence used to
 * silence every value inside it, which was a way to disable protection using
 * nothing but permitted settings.
 */
export const MIN_USER_ALLOW_LENGTH = 4;
export const MAX_USER_ALLOW_LENGTH = 120;

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

export async function readPrefs(): Promise<UserPrefs> {
  const raw = await readKey(PREFS_KEY);
  if (typeof raw !== 'object' || raw === null) return DEFAULT_PREFS;

  const p = raw as Record<string, unknown>;
  return {
    // Filtered on read as well as on write. A prefs object edited by hand, or
    // written by an older version, must not be able to blank the engine.
    allow: isStringArray(p.allow)
      ? p.allow.filter((a) => {
          const t = a.trim();
          return t.length >= MIN_USER_ALLOW_LENGTH && t.length <= MAX_USER_ALLOW_LENGTH;
        })
      : [],
    autoRedact: isStringArray(p.autoRedact) ? (p.autoRedact as Category[]) : [],
    reloadNoticeSeen: p.reloadNoticeSeen === true,
  };
}

export function watchPrefs(onChange: () => void): void {
  onKeyChanged(PREFS_KEY, onChange);
}
