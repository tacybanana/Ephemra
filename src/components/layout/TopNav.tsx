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
  shortLabel: string;
  icon: typeof Radar;
}> = [
  { id: 'mission', label: 'Mission Control', shortLabel: 'Mission', icon: Radar },
  { id: 'benchmark', label: 'Benchmark & Validation', shortLabel: 'Benchmark', icon: BarChart3 },
  { id: 'architecture', label: 'Architecture', shortLabel: 'Architecture', icon: Cpu },
];

export function TopNav({ activeTab, onSelectTab, uncertaintyMode }: TopNavProps) {
  const isCdm = uncertaintyMode === 'cdm_covariance';

  return (
    <header className="h-12 shrink-0 w-full bg-[#0B111D] border-b border-[#1E293B] px-3 sm:px-4 flex items-center justify-between gap-3 select-none z-20">
      <div className="flex items-center gap-4 sm:gap-6 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded bg-[#131C2E] border border-[#334155] text-[#38BDF8]">
            <Orbit className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="text-sm font-semibold tracking-wider uppercase text-[#F1F5F9]">
            Ephemra
          </span>
        </div>

        <nav
          aria-label="Workspace sections"
          role="tablist"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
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
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#131C2E] text-[#F1F5F9] border border-[#334155]'
                    : 'text-[#CBD5E1] hover:text-[#F1F5F9] hover:bg-[#131C2E]/60 border border-transparent'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#38BDF8]' : 'text-[#64748B]'}`}
                  aria-hidden="true"
                />
                <span className="hidden md:inline">{item.label}</span>
                <span className="md:hidden">{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
        <div
          className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded border text-[11px] font-medium whitespace-nowrap ${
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
          <Activity className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span className="sm:hidden">{isCdm ? 'CDM' : 'TLE'}</span>
          <span className="hidden sm:inline">
            {isCdm ? 'CDM Covariance' : 'TLE Screening · Assumed Ellipsoid'}
          </span>
        </div>

        <a
          href="https://github.com/litelmurpi/Ephemra"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open Ephemra GitHub repository"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#1E293B] bg-[#070B12] hover:border-[#334155] hover:bg-[#131C2E] text-xs text-[#CBD5E1] hover:text-[#F1F5F9] transition-colors"
        >
          <span className="hidden sm:inline">GitHub</span>
          <ExternalLink className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
        </a>
      </div>
    </header>
  );
}
