// Stage 3 deterministic verification: RK4 + J2 propagator and impulsive delta-V model.
// Run: npm run verify:stage3 (Node 22.18+ native TypeScript type-stripping).
//
// Units: ECI position km, velocity km/s, energy km^2/s^2, deltaV m/s (converted to km/s / 1000).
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

const { findConjunctions } = await import('../src/lib/astro/conjunctionFinder.ts');
const { propagateEci, estimateOrbitalPeriodSeconds, MU_EARTH_KM3_S2, R_EARTH_KM } = await import(
  '../src/lib/astro/sgp4Propagator.ts'
);
const {
  accelerationTwoBodyJ2KmS2,
  applyImpulsiveDeltaV,
  propagateRk4J2,
  sampleRk4J2Trajectory,
  computeTotalSpecificEnergyJ2Km2S2,
} = await import('../src/lib/astro/rk4J2Propagator.ts');

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);

// Reference state: ~530 km altitude circular LEO, 53 deg inclination (ECI km, km/s).
const ALT_KM = 530;
const INC_RAD = (53 * Math.PI) / 180;
const rRef = R_EARTH_KM + ALT_KM;
const vCirc = Math.sqrt(MU_EARTH_KM3_S2 / rRef);
const leoState = {
  timeIso: '2026-06-15T00:00:00.000Z',
  positionKm: [rRef, 0, 0],
  velocityKmS: [0, vCirc * Math.cos(INC_RAD), vCirc * Math.sin(INC_RAD)],
};
const periodSeconds = 2 * Math.PI * Math.sqrt(rRef ** 3 / MU_EARTH_KM3_S2);

const summary = {};

// 0. Guards, timestamp contract, sampling consistency
{
  assert.throws(() => accelerationTwoBodyJ2KmS2([0, 0, 0]), /Invalid radius/);
  assert.throws(() => accelerationTwoBodyJ2KmS2([Number.NaN, 0, 0]), /Invalid radius/);
  assert.throws(() => accelerationTwoBodyJ2KmS2([R_EARTH_KM - 1, 0, 0]), /Invalid radius/);
  assert.throws(() => applyImpulsiveDeltaV(leoState, 'prograde', -1), /non-negative/);
  assert.throws(() => propagateRk4J2(leoState, 100, 0), /stepSeconds/);
  assert.equal(propagateRk4J2(leoState, 1234.5, 10).timeIso, '2026-06-15T00:20:34.500Z');
  assert.equal(propagateRk4J2(leoState, -95.25, 10).timeIso, '2026-06-14T23:58:24.750Z');
  const samples = sampleRk4J2Trajectory(leoState, 600, 60, 10);
  assert.equal(samples.length, 11);
  const direct = propagateRk4J2(leoState, 600, 10);
  assert.ok(norm(sub(samples[10].positionKm, direct.positionKm)) < 1e-9, 'sampled end must match direct propagation');
  assert.equal(samples[10].timeIso, direct.timeIso);
  console.log('PASS Guards, timestamps, sampling consistency');
}

// 1. Conservative energy check: 2 full orbits, 10 s step
{
  const duration = 2 * periodSeconds;
  const e0 = computeTotalSpecificEnergyJ2Km2S2(leoState);
  const e1 = computeTotalSpecificEnergyJ2Km2S2(propagateRk4J2(leoState, duration, 10));
  const relDrift = Math.abs((e1 - e0) / e0);
  assert.ok(relDrift < 1e-8, `relative energy drift must be < 1e-8, got ${relDrift}`);
  summary.energy = { duration, e0, e1, relDrift };
  console.log(`PASS Energy conservation (2 orbits = ${duration.toFixed(1)} s, rel drift = ${relDrift.toExponential(3)})`);
}

// 2. Time reversibility: +1800 s then -1800 s
{
  const back = propagateRk4J2(propagateRk4J2(leoState, 1800, 10), -1800, 10);
  const posErr = norm(sub(back.positionKm, leoState.positionKm));
  const velErr = norm(sub(back.velocityKmS, leoState.velocityKmS));
  assert.equal(back.timeIso, leoState.timeIso);
  assert.ok(posErr < 1e-5, `position return error must be < 1e-5 km, got ${posErr}`);
  assert.ok(velErr < 1e-8, `velocity return error must be < 1e-8 km/s, got ${velErr}`);
  summary.reversibility = { posErr, velErr };
  console.log(`PASS Time reversibility (pos err = ${posErr.toExponential(3)} km, vel err = ${velErr.toExponential(3)} km/s)`);
}

