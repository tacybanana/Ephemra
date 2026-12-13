'use client';

import { Activity, BarChart3, Cpu, ExternalLink, Orbit, Radar } from 'lucide-react';
import type { UncertaintyMode } from '@/types/ephemra';

export type WorkspaceTab = 'mission' | 'benchmark' | 'architecture';

interface TopNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  uncertaintyMode: UncertaintyMode;
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  compactLabel: string;
  icon: typeof Radar;
}> = [
  { id: 'mission', label: 'Mission Control', compactLabel: 'Mission', icon: Radar },
  { id: 'benchmark', label: 'Benchmark & Validation', compactLabel: 'Benchmark', icon: BarChart3 },
  { id: 'architecture', label: 'Architecture', compactLabel: 'Architecture', icon: Cpu },
];

export function TopNav({ activeTab, onSelectTab, uncertaintyMode }: TopNavProps) {
  const isCdm = uncertaintyMode === 'cdm_covariance';

  return (
    <header className="shrink-0 w-full bg-[#0B111D] border-b border-[#1E293B] select-none z-20">
      <div className="h-11 sm:h-12 px-3 sm:px-4 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-[#111A2C] border border-[#334155] text-[#38BDF8]">
              <Orbit className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <span className="text-[14px] font-semibold tracking-[-0.01em] text-[#F1F5F9]">
              Ephemra
            </span>
          </div>

          <nav
            aria-label="Workspace sections"
            role="tablist"
            className="hidden sm:flex items-center gap-1 min-w-0"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelectTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer ${
                    active
                      ? 'bg-[#111A2C] text-[#F1F5F9] border border-[#334155]'
                      : 'text-[#CBD5E1] hover:text-[#F1F5F9] hover:bg-[#111A2C]/60 border border-transparent'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#38BDF8]' : 'text-[#64748B]'}`}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="hidden lg:inline">{item.label}</span>
                  <span className="lg:hidden">{item.compactLabel}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <div
            data-uncertainty-mode={uncertaintyMode}
            className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-[4px] border text-[11px] font-medium whitespace-nowrap ${
              isCdm
                ? 'bg-[#10B981]/10 border-[#10B981]/40 text-[#10B981]'
                : 'bg-[#F59E0B]/10 border-[#F59E0B]/40 text-[#F59E0B]'
            }`}
            title={
              isCdm
                ? 'Explicit 3x3 covariance matrix supplied via CDM'
                : 'TLE screening uses assumed uncertainty ellipsoid (no public covariance)'
            }
          >
            <Activity className="w-3 h-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="md:hidden font-telemetry">{isCdm ? 'CDM' : 'TLE · No Cov'}</span>
            <span className="hidden md:inline">
              {isCdm ? 'CDM Covariance' : 'TLE Screening · Assumed Ellipsoid'}
            </span>
          </div>

          <a
            href="https://github.com/litelmurpi/Ephemra"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open Ephemra GitHub repository"
            className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-md border border-[#1E293B] bg-[#070B12] hover:border-[#334155] hover:bg-[#111A2C] text-xs text-[#CBD5E1] hover:text-[#F1F5F9] transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:active:scale-[0.96]"
          >
            <span className="hidden sm:inline">GitHub</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Mobile Prioritized Nav Strip (< sm) — zero overlap, full touch targets */}
      <nav
        aria-label="Mobile workspace sections"
        role="tablist"
        className="sm:hidden grid grid-cols-3 border-t border-[#1E293B] bg-[#070B12]/60 px-2 py-1 gap-1"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectTab(item.id)}
              className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer ${
                active
                  ? 'bg-[#111A2C] text-[#F1F5F9] border border-[#334155]'
                  : 'text-[#CBD5E1] hover:text-[#F1F5F9] border border-transparent'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#38BDF8]' : 'text-[#64748B]'}`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>{item.compactLabel}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
}
