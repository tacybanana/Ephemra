import {
  ArrowDown,
  ArrowRight,
  Cpu,
  FileCheck2,
  Layers,
  Scale,
  ShieldCheck,
  Sigma,
  type LucideIcon,
} from 'lucide-react';

const ENGINE_STAGES = [
  { file: 'tleParser.ts', role: 'TLE checksum + CDM covariance parse' },
  { file: 'sgp4Propagator.ts', role: 'SGP4 TEME state vectors' },
  { file: 'conjunctionFinder.ts', role: '72 h screen, golden-section TCA' },
  { file: 'rk4J2Propagator.ts', role: 'RK4 two-body + J2 post-burn arc' },
  { file: 'maneuverOptimizer.ts', role: 'Δv grid + secondary verifier' },
] as const;

const ADVISOR_STAGES = [
  { file: 'POST /api/mission-brief', role: 'Receives verified analysis report' },
  { file: 'missionPrompt.ts', role: 'Prompt grounded on engine numbers only' },
  { file: 'Zod schema', role: 'Rejects invalid or uncited output' },
  { file: 'Deterministic fallback', role: 'Brief built from telemetry if LLM fails' },
] as const;

const EQUATIONS = [
  {
    title: 'Two-body + J2 acceleration (RK4, 10 s step)',
    lines: [
      'a = −μ r / |r|³ + a_J2',
      'k = −(3/2) J2 μ R_E² / r⁵',
      'a_J2,x = k · x (1 − 5 z²/r²)',
      'a_J2,y = k · y (1 − 5 z²/r²)',
      'a_J2,z = k · z (3 − 5 z²/r²)',
    ],
    constants: ['μ   = 398600.4418 km³/s²', 'J2  = 1.08262668 × 10⁻³', 'R_E = 6378.137 km'],
  },
  {
    title: 'Tsiolkovsky propellant mass',
    lines: ['m_prop = m₀ (1 − e^(−Δv / (I_sp g₀)))'],
    constants: ['I_sp = 220 s (default)', 'g₀   = 9.80665 m/s²', 'Δv in m/s, m₀ in kg, m_prop in g'],
  },
  {
    title: 'Golden-section TCA refinement',
    lines: [
      'coarse SGP4 scan: Δt = 60 s, 72 h window',
      'bracket [t_i−1, t_i+1] around each local minimum',
      'shrink by φ⁻¹ = 0.6180339887 until |b − a| ≤ 0.05 s',
    ],
    constants: ['critical ≤ min(1 km, 0.25 × envelope)', 'warning ≤ screening envelope'],
  },
] as const;

const HONESTY_ROWS = [
  ['Input source', 'Public TLE (CelesTrak / Space-Track GP)', 'Conjunction Data Message from screening provider'],
  ['Position uncertainty', 'None supplied; error grows with TLE age', 'Per-object RTN covariance (6×6 or larger) at TCA'],
  ['Ephemra mode label', 'tle_assumed_ellipsoid', 'cdm_covariance'],
  ['Collision probability (Pc)', 'Not computed', 'Computable from combined covariance'],
  ['Valid use', 'Screening, triage, maneuver what-if', 'Flight-grade Go/No-Go with operator review'],
] as const;

const POSITIONING_ROWS = [
  ['Delivery', 'Public web report tables', 'Java library, integrate in code', 'Browser workbench, zero install'],
  ['Interactive 3D conjunction view', 'No', 'No (bring your own UI)', 'Yes'],
  ['Δv avoidance optimization', 'No', 'Building blocks to implement', 'RK4 J2 grid, Tsiolkovsky fuel'],
  ['Secondary conjunction check of burn', 'No', 'Implement yourself', 'Full catalog re-screen per candidate'],
  ['Operational brief', 'No', 'No', 'AI advisor, Zod-validated, grounded'],
  ['Fidelity ceiling', 'Full public catalog screening', 'High-fidelity force models', 'SGP4 + J2 only, small preset catalogs'],
] as const;

function SectionTitle({ icon: Icon, children, id }: { icon: LucideIcon; children: React.ReactNode; id: string }) {
  return (
    <h2 id={id} className="flex items-center gap-2 text-sm font-semibold text-[#f1f5f9]">
      <Icon aria-hidden className="h-4 w-4 text-[#38bdf8]" strokeWidth={1.75} />
      {children}
    </h2>
  );
}

