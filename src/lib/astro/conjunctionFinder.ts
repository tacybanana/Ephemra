// Deterministic 72h conjunction screener & golden-section TCA refiner.
// No LLM calls, no randomness.
//
// Units & frame (explicit):
//   - Positions: ECI (TEME from SGP4) in km
//   - Velocities: ECI (TEME from SGP4) in km/s
//   - Time offsets: seconds from startUtc; timestamps in UTC ISO-8601
//   - Uncertainty mode: defaults to 'tle_assumed_ellipsoid' for TLE screening

import type {
  ConjunctionEvent,
  StateVectorEci,
  TleObject,
  UncertaintyMode,
} from '@/types/ephemra';
import { initSatrec, propagateEci } from './sgp4Propagator';
import type { SatRec } from 'satellite.js';

const GOLDEN_RATIO_CONJUGATE = (Math.sqrt(5) - 1) / 2; // ~0.6180339887498949
const EVENT_DEDUP_SECONDS = 300; // Merge duplicate brackets/passes within 5 minutes
const KINEMATIC_PADDING_FACTOR = 1.1; // Accounts for relative motion between 60s coarse steps

export interface ConjunctionScreenOptions {
  /** Screening window start UTC timestamp (defaults to current UTC time if omitted). */
  startUtc?: Date | string;
  /** Screening duration in hours (default: 72). */
  windowHours?: number;
  /** Coarse scan step size in seconds (default: 60). */
  coarseStepSeconds?: number;
  /** Coarse radial distance filter in km (default: 25). */
  coarseFilterKm?: number;
  /** Threshold in km separating WARNING from SAFE (default: 5.0). */
  screeningThresholdKm?: number;
  /** Golden-section stopping tolerance in seconds (default: 0.05). */
  fineToleranceSeconds?: number;
  /** Uncertainty mode label (default: 'tle_assumed_ellipsoid'). */
  uncertaintyMode?: UncertaintyMode;
  /**
   * When true (default), if no pass falls within `coarseFilterKm`, refine and return
   * the single closest pass in the window so safe scenarios still report real metrics.
   */
  includeClosestSafePass?: boolean;
}

export interface SkippedSecondary {
  noradId: string;
  name: string;
  reason: string;
}

export interface ConjunctionScreenResult {
  primarySatellite: TleObject;
  catalogCount: number;
  windowHours: number;
  startUtcIso: string;
  events: ConjunctionEvent[];
  skippedSecondaries: SkippedSecondary[];
  computeTimeMs: number;
}

interface PairEvaluation {
  offsetSeconds: number;
  distanceKm: number;
  relativeVelocityKmS: number;
  primaryState: StateVectorEci;
  secondaryState: StateVectorEci;
}

interface CoarseSample {
  offsetSeconds: number;
  distanceKm: number;
  relativeVelocityKmS: number;
}

interface FallbackPass {
  secondary: TleObject;
  satrec: SatRec;
  a: number;
  b: number;
  coarseDistanceKm: number;
}

