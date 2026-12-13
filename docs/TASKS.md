# TASKS.md — Daftar Tugas Eksekusi Ephemra (Terstruktur per Fase)

Gunakan file ini bersama `AGENTS.md`, `PRD.md`, dan `DESIGN.md`. Selesaikan satu tugas per sesi dan centang hanya setelah lulus verifikasi (`npx tsc --noEmit` + tes fungsional).

## Fase 0: Setup Repositori & Pondasi Proyek

* \[x\] Init proyek Next.js (App Router, TypeScript, Tailwind CSS) + install dependensi inti: `three`, `@types/three`, `satellite.js`, `@types/satellite.js`, `zod`, `lucide-react`, `@google/genai`.
* \[x\] Setup branch `main` (Vercel Production) dan `dev` (`git checkout -b dev && git push -u origin dev`).
* \[x\] Salin kontrak tipe data lengkap ke `src/types/ephemra.ts`.
* \[x\] Terapkan sistem desain *Aerospace Mission Control* dari `DESIGN.md` ke `src/app/globals.css` dan `src/app/layout.tsx` (load font sans + monospace).
* \[x\] Commit awal di `dev`: `chore: init ephemra nextjs threejs satellitejs structure`.

## Fase 1: Propagator SGP4 & Conjunction TCA Finder (Deterministik)

*Branch: `exp/sgp4-tca-finder` (dari `dev`) -> squash merge ke `dev`*

* \[x\] Buat `src/lib/astro/tleParser.ts` (parsing & validasi format TLE 2-baris serta struktur CDM opsional).
* \[x\] Buat `src/lib/astro/sgp4Propagator.ts` menggunakan `satellite.js` untuk mengembalikan `StateVectorEci` (posisi km & kecepatan km/s) pada timestamp UTC tertentu.
* \[x\] Buat `src/lib/astro/conjunctionFinder.ts`:
  * \[x\] Lakukan *coarse scan* selama 72 jam (step 60 detik) untuk menyaring pasangan objek yang mendekati `< 25 km`.
  * \[x\] Lakukan *fine refinement* (*golden-section / bisection search*) di sekitar titik minimum untuk menemukan `tcaIso`, `missDistanceKm`, dan `relativeVelocityKmS`.
* \[x\] Siapkan 3 file skenario preset LEO di `public/presets/` (1. *Critical Conjunction*, 2. *Crowded Shell with Secondary Conflict*, 3. *Nominal Safe Pass*).
* \[x\] **Verifikasi Fase 1:** Jalankan `conjunctionFinder` pada 3 preset; pastikan Preset 1 terdeteksi `CRITICAL`, Preset 3 `SAFE`, dan waktu hitung tercatat dalam milidetik.

## Fase 2: Propagator RK4 J2, $\Delta v$ Optimizer & Secondary Verifier

*Branch: `exp/rk4-deltav-optimizer` (dari `dev`) -> squash merge ke `dev`*

* \[x\] Buat `src/lib/astro/rk4J2Propagator.ts` (integrator numerik Runge-Kutta orde 4 dengan gravitasi Bumi $\mu$ dan perturbasi zonal $J_2$) untuk mempropagasi *state vector* satelit setelah menerima impuls $\Delta v$ di titik `t_burn`.
* \[x\] Buat `src/lib/astro/maneuverOptimizer.ts`:
  * \[x\] Hitung kandidat impuls $\Delta v$ (prograde, retrograde, radial) pada *lead time* `0.5`, `1.0`, dan `1.5` orbit sebelum TCA.
  * \[x\] Hitung `newMissDistanceKm` di sekitar TCA dan estimasi konsumsi bahan bakar (`estimatedFuelCostGrams`) memakai persamaan roket Tsiolkovsky.
  * \[x\] Jalankan **Secondary Conjunction Verifier** terhadap seluruh objek sekunder lain di katalog preset; tandai kandidat yang memicu konflik baru sebagai `FAIL_SECONDARY_CONJUNCTION`.
  * \[x\] Pilih kandidat `PASS` dengan `deltaVMps` paling rendah sebagai `recommendedManeuver`.