// 3. Goal-driven burn check on Preset 1: 0.20 m/s prograde at t_burn = TCA - 0.5 * T_orbit
{
  const preset = JSON.parse(
    readFileSync(path.join(ROOT_DIR, 'public', 'presets', 'preset-1-critical-conjunction.json'), 'utf8'),
  );
  const report = findConjunctions(preset.primarySatellite, preset.catalog, {
    startUtc: preset.windowStartIso,
    windowHours: preset.windowHours,
    screeningThresholdKm: preset.screeningThresholdKm,
    uncertaintyMode: preset.uncertaintyMode,
  });
  const event = report.events[0];
  assert.equal(event.status, 'CRITICAL');
  const tOrbit = estimateOrbitalPeriodSeconds(preset.primarySatellite);
  const tcaMs = new Date(event.tcaIso).getTime();
  const burnState = propagateEci(preset.primarySatellite, new Date(tcaMs - 0.5 * tOrbit * 1000));
  const coastSeconds = (tcaMs - new Date(burnState.timeIso).getTime()) / 1000;

  const deltaVMps = 0.2;
  const unburned = propagateRk4J2(applyImpulsiveDeltaV(burnState, 'prograde', 0), coastSeconds, 10);
  const burned = propagateRk4J2(applyImpulsiveDeltaV(burnState, 'prograde', deltaVMps), coastSeconds, 10);
  assert.equal(unburned.timeIso, event.tcaIso);
  assert.equal(burned.timeIso, event.tcaIso);

  const shiftKm = norm(sub(burned.positionKm, unburned.positionKm));
  const secondaryKm = event.secondaryStateAtTca.positionKm;
  const missUnburnedKm = norm(sub(unburned.positionKm, secondaryKm));
  const missBurnedKm = norm(sub(burned.positionKm, secondaryKm));
  const rk4VsSgp4Km = norm(sub(unburned.positionKm, event.primaryStateAtTca.positionKm));
  // Burn-induced displacement applied to the SGP4 primary at TCA (isolates the maneuver from RK4-vs-SGP4 model offset).
  const missSgp4PlusShiftKm = norm(
    sub(add(event.primaryStateAtTca.positionKm, sub(burned.positionKm, unburned.positionKm)), secondaryKm),
  );
  const linearEstimateKm = 3 * (deltaVMps / 1000) * coastSeconds;

  assert.ok(shiftKm > 1.0, `position shift at TCA must be > 1.0 km, got ${shiftKm}`);
  assert.ok(Number.isFinite(missUnburnedKm) && Number.isFinite(missBurnedKm));
  summary.burn = {
    tcaIso: event.tcaIso,
    burnIso: burnState.timeIso,
    tOrbit,
    coastSeconds,
    sgp4MissKm: event.missDistanceKm,
    missUnburnedKm,
    missBurnedKm,
    missSgp4PlusShiftKm,
    shiftKm,
    linearEstimateKm,
    rk4VsSgp4Km,
  };
  console.log(`PASS Preset 1 burn (0.20 m/s prograde at TCA - 0.5 T: shift at TCA = ${shiftKm.toFixed(4)} km > 1.0 km)`);
}

// 4. Direction orthogonality on a circular orbit
{
  const dv = (dir) => sub(applyImpulsiveDeltaV(leoState, dir, 1.0).velocityKmS, leoState.velocityKmS);
  const pro = dv('prograde');
  const retro = dv('retrograde');
  const out = dv('radial_out');
  const inn = dv('radial_in');
  for (const d of [pro, retro, out, inn]) assert.ok(Math.abs(norm(d) - 0.001) < 1e-12, '1 m/s must equal 0.001 km/s');
  assert.ok(norm(add(pro, retro)) < 1e-12, 'prograde = -retrograde');
  assert.ok(norm(add(out, inn)) < 1e-12, 'radial_out = -radial_in');
  const vHat = leoState.velocityKmS.map((c) => c / vCirc);
  assert.ok(Math.abs(dot(pro, vHat) - 0.001) < 1e-12, 'prograde parallel to velocity');
  assert.ok(Math.abs(dot(out, vHat)) < 1e-12 && Math.abs(dot(inn, vHat)) < 1e-12, 'radial perpendicular to velocity');
  console.log('PASS Direction orthogonality (prograde/retrograde opposite, radial perpendicular to circular velocity)');
}

const { energy, reversibility, burn } = summary;
console.log('\n=== Stage 3 RK4 J2 Physics Summary ===');
console.log(
  `Energy: duration=${energy.duration.toFixed(1)} s | E0=${energy.e0.toFixed(9)} km^2/s^2 | E1=${energy.e1.toFixed(9)} km^2/s^2 | relDrift=${energy.relDrift.toExponential(3)}`,
);
console.log(
  `Reversibility (+/-1800 s): posErr=${reversibility.posErr.toExponential(3)} km | velErr=${reversibility.velErr.toExponential(3)} km/s`,
);
console.log(
  `Preset 1 burn: tca=${burn.tcaIso} | burn=${burn.burnIso} | T_orbit=${burn.tOrbit.toFixed(1)} s | coast=${burn.coastSeconds.toFixed(3)} s | dV=0.20 m/s prograde`,
);
console.log(
  `  shiftAtTca=${burn.shiftKm.toFixed(4)} km (linear 3*dV*dt estimate ${burn.linearEstimateKm.toFixed(4)} km) | rk4VsSgp4AtTca=${burn.rk4VsSgp4Km.toFixed(4)} km`,
);
console.log(
  `  missDistance: SGP4=${burn.sgp4MissKm.toFixed(4)} km | SGP4+burnShift=${burn.missSgp4PlusShiftKm.toFixed(4)} km | RK4 unburned=${burn.missUnburnedKm.toFixed(4)} km | RK4 burned=${burn.missBurnedKm.toFixed(4)} km`,
);
console.log('\nAll Stage 3 checks passed.');
