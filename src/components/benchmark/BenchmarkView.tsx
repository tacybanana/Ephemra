'use client';

import {
  ArrowRight,
  Cpu,
  FlaskConical,
  MonitorPlay,
  ShieldAlert,
  ShieldCheck,
  Timer,
  TriangleAlert,
} from 'lucide-react';
import { BENCHMARK_METADATA, BENCHMARK_SCENARIOS, type BenchmarkEntry } from '@/data/benchmarkData';
import type { PresetScenario } from '@/types/ephemra';

export interface BenchmarkViewProps {
  onLoadScenario: (scenario: PresetScenario) => void;
  activeScenarioId?: string;
}

const STATUS_COLOR: Record<BenchmarkEntry['preStatus'], string> = {
  CRITICAL: 'text-[#ef4444] border-[#ef4444]/40 bg-[#ef4444]/10',
  WARNING: 'text-[#f59e0b] border-[#f59e0b]/40 bg-[#f59e0b]/10',
  SAFE: 'text-[#10b981] border-[#10b981]/40 bg-[#10b981]/10',
};

const POST_LABEL: Record<BenchmarkEntry['postStatus'], { label: string; className: string }> = {
  CLEARED: { label: 'Cleared', className: 'text-[#10b981] border-[#10b981]/40 bg-[#10b981]/10' },
  NO_ACTION: { label: 'No action', className: 'text-[#10b981] border-[#10b981]/40 bg-[#10b981]/10' },
  NO_SAFE_MANEUVER: { label: 'No safe burn', className: 'text-[#ef4444] border-[#ef4444]/40 bg-[#ef4444]/10' },
};

const MODE_LABEL: Record<BenchmarkEntry['uncertaintyMode'], string> = {
  tle_assumed_ellipsoid: 'TLE Ellipsoid',
  cdm_covariance: 'CDM Covariance',
};

const fmt = (value: number | null, digits: number) => (value === null ? '--' : value.toFixed(digits));

