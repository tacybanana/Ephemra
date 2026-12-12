// Stage 1 deterministic verification: TLE parser + SGP4 ECI propagator.
// Run: npm run verify:stage1  (Node 22.18+ strips TypeScript types natively; no test framework.)
import assert from 'node:assert/strict';
import { parseTleBlock, parseCdmJson, detectUncertaintyMode, isTleChecksumValid } from '../src/lib/astro/tleParser.ts';
import {
  initSatrec,
  propagateEci,
  estimateOrbitalPeriodSeconds,
  sampleOrbitEci,
} from '../src/lib/astro/sgp4Propagator.ts';

// ISS (ZARYA) element set, epoch 2019-06-05 (sample from satellite.js docs).
const ISS_L1 = '1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992';
const ISS_L2 = '2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442';
const EPOCH_UTC = '2019-06-05T12:13:00.000Z';

const norm = (v) => Math.hypot(v[0], v[1], v[2]);
let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

check('1. valid LEO TLE parses (3-line and 2-line), checksum valid, mode tle_assumed_ellipsoid', () => {
  const [iss] = parseTleBlock(`ISS (ZARYA)\n${ISS_L1}\n${ISS_L2}\n`);
  assert.equal(iss.noradId, '25544');
  assert.equal(iss.name, 'ISS (ZARYA)');
  assert.equal(iss.role, 'primary');
  assert.ok(isTleChecksumValid(iss.line1) && isTleChecksumValid(iss.line2));
  assert.equal(detectUncertaintyMode(), 'tle_assumed_ellipsoid');
  assert.equal(detectUncertaintyMode({}), 'tle_assumed_ellipsoid');

  const catalog = parseTleBlock(`${ISS_L1}\n${ISS_L2}\n0 ISS COPY\n${ISS_L1}\n${ISS_L2}`, 'primary');
  assert.equal(catalog.length, 2);
  assert.deepEqual(catalog.map((o) => o.role), ['primary', 'secondary_debris']);
  assert.equal(catalog[1].name, 'ISS COPY');
});

check('2. corrupted TLE input is rejected', () => {
  const badChecksum = ISS_L1.slice(0, 68) + '3';
  assert.throws(() => parseTleBlock(`${badChecksum}\n${ISS_L2}`), /checksum mismatch/);
  assert.throws(() => parseTleBlock(`${ISS_L1.slice(0, 60)}\n${ISS_L2}`), /must be 69 characters/);
  assert.throws(() => parseTleBlock(ISS_L1), /incomplete/);
  const otherId = '2 25545' + ISS_L2.slice(7, 68);
  const fixedChecksum = otherId + String((Number(ISS_L2[68]) + 1) % 10);
  assert.throws(() => parseTleBlock(`${ISS_L1}\n${fixedChecksum}`), /catalog number mismatch/);
});

check('3. CDM with covariance => cdm_covariance; without => tle_assumed_ellipsoid', () => {
  const objects = { primary: { name: 'ISS', line1: ISS_L1, line2: ISS_L2 }, secondary: { line1: ISS_L1, line2: ISS_L2 } };
  const withCov = parseCdmJson(
    JSON.stringify({ ...objects, covarianceMatrix3x3: [[0.04, 0.001, 0], [0.001, 0.25, 0], [0, 0, 0.01]] }),
  );
  assert.equal(withCov.uncertaintyMode, 'cdm_covariance');
  assert.equal(withCov.secondary.role, 'secondary_debris');

  const noCov = parseCdmJson(JSON.stringify({ ...objects, assumedEllipsoidKm: [0.2, 1.0, 0.2] }));
  assert.equal(noCov.uncertaintyMode, 'tle_assumed_ellipsoid');

  assert.throws(
    () => parseCdmJson(JSON.stringify({ ...objects, covarianceMatrix3x3: [[1, 2, 0], [0, 1, 0], [0, 0, 1]] })),
    /symmetric/,
  );
  // Symmetric indefinite and singular matrices must also be rejected by Sylvester PD check.
  assert.throws(
    () => parseCdmJson(JSON.stringify({ ...objects, covarianceMatrix3x3: [[1, 2, 0], [2, 1, 0], [0, 0, 1]] })),
    /symmetric positive-definite 3x3/,
  );
  assert.throws(
    () => parseCdmJson(JSON.stringify({ ...objects, covarianceMatrix3x3: [[1, 1, 0], [1, 1, 0], [0, 0, 1]] })),
    /symmetric positive-definite 3x3/,
  );
  assert.throws(() => parseCdmJson('{not json'), /invalid JSON/);
});

let sample;
check('4. propagateEci gives physical LEO radius, speed and period', () => {
  const [iss] = parseTleBlock(`${ISS_L1}\n${ISS_L2}`);
  const s = propagateEci(iss, EPOCH_UTC);
  const radiusKm = norm(s.positionKm);
  const speedKmS = norm(s.velocityKmS);
  const periodS = estimateOrbitalPeriodSeconds(iss);
  sample = { radiusKm, speedKmS, periodS, s };
  assert.equal(s.timeIso, EPOCH_UTC);
  assert.ok(radiusKm > 6500 && radiusKm < 7400, `radius ${radiusKm} km`);
  assert.ok(speedKmS > 7.1 && speedKmS < 8.0, `speed ${speedKmS} km/s`);
  assert.ok(periodS > 5200 && periodS < 6200, `period ${periodS} s`);
  // Same result from a pre-built satrec and on repeat call (determinism).
  assert.deepEqual(propagateEci(initSatrec(iss), EPOCH_UTC), s);
  assert.throws(() => propagateEci(iss, 'not-a-date'), /Invalid UTC date/);
});

check('5. sampleOrbitEci: monotonic timestamps, valid state vectors', () => {
  const [iss] = parseTleBlock(`${ISS_L1}\n${ISS_L2}`);
  const period = estimateOrbitalPeriodSeconds(iss);
  const states = sampleOrbitEci(iss, EPOCH_UTC, period, 60);
  assert.equal(states.length, Math.floor(period / 60) + 1);
  for (let i = 0; i < states.length; i++) {
    const st = states[i];
    assert.ok([...st.positionKm, ...st.velocityKmS].every(Number.isFinite));
    const r = norm(st.positionKm);
    assert.ok(r > 6500 && r < 7400, `sample ${i} radius ${r}`);
    if (i > 0) assert.equal(Date.parse(st.timeIso) - Date.parse(states[i - 1].timeIso), 60_000);
  }
  assert.throws(() => sampleOrbitEci(iss, EPOCH_UTC, 600, 0), /stepSeconds/);
});

console.log(`\nSample ISS state @ ${sample.s.timeIso}`);
console.log(`  positionKm  = [${sample.s.positionKm.map((n) => n.toFixed(3)).join(', ')}]`);
console.log(`  velocityKmS = [${sample.s.velocityKmS.map((n) => n.toFixed(5)).join(', ')}]`);
console.log(`  |r| = ${sample.radiusKm.toFixed(3)} km, |v| = ${sample.speedKmS.toFixed(5)} km/s, T = ${sample.periodS.toFixed(1)} s`);
console.log(`\nAll ${passed}/5 checks passed.`);
