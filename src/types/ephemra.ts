export type UncertaintyMode = 'tle_assumed_ellipsoid' | 'cdm_covariance';

export interface TleObject {
  noradId: string;
  name: string;
  line1: string;
  line2: string;
  role: 'primary' | 'secondary_debris';
}

export interface StateVectorEci {
  timeIso: string;
  positionKm: [number, number, number];
  velocityKmS: [number, number, number];
}

export interface ConjunctionEvent {
  id: string;
  primaryName: string;
  secondaryName: string;
  tcaIso: string;
  tcaOffsetSeconds: number;
  missDistanceKm: number;
  relativeVelocityKmS: number;
  uncertaintyMode: UncertaintyMode;
  screeningThresholdKm: number;
  status: 'CRITICAL' | 'WARNING' | 'SAFE';
  primaryStateAtTca: StateVectorEci;
  secondaryStateAtTca: StateVectorEci;
}

export interface ManeuverCandidate {
  id: string;
  burnTimeIso: string;
  leadOrbitsBeforeTca: number; // e.g., 0.5, 1.0, 1.5 orbits
  direction: 'prograde' | 'retrograde' | 'radial_out' | 'radial_in';
  deltaVMps: number; // Meters per second (m/s)
  newMissDistanceKm: number;
  secondaryCheckStatus: 'PASS' | 'FAIL_SECONDARY_CONJUNCTION';
  secondaryConflictObject?: string;
  estimatedFuelCostGrams: number; // Computed via Tsiolkovsky rocket equation
}

export interface ConjunctionAnalysisReport {
  primarySatellite: TleObject;
  catalogCount: number;
  windowHours: number;
  events: ConjunctionEvent[];
  recommendedManeuver: ManeuverCandidate | null;
  allCandidates: ManeuverCandidate[];
  computeTimeMs: number;
}

export interface MissionBriefOutput {
  decisionRecommendation: 'EXECUTE_MANEUVER' | 'MONITOR_CLOSELY' | 'NOMINAL_NO_ACTION';
  executiveSummary: string;
  tradeoffAnalysis: string;
  operationalChecklist: string[];
  uncertaintyCaveat: string; // Must warn about TLE limits when mode = tle_assumed_ellipsoid
}

export interface PresetScenario {
  id: string;
  name: string;
  shortLabel: string;
  description: string;
  windowStartIso: string;
  windowHours: number;
  screeningThresholdKm: number;
  defaultSatelliteMassKg: number;
  uncertaintyMode: UncertaintyMode;
  primarySatellite: TleObject;
  catalog: TleObject[];
  expectedSummary?: string;
}
