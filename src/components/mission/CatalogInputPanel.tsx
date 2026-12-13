'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Database,
  Globe,
  Loader2,
  Minus,
  Play,
  Plus,
  Satellite,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { parseTleBlock } from '@/lib/astro/tleParser';
import type { TleObject } from '@/types/ephemra';

export interface PresetOption {
  id: string;
  path: string;
  title: string;
  subtitle: string;
  severity: 'critical' | 'warning' | 'safe';
}

export const PRESET_OPTIONS: readonly PresetOption[] = [
  {
    id: 'preset-1-critical-conjunction',
    path: '/presets/preset-1-critical-conjunction.json',
    title: 'Critical Conjunction',
    subtitle: 'CubeSat vs debris',
    severity: 'critical',
  },
  {
    id: 'preset-2-crowded-shell',
    path: '/presets/preset-2-crowded-shell.json',
    title: 'Crowded LEO Shell',
    subtitle: 'Secondary conflict',
    severity: 'warning',
  },
  {
    id: 'preset-3-nominal-safe-pass',
    path: '/presets/preset-3-nominal-safe-pass.json',
    title: 'Nominal Safe Pass',
    subtitle: 'No false positive',
    severity: 'safe',
  },
];

interface CatalogInputPanelProps {
  activeScenarioId: string;
  isLoading: boolean;
  screeningThresholdKm: number;
  satelliteMassKg: number;
  onThresholdChange: (value: number) => void;
  onMassChange: (value: number) => void;
  onSelectPreset: (presetPath: string) => void;
  onRerunScreening: () => void;
  onRunCustomTle: (primary: TleObject, catalog: TleObject[]) => void;
  catalogCount: number;
  primaryName: string;
}

type TleObjectSnippet = Pick<TleObject, 'name' | 'line1' | 'line2' | 'noradId'>;

const clampThresholdKm = (v: number) => Math.min(50, Math.max(0.5, v));
const clampMassKg = (v: number) => Math.min(5000, Math.max(0.5, v));

function formatTleObjects(objects: TleObjectSnippet[]): string {
  return objects.map((o) => `${o.name}\n${o.line1}\n${o.line2}`).join('\n');
}

