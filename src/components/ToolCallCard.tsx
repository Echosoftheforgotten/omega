import { useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Globe, Wrench } from 'lucide-react';
import type { ToolExecution } from '../types';
import { formatLatency, isSafeHref } from '../utils/format';

interface ToolCallCardProps {
  execution: ToolExecution;
  defaultOpen?: boolean;
}

interface ResearchItemPreview {
  title: string;
  url: string;
  snippet: string;
  source: string;
  publishedAt?: string;
}

function getResearchPreview(execution: ToolExecution): {
  items: ResearchItemPreview[];
  cached: boolean;
  providers: Array<{ provider: string; status: string; count: number; note?: string }>;
} | null {
  if (execution.toolName !== 'public_research' || execution.status !== 'ok') return null;
  const out = execution.output as {
    results?: unknown;
    cached?: unknown;
    providers?: unknown;
  } | null;
  if (!out || !Array.isArray(out.results)) return null;
  const items: ResearchItemPreview[] = [];
  for (const r of out.results) {
    if (!r || typeof r !== 'object') continue;
    const rec = r as Record<string, unknown>;
    const url = typeof rec.url === 'string' && isSafeHref(rec.url) ? rec.url : null;
    if (!url || typeof rec.title !== 'string') continue;
    items.push({
      title: rec.title,
      url,
      snippet: typeof rec.snippet === 'string' ? rec.snippet : '',
      source: typeof rec.source === 'string' ? rec.source : 'Web',
      publishedAt: typeof rec.publishedAt === 'string' ? rec.publishedAt : undefined,
    });
  }
  const providers = Array.isArray(out.providers)
    ? out.providers
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p) => ({
          provider: String(p.provider || ''),
          status: String(p.status || 'ok'),
          count: typeof p.count === 'number' ? p.count : 0,
          note: typeof p.note === 'string' ? p.note : undefined,
        }))
    : [];
  return { items, cached: Boolean(out.cached), providers };
}

export function ToolCallCard({ execution, defaultOpen = true }: ToolCallCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [showRaw, setShowRaw] = useState(false);

  const research = getResearchPreview(execution);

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

  const queryLabel =
    execution.toolName === 'public_research' && typeof execution.input?.query === 'string'
      ? `“${execution.input.query}”`
      : null;

  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {execution.toolName === 'public_research' ? (
            <Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          ) : (
            <Wrench className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200 shrink-0">
            {execution.toolName}
          </span>
          {queryLabel && (
            <span className="text-xs text-slate-600 dark:text-slate-300 truncate">{queryLabel}</span>
          )}
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
          <span className={`text-xs font-medium shrink-0 ${statusColor}`}>
            {research ? `${research.items.length} result${research.items.length === 1 ? '' : 's'}${research.cached ? ' (cached)' : ''}` : statusLabel}
          </span>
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
          {execution.errorMessage ? (
            <div>
              <div className="font-medium text-red-700 dark:text-red-400 mb-1">Error</div>
              <pre className="font-mono text-[11px] bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-md p-2.5 overflow-x-auto text-red-800 dark:text-red-300 whitespace-pre-wrap">
                {execution.errorMessage}
              </pre>
            </div>
          ) : research ? (
            <div className="space-y-2.5">
              {research.items.length > 0 ? (
                <div className="grid gap-1.5">
                  {research.items.map((item, idx) => (
                    <a
                      key={`${item.url}-${idx}`}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-md border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/80 px-3 py-2 hover:border-blue-400 dark:hover:border-blue-700 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium text-slate-900 dark:text-slate-100 leading-snug">
                          {item.title}
                        </span>
                        <ExternalLink className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                      </div>
                      {item.snippet && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 line-clamp-2">
                          {item.snippet}
                        </p>
                      )}
                      <div className="mt-1 text-[10px] font-mono text-slate-400 dark:text-slate-500 flex items-center gap-2">
                        <span>{item.source}</span>
                        {item.publishedAt && <span>· {item.publishedAt}</span>}
                      </div>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  No results returned from the queried public sources.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {research.providers.map((p) => (
                    <span key={p.provider}>
                      {p.provider}:{' '}
                      <span
                        className={
                          p.status === 'ok'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : p.status === 'error'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-500'
                        }
                      >
                        {p.status === 'error' ? 'unavailable' : `${p.count}`}
                      </span>
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowRaw((v) => !v)}
                  className="text-blue-700 dark:text-blue-400 hover:underline font-medium"
                >
                  {showRaw ? 'Hide raw JSON' : 'Show raw JSON'}
                </button>
              </div>

              {showRaw && (
                <pre className="font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md p-2.5 overflow-x-auto text-slate-800 dark:text-slate-200 max-h-60">
                  {JSON.stringify(execution.output, null, 2)}
                </pre>
              )}
            </div>
          ) : (
            <>
              <div>
                <div className="font-medium text-slate-500 dark:text-slate-400 mb-1">Input arguments</div>
                <pre className="font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md p-2.5 overflow-x-auto text-slate-800 dark:text-slate-200">
                  {JSON.stringify(execution.input, null, 2)}
                </pre>
              </div>
              <div>
                <div className="font-medium text-slate-500 dark:text-slate-400 mb-1">Verified tool output</div>
                <pre className="font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md p-2.5 overflow-x-auto text-slate-800 dark:text-slate-200 max-h-60">
                  {JSON.stringify(execution.output, null, 2)}
                </pre>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
