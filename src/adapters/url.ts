/**
 * Path extraction that does not assume a page is present.
 *
 * Both adapters used `new URL(url, location.href)`, which throws where `location`
 * does not exist and -- because the call sites catch and return false -- turned
 * every `claimsRequest` into "no" outside a browser. That made the adapters
 * untestable in the exact place it matters most: whether a request carrying a
 * prompt is recognised at all. Found by writing the second adapter's tests.
 *
 * A relative url still needs a base, so the page location is used when there is
 * one, and absolute urls no longer depend on it.
 */
export function pathnameOf(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    // Not absolute. Fall back to the page as the base, if we are in one.
    const base = typeof location === 'undefined' ? undefined : location.href;
    if (!base) return null;
    try {
      return new URL(url, base).pathname;
    } catch {
      return null;
    }
  }
}