export function CatalogInputPanel({
  activeScenarioId,
  isLoading,
  screeningThresholdKm,
  satelliteMassKg,
  onThresholdChange,
  onMassChange,
  onSelectPreset,
  onRerunScreening,
  onRunCustomTle,
  catalogCount,
  primaryName,
}: CatalogInputPanelProps) {
  const [customExpanded, setCustomExpanded] = useState(false);
  const [primaryTleText, setPrimaryTleText] = useState('');
  const [catalogTleText, setCatalogTleText] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [fetchingCelesTrak, setFetchingCelesTrak] = useState(false);

  const handleFetchCelesTrak = async () => {
    setFetchingCelesTrak(true);
    setCustomError(null);
    try {
      const response = await fetch('/api/celestrak?group=active&limit=6');
      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        let hint = 'Paste TLEs manually below.';
        try {
          const errJson = (await response.json()) as {
            ok?: boolean;
            error?: string;
            fallbackHint?: string;
          };
          if (errJson.error) detail = errJson.error;
          if (errJson.fallbackHint) hint = errJson.fallbackHint;
        } catch {
          // Ignore non-JSON error body
        }
        throw new Error(`CelesTrak fetch failed (${detail}). ${hint}`);
      }

      const contentType = response.headers.get('content-type') ?? '';
      let rawBlock = '';
      if (contentType.includes('application/json')) {
        const data = (await response.json()) as {
          ok?: boolean;
          error?: string;
          fallbackHint?: string;
          tleText?: string;
          raw?: string;
          objects?: TleObjectSnippet[];
          catalog?: TleObjectSnippet[];
        };
        if (data.ok === false) {
          throw new Error(
            `CelesTrak fetch failed (${data.error ?? 'unknown error'}). ${data.fallbackHint ?? 'Paste TLEs manually below.'}`,
          );
        }
        if (typeof data.tleText === 'string') {
          rawBlock = data.tleText;
        } else if (typeof data.raw === 'string') {
          rawBlock = data.raw;
        } else if (Array.isArray(data.objects) && data.objects.length > 0) {
          rawBlock = formatTleObjects(data.objects);
        } else if (Array.isArray(data.catalog) && data.catalog.length > 0) {
          rawBlock = formatTleObjects(data.catalog);
        }
      } else {
        rawBlock = await response.text();
      }

      const parsed = parseTleBlock(rawBlock, 'primary');
      if (parsed.length < 2) {
        throw new Error('CelesTrak returned fewer than 2 valid TLE objects.');
      }
      const [first, ...rest] = parsed;
      setPrimaryTleText(formatTleObjects([first]));
      setCatalogTleText(formatTleObjects(rest));
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Unable to fetch CelesTrak sample.');
    } finally {
      setFetchingCelesTrak(false);
    }
  };

  const handleSubmitCustom = () => {
    setCustomError(null);
    onThresholdChange(clampThresholdKm(screeningThresholdKm));
    onMassChange(clampMassKg(satelliteMassKg));
    try {
      const primaryParsed = parseTleBlock(primaryTleText, 'primary');
      if (primaryParsed.length !== 1) {
        throw new Error('Primary TLE input must contain exactly one 2-line or 3-line TLE.');
      }
      const catalogParsed = parseTleBlock(catalogTleText, 'secondary_debris').map((obj) => ({
        ...obj,
        role: 'secondary_debris' as const,
      }));
      onRunCustomTle(primaryParsed[0], catalogParsed);
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Invalid TLE input.');
    }
  };

  return (
    <aside
      aria-label="Catalog and screening inputs"
      className="w-full lg:w-[276px] xl:w-[288px] shrink-0 bg-[#0B111D] border-b lg:border-b-0 lg:border-r border-[#1E293B] flex flex-col lg:h-full lg:overflow-y-auto overscroll-contain"
    >
      {/* Active Object Summary */}
      <div className="px-3.5 py-2.5 border-b border-[#1E293B] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Satellite className="w-4 h-4 text-[#38BDF8] shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-[11px] text-[#64748B] font-medium leading-tight">
              Primary spacecraft
            </div>
            <div className="text-xs font-semibold text-[#F1F5F9] truncate">{primaryName}</div>
          </div>
        </div>
        <span className="font-telemetry text-[11px] px-1.5 py-0.5 rounded-[4px] bg-[#111A2C] border border-[#1E293B] text-[#CBD5E1] shrink-0">
          {catalogCount} obj
        </span>
      </div>

      {/* 3 One-Click Scenarios */}
      <section className="px-3.5 py-3 border-b border-[#1E293B] flex flex-col gap-2">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#CBD5E1]">
          <Database className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
          <span>LEO scenarios</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-1.5">
          {PRESET_OPTIONS.map((preset) => {
            const active = activeScenarioId === preset.id;
            const SeverityIcon = preset.severity === 'safe' ? ShieldCheck : AlertTriangle;
            const iconColor =
              preset.severity === 'critical'
                ? 'text-[#EF4444]'
                : preset.severity === 'warning'
                  ? 'text-[#F59E0B]'
                  : 'text-[#10B981]';

            return (
              <button
                key={preset.id}
                type="button"
                disabled={isLoading}
                onClick={() => onSelectPreset(preset.path)}
                className={`w-full text-left px-2.5 py-1.5 rounded-md border transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] flex items-center gap-2 cursor-pointer disabled:opacity-60 ${
                  active
                    ? 'bg-[#111A2C] border-[#38BDF8]/70 text-[#F1F5F9]'
                    : 'bg-[#070B12] border-[#1E293B] hover:border-[#334155] hover:bg-[#111A2C]/60 text-[#CBD5E1]'
                }`}
              >
                <SeverityIcon className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} strokeWidth={1.75} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium leading-tight truncate">{preset.title}</div>
                  <div className="text-[11px] text-[#64748B] leading-tight truncate">{preset.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Screening Parameters */}
      <section className="px-3.5 py-3 border-b border-[#1E293B] flex flex-col gap-2.5">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#CBD5E1]">
          <Sliders className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
          <span>Screening parameters</span>
        </h2>

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[#94A3B8]">Threshold (km)</span>
            <input
              type="number"
              min={0.5}
              max={50}
              step={0.5}
              value={screeningThresholdKm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0) onThresholdChange(clampThresholdKm(v));
              }}
              onBlur={() => onThresholdChange(clampThresholdKm(screeningThresholdKm))}
              className="font-telemetry text-base lg:text-xs px-2 py-1.5 rounded-md bg-[#070B12] border border-[#1E293B] focus:border-[#38BDF8] text-[#F1F5F9] w-full transition-[border-color] duration-150 ease-out"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[#94A3B8]">Mass (kg)</span>
            <input
              type="number"
              min={0.5}
              max={5000}
              step={0.5}
              value={satelliteMassKg}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0) onMassChange(clampMassKg(v));
              }}
              onBlur={() => onMassChange(clampMassKg(satelliteMassKg))}
              className="font-telemetry text-base lg:text-xs px-2 py-1.5 rounded-md bg-[#070B12] border border-[#1E293B] focus:border-[#38BDF8] text-[#F1F5F9] w-full transition-[border-color] duration-150 ease-out"
            />
          </label>
        </div>

        <button
          type="button"
          disabled={isLoading}
          onClick={() => {
            onThresholdChange(clampThresholdKm(screeningThresholdKm));
            onMassChange(clampMassKg(satelliteMassKg));
            onRerunScreening();
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-[#38BDF8] hover:bg-[#38BDF8]/90 text-[#070B12] text-xs font-semibold transition-[background-color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer disabled:opacity-50"
        >
          {isLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} aria-hidden="true" />
          ) : (
            <Play className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
          )}
          <span>Re-run screening</span>
        </button>
      </section>

      {/* Custom TLE Input (Plus/Minus Disclosure) */}
      <section className="px-3.5 py-3 flex flex-col gap-2">
        <button
          type="button"
          aria-expanded={customExpanded}
          onClick={() => setCustomExpanded((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 py-0.5 text-xs font-semibold text-[#CBD5E1] hover:text-[#F1F5F9] transition-[color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.98] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
            <span>Custom TLE catalog</span>
          </span>
          {customExpanded ? (
            <Minus className="w-3.5 h-3.5 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Plus className="w-3.5 h-3.5 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>

        {customExpanded && (
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              disabled={fetchingCelesTrak}
              onClick={handleFetchCelesTrak}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#334155] bg-[#111A2C] hover:bg-[#19243A] text-xs font-medium text-[#F1F5F9] transition-[background-color,border-color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer disabled:opacity-60"
            >
              {fetchingCelesTrak ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Globe className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>Fetch Live CelesTrak Sample</span>
            </button>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-[#94A3B8]">Primary TLE (2 or 3 lines)</span>
              <textarea
                rows={3}
                value={primaryTleText}
                onChange={(e) => setPrimaryTleText(e.target.value)}
                placeholder={'EPHEMRA-1\n1 99001U ...\n2 99001 ...'}
                className="font-telemetry text-base lg:text-[11px] leading-snug p-2 rounded-md bg-[#070B12] border border-[#1E293B] focus:border-[#38BDF8] text-[#F1F5F9] resize-y"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-[#94A3B8]">Secondary TLE catalog</span>
              <textarea
                rows={4}
                value={catalogTleText}
                onChange={(e) => setCatalogTleText(e.target.value)}
                placeholder={'DEBRIS-A\n1 99101U ...\n2 99101 ...'}
                className="font-telemetry text-base lg:text-[11px] leading-snug p-2 rounded-md bg-[#070B12] border border-[#1E293B] focus:border-[#38BDF8] text-[#F1F5F9] resize-y"
              />
            </label>

            {customError && (
              <div
                role="alert"
                className="p-2 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/40 text-[11px] text-[#EF4444] leading-snug"
              >
                {customError}
              </div>
            )}

            <button
              type="button"
              disabled={!primaryTleText.trim() || !catalogTleText.trim()}
              onClick={handleSubmitCustom}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#111A2C] hover:bg-[#19243A] border border-[#38BDF8]/60 text-xs font-medium text-[#38BDF8] transition-[background-color,border-color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Screen custom TLEs</span>
            </button>
          </div>
        )}
      </section>
    </aside>
  );
}
