// Deterministic RK4 propagator with two-body gravity + Earth J2 zonal perturbation,
// plus an impulsive delta-V model. No LLM, no randomness, no extra dependencies.
//
// Units & frame (never mixed silently):
//   - Position: ECI in km, [x, y, z] (same inertial frame as the input state; SGP4 gives TEME)
//   - Velocity: ECI in km/s, [vx, vy, vz]
//   - Acceleration: km/s^2
//   - Time: seconds for durations/steps; StateVectorEci.timeIso is UTC ISO-8601 (ms precision)
//   - Impulsive burns: deltaVMps in m/s, converted to km/s via deltaVMps / 1000
// Model limits: no drag, no SRP, no third-body, no higher harmonics. J2 is axisymmetric, so
// in an inertial frame total specific energy (kinetic + two-body + J2 potential) is conserved.
import type { StateVectorEci } from '@/types/ephemra';
import { J2, MU_EARTH_KM3_S2, R_EARTH_KM } from './sgp4Propagator';

type Vec3 = [number, number, number];
export type ImpulseDirection = 'prograde' | 'retrograde' | 'radial_out' | 'radial_in';

const DEFAULT_STEP_SECONDS = 10;

function norm(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function assertPositiveFinite(value: number, name: string): void {
  if (!(value > 0) || !Number.isFinite(value)) throw new Error(`${name} must be a positive finite number.`);
}

function parseTimeMs(timeIso: string): number {
  const ms = new Date(timeIso).getTime();
  if (Number.isNaN(ms)) throw new Error(`Invalid state timeIso: ${timeIso}.`);
  return ms;
}

/**
 * Two-body + J2 acceleration in ECI, km/s^2, for an ECI position in km.
 * Throws for a non-finite position or a radius at/below Earth's equatorial surface (model invalid there).
 */
export function accelerationTwoBodyJ2KmS2(positionKm: Vec3): Vec3 {
  const [x, y, z] = positionKm;
  const r = norm(positionKm);
  if (!Number.isFinite(r) || r <= 0 || r < R_EARTH_KM) {
    throw new Error(`Invalid radius r = ${r} km (must be finite and >= R_EARTH_KM = ${R_EARTH_KM} km).`);
  }
  const r3 = r * r * r;
  const central = -MU_EARTH_KM3_S2 / r3;
  const factor = (-1.5 * J2 * MU_EARTH_KM3_S2 * R_EARTH_KM ** 2) / r ** 5;
  const z2OverR2 = (z * z) / (r * r);
  return [
    central * x + factor * x * (1 - 5 * z2OverR2),
    central * y + factor * y * (1 - 5 * z2OverR2),
    central * z + factor * z * (3 - 5 * z2OverR2),
  ];
}

/**
 * Applies an instantaneous delta-V (m/s) along the velocity (prograde/retrograde) or radial
 * (radial_out/radial_in) unit vector. Position and time are unchanged.
 */
export function applyImpulsiveDeltaV(
  state: StateVectorEci,
  direction: ImpulseDirection,
  deltaVMps: number,
): StateVectorEci {
  if (!(deltaVMps >= 0) || !Number.isFinite(deltaVMps)) {
    throw new Error('deltaVMps must be a non-negative finite number (m/s); direction carries the sign.');
  }
  const along = direction === 'prograde' || direction === 'retrograde';
  const basis = along ? state.velocityKmS : state.positionKm;
  const basisNorm = norm(basis);
  if (!(basisNorm > 0) || !Number.isFinite(basisNorm)) {
    throw new Error(`Cannot build ${along ? 'velocity' : 'radial'} unit vector from |v| = ${basisNorm}.`);
  }
  const sign = direction === 'prograde' || direction === 'radial_out' ? 1 : -1;
  const deltaVKmS = deltaVMps / 1000;
  const scale = (sign * deltaVKmS) / basisNorm;
  const [vx, vy, vz] = state.velocityKmS;
  return {
    timeIso: state.timeIso,
    positionKm: [...state.positionKm],
    velocityKmS: [vx + scale * basis[0], vy + scale * basis[1], vz + scale * basis[2]],
  };
}

/** One classical RK4 step of size h seconds (h may be negative) on the 6-element state [r km, v km/s]. */
function rk4Step(r: Vec3, v: Vec3, h: number): [Vec3, Vec3] {
  const add = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];

  const k1r = v;
  const k1v = accelerationTwoBodyJ2KmS2(r);
  const k2r = add(v, k1v, h / 2);
  const k2v = accelerationTwoBodyJ2KmS2(add(r, k1r, h / 2));
  const k3r = add(v, k2v, h / 2);
  const k3v = accelerationTwoBodyJ2KmS2(add(r, k2r, h / 2));
  const k4r = add(v, k3v, h);
  const k4v = accelerationTwoBodyJ2KmS2(add(r, k3r, h));

  const comb = (a: Vec3, k1: Vec3, k2: Vec3, k3: Vec3, k4: Vec3): Vec3 => [
    a[0] + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
    a[1] + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
    a[2] + (h / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]),
  ];
  return [comb(r, k1r, k2r, k3r, k4r), comb(v, k1v, k2v, k3v, k4v)];
}

