// GET /api/celestrak?group=active&limit=10: cached proxy for public CelesTrak GP TLEs.
// Whitelisted groups only; every failure returns clean JSON so the UI can fall back to presets.
import {
  getCachedCelesTrakGroup,
  setCachedCelesTrakGroup,
} from '@/lib/astro/celestrakCache';
import { parseTleBlock } from '@/lib/astro/tleParser';

const ALLOWED_GROUPS = new Set([
  'active',
  'stations',
  'cosmos-1408-debris',
  'fengyun-1c-debris',
  'iridium-33-debris',
  'cosmos-2251-debris',
  'starlink',
]);
const FALLBACK_HINT = 'Use built-in local presets or paste custom TLE.';
const TIMEOUT_MS = 8000;
const MAX_LIMIT = 25;

function fail(status: number, error: string) {
  return Response.json({ ok: false, error, fallbackHint: FALLBACK_HINT }, { status });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const group = (params.get('group') || 'active').toLowerCase();
  if (!ALLOWED_GROUPS.has(group)) {
    return Response.json(
      { ok: false, error: `Unsupported group "${group}".`, allowedGroups: [...ALLOWED_GROUPS], fallbackHint: FALLBACK_HINT },
      { status: 400 },
    );
  }
  const requested = Number.parseInt(params.get('limit') ?? '10', 10);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number.isFinite(requested) ? requested : 10));

  const cachedEntry = getCachedCelesTrakGroup(group);
  if (cachedEntry) {
    const sliced = cachedEntry.objects.slice(0, limit);
    return Response.json({
      ok: true,
      group,
      count: sliced.length,
      objects: sliced,
      fetchedAtIso: cachedEntry.fetchedAtIso,
      cached: true,
    });
  }

  let text: string;
  try {
    const res = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=tle`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return fail(502, `CelesTrak responded with HTTP ${res.status}.`);
    text = await res.text();
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return fail(504, `CelesTrak did not respond within ${TIMEOUT_MS / 1000} s.`);
    }
    return fail(502, 'Could not reach CelesTrak.');
  }

  try {
    // FORMAT=tle is always 3-line (name, L1, L2): cache up to MAX_LIMIT blocks per group for 2 hours.
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, MAX_LIMIT * 3);
    const parsedObjects = parseTleBlock(lines.join('\n'), 'secondary_debris').map(({ name, line1, line2, noradId }) => ({
      name,
      line1,
      line2,
      noradId,
    }));
    const fetchedAtIso = new Date().toISOString();
    setCachedCelesTrakGroup(group, parsedObjects, fetchedAtIso);
    const sliced = parsedObjects.slice(0, limit);
    return Response.json({
      ok: true,
      group,
      count: sliced.length,
      objects: sliced,
      fetchedAtIso,
      cached: false,
    });
  } catch (error) {
    return fail(502, `CelesTrak returned unparseable TLE data: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
