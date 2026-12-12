// Deterministic SGP4 propagation via satellite.js. No LLM, no randomness.
//
// Units & frame (never mixed silently):
//   - Position: ECI (TEME, as output by SGP4) in km, [x, y, z]
//   - Velocity: ECI (TEME) in km/s, [vx, vy, vz]
//   - satrec.no: mean motion in rad/min (SGP4 internal units)
// Reference constants for downstream modules (RK4/J2, maneuver math). SGP4 itself
// uses its own WGS-72 constants inside satellite.js.
import { propagate, twoline2satrec, type SatRec } from 'satellite.js';
import type { StateVectorEci, TleObject } from '@/types/ephemra';

/** Earth gravitational parameter, km^3/s^2 (WGS-84 / EGM). */
export const MU_EARTH_KM3_S2 = 398600.4418;
/** Earth equatorial radius, km (WGS-84). */
export const R_EARTH_KM = 6378.137;
/** Earth J2 zonal harmonic, dimensionless. */
export const J2 = 1.08262668e-3;

export type TleOrSatrec = TleObject | SatRec;

/** Builds a SatRec from a TLE; throws if SGP4 initialisation reports an error. */
export function initSatrec(tle: TleObject): SatRec {
  const satrec = twoline2satrec(tle.line1, tle.line2);
  if (satrec.error !== 0) {
    throw new Error(`SGP4 init failed for ${tle.name} (NORAD ${tle.noradId}): satrec.error = ${satrec.error}.`);
  }
  return satrec;
}

function toSatrec(input: TleOrSatrec): SatRec {
  return 'line1' in input ? initSatrec(input) : input;
}

function toDate(dateUtc: Date | string): Date {
  const d = dateUtc instanceof Date ? dateUtc : new Date(dateUtc);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid UTC date: ${String(dateUtc)}.`);
  return d;
}

function finiteVec(v: { x: unknown; y: unknown; z: unknown } | null | undefined): [number, number, number] | null {
  if (!v) return null;
  const out = [v.x, v.y, v.z];
  return out.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (out as [number, number, number]) : null;
}

/** Propagates to `dateUtc` and returns the ECI state (km, km/s). Throws on SGP4 failure or non-finite output. */
export function propagateEci(tleOrSatrec: TleOrSatrec, dateUtc: Date | string): StateVectorEci {
  const satrec = toSatrec(tleOrSatrec);
  const date = toDate(dateUtc);
  const pv = propagate(satrec, date);
  const positionKm = finiteVec(pv?.position);
  const velocityKmS = finiteVec(pv?.velocity);
  if (!positionKm || !velocityKmS) {
    throw new Error(
      `SGP4 propagation failed for NORAD ${satrec.satnum} at ${date.toISOString()} (satrec.error = ${satrec.error}).`,
    );
  }
  return { timeIso: date.toISOString(), positionKm, velocityKmS };
}

/** Orbital period in seconds from mean motion: T = 2*pi / n[rad/min] * 60. */
export function estimateOrbitalPeriodSeconds(tleOrSatrec: TleOrSatrec): number {
  const { no } = toSatrec(tleOrSatrec);
  if (!(no > 0)) throw new Error(`Invalid mean motion satrec.no = ${no} rad/min.`);
  return ((2 * Math.PI) / no) * 60;
}

/** Samples ECI states from `startUtc` over `durationSeconds` (inclusive end) every `stepSeconds`. */
export function sampleOrbitEci(
  tle: TleObject,
  startUtc: Date | string,
  durationSeconds: number,
  stepSeconds: number,
): StateVectorEci[] {
  if (!(stepSeconds > 0) || !Number.isFinite(stepSeconds)) throw new Error('stepSeconds must be a positive number.');
  if (!(durationSeconds >= 0) || !Number.isFinite(durationSeconds)) {
    throw new Error('durationSeconds must be a non-negative number.');
  }
  const satrec = initSatrec(tle);
  const t0 = toDate(startUtc).getTime();
  const steps = Math.floor(durationSeconds / stepSeconds);
  const samples: StateVectorEci[] = [];
  for (let k = 0; k <= steps; k++) {
    samples.push(propagateEci(satrec, new Date(t0 + k * stepSeconds * 1000)));
  }
  return samples;
}
