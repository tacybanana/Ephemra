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
    <div className="bg-[#0B111D] border-t border-[#1E293B] px-3 py-2 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause orbital simulation' : 'Play orbital simulation'}
            title="Play or pause simulation (Space)"
            className="inline-flex items-center gap-1.5 pl-2 pr-2.5 py-1 rounded-md bg-[#111A2C] hover:bg-[#19243A] border border-[#334155] text-xs font-medium text-[#F1F5F9] transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5 text-[#38BDF8] translate-x-[0.5px]" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <div
            className="inline-flex items-center rounded-md border border-[#1E293B] bg-[#070B12] p-0.5 gap-0.5"
            role="group"
            aria-label="Simulation speed"
          >
            <Gauge className="w-3.5 h-3.5 text-[#64748B] mx-1" strokeWidth={1.75} aria-hidden="true" />
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => onSpeedChange(opt)}
                className={`font-telemetry text-[11px] px-1.5 py-0.5 rounded-[4px] transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer ${
                  speed === opt
                    ? 'bg-[#111A2C] text-[#38BDF8] border border-[#334155]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9] border border-transparent'
                }`}
              >
                {opt}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onJumpToTca}
            title="Jump to Time of Closest Approach (T)"
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer ${
              atTca
                ? 'bg-[#EF4444]/14 border-[#EF4444]/55 text-[#F1F5F9]'
                : 'bg-[#111A2C] hover:bg-[#19243A] border-[#334155] text-[#CBD5E1] hover:text-[#F1F5F9]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5 text-[#EF4444]" strokeWidth={1.75} aria-hidden="true" />
            <span>Jump to TCA</span>
            <kbd className="hidden xl:inline font-telemetry text-[10px] text-[#64748B] ml-0.5">T</kbd>
          </button>

          <button
            type="button"
            onClick={onResetCamera}
            title="Reset 3D camera toward conjunction (R)"
            aria-label="Reset 3D camera toward conjunction"
            className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#1E293B] bg-[#070B12] hover:border-[#334155] hover:bg-[#111A2C] text-[11px] text-[#CBD5E1] hover:text-[#F1F5F9] transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:enabled:active:scale-[0.96] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden xl:inline">Reset view</span>
            <kbd className="font-telemetry text-[10px] text-[#64748B]">R</kbd>
          </button>
        </div>

        <div className="flex items-center gap-2 font-telemetry text-xs">
          <span
            className={`px-2 py-0.5 rounded-[4px] border text-[11px] ${
              atTca
                ? 'bg-[#EF4444]/14 border-[#EF4444]/50 text-[#EF4444]'
                : 'bg-[#070B12] border-[#1E293B] text-[#38BDF8]'
            }`}
          >
            {formatRelativeTcaOffset(offsetSeconds)}
          </span>
          <span className="text-[#CBD5E1] hidden sm:inline text-[11px]">{currentUtcIso}</span>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <span className="font-telemetry text-[11px] text-[#64748B] shrink-0">T-90m</span>
        <div className="relative flex-1 flex items-center py-1">
          <span
            aria-hidden="true"
            style={{ left: `${tcaPercent}%` }}
            className="absolute top-0 bottom-0 w-0.5 -translate-x-1/2 bg-[#EF4444]/85 pointer-events-none"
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
