/**
 * The engine bundle's only door to storage, and it opens one way.
 *
 * Every expression here is written in one of the shapes the CI gate audits
 * (`storage?.local?.get`, `storage.local.get`, `storage.onChanged`). That is not
 * stylistic: the earlier rule banned the literal `chrome.storage.local.set`, and
 * the first version of this code aliased the area into a local variable, so the
 * literal never appeared and the ban passed by never matching.
 *
 * The gate now allow-lists shapes instead of forbidding names, which means any new
 * way of reaching storage -- an alias, a destructure, a write -- fails the build
 * until it is justified here. Keeping all of it in one small file is what makes
 * that review cheap.
 */
type ChromeLike = {
  chrome?: {
    storage?: {
      local?: { get?: (keys: string) => Promise<Record<string, unknown>> };
      onChanged?: { addListener: (cb: (changes: object) => void) => void };
    };
  };
};

const g = () => globalThis as ChromeLike;

export function storageAvailable(): boolean {
  return typeof g().chrome?.storage?.local?.get === 'function';
}

/** Read one key. Returns undefined when storage is absent or the read fails. */
export async function readKey(key: string): Promise<unknown> {
  if (!storageAvailable()) return undefined;
  try {
    const got = await g().chrome!.storage!.local!.get!(key);
    return got[key];
  } catch {
    return undefined;
  }
}

/** Notify when one key changes, so a policy or preference edit takes effect. */
export function onKeyChanged(key: string, onChange: () => void): void {
  const changed = g().chrome?.storage?.onChanged;
  if (!changed) return;
  changed.addListener((changes) => {
    if (Object.prototype.hasOwnProperty.call(changes, key)) onChange();
  });
}
