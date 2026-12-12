# PRD: Ephemra — LEO Conjunction Screening & Autonomous $\Delta v$ Maneuver Optimizer

**Nama Produk:** Ephemra  
**Target Arena:** STEM For Tomorrow (Track: Space Engineering and Robotics)  
**Model Arsitektur:** Model A — Mesin Astrodinamika & Optimasi Manuver Deterministik + AI Mission Brief Advisor  

---

## 1. Ringkasan Produk & Akar Masalah

* **One-Liner:** Workbench astrodinamika berbasis browser untuk tim CubeSat dan operator satelit kecil yang memproyeksikan orbit SGP4 dari data TLE nyata, mendeteksi potensi tabrakan (*conjunction*), mencari manuver $\Delta v$ paling hemat bahan bakar, dan memverifikasi ulang keamanan orbit baru terhadap puing sekunder.
* **Masalah Nyata:** Orbit Bumi Rendah (LEO) makin padat oleh satelit aktif dan sampah antariksa. Operator komersial besar mampu membayar sistem mitigasi tabrakan mahal, sementara tim CubeSat universitas dan laboratorium antariksa kecil sering kesulitan memproses data lintasan mentah (TLE / *Conjunction Data Message*) untuk mengambil keputusan manuver menghindar (*collision avoidance*). Membakar $\Delta v$ terlalu besar memangkas umur misi satelit, sementara manuver tanpa verifikasi ulang berisiko memicu tabrakan sekunder dengan objek katalog lain.
* **Cakupan Jujur (Honest Scope):** Data TLE publik tidak menyertakan matriks kovariansi (*covariance matrix*) yang dibutuhkan untuk menghitung probabilitas tabrakan ($P_c$) presisi tingkat penerbangan. Oleh karena itu, Ephemra membedakan secara transparan dua mode input:
  1. **Mode TLE Screening:** Memakai amplop ketidakpastian standar (*assumed uncertainty ellipsoid*, misal radial/in-track/cross-track) sebagai alat skrining awal.
  2. **Mode CDM (Conjunction Data Message):** Menerima input matriks kovariansi eksplisit untuk evaluasi amplop risiko yang lebih presisi.

---

## 2. Batas Keras Arsitektur (Deterministic Astrodynamics vs AI)

Prinsip utama **Ephemra** adalah **nol halusinasi pada fisika orbit, jarak, dan bahan bakar**:

| Komponen | Pelaksana | Tanggung Jawab |
| :--- | :--- | :--- |
| **Orbit Propagator (SGP4)** | **100% Deterministik** (TypeScript + `satellite.js`) | Memproyeksikan posisi ECI $(x, y, z)$ dalam km dan kecepatan $(v_x, v_y, v_z)$ dalam km/s dari data TLE nyata selama jendela 72 jam. |
| **Conjunction & TCA Finder** | **100% Deterministik** (TypeScript Numerical Search) | Memindai jarak relatif antara satelit utama dan katalog objek sekunder, lalu memperhalus *Time of Closest Approach* (TCA) menggunakan *bisection / golden-section search* hingga presisi sub-detik. |
| **$\Delta v$ Maneuver Optimizer** | **100% Deterministik** (TypeScript + RK4 J2 Short-Arc Propagator) | Menguji kandidat impuls $\Delta v$ (prograde, retrograde, radial) pada beberapa *lead time* sebelum TCA, mencari pembakaran paling hemat yang mendorong *miss distance* melampaui ambang aman. |
| **Secondary Conjunction Verifier** | **100% Deterministik** (TypeScript) | Menguji lintasan orbit baru hasil manuver terhadap seluruh objek katalog lain di jendela waktu yang sama untuk memastikan nol tabrakan sekunder. |
| **Mission Go/No-Go Advisor** | **LLM (Structured JSON + Zod)** | **Hanya** membaca laporan numerik terverifikasi dari mesin deterministik untuk menyusun *Mission Go/No-Go Brief* bagi operator (kompromi konsumsi bahan bakar, sisa umur misi, dan prioritas tindakan). **LLM dilarang menghitung koordinat orbit, TCA, atau angka $\Delta v$.** |

---

## 3. Alur Data & Pipeline Astrodinamika

