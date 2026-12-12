# DESIGN.md — Sistem Desain *Aerospace Mission Control* & `globals.css` untuk Ephemra

## 1. Filosofi Visual: Dark Matte Orbital Telemetry

**Ephemra** adalah instrumen astrodinamika dan ruang kendali misi, bukan aplikasi konsumen. Desainnya memakai estetika **Aerospace Telemetry Console** (terinspirasi dari *SpaceX Dragon UI*, *NASA GMAT*, dan *Linear Dark*):
* **Dilarang keras** menggunakan gradien ungu neon "AI SaaS", efek *glow* berlebihan yang mengaburkan garis orbit, atau kartu melayang dekoratif.
* Gunakan latar gelap *deep space matte* (`#070B12`) dengan garis pemisah `1px solid` presisi tinggi agar lintasan orbit 3D dan amplop risiko langsung menonjol tajam.

### Kode Warna Fungsional (Strict Telemetry Semantics)
* **Primary Nominal Orbit (`#38BDF8` — Orbital Cyan):** Lintasan satelit utama sebelum manuver.
* **Conjunction Risk / Debris (`#EF4444` — Signal Red):** Lintasan objek puing sekunder, titik TCA berbahaya, dan kandidat manuver yang gagal *Secondary Check*.
* **Verified Maneuver Orbit (`#10B981` — Safe Emerald):** Lintasan baru hasil pembakaran $\Delta v$ yang telah lolos verifikasi sekunder.
* **Burn Vector / Warning (`#F59E0B` — Thrust Amber):** Titik eksekusi impuls $\Delta v$ dan peringatan ambang batas.

---

## 2. Tipografi & Aksesibilitas

* **UI Sans:** `Inter` atau `Geist Sans` untuk label antarmuka dan ringkasan *Mission Brief*.
* **Orbital Telemetry Mono:** `JetBrains Mono` dengan `font-variant-numeric: tabular-nums` wajib untuk seluruh angka fisika:
  * *Miss Distance* (`0.421 km`)
  * *Relative Velocity* (`11.24 km/s`)
  * *Delta-V* (`0.18 m/s`)
  * Timestamp UTC (`2026-12-18T14:22:08.4Z`)
* **Pintasan Keyboard:**
  * `Space`: Play / Pause simulasi waktu orbit.
  * `T`: Lompat langsung ke titik **TCA** (*Time of Closest Approach*).
  * `R`: Reset kamera 3D ke sudut pandang konjungsi.

---

## 3. File `src/app/globals.css` (Siap Pakai — Aerospace Console Tokens)

Salin langsung ke `src/app/globals.css`:

```css
@import "tailwindcss";

:root {
  /* Deep Space Matte Surfaces */
  --bg-space: #070b12;
  --bg-console: rgba(11, 17, 29, 0.92);
  --bg-console-solid: #0b111d;
  --bg-elevated: #131c2e;
  --border-crisp: #1e293b;
  --border-strong: #334155;

  /* High-Contrast Console Typography */
  --text-primary: #f1f5f9;
  --text-secondary: #cbd5e1;
  --text-muted: #64748b;

  /* Functional Orbital Telemetry Tokens */
  --orbit-primary: #38bdf8;
  --orbit-debris: #ef4444;
  --orbit-debris-soft: rgba(239, 68, 68, 0.16);
  --orbit-safe: #10b981;
  --orbit-safe-soft: rgba(16, 185, 129, 0.16);
  --thrust-amber: #f59e0b;
  --thrust-amber-soft: rgba(245, 158, 11, 0.16);

  /* Focus Ring */
  --focus-ring: #38bdf8;
}

* {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  padding: 0;
  background-color: var(--bg-space);
  color: var(--text-primary);
  -webkit-font-smoothing: antialiased;
  overflow-x: hidden;
}

/* Orbital Telemetry Monospace */
.font-telemetry {
  font-family: var(--font-mono, "JetBrains Mono", ui-monospace, SFMono-Regular, monospace);
  font-variant-numeric: tabular-nums;
}

/* Crisp Aerospace Console Panel */
.ephemra-panel {
  background-color: var(--bg-console);
  backdrop-filter: blur(8px);
  border: 1px solid var(--border-crisp);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}

/* Precision Time Scrubber */
input[type="range"].tca-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  background: var(--border-strong);
  border-radius: 2px;
  outline: none;
}

input[type="range"].tca-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 14px;
  height: 14px;
  border-radius: 2px;
  background: var(--orbit-primary);
  border: 1.5px solid var(--text-primary);
  cursor: pointer;
}

:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```