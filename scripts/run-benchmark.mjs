// Fase 5A benchmark: runs the deterministic engine (SGP4 screening + RK4-J2 delta-V optimizer +
// secondary verifier) over 6 scenarios and regenerates src/data/benchmarkData.ts from the measured
// results. Nothing in benchmarkData.ts is hand-written: re-run this script to refresh it.
// Run: node --no-warnings scripts/run-benchmark.mjs (Node 22.18+ native TypeScript type-stripping).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const OUT_FILE = path.join(SRC_DIR, 'data', 'benchmarkData.ts');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const candidate = path.join(SRC_DIR, `${specifier.slice(2)}.ts`);
      if (existsSync(candidate)) return nextResolve(pathToFileURL(candidate).href, context);
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !path.extname(specifier) &&
      context.parentURL?.startsWith('file:')
    ) {
      const candidate = path.resolve(path.dirname(fileURLToPath(context.parentURL)), `${specifier}.ts`);
      if (existsSync(candidate)) return nextResolve(pathToFileURL(candidate).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { analyzeConjunctionScenario } = await import('../src/lib/astro/maneuverOptimizer.ts');

const loadPreset = (file) =>
  JSON.parse(readFileSync(path.join(ROOT_DIR, 'public', 'presets', file), 'utf8'));

const p1 = loadPreset('preset-1-critical-conjunction.json');
const p2 = loadPreset('preset-2-crowded-shell.json');
const p3 = loadPreset('preset-3-nominal-safe-pass.json');

const SYNTH_NOTE = 'Synthetic illustrative TLEs (not live catalog observations).';

// Each entry: benchmark metadata + the exact PresetScenario that Mission Control will load.
const SCENARIOS = [
  { category: 'critical', title: 'Preset 1: Critical Conjunction', scenario: p1 },
  { category: 'secondary_conflict', title: 'Preset 2: Crowded LEO Shell (Secondary Conflict)', scenario: p2 },
  { category: 'nominal', title: 'Preset 3: Nominal Safe Pass (Zero False Positive)', scenario: p3 },
  {
    category: 'mass_scaling',
    title: 'Scenario 4: High-Mass Bus, 8 km Screening',
    scenario: {
      ...p1,
      id: 'bench-4-high-mass-tight-threshold',
      name: 'High-Mass 150 kg Bus — 8 km Screening Envelope',
      shortLabel: 'High-Mass 150 kg',
      description: `Preset 1 TLEs with a 150 kg smallsat bus and an 8.0 km screening envelope: the optimizer must clear a wider safety margin, and Tsiolkovsky scales propellant with spacecraft mass. ${SYNTH_NOTE}`,
      screeningThresholdKm: 8.0,
      defaultSatelliteMassKg: 150,
      expectedSummary: undefined,
    },
  },
  {
    category: 'strict_threshold',
    title: 'Scenario 5: Multi-Debris Shell, Strict 6 km',
    scenario: {
      ...p2,
      id: 'bench-5-crowded-strict-6km',
      name: 'Multi-Debris Crowded Shell — Strict 6 km Envelope',
      shortLabel: 'Crowded 6 km',
      description: `Preset 2 TLEs (4 debris objects) with a 24 kg bus and a stricter 6.0 km envelope, measuring how many candidates the secondary verifier rejects under a tighter safety margin. ${SYNTH_NOTE}`,
      screeningThresholdKm: 6.0,
      defaultSatelliteMassKg: 24,
      expectedSummary: undefined,
    },
  },
  {
    category: 'honest_boundary',
    title: 'Scenario 6: Boundary Case, TLE Without Covariance',
    honestLimitationNote:
      'This 9.1 km pass sits just inside a widened 10 km TLE screening envelope. Public TLEs carry no covariance matrix, and SGP4 position error for LEO objects is commonly on the order of kilometres and grows with TLE age, so the true miss could fall on either side of the envelope. Ephemra therefore reports geometric screening only (uncertaintyMode = tle_assumed_ellipsoid) and does not compute a collision probability (Pc). A flight-grade Go/No-Go needs a CDM with per-object covariance from the owner/operator or a space-surveillance screening provider (e.g. CDMs distributed via Space-Track).',
    scenario: {
      ...p2,
      id: 'bench-6-honest-tle-boundary',
      name: 'Honest Boundary Case — Public TLE Without Covariance',
      shortLabel: 'TLE Boundary Case',
      description: `Preset 2 shell without the Fengyun-class threat: the closest pass is a 9.1 km Cosmos-class crossing screened against a widened 10 km envelope. Flagged as WARNING, but without covariance no flight-grade Pc can be stated. ${SYNTH_NOTE}`,
      screeningThresholdKm: 10.0,
      catalog: p2.catalog.filter((obj) => !obj.name.includes('Fengyun')),
      expectedSummary: undefined,
    },
  },
];

const round = (value, digits) => (value === null ? null : Number(value.toFixed(digits)));

const entries = SCENARIOS.map(({ category, title, scenario, honestLimitationNote }) => {
  const report = analyzeConjunctionScenario(scenario.primarySatellite, scenario.catalog, {
    startUtc: scenario.windowStartIso,
    windowHours: scenario.windowHours,
    screeningThresholdKm: scenario.screeningThresholdKm,
    satelliteMassKg: scenario.defaultSatelliteMassKg,
    uncertaintyMode: scenario.uncertaintyMode,
  });
  const top = report.events[0];
  if (!top) throw new Error(`${scenario.id}: engine returned no closest pass.`);
  const mnv = report.recommendedManeuver;
  const needsAction = top.status !== 'SAFE';
  const cleanScenario = JSON.parse(JSON.stringify(scenario)); // drops undefined keys

  return {
    id: scenario.id,
    title,
    category,
    uncertaintyMode: top.uncertaintyMode,
    catalogCount: report.catalogCount,
    windowHours: report.windowHours,
    screeningThresholdKm: scenario.screeningThresholdKm,
    satelliteMassKg: scenario.defaultSatelliteMassKg,
    computeTimeMs: round(report.computeTimeMs, 1),
    threatName: top.secondaryName,
    tcaIso: top.tcaIso,
    preMissDistanceKm: round(top.missDistanceKm, 3),
    postMissDistanceKm: mnv ? round(mnv.newMissDistanceKm, 3) : needsAction ? null : round(top.missDistanceKm, 3),
    relativeVelocityKmS: round(top.relativeVelocityKmS, 2),
    recommendedDeltaVMps: mnv ? mnv.deltaVMps : null,
    recommendedDirection: mnv ? mnv.direction : null,
    leadOrbitsBeforeTca: mnv ? mnv.leadOrbitsBeforeTca : null,
    fuelCostGrams: mnv ? round(mnv.estimatedFuelCostGrams, 2) : null,
    candidatesTested: report.allCandidates.length,
    secondaryRejectedCount: report.allCandidates.filter(
      (c) => c.secondaryCheckStatus === 'FAIL_SECONDARY_CONJUNCTION',
    ).length,
    preStatus: top.status,
    postStatus: !needsAction ? 'NO_ACTION' : mnv ? 'CLEARED' : 'NO_SAFE_MANEUVER',
    ...(honestLimitationNote ? { honestLimitationNote } : {}),
    scenario: cleanScenario,
  };
});

console.table(
  entries.map((e) => ({
    id: e.id,
    n: e.catalogCount,
    ms: e.computeTimeMs,
    'miss km': `${e.preMissDistanceKm} -> ${e.postMissDistanceKm ?? '—'}`,
    'vrel km/s': e.relativeVelocityKmS,
    'dV m/s': e.recommendedDeltaVMps ?? '—',
    'fuel g': e.fuelCostGrams ?? '—',
    cand: e.candidatesTested,
    rej: e.secondaryRejectedCount,
    verdict: `${e.preStatus} -> ${e.postStatus}`,
  })),
);

const metadata = {
  measuredAtIso: new Date().toISOString(),
  engineSummary:
    'SGP4 72h screen (60 s coarse scan, golden-section TCA to 0.05 s) + RK4 two-body/J2 delta-V grid (0.5/1.0/1.5 orbit lead, 4 directions, 0.1–2.0 m/s) + full-catalog secondary verifier. 0 LLM calls.',
  hardwareNote: `Measured single-threaded in Node ${process.version} on ${os.cpus()[0]?.model.trim() ?? 'unknown CPU'} (${process.platform}). Latency varies by machine and run; all distances, delta-V, fuel and candidate counts are deterministic.`,
};

const source = `// GENERATED by scripts/run-benchmark.mjs from real deterministic engine runs. Do not edit by hand.
// Regenerate: node --no-warnings scripts/run-benchmark.mjs
import type { ConjunctionEvent, ManeuverCandidate, PresetScenario, UncertaintyMode } from '@/types/ephemra';

export type BenchmarkCategory =
  | 'critical'
  | 'secondary_conflict'
  | 'nominal'
  | 'mass_scaling'
  | 'strict_threshold'
  | 'honest_boundary';

export interface BenchmarkEntry {
  id: string;
  title: string;
  category: BenchmarkCategory;
  uncertaintyMode: UncertaintyMode;
  catalogCount: number;
  windowHours: number;
  screeningThresholdKm: number;
  satelliteMassKg: number;
  computeTimeMs: number;
  threatName: string;
  tcaIso: string;
  preMissDistanceKm: number;
  /** Null when action was needed but no candidate passed primary + secondary checks. */
  postMissDistanceKm: number | null;
  relativeVelocityKmS: number;
  recommendedDeltaVMps: number | null;
  recommendedDirection: ManeuverCandidate['direction'] | null;
  leadOrbitsBeforeTca: number | null;
  fuelCostGrams: number | null;
  /** Candidates recorded by the optimizer (cleared the primary threshold, or best fallback per branch). */
  candidatesTested: number;
  secondaryRejectedCount: number;
  preStatus: ConjunctionEvent['status'];
  postStatus: 'NO_ACTION' | 'CLEARED' | 'NO_SAFE_MANEUVER';
  honestLimitationNote?: string;
  scenario: PresetScenario;
}

export const BENCHMARK_METADATA = ${JSON.stringify(metadata, null, 2)} as const;

export const BENCHMARK_SCENARIOS: BenchmarkEntry[] = ${JSON.stringify(entries, null, 2)};
`;

writeFileSync(OUT_FILE, source);
console.log(`Wrote ${path.relative(ROOT_DIR, OUT_FILE)} (${entries.length} scenarios).`);
