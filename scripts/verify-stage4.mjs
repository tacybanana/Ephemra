// Stage 4 deterministic verification: Delta-V maneuver optimizer & Secondary Conjunction Verifier.
// Run: npm run verify:stage4 (Node 22.18+ native TypeScript type-stripping).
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

const {
  analyzeConjunctionScenario,
  computeFuelCostGrams,
  G0_MPS2,
  DEFAULT_ISP_SECONDS,
} = await import('../src/lib/astro/maneuverOptimizer.ts');

function loadPreset(filename) {
  return JSON.parse(readFileSync(path.join(ROOT_DIR, 'public', 'presets', filename), 'utf8'));
}

function runPreset(filename) {
  const preset = loadPreset(filename);
  const report = analyzeConjunctionScenario(preset.primarySatellite, preset.catalog, {
    startUtc: preset.windowStartIso,
    windowHours: preset.windowHours,
    screeningThresholdKm: preset.screeningThresholdKm,
    satelliteMassKg: preset.defaultSatelliteMassKg,
    uncertaintyMode: preset.uncertaintyMode,
  });
  return { preset, report };
}

function formatCandidate(c) {
  const conflict = c.secondaryConflictObject ? ` conflict="${c.secondaryConflictObject}"` : '';
  return `${c.id} | burn=${c.burnTimeIso} | lead=${c.leadOrbitsBeforeTca}orb | dir=${c.direction} | dV=${c.deltaVMps.toFixed(2)} m/s | newMiss=${c.newMissDistanceKm.toFixed(4)} km | fuel=${c.estimatedFuelCostGrams.toFixed(4)} g | check=${c.secondaryCheckStatus}${conflict}`;
}

// 0. Tsiolkovsky & input guard checks
{
  assert.equal(computeFuelCostGrams(0, 4, 220), 0);
  const expected = 4 * (1 - Math.exp(-0.5 / (DEFAULT_ISP_SECONDS * G0_MPS2))) * 1000;
  assert.ok(Math.abs(computeFuelCostGrams(0.5, 4, DEFAULT_ISP_SECONDS) - expected) < 1e-12);
  assert.throws(() => computeFuelCostGrams(-0.1, 4, 220), /non-negative/);
  assert.throws(() => computeFuelCostGrams(0.5, 0, 220), /positive finite/);
  console.log('PASS Tsiolkovsky fuel model & guards');
}

// 1. Preset 1 (Critical Conjunction)
const p1 = runPreset('preset-1-critical-conjunction.json');
{
  const { preset, report } = p1;
  const top = report.events[0];
  const rec = report.recommendedManeuver;
  assert.equal(top.status, 'CRITICAL');
  assert.ok(rec !== null, 'Preset 1 must produce a recommendedManeuver');
  assert.equal(rec.secondaryCheckStatus, 'PASS');
  assert.ok(rec.newMissDistanceKm > top.missDistanceKm, 'newMissDistanceKm must exceed pre-burn missDistanceKm');
  assert.ok(rec.newMissDistanceKm > preset.screeningThresholdKm, 'newMissDistanceKm must exceed screeningThresholdKm');
  assert.ok(rec.estimatedFuelCostGrams > 0, 'estimatedFuelCostGrams must be > 0');
  console.log(`PASS Preset 1 (Critical): ${rec.id} -> ${rec.newMissDistanceKm.toFixed(4)} km (${rec.secondaryCheckStatus})`);
}

// 2. Preset 2 (Crowded Shell — Secondary Conflict Verification)
const p2 = runPreset('preset-2-crowded-shell.json');
{
  const { preset, report } = p2;
  const top = report.events[0];
  const rec = report.recommendedManeuver;
  const rejected = report.allCandidates.filter((c) => c.secondaryCheckStatus === 'FAIL_SECONDARY_CONJUNCTION');
  assert.equal(top.status, 'CRITICAL');
  assert.ok(rejected.length >= 1, 'Preset 2 must reject at least 1 candidate as FAIL_SECONDARY_CONJUNCTION');
  for (const r of rejected) {
    assert.ok(typeof r.secondaryConflictObject === 'string' && r.secondaryConflictObject.length > 0);
  }
  assert.ok(rec !== null, 'Preset 2 must select a safe PASS recommendedManeuver');
  assert.equal(rec.secondaryCheckStatus, 'PASS');
  assert.ok(rec.newMissDistanceKm > top.missDistanceKm, 'newMissDistanceKm must exceed pre-burn missDistanceKm');
  assert.ok(rec.newMissDistanceKm > preset.screeningThresholdKm, 'newMissDistanceKm must exceed screeningThresholdKm');
  assert.ok(rec.estimatedFuelCostGrams > 0);

  const cheaperPass = report.allCandidates.find(
    (c) =>
      c.secondaryCheckStatus === 'PASS' &&
      c.newMissDistanceKm > preset.screeningThresholdKm &&
      c.deltaVMps < rec.deltaVMps,
  );
  assert.equal(cheaperPass, undefined, 'recommendedManeuver must have lowest deltaVMps among passing candidates');
  console.log(
    `PASS Preset 2 (Crowded Shell): rejected=${rejected.length} FAIL_SECONDARY_CONJUNCTION, selected=${rec.id} -> ${rec.newMissDistanceKm.toFixed(4)} km (${rec.secondaryCheckStatus})`,
  );
}

