'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ArchitectureView } from '@/components/architecture/ArchitectureView';
import { BenchmarkView } from '@/components/benchmark/BenchmarkView';
import { TopNav, type WorkspaceTab } from '@/components/layout/TopNav';
import { CatalogInputPanel } from '@/components/mission/CatalogInputPanel';
import { ManeuverPanel } from '@/components/mission/ManeuverPanel';
import { OrbitalViewport } from '@/components/mission/OrbitalViewport';
import { TimeScrubberDock, type PlaybackSpeed } from '@/components/mission/TimeScrubberDock';
import { analyzeConjunctionScenario } from '@/lib/astro/maneuverOptimizer';
import {
  buildSampledOrbitScene,
  SCRUBBER_MAX_OFFSET_S,
  SCRUBBER_MIN_OFFSET_S,
} from '@/lib/astro/orbitSampler';
import type {
  ConjunctionAnalysisReport,
  PresetScenario,
  TleObject,
  UncertaintyMode,
} from '@/types/ephemra';

interface ActiveScenarioInput {
  id: string;
  primary: TleObject;
  catalog: TleObject[];
  windowStartIso?: string;
  windowHours: number;
  uncertaintyMode: UncertaintyMode;
}

const DEFAULT_PRESET_PATH = '/presets/preset-1-critical-conjunction.json';
const clampThresholdKm = (v: number) => Math.min(50, Math.max(0.5, v));
const clampMassKg = (v: number) => Math.min(5000, Math.max(0.5, v));

async function fetchPresetJson(presetPath: string): Promise<PresetScenario> {
  const res = await fetch(presetPath);
  if (!res.ok) {
    throw new Error(`Failed to load scenario (${res.status}).`);
  }
  return (await res.json()) as PresetScenario;
}

