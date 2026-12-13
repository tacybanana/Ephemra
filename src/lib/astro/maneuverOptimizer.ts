// Deterministic delta-V maneuver optimizer & secondary conjunction verifier.
// No LLM calls, no randomness.
//
// Units & frame (explicit):
//   - Positions: ECI (TEME) in km
//   - Velocities: ECI (TEME) in km/s
//   - Delta-V: m/s (converted to km/s via / 1000 inside applyImpulsiveDeltaV)
//   - Miss distance & threshold: km
//   - Fuel cost: grams via Tsiolkovsky rocket equation (g0 = 9.80665 m/s^2)

import type {
  ConjunctionAnalysisReport,
  ConjunctionEvent,
  ManeuverCandidate,
  StateVectorEci,
  TleObject,
} from '@/types/ephemra';
import type { SatRec } from 'satellite.js';
import { findConjunctions, type ConjunctionScreenOptions } from './conjunctionFinder';
import { applyImpulsiveDeltaV, propagateRk4J2, sampleRk4J2Trajectory, type ImpulseDirection } from './rk4J2Propagator';
import { estimateOrbitalPeriodSeconds, initSatrec, propagateEci } from './sgp4Propagator';

export const DEFAULT_LEAD_ORBITS = [0.5, 1.0, 1.5] as const;
export const DEFAULT_DIRECTIONS: readonly ImpulseDirection[] = [
  'prograde',
  'retrograde',
  'radial_out',
  'radial_in',
] as const;
export const DEFAULT_DELTA_V_MPS = [0.1, 0.25, 0.5, 1.0, 2.0] as const;
export const DEFAULT_SATELLITE_MASS_KG = 12;
export const DEFAULT_ISP_SECONDS = 220;
export const G0_MPS2 = 9.80665;

const GOLDEN_RATIO_CONJUGATE = (Math.sqrt(5) - 1) / 2;
const PRIMARY_REFINE_HALF_WINDOW_S = 180;
const PRIMARY_COARSE_STEP_S = 5;
const SECONDARY_COARSE_STEP_S = 60;
const FINE_TOLERANCE_S = 0.05;
const RK4_INTEGRATOR_STEP_S = 10;
const SECONDARY_COARSE_RK4_STEP_S = 30;
const KINEMATIC_PADDING_FACTOR = 1.1;

export interface ManeuverOptimizeOptions {
  windowStartIso?: string;
  windowHours?: number;
  screeningThresholdKm?: number;
  satelliteMassKg?: number;
  ispSeconds?: number;
  leadOrbits?: readonly number[];
  deltaVMpsGrid?: readonly number[];
}

export interface ManeuverOptimizeResult {
  recommendedManeuver: ManeuverCandidate | null;
  allCandidates: ManeuverCandidate[];
  computeTimeMs: number;
}

export interface AnalyzeScenarioOptions extends ConjunctionScreenOptions, ManeuverOptimizeOptions {}

interface SecondaryGridEntry {
  secondary: TleObject;
  satrec: SatRec;
  states: StateVectorEci[];
}

function normDiff3(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
}

/**
 * Propellant mass in grams via the Tsiolkovsky rocket equation:
 *   m_prop = m_sat * (1 - exp(-dV / (Isp * g0)))
 * Units: deltaVMps in m/s, satelliteMassKg in kg, ispSeconds in s.
 */
export function computeFuelCostGrams(
  deltaVMps: number,
  satelliteMassKg: number = DEFAULT_SATELLITE_MASS_KG,
  ispSeconds: number = DEFAULT_ISP_SECONDS,
): number {
  if (!Number.isFinite(deltaVMps) || deltaVMps < 0) {
    throw new Error(`deltaVMps must be non-negative and finite, got ${deltaVMps}.`);
  }
  assertPositiveFinite(satelliteMassKg, 'satelliteMassKg');
  assertPositiveFinite(ispSeconds, 'ispSeconds');
  const massFraction = 1 - Math.exp(-deltaVMps / (ispSeconds * G0_MPS2));
  return satelliteMassKg * massFraction * 1000;
}

function findPrimaryThreatObject(
  primarySatellite: TleObject,
  catalog: TleObject[],
  primaryEvent: ConjunctionEvent,
): TleObject {
  const byId = catalog.find(
    (obj) => obj !== primarySatellite && primaryEvent.id.startsWith(`conj-${obj.noradId}-`),
  );
  if (byId) return byId;
  const byName = catalog.find(
    (obj) => obj !== primarySatellite && obj.name === primaryEvent.secondaryName,
  );
  if (byName) return byName;
  throw new Error(
    `Primary threat object "${primaryEvent.secondaryName}" (${primaryEvent.id}) not found in catalog.`,
  );
}

