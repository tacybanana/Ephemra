# Ephemra

**Browser-native LEO conjunction screening and autonomous Δv maneuver optimizer.**
Built for STEM For Tomorrow — Space Engineering and Robotics.

Ephemra screens two-line element sets (TLEs) for close approaches over 72 hours with SGP4. It finds the time of closest approach (TCA), models candidate burns with RK4 + J2, and recommends the lowest-Δv candidate that clears the primary threshold and passes post-burn screening against the other catalog objects it can propagate. An optional AI advisor turns the engine's results into a Mission Go/No-Go brief.

The app opens straight into Mission Control at `/`. No login, no landing page.

| Information | Details |
|---|---|
| Competition | STEM For Tomorrow |
| Track | Space Engineering and Robotics |
| Category | Web Application (Browser-Native Astrodynamics Workbench) |
| Architecture | Deterministic SGP4 / RK4 J2 Engine + Optional Zod-Validated AI Advisor |
| Repository | [tacybanana/Ephemra](https://github.com/tacybanana/Ephemra) |

## Product capabilities

The workspace has three views, switched from the top navigation on `/`.

**Mission Control (`/`).** App-first, zero-login console:

- Interactive Three.js 3D orbital viewport: dual-tier Earth graticule, primary / debris / maneuver arcs, TCA envelope, conjunction chord, and a `25× Visual` / `1× True ECI` separation toggle.
- Precision time scrubber from `T-90m` to `T+30m` around TCA.
- Three one-click LEO presets, custom TLE paste, and live CelesTrak GP fetch through `/api/celestrak` with a 2-hour per-group TTL cache.
- Candidate comparison table with clearance margins and a tight-margin warning for candidates that pass both checks and clear the primary threshold by less than 0.5 km.
- Live AI Mission Go/No-Go Brief via `/api/mission-brief`, with per-IP rate limiting, a 256 KB UTF-8 payload guard, a SHA-256 keyed brief cache, and a deterministic fallback brief.

**Benchmark & Validation.** Reproducible 6-scenario verification matrix (see below). Each row opens in Mission Control with one click via **Load in Mission Control**.

**Architecture.** Interactive technical reference for the deterministic-vs-AI boundary, the governing J2 acceleration and Tsiolkovsky equations, and the limits of TLE data versus CDMs.

## Architecture: deterministic astrodynamics vs AI advisor

```
TLE presets / pasted TLE / CelesTrak proxy
        │
        ▼
┌──────────────── 100% deterministic TypeScript (src/lib/astro) ────────────────┐
│ tleParser.ts          parse + checksum-validate TLEs, optional CDM structure  │
│ sgp4Propagator.ts     SGP4 (satellite.js) → ECI state vector (km, km/s)       │
│ conjunctionFinder.ts  72 h coarse scan @ 60 s, golden-section TCA to 0.05 s   │
│ rk4J2Propagator.ts    RK4 integrator, μ + J2 zonal term, impulsive Δv         │
│ maneuverOptimizer.ts  Δv grid + Tsiolkovsky fuel + Secondary Verifier         │
│ orbitSampler.ts       orbit polylines for the 3D viewport                     │
└───────────────────────────────────┬───────────────────────────────────────────┘
                                    │ ConjunctionAnalysisReport (numbers only)
                                    ▼
┌──────────── AI Mission Go/No-Go Advisor (src/app/api/mission-brief) ──────────┐
│ Input validated with Zod → Gemini → output validated with Zod                 │
│ (MissionBriefOutput) and checked to cite the engine's miss distance and Δv.   │
│ No GEMINI_API_KEY, schema failure, or network error → deterministic fallback  │
│ brief built from the same verified telemetry.                                  │
└───────────────────────────────────────────────────────────────────────────────┘
```

Constants: μ = 398600.4418 km³/s², J2 = 1.08262668 × 10⁻³, R_E = 6378.137 km, g0 = 9.80665 m/s².

**Maneuver search.** Burns at 0.5, 1.0 and 1.5 orbits before TCA, in four directions (prograde, retrograde, radial-out, radial-in), sized 0.1 / 0.25 / 0.5 / 1.0 / 2.0 m/s. Each candidate is propagated through TCA with RK4 + J2. Fuel uses the Tsiolkovsky equation `m_prop = m_sat · (1 − exp(−Δv / (Isp · g0)))` with a default Isp of 220 s.

**Secondary Verifier.** To qualify for recommendation, a candidate must clear the primary threshold and pass secondary screening from the burn to the end of the analysis window. The verifier skips the primary satellite, the original threat, and any secondary that fails SGP4 setup or propagation during grid sampling or refinement. A detected approach at or below the screening threshold yields `FAIL_SECONDARY_CONJUNCTION`. The engine recommends the lowest-Δv candidate that passes both checks, if one exists.

**The LLM never computes orbits, TCA, or Δv.** It only reads the finished report. The CelesTrak route (`/api/celestrak`) is a thin proxy for public GP TLEs that returns a clean error when the upstream fails.

## Scientific honesty: TLE vs CDM

Public TLEs carry **no covariance matrix**, and SGP4 position error for LEO objects is commonly kilometres and grows with TLE age. Without covariance, a flight-grade collision probability (Pc) cannot be computed honestly.

Ephemra therefore:

- labels every TLE-based report `uncertaintyMode: 'tle_assumed_ellipsoid'`;
- attaches a mandatory `uncertaintyCaveat` to the report and to the AI brief;
- reports geometric screening (miss distance against a threshold), not Pc.

A flight Go/No-Go needs a Conjunction Data Message (CDM) with per-object covariance from the owner/operator or a screening provider (for example CDMs distributed via Space-Track). Scenario 6 below exists to show this boundary.

All preset TLEs are **synthetic and illustrative**, built for deterministic validation. They are not live catalog observations.

## Verified benchmark (6 scenarios)

Generated by `scripts/run-benchmark.mjs` from real engine runs and stored in `src/data/benchmarkData.ts` (measured 2026-12-13, single-threaded Node v22.20.0, Intel i7-13650HX, Windows). Every scenario: 72 h window, `tle_assumed_ellipsoid`, 0 LLM calls. Compute time varies by machine. Distances, Δv, fuel and candidate counts are deterministic.

| # | Scenario | Objects | Threshold | Mass | Pre miss | Rel. vel. | Status | Recommended burn | Post miss | Fuel | Candidates / secondary-rejected | Compute |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Critical Conjunction | 1 | 5 km | 4 kg | 0.409 km | 12.01 km/s | CRITICAL → CLEARED | 0.5 m/s retrograde, 1.5 orbits before TCA | 8.003 km | 0.93 g | 12 / 0 | 122.6 ms |
| 2 | Crowded LEO Shell (secondary conflict) | 4 | 5 km | 4 kg | 0.489 km | 11.21 km/s | CRITICAL → CLEARED | 0.5 m/s retrograde, 1.5 orbits | 8.173 km | 0.93 g | 19 / 7 | 504.8 ms |
| 3 | Nominal Safe Pass (zero false positive) | 1 | 5 km | 4 kg | 16.797 km | 10.56 km/s | SAFE → NO_ACTION | none | 16.797 km | — | 0 / 0 | 23.4 ms |
| 4 | High-Mass 150 kg Bus, 8 km screening | 1 | 8 km | 150 kg | 0.409 km | 12.01 km/s | CRITICAL → CLEARED | 0.5 m/s retrograde, 1.5 orbits | 8.003 km | 34.76 g | 12 / 0 | 62.8 ms |
| 5 | Multi-Debris Shell, strict 6 km | 4 | 6 km | 24 kg | 0.489 km | 11.21 km/s | CRITICAL → CLEARED | 0.5 m/s retrograde, 1.5 orbits | 8.173 km | 5.56 g | 16 / 6 | 434.9 ms |
| 6 | **Boundary case: TLE without covariance** | 3 | 10 km | 4 kg | 9.114 km | 9.23 km/s | WARNING → CLEARED | 0.25 m/s retrograde, 1.5 orbits | 13.953 km | 0.46 g | 14 / 2 | 323 ms |

**Scenario 6, honest boundary.** The 9.1 km pass sits just inside a widened 10 km envelope. Given kilometre-level TLE error, the true miss could fall on either side of it. Ephemra flags it as WARNING and finds a cheap clearing burn, but states no Pc and recommends obtaining a CDM before committing propellant.

In Scenario 2, the Secondary Verifier rejected 7 of 19 candidates for modeled threshold violations involving other debris objects. A single-pair screen would miss those approaches.

Every row can be opened from the **Benchmark & Validation** tab with **Load in Mission Control**.

## Where Ephemra fits: CelesTrak SOCRATES and Orekit

| | CelesTrak SOCRATES | Orekit | Ephemra |
|---|---|---|---|
| What it is | Published conjunction reports for the public catalog | Java flight-dynamics library | Browser workbench for one team's satellite |
| Your own satellite / custom TLE | Catalog objects only | Yes, through code | Paste TLEs to run a custom screen |
| Avoidance maneuver | No | Building blocks; you write the optimizer | Built-in Δv search with fuel cost |
| Secondary check of the new orbit | No | You write it | Built-in, from burn to window end for propagatable secondaries |
| Setup | None (web reports) | JVM project, physics data, programming | Open the page |
| Pc / covariance | Computes probabilities with stated assumptions | Full support given covariance | Not claimed from TLEs (see above) |

SOCRATES publishes close approaches. Orekit provides building blocks for flight-dynamics pipelines. Ephemra lets university CubeSat and small-sat teams compare modeled burns, estimated propellant costs, and secondary screening results in the browser. A passing result means the verifier detected no threshold violation among the secondary trajectories it evaluated. Operational decisions still require operator-grade screening with CDMs.

## Local development

Requirements: Node.js 22.18+ (the verify and benchmark scripts import TypeScript directly via native type stripping).

```bash
npm install
```

Optional `.env.local` for the AI advisor. Without it, `/api/mission-brief` returns the deterministic fallback brief.

```bash
GEMINI_API_KEY=your-key        # server-side only, never exposed to the browser
GEMINI_MODEL=gemini-2.5-flash  # optional, this is the default
```

Run and build:

```bash
npm run dev        # http://localhost:3000
npm run build
```

Verification:

```bash
npx tsc --noEmit
npm run lint
npm run verify:stage1   # TLE parser + SGP4 propagator
npm run verify:stage2   # conjunction finder on the 3 presets
npm run verify:stage3   # RK4 J2 propagator + impulsive Δv
npm run verify:stage4   # maneuver optimizer + Secondary Verifier
npm run verify:stage5   # mission brief Zod contracts, fallback, CelesTrak proxy errors
node --no-warnings scripts/run-benchmark.mjs   # regenerates src/data/benchmarkData.ts
```

## Keyboard shortcuts (Mission Control)

| Key | Action |
|---|---|
| `Space` | Play / pause the time scrubber |
| `T` | Jump to TCA |
| `R` | Reset the 3D camera |

Shortcuts are ignored while typing in an input field.

## Project structure

```
Ephemra/
├── public/
│   └── presets/                     synthetic LEO conjunction presets
│       ├── preset-1-critical-conjunction.json
│       ├── preset-2-crowded-shell.json
│       └── preset-3-nominal-safe-pass.json
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── celestrak/route.ts       public GP TLE proxy
│   │   │   └── mission-brief/route.ts   AI Go/No-Go advisor (only LLM call site)
│   │   ├── layout.tsx
│   │   ├── page.tsx                     Mission Control / Benchmark / Architecture
│   │   └── globals.css
│   ├── components/
│   │   ├── architecture/ArchitectureView.tsx
│   │   ├── benchmark/BenchmarkView.tsx
│   │   ├── layout/TopNav.tsx
│   │   └── mission/
│   │       ├── CatalogInputPanel.tsx
│   │       ├── ManeuverPanel.tsx
│   │       ├── OrbitalViewport.tsx
│   │       └── TimeScrubberDock.tsx
│   ├── lib/
│   │   ├── ai/missionPrompt.ts
│   │   └── astro/
│   │       ├── celestrakCache.ts
│   │       ├── conjunctionFinder.ts
│   │       ├── maneuverOptimizer.ts
│   │       ├── orbitSampler.ts
│   │       ├── rk4J2Propagator.ts
│   │       ├── sgp4Propagator.ts
│   │       └── tleParser.ts
│   ├── data/benchmarkData.ts            generated by scripts/run-benchmark.mjs
│   └── types/ephemra.ts
├── scripts/
│   ├── run-benchmark.mjs
│   └── verify-stage1.mjs … verify-stage5.mjs
└── docs/
    ├── PRD.md
    ├── DESIGN.md
    └── TASKS.md
```

## Data provenance and assets

| Asset | Source | Notes |
|---|---|---|
| LEO conjunction presets (`public/presets/*.json`) | Synthetic, crafted for this project | Built for deterministic validation. Not live catalog observations. |
| Live public orbital elements (`/api/celestrak`) | [CelesTrak](https://celestrak.org/) public GP TLE feeds | Fetched on demand, with a 2-hour per-group fair-use TTL cache. |
| Typography | `Inter` and `JetBrains Mono` via `next/font/google` | SIL Open Font License 1.1. |

## Third-party libraries and services

- [Next.js](https://nextjs.org/), [React](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), and [Tailwind CSS](https://tailwindcss.com/) for the application framework and styling.
- [Three.js](https://threejs.org/), [`satellite.js`](https://github.com/shashwatak/satellite-js), [Zod](https://zod.dev/), and [Lucide](https://lucide.dev/) for 3D orbital rendering, SGP4 propagation, runtime schema validation, and functional iconography.
- [Google Gemini](https://ai.google.dev/) via `@google/genai` (optional server-side Mission Brief advisor) and [CelesTrak](https://celestrak.org/) (public GP TLE proxy).
- [Vercel](https://vercel.com/) and [ESLint](https://eslint.org/) for deployment and code quality.

Direct dependency versions are listed in `package.json`, and transitive dependencies are locked in `package-lock.json`. Third-party library copyrights and licenses remain with their respective owners.