function StatusTag({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${className}`}>
      {children}
    </span>
  );
}

export function BenchmarkView({ onLoadScenario, activeScenarioId }: BenchmarkViewProps) {
  const totalRejects = BENCHMARK_SCENARIOS.reduce((sum, e) => sum + e.secondaryRejectedCount, 0);
  const totalCandidates = BENCHMARK_SCENARIOS.reduce((sum, e) => sum + e.candidatesTested, 0);
  const latencies = BENCHMARK_SCENARIOS.map((e) => e.computeTimeMs);
  const boundary = BENCHMARK_SCENARIOS.find((e) => e.honestLimitationNote);

  const summaryMetrics = [
    {
      icon: ShieldCheck,
      value: `${BENCHMARK_SCENARIOS.length} scenarios · 0 false positives`,
      label: 'Nominal & critical screening verified',
      tone: 'text-[#10b981]',
    },
    {
      icon: Cpu,
      value: `${Math.min(...latencies).toFixed(0)}–${Math.max(...latencies).toFixed(0)} ms`,
      label: 'Deterministic physics, 0 LLM calls',
      tone: 'text-[#38bdf8]',
    },
    {
      icon: ShieldAlert,
      value: `${totalRejects} / ${totalCandidates}`,
      label: 'Candidates rejected by secondary verifier',
      tone: 'text-[#ef4444]',
    },
    {
      icon: TriangleAlert,
      value: '1 boundary case',
      label: 'TLE assumed ellipsoid, no covariance',
      tone: 'text-[#f59e0b]',
    },
  ];

  return (
    <section className="h-full w-full overflow-y-auto overscroll-contain bg-[#070b12]" aria-labelledby="benchmark-title">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-4 p-3.5 sm:p-4 md:p-6">
        <header className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 id="benchmark-title" className="flex items-center gap-2 text-base sm:text-lg font-semibold tracking-[-0.01em] text-[#f1f5f9]">
            <FlaskConical aria-hidden className="h-5 w-5 text-[#38bdf8]" strokeWidth={1.75} />
            Benchmark &amp; validation
          </h1>
          <p className="font-telemetry text-xs text-[#64748b]">
            Measured {BENCHMARK_METADATA.measuredAtIso.replace('T', ' ').slice(0, 19)} UTC
          </p>
        </header>

        {/* Single Hairline-Divided Telemetry Strip */}
        <div className="ephemra-surface rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#1e293b] overflow-hidden">
          {summaryMetrics.map((metric) => {
            const Icon = metric.icon;
            return (
              <div key={metric.label} className="flex items-center gap-3 px-4 py-3">
                <Icon aria-hidden className={`h-4 w-4 shrink-0 ${metric.tone}`} strokeWidth={1.75} />
                <div className="min-w-0">
                  <div className={`font-telemetry text-sm font-semibold leading-snug ${metric.tone}`}>
                    {metric.value}
                  </div>
                  <div className="text-xs text-[#cbd5e1] truncate">{metric.label}</div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="ephemra-surface overflow-x-auto rounded-lg">
          <table className="w-full min-w-[1060px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#1e293b] text-xs text-[#94a3b8]">
                <th scope="col" className="min-w-[235px] px-3.5 py-2.5 font-medium">Scenario</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Mode</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Catalog</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Latency (ms)</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Miss before / after (km)</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Rel. vel (km/s)</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Optimal Δv (m/s) / fuel (g)</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Candidates / rejects</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Verdict</th>
                <th scope="col" className="px-3.5 py-2.5"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e293b]">
              {BENCHMARK_SCENARIOS.map((entry) => {
                const active = entry.scenario.id === activeScenarioId;
                const post = POST_LABEL[entry.postStatus];
                const marginKm =
                  entry.postMissDistanceKm !== null
                    ? entry.postMissDistanceKm - entry.screeningThresholdKm
                    : null;
                const isTightMargin =
                  entry.postStatus === 'CLEARED' && marginKm !== null && marginKm < 0.5;
                return (
                  <tr
                    key={entry.id}
                    className={`transition-[background-color] duration-150 ease-out ${active ? 'bg-[#38bdf8]/[0.06]' : 'hover:bg-[#111a2c]'}`}
                  >
                    <td className="px-3.5 py-3 align-top">
                      <div className="font-medium text-[#f1f5f9]">{entry.title}</div>
                      <div className="font-telemetry mt-0.5 text-xs text-[#64748b]">
                        {entry.screeningThresholdKm.toFixed(1)} km envelope · {entry.satelliteMassKg} kg · {entry.windowHours} h
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top text-xs text-[#cbd5e1]">{MODE_LABEL[entry.uncertaintyMode]}</td>
                    <td className="font-telemetry px-3 py-3 text-right align-top text-[#cbd5e1]">{entry.catalogCount}</td>
                    <td className="font-telemetry px-3 py-3 text-right align-top text-[#cbd5e1]">{entry.computeTimeMs.toFixed(1)}</td>
                    <td className="font-telemetry px-3 py-3 text-right align-top">
                      <span className="inline-flex items-center gap-1.5">
                        <span className={entry.preStatus === 'SAFE' ? 'text-[#cbd5e1]' : 'text-[#ef4444]'}>
                          {entry.preMissDistanceKm.toFixed(3)}
                        </span>
                        <ArrowRight aria-label="after" className="h-3.5 w-3.5 text-[#64748b]" strokeWidth={1.75} />
                        <span className={isTightMargin ? 'text-[#f59e0b]' : 'text-[#10b981]'}>
                          {fmt(entry.postMissDistanceKm, 3)}
                        </span>
                      </span>
                      {marginKm !== null && (
                        <div
                          className={`mt-0.5 text-xs ${
                            marginKm < 0
                              ? 'text-[#ef4444]'
                              : marginKm < 0.5
                                ? 'text-[#f59e0b]'
                                : 'text-[#64748b]'
                          }`}
                        >
                          {marginKm >= 0 ? '+' : ''}
                          {marginKm.toFixed(3)} km margin
                        </div>
                      )}
                    </td>
                    <td className="font-telemetry px-3 py-3 text-right align-top text-[#cbd5e1]">{entry.relativeVelocityKmS.toFixed(2)}</td>
                    <td className="font-telemetry px-3 py-3 text-right align-top">
                      <span className="text-[#f59e0b]">{fmt(entry.recommendedDeltaVMps, 2)}</span>
                      <span className="text-[#64748b]"> / </span>
                      <span className="text-[#cbd5e1]">{fmt(entry.fuelCostGrams, 2)}</span>
                      {entry.recommendedDirection && (
                        <div className="mt-0.5 text-xs text-[#64748b]">
                          {entry.recommendedDirection.replace('_', ' ')} @ {entry.leadOrbitsBeforeTca} orb
                        </div>
                      )}
                    </td>
                    <td className="font-telemetry px-3 py-3 text-right align-top">
                      <span className="text-[#cbd5e1]">{entry.candidatesTested}</span>
                      <span className="text-[#64748b]"> / </span>
                      <span className={entry.secondaryRejectedCount > 0 ? 'text-[#ef4444]' : 'text-[#cbd5e1]'}>
                        {entry.secondaryRejectedCount}
                      </span>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusTag className={STATUS_COLOR[entry.preStatus]}>{entry.preStatus}</StatusTag>
                        <ArrowRight aria-label="then" className="h-3 w-3 text-[#64748b]" strokeWidth={1.75} />
                        {isTightMargin ? (
                          <StatusTag className="text-[#f59e0b] border-[#f59e0b]/40 bg-[#f59e0b]/10">
                            Tight margin (&lt;0.5 km TLE noise)
                          </StatusTag>
                        ) : (
                          <StatusTag className={post.className}>{post.label}</StatusTag>
                        )}
                      </div>
                    </td>
                    <td className="px-3.5 py-3 text-right align-top">
                      <button
                        type="button"
                        onClick={() => onLoadScenario(entry.scenario)}
                        aria-pressed={active}
                        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1.5 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer ${
                          active
                            ? 'border-[#38bdf8] bg-[#38bdf8]/14 text-[#38bdf8]'
                            : 'border-[#334155] bg-[#070b12] text-[#f1f5f9] hover:border-[#38bdf8] hover:text-[#38bdf8]'
                        }`}
                      >
                        <MonitorPlay aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Load in Mission Control
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {boundary && (
          <aside
            className="rounded-lg border border-[#f59e0b]/45 bg-[#f59e0b]/[0.06] p-4"
            aria-labelledby="boundary-title"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h2 id="boundary-title" className="flex items-center gap-2 text-sm font-semibold text-[#f59e0b]">
                <TriangleAlert aria-hidden className="h-4 w-4" strokeWidth={1.75} />
                {boundary.title}
              </h2>
              <div className="font-telemetry flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#cbd5e1]">
                <span>miss {boundary.preMissDistanceKm.toFixed(3)} km</span>
                <span>envelope {boundary.screeningThresholdKm.toFixed(1)} km</span>
                <span>Pc not computed</span>
              </div>
            </div>
            <p className="mt-2 max-w-[75ch] text-sm leading-relaxed text-[#cbd5e1]">{boundary.honestLimitationNote}</p>
          </aside>
        )}

        <footer className="flex flex-col gap-1 pb-2 text-xs text-[#64748b]">
          <span className="flex items-center gap-1.5">
            <Timer aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="font-telemetry">{BENCHMARK_METADATA.hardwareNote}</span>
          </span>
          <span className="font-telemetry">{BENCHMARK_METADATA.engineSummary}</span>
        </footer>
      </div>
    </section>
  );
}
