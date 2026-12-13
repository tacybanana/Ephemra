// In-memory per-group TTL cache for CelesTrak GP TLEs (2-hour fair-use refresh window).
export interface CachedTleObject {
  name: string;
  line1: string;
  line2: string;
  noradId: string;
}

export interface CelesTrakCacheEntry {
  objects: CachedTleObject[];
  fetchedAtIso: string;
  expiresAtMs: number;
}

export const CELESTRAK_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

const cache = new Map<string, CelesTrakCacheEntry>();

export function getCachedCelesTrakGroup(group: string, nowMs = Date.now()): CelesTrakCacheEntry | null {
  const entry = cache.get(group);
  if (!entry) return null;
  if (nowMs >= entry.expiresAtMs) {
    cache.delete(group);
    return null;
  }
  return entry;
}

export function setCachedCelesTrakGroup(
  group: string,
  objects: CachedTleObject[],
  fetchedAtIso: string,
  nowMs = Date.now(),
): void {
  cache.set(group, {
    objects,
    fetchedAtIso,
    expiresAtMs: nowMs + CELESTRAK_CACHE_TTL_MS,
  });
}

export function clearCelesTrakCache(): void {
  cache.clear();
}
