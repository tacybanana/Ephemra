// Stage 2 deterministic verification: conjunctionFinder + 3 SGP4-verified LEO presets.
// Run: npm run verify:stage2 (Node 22.18+ native TypeScript type-stripping).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

// Allow Node ESM to resolve TypeScript extensionless relative imports and `@/` aliases cleanly.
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

const { parseTleBlock, isTleChecksumValid } = await import('../src/lib/astro/tleParser.ts');
const { findConjunctions } = await import('../src/lib/astro/conjunctionFinder.ts');

function loadPreset(filename) {
  const filePath = path.join(ROOT_DIR, 'public', 'presets', filename);
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function validatePresetTles(preset) {
  const allObjects = [preset.primarySatellite, ...preset.catalog];
  const rawBlock = allObjects.map((o) => `${o.name}\n${o.line1}\n${o.line2}`).join('\n');
  const parsed = parseTleBlock(rawBlock, 'primary');
  assert.equal(parsed.length, allObjects.length);
  for (const obj of allObjects) {
    assert.ok(isTleChecksumValid(obj.line1), `${obj.name} line 1 checksum invalid`);
    assert.ok(isTleChecksumValid(obj.line2), `${obj.name} line 2 checksum invalid`);
  }
  return parsed;
}

const PRESET_FILES = [
  'preset-1-critical-conjunction.json',
  'preset-2-crowded-shell.json',
  'preset-3-nominal-safe-pass.json',
];

const results = {};

for (const file of PRESET_FILES) {
  const preset = loadPreset(file);
  validatePresetTles(preset);

  const report = findConjunctions(preset.primarySatellite, preset.catalog, {
    startUtc: preset.windowStartIso,
    windowHours: preset.windowHours,
    screeningThresholdKm: preset.screeningThresholdKm,
    uncertaintyMode: preset.uncertaintyMode,
  });

  assert.ok(report.events.length >= 1, `${preset.id}: expected at least 1 conjunction event`);
  assert.ok(Number.isFinite(report.computeTimeMs) && report.computeTimeMs >= 0, 'computeTimeMs finite');

  results[preset.id] = { preset, report };
}

// 1. Preset 1 assertions
{
  const { report } = results['preset-1-critical-conjunction'];
  const top = report.events[0];
  assert.equal(top.status, 'CRITICAL', `Preset 1 status must be CRITICAL, got ${top.status}`);
  assert.ok(top.missDistanceKm < 1.0, `Preset 1 missDistanceKm must be < 1.0 km, got ${top.missDistanceKm}`);
  assert.ok(top.relativeVelocityKmS > 1.0, `Preset 1 relativeVelocityKmS must be > 1.0 km/s, got ${top.relativeVelocityKmS}`);
  assert.equal(top.uncertaintyMode, 'tle_assumed_ellipsoid');
  console.log('PASS Preset 1 (Critical Conjunction)');
}

// 2. Preset 2 assertions
{
  const { preset, report } = results['preset-2-crowded-shell'];
  const top = report.events[0];
  assert.ok(preset.catalog.length >= 3, `Preset 2 catalog must have >= 3 debris objects, got ${preset.catalog.length}`);
  assert.equal(top.status, 'CRITICAL', `Preset 2 status must be CRITICAL, got ${top.status}`);
  assert.ok(top.missDistanceKm < 1.0, `Preset 2 missDistanceKm must be < 1.0 km, got ${top.missDistanceKm}`);
  assert.equal(top.uncertaintyMode, 'tle_assumed_ellipsoid');
  console.log('PASS Preset 2 (Crowded LEO Shell)');
}

// 3. Preset 3 assertions
{
  const { report } = results['preset-3-nominal-safe-pass'];
  const top = report.events[0];
  assert.equal(top.status, 'SAFE', `Preset 3 status must be SAFE, got ${top.status}`);
  assert.ok(top.missDistanceKm > 5.0, `Preset 3 missDistanceKm must be > 5.0 km, got ${top.missDistanceKm}`);
  const alerts = report.events.filter((e) => e.status === 'CRITICAL' || e.status === 'WARNING');
  assert.equal(alerts.length, 0, `Preset 3 must have 0 CRITICAL/WARNING events, got ${alerts.length}`);
  console.log('PASS Preset 3 (Nominal Safe Pass)');
}

// 4. Regression check: decaying high-drag secondary TLE is isolated in skippedSecondaries without aborting catalog screening
{
  const preset1 = results['preset-1-critical-conjunction'].preset;
  const decayingDebris = {
    noradId: '99999',
    name: 'DECAYING-HIGH-DRAG-DEB',
    line1: '1 99999U 26000A   26166.00000000  .09000000  00000-0  99999-1 0  9999',
    line2: '2 99999  51.6400 100.0000 0010000  10.0000  20.0000 16.45000000000015',
    role: 'secondary_debris',
  };
  const mixedCatalog = [decayingDebris, ...preset1.catalog];
  const mixedReport = findConjunctions(preset1.primarySatellite, mixedCatalog, {
    startUtc: preset1.windowStartIso,
    windowHours: preset1.windowHours,
    screeningThresholdKm: preset1.screeningThresholdKm,
    uncertaintyMode: preset1.uncertaintyMode,
  });
  assert.equal(mixedReport.skippedSecondaries.length, 1, 'Expected 1 skipped secondary for decaying TLE');
  assert.equal(mixedReport.skippedSecondaries[0].noradId, '99999');
  assert.ok(mixedReport.skippedSecondaries[0].reason.length > 0);
  assert.ok(mixedReport.events.length >= 1 && mixedReport.events[0].status === 'CRITICAL', 'Valid secondary detection must survive decaying TLE');
  console.log(`PASS Regression (Decaying TLE isolated: skipped=${mixedReport.skippedSecondaries[0].noradId}, top=${mixedReport.events[0].status})`);
}

// Print exact summary metrics for each preset
console.log('\n=== Stage 2 Conjunction Screening Summary ===');
for (const file of PRESET_FILES) {
  const preset = loadPreset(file);
  const { report } = results[preset.id];
  const top = report.events[0];
  console.log(
    `${preset.id}: status=${top.status} | tcaIso=${top.tcaIso} | missDistanceKm=${top.missDistanceKm.toFixed(4)} | relativeVelocityKmS=${top.relativeVelocityKmS.toFixed(4)} | uncertaintyMode=${top.uncertaintyMode} | events=${report.events.length} | computeTimeMs=${report.computeTimeMs}`,
  );
}
console.log('\nAll 3/3 Stage 2 preset checks passed.');
