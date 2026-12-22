import React from 'react';
import { CheckCircle2, Pause, Play, RotateCcw, Timer } from 'lucide-react';

export type PomodoroMode = 'focus25' | 'sprint15' | 'break5';

export const POMODORO_PRESETS: Record<
  PomodoroMode,
  { label: string; shortLabel: string; seconds: number }
> = {
  focus25: { label: '25m Focus', shortLabel: '25m', seconds: 25 * 60 },
  sprint15: { label: '15m Sprint', shortLabel: '15m', seconds: 15 * 60 },
  break5: { label: '5m Break', shortLabel: '5m', seconds: 5 * 60 },
};

export interface PomodoroState {
  todoId: number | null;
  mode: PomodoroMode;
  remainingSec: number;
  running: boolean;
}

export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface PomodoroBarProps {
  todoId: number;
  pomodoro: PomodoroState;
  activeTaskTitle?: string | null;
  logging: boolean;
  onStartOrToggle: (todoId: number) => void;
  onSwitchMode: (todoId: number, mode: PomodoroMode) => void;
  onReset: (todoId: number) => void;
  onLogSession: (todoId: number) => Promise<void>;
}

export const PomodoroBar: React.FC<PomodoroBarProps> = ({
  todoId,
  pomodoro,
  activeTaskTitle,
  logging,
  onStartOrToggle,
  onSwitchMode,
  onReset,
  onLogSession,
}) => {
  const isOwner = pomodoro.todoId === todoId;
  const displayMode: PomodoroMode = isOwner ? pomodoro.mode : 'focus25';
  const presetSeconds = POMODORO_PRESETS[displayMode].seconds;
  const displaySeconds = isOwner ? pomodoro.remainingSec : presetSeconds;
  const isRunningHere = isOwner && pomodoro.running;
  const elapsedSec = isOwner ? Math.max(0, presetSeconds - displaySeconds) : 0;
  const canLog = isOwner && elapsedSec >= 60;
  const hasOtherActiveTimer =
    pomodoro.todoId !== null && pomodoro.todoId !== todoId && (pomodoro.running || elapsedSec > 0);
  const progressPct = Math.min(100, Math.max(0, (elapsedSec / presetSeconds) * 100));

  return (
    <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 space-y-2 shrink-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Timer
              className={`w-4 h-4 shrink-0 ${
                isRunningHere
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            />
            <span className="font-mono text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
              {formatCountdown(displaySeconds)}
            </span>
          </div>

          <div
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5"
            role="group"
            aria-label="Timer duration preset"
          >
            {(['focus25', 'sprint15', 'break5'] as const).map((modeKey) => {
              const selected = displayMode === modeKey;
              return (
                <button
                  key={modeKey}
                  type="button"
                  onClick={() => onSwitchMode(todoId, modeKey)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors tabular-nums whitespace-nowrap ${
                    selected
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {POMODORO_PRESETS[modeKey].shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onStartOrToggle(todoId)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              isRunningHere
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 hover:bg-amber-200/70 dark:hover:bg-amber-900/60'
                : 'bg-blue-600 text-white hover:bg-blue-700'
            }`}
          >
            {isRunningHere ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                Pause
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                {isOwner && elapsedSec > 0 && displaySeconds > 0 ? 'Resume' : 'Start'}
              </>
            )}
          </button>

          {isOwner && (elapsedSec > 0 || isRunningHere) && (
            <button
              type="button"
              onClick={() => onReset(todoId)}
              aria-label="Reset Pomodoro timer"
              title="Reset timer"
              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            disabled={!canLog || logging}
            onClick={() => void onLogSession(todoId)}
            title={
              canLog
                ? 'Record elapsed focus time to task activity log'
                : 'Run at least 1 minute to log a focus session'
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            {logging ? 'Logging...' : 'Log'}
          </button>
        </div>
      </div>

      {isOwner && elapsedSec > 0 && (
        <div className="h-1 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-blue-600 dark:bg-blue-500 transition-[width] duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      {hasOtherActiveTimer && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
          Timer currently {pomodoro.running ? 'running' : 'paused'} on{' '}
          <span className="font-medium text-slate-700 dark:text-slate-200">
            {activeTaskTitle || `#${pomodoro.todoId}`}
          </span>
          . Starting here switches focus.
        </p>
      )}
    </div>
  );
};