// 3. Preset 3 (Nominal Safe Pass)
const p3 = runPreset('preset-3-nominal-safe-pass.json');
{
  const { report } = p3;
  const top = report.events[0];
  assert.equal(top.status, 'SAFE');
  assert.equal(report.recommendedManeuver, null, 'Preset 3 SAFE scenario must have recommendedManeuver === null');
  assert.equal(report.allCandidates.length, 0);
  console.log(`PASS Preset 3 (Nominal Safe): status=${top.status}, recommendedManeuver=null`);
}

// 4. Regression check: decaying high-drag TLE in catalog is isolated during secondary verification
{
  const { preset } = p1;
  const decayingDebris = {
    noradId: '99999',
    name: 'DECAYING-HIGH-DRAG-DEB',
    line1: '1 99999U 26000A   26166.00000000  .09000000  00000-0  99999-1 0  9999',
    line2: '2 99999  51.6400 100.0000 0010000  10.0000  20.0000 16.45000000000015',
    role: 'secondary_debris',
  };
  const report = analyzeConjunctionScenario(preset.primarySatellite, [decayingDebris, ...preset.catalog], {
    startUtc: preset.windowStartIso,
    windowHours: preset.windowHours,
    screeningThresholdKm: preset.screeningThresholdKm,
    satelliteMassKg: preset.defaultSatelliteMassKg,
    uncertaintyMode: preset.uncertaintyMode,
  });
  assert.ok(report.recommendedManeuver !== null);
  assert.equal(report.recommendedManeuver.secondaryCheckStatus, 'PASS');
  console.log('PASS Regression (Decaying TLE isolated in secondary verifier)');
}

console.log('\n=== Stage 4 Maneuver Optimizer & Secondary Verifier Summary ===');

console.log('\n[Preset 1: preset-1-critical-conjunction]');
console.log(
  `  Pre-burn: status=${p1.report.events[0].status} | primaryThreat="${p1.report.events[0].secondaryName}" | tca=${p1.report.events[0].tcaIso} | miss=${p1.report.events[0].missDistanceKm.toFixed(4)} km | threshold=${p1.preset.screeningThresholdKm.toFixed(1)} km | computeTimeMs=${p1.report.computeTimeMs}`,
);
console.log(`  Selected: ${formatCandidate(p1.report.recommendedManeuver)}`);
console.log(`  Candidates evaluated: ${p1.report.allCandidates.length}`);

console.log('\n[Preset 2: preset-2-crowded-shell]');
console.log(
  `  Pre-burn: status=${p2.report.events[0].status} | primaryThreat="${p2.report.events[0].secondaryName}" | tca=${p2.report.events[0].tcaIso} | miss=${p2.report.events[0].missDistanceKm.toFixed(4)} km | threshold=${p2.preset.screeningThresholdKm.toFixed(1)} km | computeTimeMs=${p2.report.computeTimeMs}`,
);
const p2Rejected = p2.report.allCandidates.filter((c) => c.secondaryCheckStatus === 'FAIL_SECONDARY_CONJUNCTION');
console.log(`  Rejected candidates (${p2Rejected.length}):`);
for (const r of p2Rejected) {
  console.log(`    - ${formatCandidate(r)}`);
}
console.log(`  Selected PASS maneuver: ${formatCandidate(p2.report.recommendedManeuver)}`);
console.log(`  Candidates evaluated: ${p2.report.allCandidates.length}`);

console.log('\n[Preset 3: preset-3-nominal-safe-pass]');
console.log(
  `  Pre-burn: status=${p3.report.events[0].status} | primaryThreat="${p3.report.events[0].secondaryName}" | tca=${p3.report.events[0].tcaIso} | miss=${p3.report.events[0].missDistanceKm.toFixed(4)} km | threshold=${p3.preset.screeningThresholdKm.toFixed(1)} km | computeTimeMs=${p3.report.computeTimeMs}`,
);
console.log(`  Selected: null (no maneuver required)`);

console.log('\nAll Stage 4 checks passed.');