/**
 * Minimizes distance between RK4-J2 primary (starting at `rk4AnchorState` at `anchorMs`)
 * and SGP4 secondary (`secondarySatrec`) over `[anchorMs + aSec*1000, anchorMs + bSec*1000]`.
 */
function goldenSectionMinDistanceKm(
  rk4AnchorState: StateVectorEci,
  anchorMs: number,
  secondarySatrec: SatRec,
  aInitSec: number,
  bInitSec: number,
  integratorStepS: number,
): number {
  const evalDist = (dtSec: number): number => {
    const pState = dtSec === 0 ? rk4AnchorState : propagateRk4J2(rk4AnchorState, dtSec, integratorStepS);
    const sState = propagateEci(secondarySatrec, new Date(anchorMs + dtSec * 1000));
    return normDiff3(pState.positionKm, sState.positionKm);
  };

  let a = aInitSec;
  let b = bInitSec;
  let x1 = b - GOLDEN_RATIO_CONJUGATE * (b - a);
  let x2 = a + GOLDEN_RATIO_CONJUGATE * (b - a);
  let f1 = evalDist(x1);
  let f2 = evalDist(x2);

  while (b - a > FINE_TOLERANCE_S) {
    if (f1 < f2) {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = b - GOLDEN_RATIO_CONJUGATE * (b - a);
      f1 = evalDist(x1);
    } else {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = a + GOLDEN_RATIO_CONJUGATE * (b - a);
      f2 = evalDist(x2);
    }
  }

  return Math.min(
    evalDist(aInitSec),
    evalDist(bInitSec),
    evalDist(0.5 * (a + b)),
    f1,
    f2,
  );
}

function computePrimaryNewMissDistanceKm(
  postBurnState: StateVectorEci,
  burnTimeMs: number,
  tcaMs: number,
  threatSatrec: SatRec,
  threatCoarseStates: readonly StateVectorEci[],
): number {
  const startRefineMs = tcaMs - PRIMARY_REFINE_HALF_WINDOW_S * 1000;
  const coastToWindowS = (startRefineMs - burnTimeMs) / 1000;
  const refineStartState = propagateRk4J2(postBurnState, coastToWindowS, RK4_INTEGRATOR_STEP_S);
  const rk4Samples = sampleRk4J2Trajectory(
    refineStartState,
    2 * PRIMARY_REFINE_HALF_WINDOW_S,
    PRIMARY_COARSE_STEP_S,
    5,
  );

  let minIdx = 0;
  let minDist = Infinity;
  for (let i = 0; i < rk4Samples.length; i++) {
    const d = normDiff3(rk4Samples[i].positionKm, threatCoarseStates[i].positionKm);
    if (d < minDist) {
      minDist = d;
      minIdx = i;
    }
  }

  const aIdx = Math.max(0, minIdx - 1);
  const bIdx = Math.min(rk4Samples.length - 1, minIdx + 1);
  if (bIdx <= aIdx) return minDist;

  const anchorMs = startRefineMs + aIdx * PRIMARY_COARSE_STEP_S * 1000;
  const spanS = (bIdx - aIdx) * PRIMARY_COARSE_STEP_S;
  return goldenSectionMinDistanceKm(rk4Samples[aIdx], anchorMs, threatSatrec, 0, spanS, 5);
}

