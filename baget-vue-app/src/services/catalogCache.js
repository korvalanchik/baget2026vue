const DEFAULT_CATALOG_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

export async function getCachedCatalog(
  key,
  loader,
  { forceRefresh = false, ttlMs = DEFAULT_CATALOG_TTL_MS } = {},
) {
  const now = Date.now();
  let entry = cache.get(key);

  if (!forceRefresh && entry?.value !== undefined && entry.expiresAt > now)
    return entry.value;

  if (entry?.promise) return entry.promise;

  entry ??= { value: undefined, expiresAt: 0, promise: null };
  const previousValue = entry.value;
  const request = Promise.resolve().then(loader);
  entry.promise = request;
  cache.set(key, entry);

  try {
    const value = await request;
    entry.value = value;
    entry.expiresAt = Date.now() + ttlMs;
    return value;
  } catch (error) {
    // Keep stale data in memory so a failed refresh does not erase the UI.
    entry.value = previousValue;
    entry.expiresAt = 0;
    throw error;
  } finally {
    if (entry.promise === request) entry.promise = null;
  }
}

export function clearCatalogCache(prefix) {
  if (!prefix) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}
