import { useEffect, useState } from 'react';
import { Menu, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import type { ModelInfo, ProviderHealth, SearchProviderInfo, UsageSummary } from '../types';
import { formatLatency, formatNumber, formatRelativeTime } from '../utils/format';

interface ModelsViewProps {
  models: ModelInfo[];
  providers: ProviderHealth[];
  searchProviders: SearchProviderInfo[];
  onRefreshModels: () => Promise<void>;
  onOpenMobileSidebar: () => void;
}

export function ModelsView({
  models,
  providers,
  searchProviders,
  onRefreshModels,
  onOpenMobileSidebar,
}: ModelsViewProps) {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadUsage = async () => {
    try {
      const u = await api.getUsage();
      setUsage(u);
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    void loadUsage();
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([onRefreshModels(), loadUsage()]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleResetCooldown = async (providerId: string) => {
    await api.resetCooldown(providerId);
    await onRefreshModels();
  };

  return (
    <div className="h-full flex flex-col bg-[#F8F9FB] dark:bg-[#0B0E14]">
      <header className="shrink-0 h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111620] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Open navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Menu className="w-5 h-5" />
          </button>
          <h1 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
            Models, routing & usage
          </h1>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-5xl mx-auto space-y-6">
          {/* Summary metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Your requests</div>
              <div className="font-display text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                {formatNumber(usage?.totals.requests ?? 0)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                Limit: {usage?.limits.requestsPerMinute ?? 30}/min · {usage?.limits.maxConcurrent ?? 3} concurrent
              </div>
            </div>
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Input tokens</div>
              <div className="font-display text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                {formatNumber(usage?.totals.inputTokens ?? 0)}
              </div>
              <div className="text-[11px] text-slate-500">Tracked from responses or estimates</div>
            </div>
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Output tokens</div>
              <div className="font-display text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                {formatNumber(usage?.totals.outputTokens ?? 0)}
              </div>
              <div className="text-[11px] text-slate-500">Across your workspace</div>
            </div>
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Errors recorded</div>
              <div className="font-display text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                {formatNumber(usage?.totals.errors ?? 0)}
              </div>
              <div className="text-[11px] text-slate-500">Honest upstream failure count</div>
            </div>
          </div>

          {/* Provider adapters */}
          <section className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Provider adapter status
            </h2>
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Provider</th>
                    <th className="py-2.5 px-4 font-semibold">Availability</th>
                    <th className="py-2.5 px-4 font-semibold">Details</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Last latency</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Failures</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {providers.map((p) => (
                    <tr key={p.provider}>
                      <td className="py-2.5 px-4 font-mono font-medium capitalize text-slate-900 dark:text-slate-100">
                        {p.provider}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className={p.available ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-slate-500 dark:text-slate-400'}>
                          {p.available ? 'Available' : p.cooldownUntil ? 'Cooldown' : 'Unavailable'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                        {p.reason}
                        {p.cooldownUntil && (
                          <button
                            type="button"
                            onClick={() => handleResetCooldown(p.provider)}
                            className="ml-2 text-blue-700 dark:text-blue-400 underline"
                          >
                            Reset cooldown
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatLatency(p.lastLatencyMs)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {p.consecutiveFailures}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Public search & research sources (100% keyless, zero extra API keys required) */}
          <section className="space-y-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Public search & research sources
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Every source below is free, public, and active out of the box—no extra API keys are required.
              </p>
            </div>
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Source</th>
                    <th className="py-2.5 px-4 font-semibold">Status</th>
                    <th className="py-2.5 px-4 font-semibold">Scope</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {searchProviders.map((sp) => (
                    <tr key={sp.id}>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {sp.name}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          Active (keyless)
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{sp.scope}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Model catalog */}
          <section className="space-y-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Model capability catalog
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Automatic routing only chooses available free-tier or local models and never silently overrides an explicit user selection or switches to a paid service.
              </p>
            </div>
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Model</th>
                    <th className="py-2.5 px-4 font-semibold">Status</th>
                    <th className="py-2.5 px-4 font-semibold">Tier</th>
                    <th className="py-2.5 px-4 font-semibold">Capabilities</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Context</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {models.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{m.displayName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{m.id} · {m.provider}</div>
                      </td>
                      <td className="py-2.5 px-4">
                        <span className={m.available ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-slate-500'}>
                          {m.available ? 'Ready' : 'Unavailable'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                        {m.costTier === 'free_tier' ? 'Free tier' : m.costTier === 'paid_tier' ? 'Paid key required' : m.costTier === 'local' ? 'Local' : 'External key'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                        {[
                          m.capabilities.streaming && 'Stream',
                          m.capabilities.toolCalling && 'Tools',
                          m.capabilities.vision && 'Vision',
                          m.capabilities.reasoning && 'Reasoning',
                          m.capabilities.searchGrounding && 'Search',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatNumber(m.contextWindow)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent requests */}
          <section className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Recent inference requests
            </h2>
            {!usage || usage.recentRequests.length === 0 ? (
              <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-xs text-slate-500">
                No inference requests recorded in this workspace yet.
              </div>
            ) : (
              <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Time</th>
                      <th className="py-2.5 px-4 font-semibold">Model</th>
                      <th className="py-2.5 px-4 font-semibold">Route</th>
                      <th className="py-2.5 px-4 font-semibold">Status</th>
                      <th className="py-2.5 px-4 font-semibold text-right">TTFT</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Total</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Tokens</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {usage.recentRequests.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 px-4 text-slate-500 tabular-nums">{formatRelativeTime(r.createdAt)}</td>
                        <td className="py-2 px-4 font-mono text-[11px]">{r.modelId}</td>
                        <td className="py-2 px-4 text-slate-600 dark:text-slate-400">{r.routingMode}</td>
                        <td className="py-2 px-4">
                          <span
                            className={
                              r.status === 'completed'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : r.status === 'cancelled'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-red-700 dark:text-red-400'
                            }
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">{formatLatency(r.firstTokenMs)}</td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">{formatLatency(r.totalLatencyMs)}</td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">
                          {formatNumber((r.inputTokens ?? 0) + (r.outputTokens ?? 0))}
                          {r.tokensEstimated ? '*' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
