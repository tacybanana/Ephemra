// Stage 5 verification: AI Mission Brief Advisor (prompt grounding, Zod contracts, deterministic
// fallback, route handler) and CelesTrak proxy error handling.
// Run: npm run verify:stage5 (Node 22.18+ native TypeScript type-stripping).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const candidate = path.join(SRC_DIR, `${specifier.slice(2)}.ts`);
      if (existsSync(candidate)) {
        return nextResolve(pathToFileURL(candidate).href, context);
      }
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !path.extname(specifier) &&
      context.parentURL?.startsWith('file:')
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidate = path.resolve(parentDir, `${specifier}.ts`);
      if (existsSync(candidate)) {
        return nextResolve(pathToFileURL(candidate).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const { analyzeConjunctionScenario } = await import('../src/lib/astro/maneuverOptimizer.ts');
const ai = await import('../src/lib/ai/missionPrompt.ts');
const { clearCelesTrakCache } = await import('../src/lib/astro/celestrakCache.ts');
const { POST } = await import('../src/app/api/mission-brief/route.ts');
const { GET } = await import('../src/app/api/celestrak/route.ts');

function runPreset(filename) {
  const preset = JSON.parse(readFileSync(path.join(ROOT_DIR, 'public', 'presets', filename), 'utf8'));
  return analyzeConjunctionScenario(preset.primarySatellite, preset.catalog, {
    startUtc: preset.windowStartIso,
    windowHours: preset.windowHours,
    screeningThresholdKm: preset.screeningThresholdKm,
    satelliteMassKg: preset.defaultSatelliteMassKg,
    uncertaintyMode: preset.uncertaintyMode,
  });
}

const briefText = (b) => [b.executiveSummary, b.tradeoffAnalysis, ...b.operationalChecklist].join(' ');
const postReport = (body, headers = {}) =>
  POST(new Request('http://local/api/mission-brief', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }));

const r1 = runPreset('preset-1-critical-conjunction.json');
const r2 = runPreset('preset-2-crowded-shell.json');
const r3 = runPreset('preset-3-nominal-safe-pass.json');
const missP1 = ai.fmtKm(r1.events[0].missDistanceKm);
const dvP1 = ai.fmtMps(r1.recommendedManeuver.deltaVMps);

// 1. Input schema accepts engine reports and rejects malformed ones.
{
  for (const r of [r1, r2, r3]) assert.ok(ai.ConjunctionAnalysisReportSchema.safeParse(r).success);
  const bad = [
    {},
    { ...r1, events: 'nope' },
    { ...r1, events: [{ ...r1.events[0], missDistanceKm: 'close' }] },
    { ...r1, events: [{ ...r1.events[0], uncertaintyMode: 'guess' }] },
    { ...r1, recommendedManeuver: { ...r1.recommendedManeuver, deltaVMps: -1 } },
    { ...r1, events: [{ ...r1.events[0], tcaIso: 'tomorrow' }] },
  ];
  for (const b of bad) assert.equal(ai.ConjunctionAnalysisReportSchema.safeParse(b).success, false);
  console.log(`PASS ConjunctionAnalysisReportSchema: 3 presets accepted, ${bad.length} malformed rejected`);
}

// 2. Output schema + TLE caveat refinement.
{
  const good = {
    decisionRecommendation: 'EXECUTE_MANEUVER',
    executiveSummary: 'Twenty plus characters here.',
    tradeoffAnalysis: 'Twenty plus characters here.',
    operationalChecklist: ['Do thing one', 'Do thing two'],
    uncertaintyCaveat: 'Public TLE data has no covariance matrix, so no flight-grade Pc.',
  };
  assert.ok(ai.MissionBriefOutputSchema.safeParse(good).success);
  assert.equal(ai.MissionBriefOutputSchema.safeParse({ ...good, decisionRecommendation: 'ABORT' }).success, false);
  assert.equal(ai.MissionBriefOutputSchema.safeParse({ ...good, executiveSummary: 'short' }).success, false);
  assert.equal(ai.MissionBriefOutputSchema.safeParse({ ...good, operationalChecklist: ['only one'] }).success, false);
  assert.equal(ai.MissionBriefOutputSchema.safeParse({ ...good, operationalChecklist: Array(9).fill('step x') }).success, false);
  const noCaveat = { ...good, uncertaintyCaveat: 'Uncertainty is modest and well understood.' };
  assert.ok(ai.MissionBriefOutputSchema.safeParse(noCaveat).success, 'base schema is report-agnostic');
  assert.equal(ai.missionBriefSchemaFor(r1).safeParse(noCaveat).success, false, 'TLE report must reject missing caveat');
  const fixed = ai.enforceTleCaveat(noCaveat, r1);
  assert.ok(ai.missionBriefSchemaFor(r1).safeParse(fixed).success, 'enforceTleCaveat must repair caveat');
  console.log('PASS MissionBriefOutputSchema + TLE covariance caveat refinement/enforcement');
}

// 3. Prompt grounding: system prompt rules + user prompt carries exact engine numbers.
{
  for (const key of ['missDistanceKm', 'relativeVelocityKmS', 'tcaIso', 'deltaVMps', 'newMissDistanceKm', 'estimatedFuelCostGrams', 'secondaryCheckStatus']) {
    assert.ok(ai.MISSION_BRIEF_SYSTEM_PROMPT.includes(key), `system prompt must cite ${key}`);
  }
  assert.match(ai.MISSION_BRIEF_SYSTEM_PROMPT, /covariance/);
  assert.match(ai.MISSION_BRIEF_SYSTEM_PROMPT, /Never compute/);
  const p1 = ai.buildMissionBriefUserPrompt(r1);
  assert.ok(p1.includes(missP1) && p1.includes(dvP1) && p1.includes(r1.events[0].tcaIso));
  assert.ok(p1.includes('"requiredDecision": "EXECUTE_MANEUVER"'));
  const p2 = ai.buildMissionBriefUserPrompt(r2);
  const rejected2 = r2.allCandidates.filter((c) => c.secondaryCheckStatus === 'FAIL_SECONDARY_CONJUNCTION');
  for (const c of rejected2) assert.ok(p2.includes(c.id), `prompt must list rejected ${c.id}`);
  assert.ok(p2.includes(rejected2[0].secondaryConflictObject));
  console.log(`PASS Prompt grounding: Preset 1 miss=${missP1} km dV=${dvP1} m/s; Preset 2 lists ${rejected2.length} rejected candidates`);
}

// 4. Deterministic fallback brief: valid, truthful, grounded, caveated.
{
  const b1 = ai.buildDeterministicFallbackBrief(r1);
  assert.ok(ai.missionBriefSchemaFor(r1).safeParse(b1).success);
  assert.equal(b1.decisionRecommendation, 'EXECUTE_MANEUVER');
  assert.ok(briefText(b1).includes(`${missP1} km`), 'fallback must cite engine missDistanceKm');
  assert.ok(briefText(b1).includes(`${dvP1} m/s`), 'fallback must cite engine deltaVMps');
  assert.ok(briefText(b1).includes(ai.fmtKm(r1.recommendedManeuver.newMissDistanceKm)));
  assert.ok(ai.hasTleCovarianceCaveat(b1.uncertaintyCaveat) && /Pc/.test(b1.uncertaintyCaveat));

  const b2 = ai.buildDeterministicFallbackBrief(r2);
  assert.ok(ai.missionBriefSchemaFor(r2).safeParse(b2).success);
  assert.match(b2.tradeoffAnalysis, /FAIL_SECONDARY_CONJUNCTION/);

  const b3 = ai.buildDeterministicFallbackBrief(r3);
  assert.ok(ai.missionBriefSchemaFor(r3).safeParse(b3).success);
  assert.equal(b3.decisionRecommendation, 'NOMINAL_NO_ACTION');

  const warn = { ...r1, recommendedManeuver: null, allCandidates: [] };
  assert.equal(ai.buildDeterministicFallbackBrief(warn).decisionRecommendation, 'MONITOR_CLOSELY');
  const empty = { ...r3, events: [] };
  assert.ok(ai.missionBriefSchemaFor(empty).safeParse(ai.buildDeterministicFallbackBrief(empty)).success);
  console.log('PASS Deterministic fallback brief: Preset 1 EXECUTE_MANEUVER, Preset 2 cites rejects, Preset 3 NOMINAL, edge cases valid');
  console.log(`     Preset 1 summary: ${b1.executiveSummary}`);
}

// 5. Route handler POST /api/mission-brief (no key => fallback; bad input => 400).
{
  const liveKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const ok = await postReport(r1);
  assert.equal(ok.status, 200);
  const json = await ok.json();
  assert.equal(json.source, 'deterministic_fallback');
  assert.match(json.warning, /GEMINI_API_KEY not configured/);
  assert.ok(briefText(json.brief).includes(missP1) && briefText(json.brief).includes(dvP1));

  assert.equal((await postReport('{not json')).status, 400);
  const bad = await postReport({ ...r1, events: [{ ...r1.events[0], missDistanceKm: 'x' }] });
  assert.equal(bad.status, 400);
  assert.ok((await bad.json()).issues);
  assert.equal((await postReport('x'.repeat(256 * 1024 + 1))).status, 413);
  assert.equal((await postReport('x', { 'content-length': String(256 * 1024 + 1) })).status, 413);

  // Per-IP rate limit (15 req / 60s) on a synthetic test IP
  for (let i = 0; i < 15; i += 1) {
    const res = await postReport('{bad', { 'x-forwarded-for': '203.0.113.77' });
    assert.equal(res.status, 400);
  }
  const limited = await postReport('{bad', { 'x-forwarded-for': '203.0.113.77' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  console.log('PASS POST /api/mission-brief: 200 fallback without key, 400 invalid JSON/schema, 413 >256KB, 429 rate limit');

  if (liveKey) {
    process.env.GEMINI_API_KEY = liveKey;
    const live = await (await postReport(r1)).json();
    assert.ok(ai.missionBriefSchemaFor(r1).safeParse(live.brief).success);
    assert.equal(live.brief.decisionRecommendation, 'EXECUTE_MANEUVER');
    console.log(`LIVE Gemini: source=${live.source}${live.model ? ` model=${live.model}` : ''}${live.warning ? ` warning="${live.warning}"` : ''}`);
    console.log(`     summary: ${live.brief.executiveSummary}`);
  } else {
    console.log('SKIP live Gemini test: GEMINI_API_KEY not set (fallback, schema and prompt grounding verified deterministically).');
  }
}

// 6. CelesTrak proxy: whitelist, clamping, parse, and clean errors (fetch is stubbed; no network).
{
  const realFetch = globalThis.fetch;
  const tleText = readFileSync(path.join(ROOT_DIR, 'public', 'presets', 'preset-2-crowded-shell.json'), 'utf8');
  const preset2 = JSON.parse(tleText);
  const block = [preset2.primarySatellite, ...preset2.catalog].map((t) => `${t.name}\r\n${t.line1}\r\n${t.line2}`).join('\r\n');
  let lastUrl = '';
  const call = (qs) => GET(new Request(`http://local/api/celestrak${qs}`));
  try {
    globalThis.fetch = async (url) => {
      lastUrl = String(url);
      return new Response(block, { status: 200 });
    };
    const res = await call('?limit=2');
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.group, 'active');
    assert.equal(json.count, 2);
    assert.equal(json.cached, false);
    assert.deepEqual(Object.keys(json.objects[0]).sort(), ['line1', 'line2', 'name', 'noradId']);
    assert.match(lastUrl, /GROUP=active&FORMAT=tle$/);

    // Repeat call for same group must hit cache (no second fetch) and honor limit
    globalThis.fetch = async () => {
      throw new Error('fetch must not be called on cache hit');
    };
    const cachedRes = await call('?limit=-5');
    const cachedJson = await cachedRes.json();
    assert.equal(cachedJson.count, 1);
    assert.equal(cachedJson.cached, true);

    globalThis.fetch = async (url) => {
      lastUrl = String(url);
      return new Response(block, { status: 200 });
    };
    assert.equal((await (await call('?group=stations&limit=999')).json()).count, Math.min(25, preset2.catalog.length + 1));

    const notAllowed = await call('?group=../../etc');
    assert.equal(notAllowed.status, 400);

    clearCelesTrakCache();
    globalThis.fetch = async () => new Response('nope', { status: 503 });
    const http = await call('');
    assert.equal(http.status, 502);
    assert.equal((await http.json()).fallbackHint, 'Use built-in local presets or paste custom TLE.');

    clearCelesTrakCache();
    globalThis.fetch = async () => {
      throw new DOMException('timed out', 'TimeoutError');
    };
    assert.equal((await call('')).status, 504);

    clearCelesTrakCache();
    globalThis.fetch = async () => {
      throw new TypeError('fetch failed');
    };
    assert.equal((await call('')).status, 502);

    clearCelesTrakCache();
    globalThis.fetch = async () => new Response('Invalid query: "GROUP=active"', { status: 200 });
    const garbage = await call('');
    assert.equal(garbage.status, 502);
    assert.equal((await garbage.json()).ok, false);
  } finally {
    clearCelesTrakCache();
    globalThis.fetch = realFetch;
  }
  console.log('PASS GET /api/celestrak: parse + limit clamp + 2h cache, 400 non-whitelisted group, 502 HTTP/network/garbage, 504 timeout');
}

console.log('\nAll Stage 5 checks passed.');