export default function MissionControlPage() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('mission');
  const [scenarioInput, setScenarioInput] = useState<ActiveScenarioInput | null>(null);
  const [report, setReport] = useState<ConjunctionAnalysisReport | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [screeningThresholdKm, setScreeningThresholdKm] = useState<number>(5.0);
  const [satelliteMassKg, setSatelliteMassKg] = useState<number>(4.0);
  const [uncertaintyMode, setUncertaintyMode] = useState<UncertaintyMode>('tle_assumed_ellipsoid');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [offsetSeconds, setOffsetSeconds] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(60);
  const [resetCounter, setResetCounter] = useState<number>(0);

  const requestIdRef = useRef<number>(0);

  const executeAnalysis = useCallback(
    (
      input: ActiveScenarioInput,
      thresholdKm: number,
      massKg: number,
    ) => {
      const safeThreshold = clampThresholdKm(thresholdKm);
      const safeMass = clampMassKg(massKg);
      const nextReport = analyzeConjunctionScenario(input.primary, input.catalog, {
        startUtc: input.windowStartIso,
        windowHours: input.windowHours,
        screeningThresholdKm: safeThreshold,
        satelliteMassKg: safeMass,
        uncertaintyMode: input.uncertaintyMode,
      });
      setScenarioInput(input);
      setReport(nextReport);
      setUncertaintyMode(input.uncertaintyMode);
      setSelectedCandidateId(nextReport.recommendedManeuver?.id ?? null);
      setOffsetSeconds(0);
      setIsPlaying(false);
    },
    [],
  );

  const applyLoadedPreset = useCallback(
    (preset: PresetScenario) => {
      const safeThreshold = clampThresholdKm(preset.screeningThresholdKm);
      const safeMass = clampMassKg(preset.defaultSatelliteMassKg);
      setScreeningThresholdKm(safeThreshold);
      setSatelliteMassKg(safeMass);
      executeAnalysis(
        {
          id: preset.id,
          primary: preset.primarySatellite,
          catalog: preset.catalog,
          windowStartIso: preset.windowStartIso,
          windowHours: preset.windowHours,
          uncertaintyMode: preset.uncertaintyMode,
        },
        safeThreshold,
        safeMass,
      );
    },
    [executeAnalysis],
  );

  const loadPreset = useCallback(
    async (presetPath: string) => {
      const requestId = ++requestIdRef.current;
      setIsLoading(true);
      setLoadError(null);
      try {
        const preset = await fetchPresetJson(presetPath);
        if (requestId !== requestIdRef.current) return;
        applyLoadedPreset(preset);
      } catch (err) {
        if (requestId === requestIdRef.current) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load orbital preset.');
        }
      } finally {
        if (requestId === requestIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [applyLoadedPreset],
  );

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    fetchPresetJson(DEFAULT_PRESET_PATH)
      .then((preset) => {
        if (requestId !== requestIdRef.current) return;
        applyLoadedPreset(preset);
      })
      .catch((err) => {
        if (requestId === requestIdRef.current) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load orbital preset.');
        }
      })
      .finally(() => {
        if (requestId === requestIdRef.current) {
          setIsLoading(false);
        }
      });
    return () => {
      requestIdRef.current += 1;
    };
  }, [applyLoadedPreset]);

  // Smooth requestAnimationFrame simulation playback
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dtS = (now - lastTs) / 1000;
      lastTs = now;
      setOffsetSeconds((prev) => {
        const next = prev + dtS * speed;
        if (next > SCRUBBER_MAX_OFFSET_S) {
          return SCRUBBER_MIN_OFFSET_S;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speed]);

  const handleRerunScreening = useCallback(() => {
    if (!scenarioInput) return;
    requestIdRef.current += 1;
    setLoadError(null);
    setIsLoading(false);
    executeAnalysis(scenarioInput, screeningThresholdKm, satelliteMassKg);
  }, [scenarioInput, screeningThresholdKm, satelliteMassKg, executeAnalysis]);

  const handleRunCustomTle = useCallback(
    (primary: TleObject, catalog: TleObject[]) => {
      requestIdRef.current += 1;
      setLoadError(null);
      setIsLoading(false);
      executeAnalysis(
        {
          id: 'custom-tle',
          primary,
          catalog,
          windowStartIso: new Date().toISOString(),
          windowHours: 72,
          uncertaintyMode: 'tle_assumed_ellipsoid',
        },
        screeningThresholdKm,
        satelliteMassKg,
      );
    },
    [executeAnalysis, screeningThresholdKm, satelliteMassKg],
  );

  const handleLoadBenchmarkScenario = useCallback(
    (scenario: PresetScenario) => {
      requestIdRef.current += 1;
      setLoadError(null);
      setIsLoading(false);
      applyLoadedPreset(scenario);
      setActiveTab('mission');
    },
    [applyLoadedPreset],
  );

  const handleJumpToTca = useCallback(() => {
    setIsPlaying(false);
    setOffsetSeconds(0);
  }, []);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => !prev);
  }, []);

  const handleResetCamera = useCallback(() => {
    setResetCounter((c) => c + 1);
  }, []);

  const activeCandidate = useMemo(() => {
    if (!report) return null;
    if (selectedCandidateId) {
      const found = report.allCandidates.find((c) => c.id === selectedCandidateId);
      if (found) return found;
    }
    return report.recommendedManeuver;
  }, [report, selectedCandidateId]);

  const orbitScene = useMemo(() => {
    if (!scenarioInput || !report || report.events.length === 0) return null;
    return buildSampledOrbitScene(
      scenarioInput.primary,
      scenarioInput.catalog,
      report.events[0],
      activeCandidate,
    );
  }, [scenarioInput, report, activeCandidate]);

  const topEvent = report?.events[0] ?? null;

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden w-full bg-[#070B12] text-[#F1F5F9] flex flex-col">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        uncertaintyMode={topEvent?.uncertaintyMode ?? uncertaintyMode}
      />

      {activeTab === 'mission' && (
        <main className="flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden">
          <CatalogInputPanel
            activeScenarioId={scenarioInput?.id ?? ''}
            isLoading={isLoading}
            screeningThresholdKm={screeningThresholdKm}
            satelliteMassKg={satelliteMassKg}
            onThresholdChange={setScreeningThresholdKm}
            onMassChange={setSatelliteMassKg}
            onSelectPreset={(path) => {
              void loadPreset(path);
            }}
            onRerunScreening={handleRerunScreening}
            onRunCustomTle={handleRunCustomTle}
            catalogCount={scenarioInput?.catalog.length ?? 0}
            primaryName={scenarioInput?.primary.name ?? 'Loading spacecraft...'}
          />

          <section
            aria-label="3D Orbital Viewport and Time Scrubber"
            className="flex-1 min-w-0 flex flex-col h-[500px] sm:h-[580px] lg:h-full bg-[#070B12]"
          >
            <div className="relative flex-1 min-h-0">
              <OrbitalViewport
                orbitScene={orbitScene}
                offsetSeconds={offsetSeconds}
                screeningThresholdKm={screeningThresholdKm}
                resetCounter={resetCounter}
                primaryName={scenarioInput?.primary.name ?? 'Primary Satellite'}
                threatName={topEvent?.secondaryName ?? 'Secondary Debris'}
              />

              {isLoading && (
                <div className="absolute inset-0 bg-[#070B12]/70 flex items-center justify-center pointer-events-none">
                  <div className="ephemra-panel rounded px-3.5 py-2 flex items-center gap-2 text-xs text-[#CBD5E1]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#38BDF8]" aria-hidden="true" />
                    <span>Propagating SGP4 &amp; RK4 J2 orbits...</span>
                  </div>
                </div>
              )}

              {loadError && (
                <div
                  role="alert"
                  className="absolute bottom-4 right-4 ephemra-panel rounded px-3 py-2 border-[#EF4444]/60 text-xs text-[#EF4444]"
                >
                  {loadError}
                </div>
              )}
            </div>

            <div className="shrink-0 p-2.5 bg-[#070B12] border-t border-[#1E293B]">
              <TimeScrubberDock
                offsetSeconds={offsetSeconds}
                onOffsetChange={(next) => {
                  setIsPlaying(false);
                  setOffsetSeconds(next);
                }}
                isPlaying={isPlaying}
                onTogglePlay={handleTogglePlay}
                speed={speed}
                onSpeedChange={setSpeed}
                onJumpToTca={handleJumpToTca}
                onResetCamera={handleResetCamera}
                tcaMs={orbitScene?.tcaMs ?? null}
                burnOffsetSeconds={orbitScene?.maneuver?.burnOffsetSeconds ?? null}
              />
            </div>
          </section>

          <ManeuverPanel
            report={report}
            selectedCandidateId={activeCandidate?.id ?? null}
            onSelectCandidate={setSelectedCandidateId}
          />
        </main>
      )}

      {activeTab === 'benchmark' && (
        <main className="flex-1 min-h-0">
          <BenchmarkView
            onLoadScenario={handleLoadBenchmarkScenario}
            activeScenarioId={scenarioInput?.id}
          />
        </main>
      )}

      {activeTab === 'architecture' && (
        <main className="flex-1 min-h-0">
          <ArchitectureView />
        </main>
      )}
    </div>
  );
}