function StageList({ stages, accent }: { stages: readonly { file: string; role: string }[]; accent: string }) {
  return (
    <ol className="divide-y divide-[#1e293b] rounded-md border border-[#1e293b] bg-[#070b12]">
      {stages.map((stage, i) => (
        <li key={stage.file} className="flex items-start gap-3 px-3 py-2">
          <span className="font-telemetry text-[11px] text-[#64748b] pt-0.5 shrink-0">
            {String(i + 1).padStart(2, '0')}
          </span>
          <div className="min-w-0">
            <div className={`font-telemetry text-xs font-medium ${accent}`}>{stage.file}</div>
            <div className="text-xs text-[#cbd5e1] mt-0.5">{stage.role}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function ComparisonTable({ head, rows, highlightLast }: { head: readonly string[]; rows: readonly (readonly string[])[]; highlightLast?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-[#1e293b] text-xs text-[#94a3b8]">
            {head.map((h, i) => (
              <th key={h} scope="col" className={`px-3 py-2 font-medium ${highlightLast && i === head.length - 1 ? 'text-[#38bdf8]' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1e293b]">
          {rows.map(([label, ...cells]) => (
            <tr key={label}>
              <th scope="row" className="px-3 py-2 font-medium text-[#f1f5f9]">{label}</th>
              {cells.map((cell, i) => (
                <td
                  key={i}
                  className={`px-3 py-2 ${highlightLast && i === cells.length - 1 ? 'text-[#f1f5f9]' : 'text-[#cbd5e1]'} ${cell.includes('_') ? 'font-telemetry text-xs' : ''}`}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ArchitectureView() {
  return (
    <section className="h-full w-full overflow-y-auto overscroll-contain bg-[#070b12]" aria-labelledby="architecture-title">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-5 p-3.5 sm:p-4 md:p-6">
        <h1 id="architecture-title" className="flex items-center gap-2 text-base sm:text-lg font-semibold tracking-[-0.01em] text-[#f1f5f9]">
          <Layers aria-hidden className="h-5 w-5 text-[#38bdf8]" strokeWidth={1.75} />
          Architecture
        </h1>

        <section className="ephemra-surface flex flex-col gap-3.5 rounded-lg p-4" aria-labelledby="boundary-diagram">
          <SectionTitle icon={ShieldCheck} id="boundary-diagram">Hard architecture boundary</SectionTitle>
          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[1fr_auto_1fr]">
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-xs font-semibold text-[#38bdf8]">
                  <Cpu aria-hidden className="h-4 w-4" strokeWidth={1.75} />
                  Deterministic astrodynamics engine
                </h3>
                <span className="font-telemetry rounded-[4px] border border-[#38bdf8]/40 bg-[#38bdf8]/10 px-1.5 py-0.5 text-[11px] text-[#38bdf8]">
                  TypeScript · 0 LLM calls
                </span>
              </div>
              <StageList stages={ENGINE_STAGES} accent="text-[#38bdf8]" />
            </div>

            <div className="flex flex-row items-center justify-center gap-2 py-2 lg:flex-col lg:py-16">
              <span className="font-telemetry text-[11px] text-[#94a3b8]">Verified numbers only</span>
              <ArrowRight aria-hidden className="hidden h-4 w-4 text-[#10b981] lg:block" strokeWidth={1.75} />
              <ArrowDown aria-hidden className="h-4 w-4 text-[#10b981] lg:hidden" strokeWidth={1.75} />
            </div>

            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-xs font-semibold text-[#10b981]">
                  <FileCheck2 aria-hidden className="h-4 w-4" strokeWidth={1.75} />
                  AI mission Go/No-Go advisor
                </h3>
                <span className="font-telemetry rounded-[4px] border border-[#10b981]/40 bg-[#10b981]/10 px-1.5 py-0.5 text-[11px] text-[#10b981]">
                  Read-only on physics
                </span>
              </div>
              <StageList stages={ADVISOR_STAGES} accent="text-[#10b981]" />
            </div>
          </div>
        </section>

        <section className="flex flex-col gap-3" aria-labelledby="equations-title">
          <SectionTitle icon={Sigma} id="equations-title">Governing physics &amp; numerics</SectionTitle>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {EQUATIONS.map((eq) => (
              <article key={eq.title} className="ephemra-surface flex flex-col gap-2.5 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-[#f1f5f9]">{eq.title}</h3>
                <pre className="font-telemetry overflow-x-auto whitespace-pre rounded-md border border-[#1e293b] bg-[#070b12] p-3 text-xs leading-relaxed text-[#38bdf8]">
                  {eq.lines.join('\n')}
                </pre>
                <pre className="font-telemetry overflow-x-auto whitespace-pre text-xs leading-relaxed text-[#cbd5e1]">
                  {eq.constants.join('\n')}
                </pre>
              </article>
            ))}
          </div>
        </section>

        <section className="ephemra-surface flex flex-col gap-3 rounded-lg p-4" aria-labelledby="honesty-title">
          <SectionTitle icon={Scale} id="honesty-title">TLE screening vs CDM covariance</SectionTitle>
          <ComparisonTable head={['Property', 'TLE screening (current)', 'CDM covariance']} rows={HONESTY_ROWS} />
        </section>

        <section className="ephemra-surface flex flex-col gap-3 rounded-lg p-4" aria-labelledby="positioning-title">
          <SectionTitle icon={Layers} id="positioning-title">Positioning vs existing tools</SectionTitle>
          <ComparisonTable head={['Capability', 'CelesTrak SOCRATES', 'Orekit', 'Ephemra']} rows={POSITIONING_ROWS} highlightLast />
        </section>
      </div>
    </section>
  );
}
