import { useState } from 'react';
import { ChevronDown, ChevronRight, Wrench } from 'lucide-react';
import type { ToolExecution } from '../types';
import { formatLatency } from '../utils/format';

interface ToolCallCardProps {
  execution: ToolExecution;
  defaultOpen?: boolean;
}

export function ToolCallCard({ execution, defaultOpen = true }: ToolCallCardProps) {
  const [open, setOpen] = useState(defaultOpen);

  const statusLabel =
    execution.status === 'ok'
      ? 'Completed'
      : execution.status === 'timeout'
        ? 'Timed out'
        : execution.status === 'denied'
          ? 'Blocked'
          : 'Failed';

  const statusColor =
    execution.status === 'ok'
      ? 'text-emerald-700 dark:text-emerald-400'
      : 'text-red-700 dark:text-red-400';

  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Wrench className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
            {execution.toolName}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
          <span className={`text-xs font-medium shrink-0 ${statusColor}`}>{statusLabel}</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
          <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
            {formatLatency(execution.durationMs)}
          </span>
        </div>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-200 dark:border-slate-800 px-3.5 py-3 space-y-2.5 text-xs">
          <div>
            <div className="font-medium text-slate-500 dark:text-slate-400 mb-1">Input arguments</div>
            <pre className="font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md p-2.5 overflow-x-auto text-slate-800 dark:text-slate-200">
              {JSON.stringify(execution.input, null, 2)}
            </pre>
          </div>
          {execution.errorMessage ? (
            <div>
              <div className="font-medium text-red-700 dark:text-red-400 mb-1">Error</div>
              <pre className="font-mono text-[11px] bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-md p-2.5 overflow-x-auto text-red-800 dark:text-red-300 whitespace-pre-wrap">
                {execution.errorMessage}
              </pre>
            </div>
          ) : (
            <div>
              <div className="font-medium text-slate-500 dark:text-slate-400 mb-1">Verified tool output</div>
              <pre className="font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md p-2.5 overflow-x-auto text-slate-800 dark:text-slate-200 max-h-60">
                {JSON.stringify(execution.output, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