function checkSecondaryConjunctions(
  postBurnState: StateVectorEci,
  burnTimeMs: number,
  gridTimesMs: readonly number[],
  otherSecondaries: readonly SecondaryGridEntry[],
  screeningThresholdKm: number,
): { status: 'PASS' | 'FAIL_SECONDARY_CONJUNCTION'; conflictObject?: string } {
  if (otherSecondaries.length === 0 || gridTimesMs.length === 0) {
    return { status: 'PASS' };
  }

  const kStart = gridTimesMs.findIndex((tMs) => tMs >= burnTimeMs);
  if (kStart === -1) {
    return { status: 'PASS' };
  }

  const dtAlignS = (gridTimesMs[kStart] - burnTimeMs) / 1000;
  const alignedStart =
    dtAlignS > 0 ? propagateRk4J2(postBurnState, dtAlignS, RK4_INTEGRATOR_STEP_S) : postBurnState;
  const durationS = (gridTimesMs[gridTimesMs.length - 1] - gridTimesMs[kStart]) / 1000;
  const rk4Grid = sampleRk4J2Trajectory(
    alignedStart,
    durationS,
    SECONDARY_COARSE_STEP_S,
    SECONDARY_COARSE_RK4_STEP_S,
  );

  const count = rk4Grid.length;
  for (const entry of otherSecondaries) {
    // Isolate per-secondary SGP4 edge-case failures during fine refinement.
    try {
      const distances: number[] = new Array(count);
      const relVels: number[] = new Array(count);
      for (let idx = 0; idx < count; idx++) {
        const gIdx = kStart + idx;
        const p = rk4Grid[idx];
        const s = entry.states[gIdx];
        distances[idx] = normDiff3(p.positionKm, s.positionKm);
        relVels[idx] = normDiff3(p.velocityKmS, s.velocityKmS);
      }

      for (let idx = 0; idx < count; idx++) {
        const d = distances[idx];
        const isLeftMin = idx === 0 && count > 1 && d < distances[1];
        const isRightMin = idx === count - 1 && count > 1 && d < distances[count - 2];
        const isInteriorMin =
          idx > 0 &&
          idx < count - 1 &&
          ((d <= distances[idx - 1] && d < distances[idx + 1]) ||
            (d < distances[idx - 1] && d <= distances[idx + 1]));

        if (!isLeftMin && !isRightMin && !isInteriorMin) continue;

        const maxGateKm =
          screeningThresholdKm + KINEMATIC_PADDING_FACTOR * relVels[idx] * SECONDARY_COARSE_STEP_S;
        if (d > maxGateKm) continue;

        const aIdx = Math.max(0, idx - 1);
        const bIdx = Math.min(count - 1, idx + 1);
        if (bIdx <= aIdx) {
          if (d <= screeningThresholdKm) {
            return { status: 'FAIL_SECONDARY_CONJUNCTION', conflictObject: entry.secondary.name };
          }
          continue;
        }

        const anchorMs = gridTimesMs[kStart + aIdx];
        const spanS = (bIdx - aIdx) * SECONDARY_COARSE_STEP_S;
        const refinedKm = goldenSectionMinDistanceKm(
          rk4Grid[aIdx],
          anchorMs,
          entry.satrec,
          0,
          spanS,
          RK4_INTEGRATOR_STEP_S,
        );
        if (refinedKm <= screeningThresholdKm) {
          return { status: 'FAIL_SECONDARY_CONJUNCTION', conflictObject: entry.secondary.name };
        }
      }
    } catch {
      // Decaying or out-of-range secondary TLE must not crash verification of valid objects.
    }
  }

  return { status: 'PASS' };
}

/**
 * Deterministic grid search over impulsive delta-V maneuvers with mandatory
 * RK4+J2 propagation and Secondary Conjunction Verification against all other catalog objects.
 */