```text
[1. Input: 3 Skenario Preset LEO (TLE/CDM) atau Paste TLE / Fetch CelesTrak Live]
                 |
                 v
[2. TLE & CDM Parser (src/lib/astro/tleParser.ts)]
    Validasi checksum TLE + deteksi mode ketidakpastian (TLE Ellipsoid vs CDM Covariance)
                 |
                 v
[3. SGP4 Propagator & Conjunction Screener (src/lib/astro/)]
    - Propagasi 72 jam (step kasar 60s -> penyaringan jarak < 25 km)
    - Refinement TCA (step 0.5s) -> Miss Distance (km), Relative Velocity (km/s)
                 |
                 v
[4. Interactive 3D Orbital Viewport (Three.js)]
    Render Bumi 3D, lintasan satelit utama, lintasan puing, & amplop risiko merah di titik TCA
                 |
                 v
[5. Deterministic Delta-V Optimizer & Secondary Verifier (src/lib/astro/maneuverOptimizer.ts)]
    - Uji grid impuls Delta-V (Prograde / Retrograde / Radial) di t_burn = TCA - k * T_orbit
    - Propagasi orbit baru (RK4 dengan perturbasi J2) -> ukur New Miss Distance
    - Verifikasi Sekunder: cek lintasan baru vs seluruh objek katalog lain -> PASS / FAIL
                 |
                 v
[6. AI Mission Go/No-Go Advisor (/api/mission-brief)]
    Input: ConjunctionReport + ManeuverSolution terverifikasi
    Output: Ringkasan keputusan misi terstruktur (Zod)
```

---

## 4. Skema Data Inti (`src/types/ephemra.ts`)

```typescript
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
  leadOrbitsBeforeTca: number;   // Misal: 0.5, 1.0, 1.5 orbit
  direction: 'prograde' | 'retrograde' | 'radial_out' | 'radial_in';
  deltaVMps: number;             // Meter per detik (m/s)
  newMissDistanceKm: number;
  secondaryCheckStatus: 'PASS' | 'FAIL_SECONDARY_CONJUNCTION';
  secondaryConflictObject?: string;
  estimatedFuelCostGrams: number; // Dihitung via persamaan roket Tsiolkovsky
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
  uncertaintyCaveat: string;     // Wajib mengingatkan batas TLE jika mode = tle_assumed_ellipsoid
}
```

---

## 5. Tata Letak Aplikasi (App-First, Zero-Login)

URL utama (`/`) langsung membuka **Orbital Mission Control Workspace** tanpa halaman login dan tanpa landing page marketing panjang.

* **Top Bar (48px):** Logo **Ephemra** | 3 Tab (`Mission Control`, `Benchmark & Validation`, `Architecture`) | Indikator Mode Ketidakpastian (`TLE Screening` / `CDM`) + Link GitHub.
* **Mission Control Workspace (Full-Bleed 3D Viewport + Telemetry Sidebars):**
  * **Panel Kiri (Catalog & Screening Input, ~290px):**
    * **3 Tombol 1-Click Scenario** (cached lokal agar instan):
      1. *CubeSat vs Cosmos Debris (Critical 0.42 km)* — memicu rekomendasi manuver $\Delta v$ optimal.
      2. *Crowded LEO Shell (Secondary Conflict)* — menunjukkan kandidat manuver pertama ditolak oleh *Secondary Verifier* karena mendekati puing lain, lalu mesin memilih kandidat aman kedua.
      3. *Nominal Safe Pass (18.5 km)* — bukti nol *false positive*.
    * Input *Paste Custom TLE* (atau tombol *Fetch Live CelesTrak Sample*) + pengaturan ambang jarak aman (*Screening Threshold*, default `5.0 km`) dan massa satelit untuk estimasi bahan bakar Tsiolkovsky.
  * **Area Tengah (Interactive 3D Orbital Viewport):**
    * Kanvas Three.js 3D Bumi (tekstur gelap/wireframe presisi) dengan `OrbitControls`.
    * Lintasan orbit satelit utama (putih/cyan), lintasan objek sekunder (oranye/merah), zona amplop konjungsi di titik TCA, dan garis lintasan baru hasil manuver $\Delta v$ (hijau solid).
    * **Bottom Time Scrubber:** Slider waktu mendekati TCA (`T-90m` sampai `T+30m`) dengan tombol Play/Pause dan tombol lompat langsung **`Jump to TCA`**.
  * **Panel Kanan (Conjunction Verdict, $\Delta v$ Optimizer & AI Brief, ~340px):**
    * Kartu status besar: **`CRITICAL CONJUNCTION`** -> **`MANEUVER VERIFIED (SAFE)`**.
    * Metrik presisi: *Miss Distance* (`0.42 km -> 6.84 km`), *Relative Velocity* (`11.2 km/s`), *Optimal $\Delta v$* (`0.18 m/s`), *Secondary Check* (`PASS — 0 New Conflicts`), dan waktu komputasi (`ms`).
    * Tabel perbandingan kandidat manuver (menampilkan kandidat yang ditolak secara transparan).
    * Tombol **`Generate Mission Go/No-Go Brief`** (memanggil AI Advisor).
