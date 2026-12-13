// Deterministic ECI trajectory sampler & Three.js coordinate mapper.
// Samples SGP4 (nominal primary, threat debris, catalog secondaries) and
// RK4+J2 (post-burn maneuver arc) around primary TCA for 3D rendering.

import type {
  ConjunctionEvent,
  ManeuverCandidate,
  StateVectorEci,
  TleObject,
} from '@/types/ephemra';
import { applyImpulsiveDeltaV, sampleRk4J2Trajectory } from './rk4J2Propagator';
import { initSatrec, propagateEci } from './sgp4Propagator';

export const KM_PER_THREE_UNIT = 1000;
export const SCRUBBER_MIN_OFFSET_S = -5400; // T-90m
export const SCRUBBER_MAX_OFFSET_S = 1800;  // T+30m

const ORBIT_SAMPLE_STEP_S = 15;
const SECONDARY_SAMPLE_STEP_S = 30;
const RK4_INTEGRATOR_STEP_S = 10;

export interface TimedTrajectory {
  states: StateVectorEci[];
  timesMs: number[];
}

export interface SampledManeuverArc {
  candidate: ManeuverCandidate;
  burnTimeMs: number;
  burnOffsetSeconds: number;
  burnState: StateVectorEci;
  postBurn: TimedTrajectory;
  nominalMatched: TimedTrajectory;
}

export interface SampledOrbitScene {
  tcaIso: string;
  tcaMs: number;
  primaryThreatName: string;
  primaryNominal: TimedTrajectory;
  primaryThreat: TimedTrajectory;
  otherSecondaries: Array<{
    noradId: string;
    name: string;
    trajectory: TimedTrajectory;
  }>;
  maneuver: SampledManeuverArc | null;
}

/**
 * Right-handed ECI (km) -> Three.js world units (1 unit = 1000 km).
 * ECI +Z (North Pole) maps to Three.js +Y (up).
 */
export function eciKmToThreeCoords(
  positionKm: readonly [number, number, number],
): [number, number, number] {
  return [
    positionKm[0] / KM_PER_THREE_UNIT,
    positionKm[2] / KM_PER_THREE_UNIT,
    -positionKm[1] / KM_PER_THREE_UNIT,
  ];
}

function toTimedTrajectory(states: StateVectorEci[]): TimedTrajectory {
  return {
    states,
    timesMs: states.map((s) => Date.parse(s.timeIso)),
  };
}

function sampleSgp4Range(
  tle: TleObject,
  startMs: number,
  endMs: number,
  stepSeconds: number,
): TimedTrajectory {
  const satrec = initSatrec(tle);
  const states: StateVectorEci[] = [];
  const durationS = Math.max(0, (endMs - startMs) / 1000);
  const count = Math.floor(durationS / stepSeconds);

  for (let k = 0; k <= count; k++) {
    states.push(propagateEci(satrec, new Date(startMs + k * stepSeconds * 1000)));
  }
  const lastMs = startMs + count * stepSeconds * 1000;
  if (endMs - lastMs > 100) {
    states.push(propagateEci(satrec, new Date(endMs)));
  }

  return toTimedTrajectory(states);
}

/**
 * Samples nominal SGP4 trajectories and optional RK4+J2 post-burn maneuver arc around TCA.
 */
