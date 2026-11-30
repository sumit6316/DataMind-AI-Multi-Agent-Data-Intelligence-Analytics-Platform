import React from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';

export interface TaskProgressProps {
  label: string;
  progress?: number;
  detail?: string;
  variant?: 'teal' | 'yellow' | 'red';
  status?: 'running' | 'completed' | 'error';
  className?: string;
}

const FILL_CLASSES: Record<'teal' | 'yellow' | 'red', string> = {
  teal: 'bg-action',
  yellow: 'dm-gradient',
  red: 'bg-danger',
};

export function TaskProgress({
  label,
  progress,
  detail,
  variant = 'teal',
  status = 'running',
  className = '',
}: TaskProgressProps) {
  const hasKnownProgress = status !== 'error' && typeof progress === 'number' && Number.isFinite(progress);
  const clamped = hasKnownProgress ? Math.max(0, Math.min(100, Math.round(progress))) : 0;

  const fillClass =
    status === 'error'
      ? 'bg-danger'
      : status === 'completed'
      ? 'bg-action'
      : FILL_CLASSES[variant];

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(hasKnownProgress ? { 'aria-valuenow': clamped } : { 'aria-valuetext': 'In progress' })}
      className={`comic-panel-sm rounded-xl p-4 bg-surface space-y-2.5 ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          {status === 'completed' ? (
            <CheckCircle2 className="w-4 h-4 text-teal-ink shrink-0" />
          ) : status === 'error' ? (
            <AlertCircle className="w-4 h-4 text-danger shrink-0" />
          ) : (
            <Loader2 className="w-4 h-4 text-ink animate-spin shrink-0" />
          )}
          <span className="font-display font-bold text-sm text-ink truncate">
            {label}
          </span>
        </div>
        <span className="font-mono font-extrabold text-sm tabular-nums text-ink shrink-0">
          {status === 'error' ? 'Failed' : hasKnownProgress ? `${clamped}%` : 'Working'}
        </span>
      </div>

      {hasKnownProgress && <div className="h-1 w-full rounded-lg bg-surface overflow-hidden">
        <div
          className={`h-full transition-colors duration-300 ease-out ${fillClass} ${
            hasKnownProgress ? (clamped > 0 && clamped < 100 ? 'border-r-2 border-rule' : '') : 'w-2/5 animate-pulse'
          }`}
          style={hasKnownProgress ? { width: `${clamped}%` } : undefined}
        />
      </div>}

      {detail && (
        <p className="text-xs font-mono text-muted truncate">{detail}</p>
      )}
    </div>
  );
}