* **Tab Benchmark & Validation:** Tabel pengujian pada 6 skenario konjungsi (latensi propagasi SGP4, latensi pencarian TCA, akurasi *miss distance*, jumlah kandidat $\Delta v$ yang diuji, serta 1 kasus jujur keterbatasan TLE tanpa kovariansi).

---

## 6. Tech Stack & Struktur Folder

* **Framework:** Next.js (App Router) + React + TypeScript
* **Styling:** Tailwind CSS + Lucide Icons
* **3D & Astrodynamics:** Three.js (`three`, `@types/three`, `OrbitControls`) + `satellite.js` (`@types/satellite.js`)
* **AI & Schema:** Gemini API (Structured JSON Output) + `zod`
* **Deploy:** Vercel (`main` -> Production, `dev` -> Preview)

```text
Ephemra/
├── public/
│   └── presets/                 # 3 skenario TLE/CDM LEO siap pakai (zero-timeout)
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── celestrak/route.ts        # Proxy opsional fetch TLE aktif CelesTrak
│   │   │   └── mission-brief/route.ts    # AI Mission Go/No-Go Advisor (Zod)
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   └── page.tsx             # App-First Mission Control
│   ├── components/
│   │   ├── layout/TopNav.tsx
│   │   ├── mission/
│   │   │   ├── OrbitalViewport.tsx       # Three.js 3D Earth, Orbits, TCA Envelope
│   │   │   ├── TimeScrubberDock.tsx      # Scrubber menuju TCA + Jump to TCA
│   │   │   ├── CatalogInputPanel.tsx     # 3 Presets, Custom TLE, Threshold Config
│   │   │   └── ManeuverPanel.tsx         # Verdict, Delta-V Table, Secondary Check, AI Brief
│   │   ├── benchmark/BenchmarkView.tsx
│   │   └── architecture/ArchitectureView.tsx
│   ├── lib/
│   │   ├── astro/
│   │   │   ├── tleParser.ts              # Validasi & parsing TLE/CDM
│   │   │   ├── sgp4Propagator.ts         # Wrapper satellite.js (ECI km & km/s)
│   │   │   ├── conjunctionFinder.ts      # Coarse scan + golden-section TCA refinement
│   │   │   ├── rk4J2Propagator.ts        # Propagator RK4 + perturbasi J2 untuk orbit pasca-burn
│   │   │   └── maneuverOptimizer.ts      # Grid search Delta-V + Tsiolkovsky + Secondary Verifier
│   │   └── ai/
│   │       └── missionPrompt.ts          # Prompt ketat + Zod schema Mission Brief
│   ├── data/benchmarkData.ts
│   └── types/ephemra.ts
├── AGENTS.md
├── DESIGN.md
├── PRD.md
└── TASKS.md
```

---

## 7. Strategi Git & Branching (3-Layer Lean Solo Git)

1. **`main` (Production / Link Juri):** Terhubung ke Vercel Production. **Dilarang push kode mentah langsung ke `main`.** Hanya terima *merge* dari `dev` setelah lolos `npx tsc --noEmit`, `npm run build`, dan verifikasi 3D viewport.
2. **`dev` (Integration / Staging):** Branch kerja harian dengan Vercel Preview URL otomatis.
3. **`exp/<nama-eksperimen>` (Branch Eksperimen):** Buat dari `dev` khusus modul berisiko:
   * `exp/sgp4-tca-finder` (uji akurasi propagasi SGP4 & refinement TCA)
   * `exp/rk4-deltav-optimizer` (uji akurasi propagator RK4 J2 & verifikasi tabrakan sekunder)
   * `exp/threejs-orbital-view` (uji rendering 3D Bumi, skala ECI ke Three.js, & animasi scrubber)
   * Jika sukses, *squash merge* ke `dev`.

### Konvensi Commit
Gunakan **Conventional Commits**:
`chore:`, `feat(astro):`, `feat(optimizer):`, `feat(3d):`, `feat(ai):`, `fix(orbit):`, `bench:`, `docs:`