import {
  DEFAULT_PREFS,
  MAX_USER_ALLOW_LENGTH,
  MIN_USER_ALLOW_LENGTH,
  PREFS_KEY,
  type UserPrefs,
} from '../../engine/prefs/read.js';
import type { Category } from '../../engine/types.js';

/**
 * The only module in the extension permitted to write to storage.
 *
 * It lives in the preview bundle, which never holds the vault. Keeping the writer
 * here rather than beside the reader is what makes the CI gate meaningful: the
 * engine bundle cannot import this without failing the build.
 *
 * Everything written here is a RULE, never a mapping.
 */
type Area = {
  get(keys: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
};

function area(): Area | null {
  const g = globalThis as { chrome?: { storage?: { local?: Area } } };
  return g.chrome?.storage?.local ?? null;
}

async function current(): Promise<UserPrefs> {
  const store = area();
  if (!store) return DEFAULT_PREFS;
  try {
    const raw = (await store.get(PREFS_KEY))[PREFS_KEY];
    if (typeof raw !== 'object' || raw === null) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...(raw as Partial<UserPrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

async function save(prefs: UserPrefs): Promise<void> {
  const store = area();
  if (!store) return;
  try {
    await store.set({ [PREFS_KEY]: prefs });
  } catch {
    // A failed write must not block the send the user already approved.
  }
}

/**
 * Record a value the user says is not sensitive.
 *
 * Refused below the same floor the department allow list uses, and for the same
 * reason: a three-character entry silences far more than its author intends.
 * Returns whether it was accepted so the UI can say so rather than pretending.
 */
export async function allowValue(value: string): Promise<boolean> {
  const trimmed = value.trim();
  if (trimmed.length < MIN_USER_ALLOW_LENGTH) return false;
  if (trimmed.length > MAX_USER_ALLOW_LENGTH) return false;

  const prefs = await current();
  if (prefs.allow.includes(trimmed)) return true;
  await save({ ...prefs, allow: [...prefs.allow, trimmed] });
  return true;
}

/**
 * Stop asking about a category by always redacting it.
 *
 * The only way to make the preview quieter. There is no counterpart that always
 * sends a category in the clear, because a setting like that would let one
 * impatient afternoon disable the product permanently.
 */
export async function alwaysRedact(category: Category): Promise<void> {
  const prefs = await current();
  if (prefs.autoRedact.includes(category)) return;
  await save({ ...prefs, autoRedact: [...prefs.autoRedact, category] });
}

export async function markReloadNoticeSeen(): Promise<void> {
  const prefs = await current();
  if (prefs.reloadNoticeSeen) return;
  await save({ ...prefs, reloadNoticeSeen: true });
}
