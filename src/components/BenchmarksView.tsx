import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Menu, Play, XCircle } from 'lucide-react';
import { api } from '../api/client';
import type { BenchmarkReport, Combo20Data } from '../types';
import { formatLatency, formatNumber } from '../utils/format';

interface BenchmarksViewProps {
  onOpenMobileSidebar: () => void;
}

export function BenchmarksView({ onOpenMobileSidebar }: BenchmarksViewProps) {
  const [combo20, setCombo20] = useState<Combo20Data | null>(null);
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [candidate, setCandidate] = useState('10101010120261313517');
  const [checkResult, setCheckResult] = useState<{ candidate: string; valid: boolean; errors: string[] } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [cRes, rRes] = await Promise.all([api.getCombo20(), api.getLatestBenchmark()]);
        setCombo20(cRes.combo20);
        setReport(rRes.report);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load benchmark data.');
      }
    })();
  }, []);

  const handleRunSuite = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await api.runBenchmark();
      setReport(res.report);
      setCombo20(res.report.combo20);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation suite failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleVerifyCandidate = async (e: FormEvent) => {
    e.preventDefault();
    if (!candidate.trim()) return;
    try {
      const res = await api.verifyCandidate(candidate.trim());
      setCheckResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification request failed.');
    }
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
            Evaluation & benchmarks
          </h1>
        </div>
        <button
          type="button"
          onClick={handleRunSuite}
          disabled={running}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1E40AF] hover:bg-[#1D3A9E] dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
        >
          {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          <span>{running ? 'Running suite…' : 'Run evaluation suite'}</span>
        </button>
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-5xl mx-auto space-y-6">
          {error && (
            <div role="alert" className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-lg px-4 py-2.5">
              {error}
            </div>
          )}

          {/* 20-digit combinatorial benchmark */}
          <section className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                20-digit combinatorial benchmark
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Count 20-digit integers (nonzero leading digit) with exactly 8 even digits, no adjacent identical digits, divisible by 9 and 11 (mod 99), containing substring <code className="font-mono">2026</code> exactly once. Computed with exact BigInt DP in TypeScript and independently cross-verified in Python 3.11.
              </p>
            </div>

            {combo20 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="text-[11px] font-medium text-slate-500">Exact count</div>
                  <div className="font-mono text-lg font-bold tabular-nums text-slate-950 dark:text-white break-all">
                    {BigInt(combo20.exactCount).toLocaleString()}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {combo20.exactCount} · {combo20.computeDurationMs} ms
                  </div>
                </div>
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="text-[11px] font-medium text-slate-500">Smallest valid integer</div>
                  <div className="font-mono text-sm font-semibold tabular-nums text-slate-950 dark:text-white break-all">
                    {combo20.smallestValid}
                  </div>
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                    {combo20.smallestVerified ? 'Independently verified' : 'Verification failed'}
                  </div>
                </div>
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="text-[11px] font-medium text-slate-500">Largest valid integer</div>
                  <div className="font-mono text-sm font-semibold tabular-nums text-slate-950 dark:text-white break-all">
                    {combo20.largestValid}
                  </div>
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                    {combo20.largestVerified ? 'Independently verified' : 'Verification failed'}
                  </div>
                </div>
              </div>
            )}

            {combo20 && (
              <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                <div className="font-semibold text-slate-800 dark:text-slate-200">Recurrence</div>
                <p className="font-mono text-[11px] bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 leading-relaxed">
                  {combo20.recurrenceDescription}
                </p>
              </div>
            )}

            {/* Independent candidate verifier */}
            <form onSubmit={handleVerifyCandidate} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <label htmlFor="verify-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Verify any 20-digit candidate
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="verify-input"
                  type="text"
                  value={candidate}
                  onChange={(e) => setCandidate(e.target.value)}
                  className="flex-1 min-w-[220px] px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
                >
                  Check constraints
                </button>
              </div>
              {checkResult && (
                <div
                  className={`text-xs rounded-lg px-3 py-2 border ${
                    checkResult.valid
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                      : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/50 text-red-800 dark:text-red-300'
                  }`}
                >
                  {checkResult.valid
                    ? `${checkResult.candidate} satisfies all 6 constraints (including exact BigInt mod 9 and mod 11).`
                    : `${checkResult.candidate} failed: ${checkResult.errors.join(' ')}`}
                </div>
              )}
            </form>
          </section>

          {/* Executable suite report */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Automated evaluation suite report
              </h2>
              {report && (
                <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  {report.passedTests}/{report.totalTests} passed · {formatLatency(report.totalDurationMs)} · run {report.runId}
                </div>
              )}
            </div>

            {!report ? (
              <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No suite run recorded yet</p>
                <p className="text-xs text-slate-500">
                  Click "Run evaluation suite" above to execute all deterministic tests, security boundary checks, and Python 3.11 cross-verification live on the server.
                </p>
              </div>
            ) : (
              <>
                <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 px-4 font-semibold">Result</th>
                        <th className="py-2.5 px-4 font-semibold">Category</th>
                        <th className="py-2.5 px-4 font-semibold">Test & description</th>
                        <th className="py-2.5 px-4 font-semibold">Actual / evidence</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {report.results.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            {r.passed ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Pass</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium">
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Fail</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-slate-500">{r.category}</td>
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{r.name}</div>
                            <div className="text-[11px] text-slate-500">{r.description}</div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 dark:text-slate-300 max-w-xs break-words">
                            <div>{r.actual}</div>
                            <div className="text-slate-400 truncate">{r.evidence}</div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatNumber(r.durationMs)} ms
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {report.limitations.length > 0 && (
                  <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Known environment limitations
                    </h3>
                    <ul className="list-disc pl-5 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                      {report.limitations.map((lim, i) => (
                        <li key={i}>{lim}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
