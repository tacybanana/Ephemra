export default function Home() {
  return (
    <main className="min-h-screen w-full bg-[#070b12] text-[#f1f5f9] flex flex-col items-center justify-center p-6">
      <div className="ephemra-panel max-w-xl w-full rounded p-6 flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-[#1e293b] pb-3">
          <span className="text-sm font-semibold tracking-wider uppercase text-[#38bdf8]">
            Ephemra
          </span>
          <span className="font-telemetry text-xs text-[#64748b]">
            STAGE 0 // FOUNDATION READY
          </span>
        </div>
        <h1 className="text-lg font-semibold text-[#f1f5f9]">
          LEO Conjunction Screening &amp; Δv Maneuver Optimizer
        </h1>
        <p className="text-sm text-[#cbd5e1] leading-relaxed">
          Aerospace Mission Control workspace shell initialized. Deterministic
          SGP4 propagator, RK4 J2 optimizer, and 3D orbital viewport modules will
          mount here.
        </p>
      </div>
    </main>
  );
}