function normDiff3(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function toUtcDate(input?: Date | string): Date {
  if (input === undefined) return new Date();
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid startUtc date: ${String(input)}.`);
  }
  return d;
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
}

function evaluatePair(
  primarySatrec: SatRec,
  secondarySatrec: SatRec,
  startMs: number,
  offsetSeconds: number,
): PairEvaluation {
  const date = new Date(startMs + offsetSeconds * 1000);
  const primaryState = propagateEci(primarySatrec, date);
  const secondaryState = propagateEci(secondarySatrec, date);
  const distanceKm = normDiff3(primaryState.positionKm, secondaryState.positionKm);
  const relativeVelocityKmS = normDiff3(primaryState.velocityKmS, secondaryState.velocityKmS);
  return { offsetSeconds, distanceKm, relativeVelocityKmS, primaryState, secondaryState };
}

function goldenSectionRefine(
  primarySatrec: SatRec,
  secondarySatrec: SatRec,
  startMs: number,
  aInit: number,
  bInit: number,
  toleranceSeconds: number,
): PairEvaluation {
  let a = aInit;
  let b = bInit;
  let x1 = b - GOLDEN_RATIO_CONJUGATE * (b - a);
  let x2 = a + GOLDEN_RATIO_CONJUGATE * (b - a);
  let f1 = evaluatePair(primarySatrec, secondarySatrec, startMs, x1);
  let f2 = evaluatePair(primarySatrec, secondarySatrec, startMs, x2);

  while (b - a > toleranceSeconds) {
    if (f1.distanceKm < f2.distanceKm) {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = b - GOLDEN_RATIO_CONJUGATE * (b - a);
      f1 = evaluatePair(primarySatrec, secondarySatrec, startMs, x1);
    } else {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = a + GOLDEN_RATIO_CONJUGATE * (b - a);
      f2 = evaluatePair(primarySatrec, secondarySatrec, startMs, x2);
    }
  }

  const evalA = evaluatePair(primarySatrec, secondarySatrec, startMs, aInit);
  const evalB = evaluatePair(primarySatrec, secondarySatrec, startMs, bInit);
  const mid = evaluatePair(primarySatrec, secondarySatrec, startMs, 0.5 * (a + b));
  let best = mid;
  if (evalA.distanceKm < best.distanceKm) best = evalA;
  if (evalB.distanceKm < best.distanceKm) best = evalB;
  if (f1.distanceKm < best.distanceKm) best = f1;
  if (f2.distanceKm < best.distanceKm) best = f2;
  return best;
}

function classifyStatus(missDistanceKm: number, screeningThresholdKm: number): ConjunctionEvent['status'] {
  const criticalThresholdKm = Math.min(1.0, screeningThresholdKm * 0.25);
  if (missDistanceKm <= criticalThresholdKm) return 'CRITICAL';
  if (missDistanceKm <= screeningThresholdKm) return 'WARNING';
  return 'SAFE';
}

function buildConjunctionEvent(
  primary: TleObject,
  secondary: TleObject,
  evalAtTca: PairEvaluation,
  screeningThresholdKm: number,
  uncertaintyMode: UncertaintyMode,
): ConjunctionEvent {
  return {
    id: `conj-${secondary.noradId}-${Math.round(evalAtTca.offsetSeconds)}`,
    primaryName: primary.name,
    secondaryName: secondary.name,
    tcaIso: evalAtTca.primaryState.timeIso,
    tcaOffsetSeconds: evalAtTca.offsetSeconds,
    missDistanceKm: evalAtTca.distanceKm,
    relativeVelocityKmS: evalAtTca.relativeVelocityKmS,
    uncertaintyMode,
    screeningThresholdKm,
    status: classifyStatus(evalAtTca.distanceKm, screeningThresholdKm),
    primaryStateAtTca: evalAtTca.primaryState,
    secondaryStateAtTca: evalAtTca.secondaryState,
  };
}

/**
 * Screens `primary` against all `catalog` objects over `[startUtc, startUtc + windowHours]`
 * using a coarse SGP4 scan followed by golden-section TCA refinement.
 */
export function findConjunctions(
  primary: TleObject,
  catalog: TleObject[],
  options: ConjunctionScreenOptions = {},
): ConjunctionScreenResult {
  const tStartPerf = performance.now();

  const startDate = toUtcDate(options.startUtc);
  const startMs = startDate.getTime();
  const windowHours = options.windowHours ?? 72;
  const coarseStepSeconds = options.coarseStepSeconds ?? 60;
  const coarseFilterKm = options.coarseFilterKm ?? 25;
  const screeningThresholdKm = options.screeningThresholdKm ?? 5.0;
  const fineToleranceSeconds = options.fineToleranceSeconds ?? 0.05;
  const uncertaintyMode: UncertaintyMode = options.uncertaintyMode ?? 'tle_assumed_ellipsoid';
  const includeClosestSafePass = options.includeClosestSafePass ?? true;

  assertPositiveFinite(windowHours, 'windowHours');
  assertPositiveFinite(coarseStepSeconds, 'coarseStepSeconds');
  assertPositiveFinite(coarseFilterKm, 'coarseFilterKm');
  assertPositiveFinite(screeningThresholdKm, 'screeningThresholdKm');
  assertPositiveFinite(fineToleranceSeconds, 'fineToleranceSeconds');

  const durationSeconds = windowHours * 3600;
  const primarySatrec = initSatrec(primary);

  // Precompute primary ECI states once across all coarse timestamps.
  const offsets: number[] = [];
  for (let t = 0; t <= durationSeconds; t += coarseStepSeconds) {
    offsets.push(t);
  }
  if (offsets[offsets.length - 1] < durationSeconds) {
    offsets.push(durationSeconds);
  }
  const primaryCoarse: StateVectorEci[] = offsets.map((offset) =>
    propagateEci(primarySatrec, new Date(startMs + offset * 1000)),
  );

  const events: ConjunctionEvent[] = [];
  const skippedSecondaries: SkippedSecondary[] = [];
  let globalBestFallback: FallbackPass | null = null;

  for (const secondary of catalog) {
    if (secondary === primary) continue;

    try {
      const secondarySatrec = initSatrec(secondary);
      const coarse: CoarseSample[] = new Array(offsets.length);
      let secondaryBest: FallbackPass | null = null;

      for (let i = 0; i < offsets.length; i++) {
        const pState = primaryCoarse[i];
        const sState = propagateEci(secondarySatrec, new Date(startMs + offsets[i] * 1000));
        const distanceKm = normDiff3(pState.positionKm, sState.positionKm);
        const relativeVelocityKmS = normDiff3(pState.velocityKmS, sState.velocityKmS);
        coarse[i] = { offsetSeconds: offsets[i], distanceKm, relativeVelocityKmS };

        if (!secondaryBest || distanceKm < secondaryBest.coarseDistanceKm) {
          const prevIdx = Math.max(0, i - 1);
          const nextIdx = Math.min(offsets.length - 1, i + 1);
          secondaryBest = {
            secondary,
            satrec: secondarySatrec,
            a: offsets[prevIdx],
            b: offsets[nextIdx],
            coarseDistanceKm: distanceKm,
          };
        }
      }

      // Collect local-minimum brackets (interior + boundary) whose coarse distance could conceal a pass < coarseFilterKm.
      const brackets: Array<[number, number]> = [];
      const n = coarse.length;
      for (let i = 0; i < n; i++) {
        const cur = coarse[i];
        const isLeftBoundaryMin = i === 0 && n > 1 && cur.distanceKm < coarse[1].distanceKm;
        const isRightBoundaryMin = i === n - 1 && n > 1 && cur.distanceKm < coarse[n - 2].distanceKm;
        const isInteriorMin =
          i > 0 &&
          i < n - 1 &&
          ((cur.distanceKm <= coarse[i - 1].distanceKm && cur.distanceKm < coarse[i + 1].distanceKm) ||
            (cur.distanceKm < coarse[i - 1].distanceKm && cur.distanceKm <= coarse[i + 1].distanceKm));

        if (!isLeftBoundaryMin && !isRightBoundaryMin && !isInteriorMin) continue;

        // Include kinematic padding so high-speed crossing conjunctions falling between 60s steps are never missed.
        const maxCoarseGateKm =
          coarseFilterKm + KINEMATIC_PADDING_FACTOR * cur.relativeVelocityKmS * coarseStepSeconds;
        if (cur.distanceKm > maxCoarseGateKm) continue;

        const a = offsets[Math.max(0, i - 1)];
        const b = offsets[Math.min(n - 1, i + 1)];
        if (b > a) {
          const prev = brackets[brackets.length - 1];
          if (prev && a - prev[1] <= 0 && b - prev[0] <= EVENT_DEDUP_SECONDS) {
            prev[1] = Math.max(prev[1], b);
          } else {
            brackets.push([a, b]);
          }
        }
      }

      // Refine each bracket with golden-section search and deduplicate nearby passes per secondary.
      const secondaryEvents: ConjunctionEvent[] = [];
      for (const [a, b] of brackets) {
        const refined = goldenSectionRefine(
          primarySatrec,
          secondarySatrec,
          startMs,
          a,
          b,
          fineToleranceSeconds,
        );
        if (refined.distanceKm > coarseFilterKm) continue;

        const candidate = buildConjunctionEvent(
          primary,
          secondary,
          refined,
          screeningThresholdKm,
          uncertaintyMode,
        );

        const last = secondaryEvents[secondaryEvents.length - 1];
        if (last && Math.abs(candidate.tcaOffsetSeconds - last.tcaOffsetSeconds) <= EVENT_DEDUP_SECONDS) {
          if (candidate.missDistanceKm < last.missDistanceKm) {
            secondaryEvents[secondaryEvents.length - 1] = candidate;
          }
        } else {
          secondaryEvents.push(candidate);
        }
      }

      events.push(...secondaryEvents);
      if (
        secondaryBest &&
        (!globalBestFallback || secondaryBest.coarseDistanceKm < globalBestFallback.coarseDistanceKm)
      ) {
        globalBestFallback = secondaryBest;
      }
    } catch (err) {
      skippedSecondaries.push({
        noradId: secondary.noradId,
        name: secondary.name,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (events.length === 0 && includeClosestSafePass && globalBestFallback) {
    try {
      const refined = goldenSectionRefine(
        primarySatrec,
        globalBestFallback.satrec,
        startMs,
        globalBestFallback.a,
        globalBestFallback.b,
        fineToleranceSeconds,
      );
      events.push(
        buildConjunctionEvent(
          primary,
          globalBestFallback.secondary,
          refined,
          screeningThresholdKm,
          uncertaintyMode,
        ),
      );
    } catch (err) {
      skippedSecondaries.push({
        noradId: globalBestFallback.secondary.noradId,
        name: globalBestFallback.secondary.name,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  events.sort((a, b) => a.missDistanceKm - b.missDistanceKm);

  const computeTimeMs = Number((performance.now() - tStartPerf).toFixed(2));
  return {
    primarySatellite: primary,
    catalogCount: catalog.length,
    windowHours,
    startUtcIso: startDate.toISOString(),
    events,
    skippedSecondaries,
    computeTimeMs,
  };
}