export function buildSampledOrbitScene(
  primary: TleObject,
  catalog: TleObject[],
  primaryEvent: ConjunctionEvent,
  activeManeuver: ManeuverCandidate | null,
): SampledOrbitScene {
  const tcaMs = Date.parse(primaryEvent.tcaIso);
  const scrubStartMs = tcaMs + SCRUBBER_MIN_OFFSET_S * 1000;
  const scrubEndMs = tcaMs + SCRUBBER_MAX_OFFSET_S * 1000;

  let burnTimeMs: number | null = null;
  if (activeManeuver) {
    const parsedBurn = Date.parse(activeManeuver.burnTimeIso);
    if (Number.isFinite(parsedBurn)) {
      burnTimeMs = parsedBurn;
    }
  }

  const primaryStartMs = burnTimeMs !== null ? Math.min(scrubStartMs, burnTimeMs) : scrubStartMs;
  const primaryNominal = sampleSgp4Range(primary, primaryStartMs, scrubEndMs, ORBIT_SAMPLE_STEP_S);

  const threatObj =
    catalog.find(
      (obj) => obj !== primary && primaryEvent.id.startsWith(`conj-${obj.noradId}-`),
    ) ??
    catalog.find((obj) => obj !== primary && obj.name === primaryEvent.secondaryName) ??
    null;

  const primaryThreat = threatObj
    ? sampleSgp4Range(threatObj, scrubStartMs, scrubEndMs, ORBIT_SAMPLE_STEP_S)
    : toTimedTrajectory([primaryEvent.secondaryStateAtTca]);

  const otherSecondaries: SampledOrbitScene['otherSecondaries'] = [];
  for (const sec of catalog) {
    if (sec === primary || sec === threatObj) continue;
    try {
      otherSecondaries.push({
        noradId: sec.noradId,
        name: sec.name,
        trajectory: sampleSgp4Range(sec, scrubStartMs, scrubEndMs, SECONDARY_SAMPLE_STEP_S),
      });
    } catch {
      // Skip decaying or invalid catalog TLEs without breaking 3D scene rendering.
    }
  }

  let maneuver: SampledManeuverArc | null = null;
  if (activeManeuver && burnTimeMs !== null) {
    try {
      const primarySatrec = initSatrec(primary);
      const burnDate = new Date(burnTimeMs);
      const burnState = propagateEci(primarySatrec, burnDate);
      const postBurnState = applyImpulsiveDeltaV(
        burnState,
        activeManeuver.direction,
        activeManeuver.deltaVMps,
      );

      const postBurnDurationS = Math.max(0, (scrubEndMs - burnTimeMs) / 1000);
      const rk4States = sampleRk4J2Trajectory(
        postBurnState,
        postBurnDurationS,
        ORBIT_SAMPLE_STEP_S,
        RK4_INTEGRATOR_STEP_S,
      );
      const lastRk4Ms = Date.parse(rk4States[rk4States.length - 1].timeIso);
      if (scrubEndMs - lastRk4Ms > 100) {
        const tailDurationS = (scrubEndMs - lastRk4Ms) / 1000;
        const tail = sampleRk4J2Trajectory(
          rk4States[rk4States.length - 1],
          tailDurationS,
          tailDurationS,
          RK4_INTEGRATOR_STEP_S,
        );
        if (tail.length > 1) {
          rk4States.push(tail[tail.length - 1]);
        }
      }

      const postBurn = toTimedTrajectory(rk4States);
      const nominalMatchedStates = postBurn.timesMs.map((tMs) =>
        propagateEci(primarySatrec, new Date(tMs)),
      );

      maneuver = {
        candidate: activeManeuver,
        burnTimeMs,
        burnOffsetSeconds: (burnTimeMs - tcaMs) / 1000,
        burnState,
        postBurn,
        nominalMatched: toTimedTrajectory(nominalMatchedStates),
      };
    } catch {
      maneuver = null;
    }
  }

  return {
    tcaIso: primaryEvent.tcaIso,
    tcaMs,
    primaryThreatName: primaryEvent.secondaryName,
    primaryNominal,
    primaryThreat,
    otherSecondaries,
    maneuver,
  };
}

/**
 * Cubic Hermite interpolation of ECI position (km) at `targetMs` using stored position & velocity.
 */
export function interpolateEciPositionKm(
  trajectory: TimedTrajectory,
  targetMs: number,
): [number, number, number] {
  const { states, timesMs } = trajectory;
  const n = states.length;
  if (n === 0) return [0, 0, 0];
  if (n === 1 || targetMs <= timesMs[0]) return states[0].positionKm;
  if (targetMs >= timesMs[n - 1]) return states[n - 1].positionKm;

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (timesMs[mid] <= targetMs) lo = mid;
    else hi = mid;
  }

  const t0 = timesMs[lo];
  const t1 = timesMs[hi];
  const dtS = (t1 - t0) / 1000;
  if (dtS <= 0) return states[lo].positionKm;

  const s = (targetMs - t0) / (t1 - t0);
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = (s3 - 2 * s2 + s) * dtS;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = (s3 - s2) * dtS;

  const p0 = states[lo].positionKm;
  const v0 = states[lo].velocityKmS;
  const p1 = states[hi].positionKm;
  const v1 = states[hi].velocityKmS;

  return [
    h00 * p0[0] + h10 * v0[0] + h01 * p1[0] + h11 * v1[0],
    h00 * p0[1] + h10 * v0[1] + h01 * p1[1] + h11 * v1[1],
    h00 * p0[2] + h10 * v0[2] + h01 * p1[2] + h11 * v1[2],
  ];
}
