'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  FileText,
  Flame,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  ConjunctionAnalysisReport,
  ManeuverCandidate,
  MissionBriefOutput,
} from '@/types/ephemra';

interface ManeuverPanelProps {
  report: ConjunctionAnalysisReport | null;
  selectedCandidateId: string | null;
  onSelectCandidate: (candidateId: string) => void;
}

interface MissionBriefResponse {
  brief: MissionBriefOutput;
  source?: string;
  warning?: string;
}

function formatDirection(dir: ManeuverCandidate['direction']): string {
  switch (dir) {
    case 'prograde':
      return 'Prograde';
    case 'retrograde':
      return 'Retrograde';
    case 'radial_out':
      return 'Radial Out';
    case 'radial_in':
      return 'Radial In';
  }
}

export function ManeuverPanel({
  report,
  selectedCandidateId,
  onSelectCandidate,
}: ManeuverPanelProps) {
  const [briefState, setBriefState] = useState<{
    reportRef: ConjunctionAnalysisReport | null;
    data: MissionBriefResponse | null;
    error: string | null;
    loading: boolean;
  }>({
    reportRef: null,
    data: null,
    error: null,
    loading: false,
  });

  const activeBriefData = briefState.reportRef === report ? briefState.data : null;
  const activeBriefError = briefState.reportRef === report ? briefState.error : null;
  const isBriefLoading = briefState.loading && briefState.reportRef === report;

  if (!report || report.events.length === 0) {
    return (
      <aside
        aria-label="Conjunction verdict and maneuver analysis"
        className="w-full lg:w-[332px] xl:w-[348px] shrink-0 bg-[#0B111D] border-t lg:border-t-0 lg:border-l border-[#1E293B] p-4 flex items-center justify-center text-xs text-[#64748B]"
      >
        No conjunction events found in screening window.
      </aside>
    );
  }

  const topEvent = report.events[0];
  const recommended = report.recommendedManeuver;
  const activeCandidate =
    report.allCandidates.find((c) => c.id === selectedCandidateId) ?? recommended;

  const rejectedCount = report.allCandidates.filter(
    (c) => c.secondaryCheckStatus === 'FAIL_SECONDARY_CONJUNCTION',
  ).length;

  const isTleMode = topEvent.uncertaintyMode === 'tle_assumed_ellipsoid';
  const clearanceMarginKm = activeCandidate
    ? activeCandidate.newMissDistanceKm - topEvent.screeningThresholdKm
    : topEvent.missDistanceKm - topEvent.screeningThresholdKm;
  const isTightMargin =
    clearanceMarginKm >= 0 &&
    clearanceMarginKm < 0.5 &&
    (activeCandidate ? activeCandidate.secondaryCheckStatus === 'PASS' : topEvent.status === 'SAFE');

  const preStatusLabel =
    topEvent.status === 'CRITICAL'
      ? 'CRITICAL CONJUNCTION'
      : topEvent.status === 'WARNING'
        ? 'CONJUNCTION WARNING'
        : 'SAFE PASS';

  const preStatusClasses =
    topEvent.status === 'CRITICAL'
      ? 'bg-[#EF4444]/14 border-[#EF4444]/50 text-[#EF4444]'
      : topEvent.status === 'WARNING'
        ? 'bg-[#F59E0B]/14 border-[#F59E0B]/50 text-[#F59E0B]'
        : 'bg-[#10B981]/14 border-[#10B981]/50 text-[#10B981]';

  const postStatusLabel =
    topEvent.status === 'SAFE'
      ? 'NO MANEUVER REQUIRED'
      : recommended
        ? isTleMode
          ? 'PASSES SECONDARY CHECK (TLE · No Covariance)'
          : 'MANEUVER VERIFIED (SAFE)'
        : 'NO SAFE CANDIDATE';

  const postStatusClasses =
    topEvent.status === 'SAFE' || recommended
      ? 'bg-[#10B981]/14 border-[#10B981]/50 text-[#10B981]'
      : 'bg-[#EF4444]/14 border-[#EF4444]/50 text-[#EF4444]';

  const handleGenerateBrief = async () => {
    setBriefState({
      reportRef: report,
      data: null,
      error: null,
      loading: true,
    });

    try {
      const res = await fetch('/api/mission-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      });
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const errBody = (await res.json()) as { error?: string };
          if (errBody.error) detail = errBody.error;
        } catch {
          // Ignore non-JSON error
        }
        throw new Error(`Mission Brief service unavailable (${detail}).`);
      }
      const payload = (await res.json()) as MissionBriefResponse;
      if (!payload || !payload.brief) {
        throw new Error('Malformed Mission Brief response.');
      }
      setBriefState({
        reportRef: report,
        data: payload,
        error: null,
        loading: false,
      });
    } catch (err) {
      setBriefState({
        reportRef: report,
        data: null,
        error: err instanceof Error ? err.message : 'Failed to generate Mission Brief.',
        loading: false,
      });
    }
  };

  return (
    <aside
      aria-label="Conjunction verdict and maneuver optimizer"
      className="w-full lg:w-[332px] xl:w-[348px] shrink-0 bg-[#0B111D] border-t lg:border-t-0 lg:border-l border-[#1E293B] flex flex-col lg:h-full lg:overflow-y-auto overscroll-contain"
    >
      {/* Conjunction Verdict */}
      <section className="px-3.5 py-3 border-b border-[#1E293B] flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#CBD5E1]">
            <ShieldAlert className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
            <span>Conjunction verdict</span>
          </h2>
          <span className="font-telemetry text-[11px] text-[#64748B]">
            {report.events.length} {report.events.length === 1 ? 'event' : 'events'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`font-telemetry text-[10px] font-semibold px-2 py-0.5 rounded-[4px] border ${preStatusClasses}`}
          >
            {preStatusLabel}
          </span>
          <ArrowRight className="w-3 h-3 text-[#64748B] shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span
            className={`font-telemetry text-[10px] font-semibold px-2 py-0.5 rounded-[4px] border ${postStatusClasses}`}
          >
            {postStatusLabel}
          </span>
        </div>

        <div className="text-xs text-[#F1F5F9] font-medium truncate">
          Threat: {topEvent.secondaryName}
        </div>

        {isTleMode && (
          <div className="flex items-start gap-1.5 text-[11px] text-[#F59E0B] leading-snug">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>
              Assumed-ellipsoid TLE screening only (no covariance matrix or flight-grade Pc).
            </span>
          </div>
        )}
      </section>

      {/* Precision Telemetry Readouts (flat hairline-divided grid, zero card soup) */}
      <section className="border-b border-[#1E293B]" aria-label="Conjunction telemetry">
        <div className="grid grid-cols-2 divide-x divide-[#1E293B] border-b border-[#1E293B] bg-[#070B12]/45">
          <div className="px-3.5 py-2">
            <div className="text-[11px] text-[#64748B]">Miss distance</div>
            <div className="font-telemetry text-xs font-semibold text-[#F1F5F9] mt-0.5 flex items-center gap-1 flex-wrap">
              {activeCandidate ? (
                <>
                  <span className="text-[#EF4444]">{topEvent.missDistanceKm.toFixed(2)}</span>
                  <ArrowRight className="w-3 h-3 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
                  <span
                    className={
                      activeCandidate.secondaryCheckStatus === 'PASS'
                        ? 'text-[#10B981]'
                        : 'text-[#F59E0B]'
                    }
                  >
                    {activeCandidate.newMissDistanceKm.toFixed(2)}
                  </span>
                  <span className="text-[#64748B] font-normal">km</span>
                </>
              ) : (
                <>
                  <span className="text-[#10B981]">{topEvent.missDistanceKm.toFixed(2)}</span>
                  <span className="text-[#64748B] font-normal">km</span>
                </>
              )}
            </div>
          </div>

          <div className="px-3.5 py-2">
            <div className="text-[11px] text-[#64748B]">Relative velocity</div>
            <div className="font-telemetry text-xs font-semibold text-[#F1F5F9] mt-0.5">
              {topEvent.relativeVelocityKmS.toFixed(2)}{' '}
              <span className="text-[#64748B] font-normal">km/s</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 divide-x divide-[#1E293B] border-b border-[#1E293B] bg-[#070B12]/45">
          <div className="px-3.5 py-2">
            <div className="text-[11px] text-[#64748B]">Optimal Δv</div>
            <div className="font-telemetry text-xs font-semibold text-[#F59E0B] mt-0.5">
              {activeCandidate ? `${activeCandidate.deltaVMps.toFixed(2)} m/s` : '0.00 m/s'}
            </div>
          </div>

          <div className="px-3.5 py-2">
            <div className="text-[11px] text-[#64748B]">Propellant (Isp 220 s)</div>
            <div className="font-telemetry text-xs font-semibold text-[#F1F5F9] mt-0.5">
              {activeCandidate
                ? `${activeCandidate.estimatedFuelCostGrams.toFixed(3)} g`
                : '0.000 g'}
            </div>
          </div>
        </div>

        <dl className="divide-y divide-[#1E293B]/60 text-[11px]">
          <div className="px-3.5 py-1.5 flex items-center justify-between gap-2">
            <dt className="text-[#64748B]">Secondary check</dt>
            <dd className="font-telemetry">
              {topEvent.status === 'SAFE' ? (
                <span className="text-[#10B981] inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                  PASS · Nominal
                </span>
              ) : recommended ? (
                <span className="text-[#10B981] inline-flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                  {rejectedCount > 0
                    ? `PASS · ${rejectedCount} rejected`
                    : 'PASS · 0 New Conflicts'}
                </span>
              ) : (
                <span className="text-[#EF4444]">FAIL · No safe burn</span>
              )}
            </dd>
          </div>

          <div className="px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5">
            <dt className="text-[#64748B]">Clearance margin</dt>
            <dd className="flex items-center gap-1.5 font-telemetry">
              <span
                className={
                  clearanceMarginKm < 0
                    ? 'text-[#EF4444] font-semibold'
                    : clearanceMarginKm < 0.5
                      ? 'text-[#F59E0B] font-semibold'
                      : 'text-[#10B981] font-semibold'
                }
              >
                {clearanceMarginKm >= 0 ? '+' : ''}
                {clearanceMarginKm.toFixed(3)} km
              </span>
              {isTightMargin && (
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded-[4px] bg-[#F59E0B]/14 border border-[#F59E0B]/40 text-[#F59E0B]"
                  title="Typical public TLE positional uncertainty is ~1 km"
                >
                  Tight (&lt;0.5 km TLE noise)
                </span>
              )}
            </dd>
          </div>

          <div className="px-3.5 py-1.5 flex items-center justify-between gap-2 font-telemetry">
            <dt className="font-sans text-[#64748B]">TCA UTC</dt>
            <dd className="text-[#CBD5E1] truncate">
              {topEvent.tcaIso.replace(/\.\d{3}Z$/, 'Z')}
            </dd>
          </div>

          <div className="px-3.5 py-1.5 flex items-center justify-between gap-2 font-telemetry">
            <dt className="font-sans text-[#64748B]">Compute / Envelope</dt>
            <dd className="text-[#CBD5E1]">
              {report.computeTimeMs.toFixed(1)} ms · {topEvent.screeningThresholdKm.toFixed(1)} km
            </dd>
          </div>
        </dl>
      </section>

      {/* Maneuver Candidate Comparison Table */}
      {report.allCandidates.length > 0 && (
        <section className="px-3.5 py-3 border-b border-[#1E293B] flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#CBD5E1]">
              <Flame className="w-3.5 h-3.5 text-[#F59E0B]" strokeWidth={1.75} aria-hidden="true" />
              <span>Maneuver candidates</span>
            </h2>
            <span className="font-telemetry text-[11px] text-[#64748B]">
              {report.allCandidates.length} tested
            </span>
          </div>

          <div className="rounded-md border border-[#1E293B] bg-[#070B12] overflow-hidden">
            <div className="max-h-48 lg:max-h-52 overflow-y-auto overscroll-contain divide-y divide-[#1E293B]">
              {report.allCandidates.map((cand) => {
                const isSelected = activeCandidate?.id === cand.id;
                const isRecommended = recommended?.id === cand.id;
                const isFailSecondary =
                  cand.secondaryCheckStatus === 'FAIL_SECONDARY_CONJUNCTION';
                const isBelowThreshold =
                  cand.newMissDistanceKm <= topEvent.screeningThresholdKm;
                const candMarginKm = cand.newMissDistanceKm - topEvent.screeningThresholdKm;
                const isCandTightMargin =
                  !isFailSecondary && !isBelowThreshold && candMarginKm < 0.5;

                return (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => onSelectCandidate(cand.id)}
                    className={`w-full text-left px-2.5 py-2 transition-[background-color,box-shadow,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.98] flex flex-col gap-1 cursor-pointer ${
                      isFailSecondary
                        ? isSelected
                          ? 'bg-[#EF4444]/16 ring-1 ring-inset ring-[#EF4444]/60'
                          : 'bg-[#EF4444]/8 hover:bg-[#EF4444]/14'
                        : isSelected
                          ? 'bg-[#111A2C] ring-1 ring-inset ring-[#10B981]/60'
                          : 'hover:bg-[#111A2C]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#F1F5F9]">
                        {formatDirection(cand.direction)} ·{' '}
                        <span className="font-telemetry text-[#CBD5E1]">
                          {cand.leadOrbitsBeforeTca} orb
                        </span>
                      </span>

                      <div className="flex items-center gap-1.5">
                        {isRecommended && (
                          <span className="font-telemetry text-[10px] px-1.5 py-0.5 rounded-[4px] bg-[#10B981]/14 border border-[#10B981]/45 text-[#10B981]">
                            Optimal
                          </span>
                        )}
                        {isCandTightMargin && (
                          <span
                            className="font-telemetry text-[10px] px-1.5 py-0.5 rounded-[4px] bg-[#F59E0B]/14 border border-[#F59E0B]/40 text-[#F59E0B]"
                            title="Clearance margin under 0.5 km (typical TLE uncertainty ~1 km)"
                          >
                            &lt;0.5 km margin
                          </span>
                        )}
                        <span
                          className={`font-telemetry text-[10px] font-semibold ${
                            isFailSecondary
                              ? 'text-[#EF4444]'
                              : isBelowThreshold
                                ? 'text-[#F59E0B]'
                                : 'text-[#10B981]'
                          }`}
                        >
                          {isFailSecondary
                            ? 'FAIL SEC'
                            : isBelowThreshold
                              ? 'PASS (below envelope)'
                              : 'PASS'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 font-telemetry text-[11px] text-[#CBD5E1]">
                      <span>{cand.deltaVMps.toFixed(2)} m/s</span>
                      <span>
                        {cand.newMissDistanceKm.toFixed(2)} km{' '}
                        <span
                          className={
                            candMarginKm < 0 || candMarginKm < 0.5
                              ? 'text-[#F59E0B]'
                              : 'text-[#10B981]'
                          }
                        >
                          ({candMarginKm >= 0 ? '+' : ''}
                          {candMarginKm.toFixed(3)} km)
                        </span>
                      </span>
                      <span className="text-[#64748B]">
                        {cand.estimatedFuelCostGrams.toFixed(2)} g
                      </span>
                    </div>

                    {isFailSecondary && cand.secondaryConflictObject && (
                      <div className="text-[10px] text-[#EF4444] font-telemetry truncate">
                        Conflict: {cand.secondaryConflictObject}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* AI Mission Go/No-Go Brief */}
      <section className="px-3.5 py-3 flex flex-col gap-2.5">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#CBD5E1]">
          <FileText className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
          <span>Mission Go/No-Go advisor</span>
        </h2>

        <button
          type="button"
          disabled={isBriefLoading}
          onClick={handleGenerateBrief}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#334155] bg-[#111A2C] hover:bg-[#19243A] text-xs font-medium text-[#F1F5F9] transition-[background-color,border-color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer disabled:opacity-60"
        >
          {isBriefLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <FileCheck2 className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>
            {isBriefLoading ? 'Generating Mission Brief...' : 'Generate Mission Go/No-Go Brief'}
          </span>
        </button>

        {activeBriefError && (
          <div
            role="alert"
            className="p-2.5 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/40 text-[11px] text-[#EF4444] leading-snug"
          >
            {activeBriefError}
          </div>
        )}

        {activeBriefData && (
          <div className="p-3 rounded-md bg-[#070B12] border border-[#1E293B] flex flex-col gap-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span
                className={`font-telemetry text-[10px] font-semibold px-2 py-0.5 rounded-[4px] border ${
                  activeBriefData.brief.decisionRecommendation === 'EXECUTE_MANEUVER'
                    ? 'bg-[#10B981]/14 border-[#10B981]/50 text-[#10B981]'
                    : activeBriefData.brief.decisionRecommendation === 'MONITOR_CLOSELY'
                      ? 'bg-[#F59E0B]/14 border-[#F59E0B]/50 text-[#F59E0B]'
                      : 'bg-[#38BDF8]/14 border-[#38BDF8]/50 text-[#38BDF8]'
                }`}
              >
                {activeBriefData.brief.decisionRecommendation}
              </span>
              {activeBriefData.source && (
                <span className="font-telemetry text-[10px] text-[#64748B]">
                  {activeBriefData.source}
                </span>
              )}
            </div>

            {activeBriefData.warning && (
              <div className="text-[11px] text-[#F59E0B]">{activeBriefData.warning}</div>
            )}

            <p className="text-xs text-[#F1F5F9] leading-relaxed">
              {activeBriefData.brief.executiveSummary}
            </p>

            <div className="text-[11px] text-[#CBD5E1] leading-relaxed border-t border-[#1E293B] pt-2">
              {activeBriefData.brief.tradeoffAnalysis}
            </div>

            {activeBriefData.brief.operationalChecklist.length > 0 && (
              <ul className="flex flex-col gap-1 border-t border-[#1E293B] pt-2 text-[11px] text-[#CBD5E1]">
                {activeBriefData.brief.operationalChecklist.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="font-telemetry text-[#38BDF8] shrink-0">
                      {idx + 1}.
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="p-2 rounded-[4px] bg-[#F59E0B]/10 border border-[#F59E0B]/40 flex items-start gap-2 text-[11px] text-[#F59E0B] leading-snug">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{activeBriefData.brief.uncertaintyCaveat}</span>
            </div>
          </div>
        )}
      </section>
    </aside>
  );
}