/**
 * Propagates an ECI state by `durationSeconds` (positive = forward, negative = backward) with
 * fixed-step RK4 (`stepSeconds` > 0, default 10 s) and an exact final fractional step.
 * Output timeIso = input time + durationSeconds * 1000 ms.
 */
export function propagateRk4J2(
  initialState: StateVectorEci,
  durationSeconds: number,
  stepSeconds: number = DEFAULT_STEP_SECONDS,
): StateVectorEci {
  if (!Number.isFinite(durationSeconds)) throw new Error('durationSeconds must be finite.');
  assertPositiveFinite(stepSeconds, 'stepSeconds');
  const t0Ms = parseTimeMs(initialState.timeIso);

  const direction = Math.sign(durationSeconds);
  const total = Math.abs(durationSeconds);
  const fullSteps = Math.floor(total / stepSeconds);
  const remainder = total - fullSteps * stepSeconds;

  let r: Vec3 = [...initialState.positionKm];
  let v: Vec3 = [...initialState.velocityKmS];
  for (let k = 0; k < fullSteps; k++) [r, v] = rk4Step(r, v, direction * stepSeconds);
  if (remainder > 0) [r, v] = rk4Step(r, v, direction * remainder);

  return { timeIso: new Date(t0Ms + durationSeconds * 1000).toISOString(), positionKm: r, velocityKmS: v };
}

/**
 * Samples the RK4 J2 trajectory from the initial state over `durationSeconds` (>= 0, inclusive start)
 * every `sampleStepSeconds` (default 60 s), integrating with `integratorStepSeconds` (default 10 s).
 * Each sample continues from the previous one, so total cost is one pass over the duration.
 * Same sample count semantics as sampleOrbitEci: floor(durationSeconds / sampleStepSeconds) + 1.
 */
export function sampleRk4J2Trajectory(
  initialState: StateVectorEci,
  durationSeconds: number,
  sampleStepSeconds: number = 60,
  integratorStepSeconds: number = DEFAULT_STEP_SECONDS,
): StateVectorEci[] {
  if (!(durationSeconds >= 0) || !Number.isFinite(durationSeconds)) {
    throw new Error('durationSeconds must be a non-negative finite number.');
  }
  assertPositiveFinite(sampleStepSeconds, 'sampleStepSeconds');
  assertPositiveFinite(integratorStepSeconds, 'integratorStepSeconds');
  const count = Math.floor(durationSeconds / sampleStepSeconds);
  const samples: StateVectorEci[] = [initialState];
  for (let k = 1; k <= count; k++) {
    samples.push(propagateRk4J2(samples[k - 1], sampleStepSeconds, integratorStepSeconds));
  }
  return samples;
}

/**
 * Total specific mechanical energy in km^2/s^2 for the two-body + J2 field:
 * E = 0.5 v^2 - mu / r + U_J2, with U_J2 = (mu / r) * 0.5 * J2 * (R_E / r)^2 * (3 (z/r)^2 - 1).
 * Conserved by the exact dynamics; used to measure RK4 integration error.
 */
export function computeTotalSpecificEnergyJ2Km2S2(state: StateVectorEci): number {
  const r = norm(state.positionKm);
  if (!(r > 0) || !Number.isFinite(r)) throw new Error(`Invalid radius r = ${r} km.`);
  const v = norm(state.velocityKmS);
  const z = state.positionKm[2];
  const muOverR = MU_EARTH_KM3_S2 / r;
  const uJ2 = muOverR * 0.5 * J2 * (R_EARTH_KM / r) ** 2 * (3 * (z / r) ** 2 - 1);
  return 0.5 * v * v - muOverR + uJ2;
}