export function optimizeManeuver(
  primarySatellite: TleObject,
  catalog: TleObject[],
  primaryEvent: ConjunctionEvent,
  options: ManeuverOptimizeOptions = {},
): ManeuverOptimizeResult {
  const tStartPerf = performance.now();

  const tcaMs = Date.parse(primaryEvent.tcaIso);
  if (Number.isNaN(tcaMs)) {
    throw new Error(`Invalid primaryEvent.tcaIso: ${primaryEvent.tcaIso}.`);
  }

  const windowHours = options.windowHours ?? 72;
  assertPositiveFinite(windowHours, 'windowHours');
  const windowStartMs =
    options.windowStartIso !== undefined
      ? Date.parse(options.windowStartIso)
      : tcaMs - primaryEvent.tcaOffsetSeconds * 1000;
  if (Number.isNaN(windowStartMs)) {
    throw new Error(`Invalid windowStartIso: ${String(options.windowStartIso)}.`);
  }
  const windowEndMs = windowStartMs + windowHours * 3600 * 1000;

  const screeningThresholdKm = options.screeningThresholdKm ?? primaryEvent.screeningThresholdKm ?? 5.0;
  const satelliteMassKg = options.satelliteMassKg ?? DEFAULT_SATELLITE_MASS_KG;
  const ispSeconds = options.ispSeconds ?? DEFAULT_ISP_SECONDS;
  assertPositiveFinite(screeningThresholdKm, 'screeningThresholdKm');
  assertPositiveFinite(satelliteMassKg, 'satelliteMassKg');
  assertPositiveFinite(ispSeconds, 'ispSeconds');

  const leadOrbits = options.leadOrbits ?? DEFAULT_LEAD_ORBITS;
  const deltaVMpsGrid = [...(options.deltaVMpsGrid ?? DEFAULT_DELTA_V_MPS)].sort((a, b) => a - b);

  const primarySatrec = initSatrec(primarySatellite);
  const tOrbitS = estimateOrbitalPeriodSeconds(primarySatrec);
  const threatObject = findPrimaryThreatObject(primarySatellite, catalog, primaryEvent);
  const threatSatrec = initSatrec(threatObject);

  // Precompute threat SGP4 states over [tca - 180s, tca + 180s] at 5s steps (73 points).
  const startRefineMs = tcaMs - PRIMARY_REFINE_HALF_WINDOW_S * 1000;
  const threatCoarseStates: StateVectorEci[] = [];
  for (let dt = 0; dt <= 2 * PRIMARY_REFINE_HALF_WINDOW_S; dt += PRIMARY_COARSE_STEP_S) {
    threatCoarseStates.push(propagateEci(threatSatrec, new Date(startRefineMs + dt * 1000)));
  }

  // Filter valid lead times whose burn occurs within [windowStartMs, tcaMs - 180s).
  const validLeads = leadOrbits
    .map((lead) => ({ lead, burnTimeMs: tcaMs - lead * tOrbitS * 1000 }))
    .filter(({ burnTimeMs }) => burnTimeMs >= windowStartMs && burnTimeMs < startRefineMs);

  if (validLeads.length === 0) {
    return {
      recommendedManeuver: null,
      allCandidates: [],
      computeTimeMs: Number((performance.now() - tStartPerf).toFixed(2)),
    };
  }

  // Precompute SGP4 coarse grid for all other catalog secondaries from earliest burn to windowEnd.
  const earliestBurnMs = Math.min(...validLeads.map((v) => v.burnTimeMs));
  const firstTickIndex = Math.max(0, Math.ceil((earliestBurnMs - windowStartMs) / (SECONDARY_COARSE_STEP_S * 1000)));
  const gridTimesMs: number[] = [];
  for (
    let tMs = windowStartMs + firstTickIndex * SECONDARY_COARSE_STEP_S * 1000;
    tMs <= windowEndMs;
    tMs += SECONDARY_COARSE_STEP_S * 1000
  ) {
    gridTimesMs.push(tMs);
  }

  const otherCatalogObjects = catalog.filter(
    (obj) => obj !== primarySatellite && obj !== threatObject,
  );
  const otherSecondaries: SecondaryGridEntry[] = [];
  for (const sec of otherCatalogObjects) {
    try {
      const satrec = initSatrec(sec);
      const states = gridTimesMs.map((tMs) => propagateEci(satrec, new Date(tMs)));
      otherSecondaries.push({ secondary: sec, satrec, states });
    } catch {
      // Isolate decaying/invalid secondary TLEs so valid screening continues.
    }
  }

  const allCandidates: ManeuverCandidate[] = [];

  for (const { lead, burnTimeMs } of validLeads) {
    const burnState = propagateEci(primarySatrec, new Date(burnTimeMs));

    for (const direction of DEFAULT_DIRECTIONS) {
      let foundPassForBranch = false;
      let bestFallbackRaw: {
        postBurnState: StateVectorEci;
        deltaVMps: number;
        newMissDistanceKm: number;
        estimatedFuelCostGrams: number;
      } | null = null;

      for (const deltaVMps of deltaVMpsGrid) {
        try {
          const postBurnState = applyImpulsiveDeltaV(burnState, direction, deltaVMps);
          const newMissDistanceKm = computePrimaryNewMissDistanceKm(
            postBurnState,
            burnTimeMs,
            tcaMs,
            threatSatrec,
            threatCoarseStates,
          );
          const estimatedFuelCostGrams = computeFuelCostGrams(
            deltaVMps,
            satelliteMassKg,
            ispSeconds,
          );

          if (newMissDistanceKm <= screeningThresholdKm) {
            if (!bestFallbackRaw || newMissDistanceKm > bestFallbackRaw.newMissDistanceKm) {
              bestFallbackRaw = { postBurnState, deltaVMps, newMissDistanceKm, estimatedFuelCostGrams };
            }
            continue;
          }

          // Only run expensive full-window secondary screening for candidates clearing primary threshold.
          const secondaryCheck = checkSecondaryConjunctions(
            postBurnState,
            burnTimeMs,
            gridTimesMs,
            otherSecondaries,
            screeningThresholdKm,
          );

          allCandidates.push({
            id: `mnv-${lead}orb-${direction}-${deltaVMps}mps`,
            burnTimeIso: burnState.timeIso,
            leadOrbitsBeforeTca: lead,
            direction,
            deltaVMps,
            newMissDistanceKm,
            secondaryCheckStatus: secondaryCheck.status,
            ...(secondaryCheck.conflictObject
              ? { secondaryConflictObject: secondaryCheck.conflictObject }
              : {}),
            estimatedFuelCostGrams,
          });

          if (secondaryCheck.status === 'PASS') {
            foundPassForBranch = true;
            break;
          }
        } catch {
          // Skip unphysical trajectory if burn causes sub-surface radius.
        }
      }

      if (!foundPassForBranch && bestFallbackRaw) {
        const secondaryCheck = checkSecondaryConjunctions(
          bestFallbackRaw.postBurnState,
          burnTimeMs,
          gridTimesMs,
          otherSecondaries,
          screeningThresholdKm,
        );
        allCandidates.push({
          id: `mnv-${lead}orb-${direction}-${bestFallbackRaw.deltaVMps}mps`,
          burnTimeIso: burnState.timeIso,
          leadOrbitsBeforeTca: lead,
          direction,
          deltaVMps: bestFallbackRaw.deltaVMps,
          newMissDistanceKm: bestFallbackRaw.newMissDistanceKm,
          secondaryCheckStatus: secondaryCheck.status,
          ...(secondaryCheck.conflictObject
            ? { secondaryConflictObject: secondaryCheck.conflictObject }
            : {}),
          estimatedFuelCostGrams: bestFallbackRaw.estimatedFuelCostGrams,
        });
      }
    }
  }

  const passingCandidates = allCandidates.filter(
    (c) => c.newMissDistanceKm > screeningThresholdKm && c.secondaryCheckStatus === 'PASS',
  );
  passingCandidates.sort(
    (a, b) => a.deltaVMps - b.deltaVMps || b.newMissDistanceKm - a.newMissDistanceKm,
  );
  const recommendedManeuver = passingCandidates[0] ?? null;

  allCandidates.sort(
    (a, b) => a.deltaVMps - b.deltaVMps || b.newMissDistanceKm - a.newMissDistanceKm,
  );

  return {
    recommendedManeuver,
    allCandidates,
    computeTimeMs: Number((performance.now() - tStartPerf).toFixed(2)),
  };
}

