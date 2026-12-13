'use client';

import { useEffect } from 'react';
import { Crosshair, Gauge, Pause, Play, RotateCcw } from 'lucide-react';
import { SCRUBBER_MAX_OFFSET_S, SCRUBBER_MIN_OFFSET_S } from '@/lib/astro/orbitSampler';

export type PlaybackSpeed = 10 | 60 | 180;

interface TimeScrubberDockProps {
  offsetSeconds: number;
  onOffsetChange: (nextOffset: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  speed: PlaybackSpeed;
  onSpeedChange: (nextSpeed: PlaybackSpeed) => void;
  onJumpToTca: () => void;
  onResetCamera: () => void;
  tcaMs: number | null;
  burnOffsetSeconds?: number | null;
}

const SPEED_OPTIONS: readonly PlaybackSpeed[] = [10, 60, 180];

export function formatRelativeTcaOffset(offsetSeconds: number): string {
  const rounded = Math.round(offsetSeconds);
  const sign = rounded < 0 ? '-' : '+';
  const abs = Math.abs(rounded);
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  return `T${sign}${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    if (target instanceof HTMLInputElement && target.type === 'range') {
      return false;
    }
    return true;
  }
  return target.isContentEditable;
}

export function TimeScrubberDock({
  offsetSeconds,
  onOffsetChange,
  isPlaying,
  onTogglePlay,
  speed,
  onSpeedChange,
  onJumpToTca,
  onResetCamera,
  tcaMs,
  burnOffsetSeconds = null,
}: TimeScrubberDockProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      if (event.code === 'Space') {
        if (event.target instanceof Element && event.target.closest('button, a, [role="button"]')) {
          return;
        }
        event.preventDefault();
        onTogglePlay();
      } else if (event.key === 't' || event.key === 'T') {
        event.preventDefault();
        onJumpToTca();
      } else if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        onResetCamera();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onTogglePlay, onJumpToTca, onResetCamera]);

  const span = SCRUBBER_MAX_OFFSET_S - SCRUBBER_MIN_OFFSET_S;
  const tcaPercent = ((0 - SCRUBBER_MIN_OFFSET_S) / span) * 100;
  const burnPercent =
    burnOffsetSeconds !== null &&
    burnOffsetSeconds >= SCRUBBER_MIN_OFFSET_S &&
    burnOffsetSeconds <= SCRUBBER_MAX_OFFSET_S
      ? ((burnOffsetSeconds - SCRUBBER_MIN_OFFSET_S) / span) * 100
      : null;

  const currentUtcIso =
    tcaMs !== null && Number.isFinite(tcaMs)
      ? new Date(tcaMs + offsetSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
      : '--';

  const atTca = Math.abs(offsetSeconds) < 0.5;

  return (
    <div className="ephemra-panel rounded px-3 py-2.5 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause orbital simulation' : 'Play orbital simulation'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#131C2E] hover:bg-[#1E293B] border border-[#334155] text-xs font-medium text-[#F1F5F9] transition-colors cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
            )}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <div
            className="inline-flex items-center rounded border border-[#1E293B] bg-[#070B12] p-0.5"
            role="group"
            aria-label="Simulation speed"
          >
            <Gauge className="w-3.5 h-3.5 text-[#64748B] mx-1.5" aria-hidden="true" />
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => onSpeedChange(opt)}
                className={`font-telemetry text-[11px] px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  speed === opt
                    ? 'bg-[#131C2E] text-[#38BDF8] border border-[#334155]'
                    : 'text-[#64748B] hover:text-[#CBD5E1] border border-transparent'
                }`}
              >
                {opt}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onJumpToTca}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-medium transition-colors cursor-pointer ${
              atTca
                ? 'bg-[#EF4444]/15 border-[#EF4444]/60 text-[#F1F5F9]'
                : 'bg-[#131C2E] hover:bg-[#1E293B] border-[#334155] text-[#CBD5E1] hover:text-[#F1F5F9]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5 text-[#EF4444]" aria-hidden="true" />
            <span>Jump to TCA</span>
          </button>

          <button
            type="button"
            onClick={onResetCamera}
            title="Reset 3D camera toward TCA (R)"
            className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded border border-[#1E293B] bg-[#070B12] hover:border-[#334155] text-[11px] text-[#CBD5E1] hover:text-[#F1F5F9] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3 text-[#64748B]" aria-hidden="true" />
            <span>Reset view</span>
          </button>
        </div>

        <div className="flex items-center gap-3 font-telemetry text-xs">
          <span
            className={`px-2 py-0.5 rounded border ${
              atTca
                ? 'bg-[#EF4444]/15 border-[#EF4444]/50 text-[#EF4444]'
                : 'bg-[#070B12] border-[#1E293B] text-[#38BDF8]'
            }`}
          >
            {formatRelativeTcaOffset(offsetSeconds)}
          </span>
          <span className="text-[#CBD5E1] hidden sm:inline">{currentUtcIso}</span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="font-telemetry text-[11px] text-[#64748B] shrink-0">T-90m</span>
        <div className="relative flex-1 flex items-center py-1">
          <span
            aria-hidden="true"
            style={{ left: `${tcaPercent}%` }}
            className="absolute top-0 bottom-0 w-0.5 -translate-x-1/2 bg-[#EF4444]/80 pointer-events-none"
            title="TCA (T+00m)"
          />
          {burnPercent !== null && (
            <span
              aria-hidden="true"
              style={{ left: `${burnPercent}%` }}
              className="absolute top-0.5 bottom-0.5 w-0.5 -translate-x-1/2 bg-[#F59E0B] pointer-events-none"
              title="Burn execution"
            />
          )}
          <input
            type="range"
            aria-label="Time relative to TCA in seconds"
            className="tca-slider relative z-10"
            min={SCRUBBER_MIN_OFFSET_S}
            max={SCRUBBER_MAX_OFFSET_S}
            step={1}
            value={offsetSeconds}
            onChange={(e) => onOffsetChange(Number(e.target.value))}
          />
        </div>
        <span className="font-telemetry text-[11px] text-[#64748B] shrink-0">T+30m</span>
      </div>
    </div>
  );
}
