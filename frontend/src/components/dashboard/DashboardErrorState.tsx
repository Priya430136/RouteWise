import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { ApiError } from '../../types/api';

interface DashboardErrorStateProps {
  error: ApiError;
  onRetry: () => void;
}

export function DashboardErrorState({ error, onRetry }: DashboardErrorStateProps) {
  return (
    <section
      role="alert"
      aria-label="Route Analysis Error"
      className="bg-white border border-rose-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
    >
      <div className="flex items-start gap-3.5">
        <div className="w-9 h-9 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-700 shrink-0">
          <AlertTriangle className="w-4 h-4" />
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-rose-700 font-medium">
            <span>Unable to complete route analysis</span>
            {error.status > 0 && (
              <>
                <span className="text-rose-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono tabular-nums">HTTP {error.status}</span>
              </>
            )}
          </div>
          <p className="text-sm font-medium text-navy-900">{error.message}</p>
          <p className="text-xs text-slate-600">
            Verify the origin and destination names, confirm your departure time is within the 48-hour forecast window, or retry the request.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-navy-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        <span>Retry Analysis</span>
      </button>
    </section>
  );
}