/**
 * End-to-end deterministic scenario analysis: runs SGP4 conjunction screening
 * and invokes the delta-V optimizer + secondary verifier when top event is CRITICAL or WARNING.
 */
export function analyzeConjunctionScenario(
  primarySatellite: TleObject,
  catalog: TleObject[],
  options: AnalyzeScenarioOptions = {},
): ConjunctionAnalysisReport {
  const screen = findConjunctions(primarySatellite, catalog, options);
  const topEvent = screen.events[0];

  if (!topEvent || topEvent.status === 'SAFE') {
    return {
      primarySatellite: screen.primarySatellite,
      catalogCount: screen.catalogCount,
      windowHours: screen.windowHours,
      events: screen.events,
      recommendedManeuver: null,
      allCandidates: [],
      computeTimeMs: screen.computeTimeMs,
    };
  }

  const optimization = optimizeManeuver(primarySatellite, catalog, topEvent, {
    windowStartIso: screen.startUtcIso,
    windowHours: screen.windowHours,
    screeningThresholdKm: topEvent.screeningThresholdKm,
    satelliteMassKg: options.satelliteMassKg,
    ispSeconds: options.ispSeconds,
    leadOrbits: options.leadOrbits,
    deltaVMpsGrid: options.deltaVMpsGrid,
  });

  return {
    primarySatellite: screen.primarySatellite,
    catalogCount: screen.catalogCount,
    windowHours: screen.windowHours,
    events: screen.events,
    recommendedManeuver: optimization.recommendedManeuver,
    allCandidates: optimization.allCandidates,
    computeTimeMs: Number((screen.computeTimeMs + optimization.computeTimeMs).toFixed(2)),
  };
}