* \[x\] **Verifikasi Fase 2:** Uji pada Preset 2 (*Crowded Shell*); pastikan minimal 1 kandidat ditolak oleh *Secondary Verifier* dan sistem memilih kandidat aman berikutnya.

## Fase 3: AI Mission Brief Advisor & Proxy CelesTrak

*Branch: `dev`*

* \[x\] Buat `src/lib/ai/missionPrompt.ts` (system prompt ketat + Zod schema `MissionBriefOutput`, wajib menyertakan `uncertaintyCaveat` bila memakai TLE).
* \[x\] Buat `src/app/api/mission-brief/route.ts` yang menerima `ConjunctionAnalysisReport` dan mengembalikan *Mission Go/No-Go Brief* terstruktur.
* \[x\] Buat `src/app/api/celestrak/route.ts` (opsional proxy fetch TLE aktif dari CelesTrak dengan fallback error bersih).
* \[x\] **Verifikasi Fase 3:** Tes endpoint `/api/mission-brief` dengan laporan Preset 1; pastikan output lolos validasi Zod dan merujuk tepat pada angka `missDistanceKm` serta `deltaVMps` dari mesin.

## Fase 4: 3D Orbital Viewport & Mission Control UI

*Branch: `exp/threejs-orbital-view` (dari `dev`) -> squash merge ke `dev`*

* \[x\] Bangun `TopNav.tsx` (Logo **Ephemra**, 3 tab: `Mission Control`, `Benchmark & Validation`, `Architecture`, indikator mode TLE/CDM, link GitHub).
* \[x\] Bangun `OrbitalViewport.tsx` (Three.js):
  * \[x\] Render bola Bumi 3D gelap dengan grid lintang/bujur presisi + `OrbitControls`.
  * \[x\] Render garis orbit utama (cyan), garis orbit puing (merah), bola/amplop risiko di titik TCA, dan garis orbit hasil manuver $\Delta v$ (hijau solid).
  * \[x\] Sinkronkan posisi marker satelit real-time dengan `TimeScrubberDock`.
* \[x\] Bangun `TimeScrubberDock.tsx` (slider `T-90m` ke `T+30m`, Play/Pause, tombol **`Jump to TCA`**, pintasan keyboard `Space`, `T`, `R`).
* \[x\] Bangun `CatalogInputPanel.tsx` (3 tombol 1-Click Scenario, input Paste TLE, konfigurasi ambang jarak & massa satelit).
* \[x\] Bangun `ManeuverPanel.tsx` (kartu verdict `CRITICAL -> SAFE`, metrik telemetry, tabel perbandingan kandidat $\Delta v$ termasuk yang ditolak, tombol **`Generate Mission Go/No-Go Brief`**).
* \[x\] **Verifikasi Fase 4:** Muat Preset 1 & 2 di browser; pastikan animasi scrubber berjalan mulus, manuver hijau terlihat jelas memisahkan lintasan di titik TCA, dan tidak ada error konsol.

## Fase 5: Tab Benchmark, Architecture, & Rilis Produksi

*Branch: `dev` -> `main` (Tag `v1.0-demo`)*

* \[x\] Jalankan pengujian pada 6 skenario konjungsi (termasuk 1 kasus batas jujur terkait ketiadaan kovariansi TLE) dan simpan metrik nyatanya di `src/data/benchmarkData.ts`.
* \[x\] Bangun `BenchmarkView.tsx` (tabel 6 skenario + tombol **`Load in Mission Control`**).
* \[x\] Bangun `ArchitectureView.tsx` (diagram pemisahan Mesin SGP4/RK4 Deterministik vs AI Advisor, rumus Tsiolkovsky & $J_2$, serta rujukan keterbatasan TLE vs CDM).
* \[x\] Uji seluruh aplikasi di jendela *Incognito* (tanpa login, tes semua preset, tes keyboard navigation).
* \[ \] Merge `dev` ke `main`, deploy ke Vercel Production, dan buat tag `v1.0-demo`.
* \[x\] Lengkapi `README.md` (arsitektur, cara jalankan lokal, tabel benchmark, dan kalimat delta terhadap CelesTrak SOCRATES / Orekit).