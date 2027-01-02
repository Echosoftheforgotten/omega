import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Menu,
  MessageSquarePlus,
  Search,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { PublicResearchOutput, ResearchResultItem, ResearchSource } from '../types';
import { buildAskFromResearchPrompt } from '../utils/chatHelpers';
import { isSafeHref } from '../utils/format';

interface ResearchViewProps {
  onOpenMobileSidebar: () => void;
  onAskInChat: (prompt: string) => void;
}

const RESEARCH_CACHE_KEY = 'omega_research_view_state_v1';

interface CachedResearchState {
  query: string;
  source: ResearchSource;
  output: PublicResearchOutput | null;
  recentSearches: Array<{ query: string; source: ResearchSource }>;
  savedUrls: Record<string, 'full' | 'summary'>;
}

function readCachedState(): CachedResearchState {
  try {
    const raw = sessionStorage.getItem(RESEARCH_CACHE_KEY);
    if (!raw) return { query: '', source: 'auto', output: null, recentSearches: [], savedUrls: {} };
    const parsed = JSON.parse(raw) as Partial<CachedResearchState>;
    const savedUrls: Record<string, 'full' | 'summary'> = {};
    if (parsed.savedUrls && typeof parsed.savedUrls === 'object') {
      for (const [k, v] of Object.entries(parsed.savedUrls)) {
        if (v === 'full' || v === 'summary') savedUrls[k] = v;
      }
    }
    return {
      query: typeof parsed.query === 'string' ? parsed.query : '',
      source: typeof parsed.source === 'string' ? (parsed.source as ResearchSource) : 'auto',
      output: parsed.output && typeof parsed.output === 'object' ? parsed.output : null,
      recentSearches: Array.isArray(parsed.recentSearches) ? parsed.recentSearches.slice(0, 6) : [],
      savedUrls,
    };
  } catch {
    return { query: '', source: 'auto', output: null, recentSearches: [], savedUrls: {} };
  }
}

const SOURCE_TABS: Array<{ id: ResearchSource; label: string; placeholder: string }> = [
  { id: 'auto', label: 'Auto', placeholder: 'Search news, Wikipedia, papers, books, space, weather, crypto, or code…' },
  { id: 'news', label: 'News', placeholder: 'e.g. latest world news, climate, AI, elections…' },
  { id: 'web', label: 'Knowledge', placeholder: 'e.g. Albert Einstein Nobel prize, quantum entanglement…' },
  { id: 'papers', label: 'Papers', placeholder: 'e.g. solid-state batteries, CRISPR, transformers…' },
  { id: 'biomed', label: 'Health', placeholder: 'e.g. ibuprofen, mRNA vaccine clinical trial…' },
  { id: 'code', label: 'Code', placeholder: 'e.g. MDN CSS grid, zod npm, tokio rust crate…' },
  { id: 'books', label: 'Books', placeholder: 'e.g. Dune, Isaac Asimov, quantum computing…' },
  { id: 'space', label: 'Space', placeholder: 'e.g. SpaceX launch, Artemis, James Webb…' },
  { id: 'geography', label: 'Places', placeholder: 'e.g. Mount Fuji, population of Japan…' },
  { id: 'biology', label: 'Species', placeholder: 'e.g. Panthera tigris, monarch butterfly…' },
  { id: 'weather', label: 'Weather', placeholder: 'e.g. Tokyo, San Francisco, London…' },
  { id: 'finance', label: 'FX & Crypto', placeholder: 'e.g. 250 USD to EUR, bitcoin price…' },
  { id: 'earthquakes', label: 'Quakes', placeholder: 'Latest M4.5+ earthquakes worldwide' },
  { id: 'dictionary', label: 'Dictionary', placeholder: 'e.g. serendipity, ephemeral…' },
];

const QUICK_LOOKUPS: Array<{ label: string; query: string; source: ResearchSource }> = [
  { label: 'World headlines', query: 'latest world news', source: 'news' },
  { label: 'Upcoming launches', query: 'upcoming rocket launches', source: 'space' },
  { label: 'Tokyo weather & AQI', query: 'Tokyo', source: 'weather' },
  { label: 'Bitcoin & Ethereum', query: 'bitcoin and ethereum price in USD', source: 'finance' },
  { label: 'Recent earthquakes', query: 'recent significant earthquakes', source: 'earthquakes' },
  { label: 'Solid-state battery papers', query: 'solid-state batteries', source: 'papers' },
  { label: 'MDN CSS grid docs', query: 'CSS grid', source: 'code' },
  { label: 'Define serendipity', query: 'serendipity', source: 'dictionary' },
];

function getHostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function ResearchView({ onOpenMobileSidebar, onAskInChat }: ResearchViewProps) {
  const initial = useState<CachedResearchState>(() => readCachedState())[0];
  const [query, setQuery] = useState(initial.query);
  const [source, setSource] = useState<ResearchSource>(initial.source);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [output, setOutput] = useState<PublicResearchOutput | null>(initial.output);
  const [recentSearches, setRecentSearches] = useState<Array<{ query: string; source: ResearchSource }>>(
    initial.recentSearches
  );
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [savingUrl, setSavingUrl] = useState<string | null>(null);
  const [savedUrls, setSavedUrls] = useState<Record<string, 'full' | 'summary'>>(initial.savedUrls);
  const [providersOpen, setProvidersOpen] = useState(false);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        RESEARCH_CACHE_KEY,
        JSON.stringify({ query, source, output, recentSearches, savedUrls })
      );
    } catch {
      // Ignore quota errors
    }
  }, [query, source, output, recentSearches, savedUrls]);

  const activeTab = SOURCE_TABS.find((t) => t.id === source) ?? SOURCE_TABS[0];

  const executeLookup = async (nextQuery: string, nextSource: ResearchSource) => {
    const trimmed = nextQuery.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setSource(nextSource);
    setQuery(trimmed);
    try {
      const res = await api.runResearch(trimmed, nextSource, 5);
      setOutput(res);
      setRecentSearches((prev) => {
        const filtered = prev.filter(
          (item) => !(item.query.toLowerCase() === trimmed.toLowerCase() && item.source === nextSource)
        );
        return [{ query: trimmed, source: nextSource }, ...filtered].slice(0, 6);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach public research sources.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const targetQuery = source === 'earthquakes' && !query.trim() ? 'recent significant earthquakes' : query;
    void executeLookup(targetQuery, source);
  };

  const handleCopyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(null), 1500);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveToKnowledge = async (item: ResearchResultItem) => {
    if (savingUrl || savedUrls[item.url]) return;
    setSavingUrl(item.url);
    setError(null);
    try {
      const res = await api.saveResearchToKnowledge(item, true);
      setSavedUrls((prev) => ({
        ...prev,
        [item.url]: res.fetchedFullPage ? 'full' : 'summary',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save source to Knowledge.');
    } finally {
      setSavingUrl(null);
    }
  };

  const handleAskAbout = (item: ResearchResultItem) => {
    onAskInChat(buildAskFromResearchPrompt(item));
  };

  const okProvidersCount = output ? output.providers.filter((p) => p.status === 'ok').length : 0;

  return (
    <div className="h-full flex flex-col bg-[#F8F9FB] dark:bg-[#0B0E14]">
      <header className="shrink-0 h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111620] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Open navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <h1 className="font-display text-sm font-semibold text-slate-950 dark:text-white truncate">
            Live research explorer
          </h1>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 hidden sm:inline">
          Keyless public APIs &amp; RSS feeds
        </span>
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Search form */}
          <div className="space-y-3">
            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={activeTab.placeholder}
                  aria-label="Search live public sources"
                  className="w-full pl-10 pr-9 py-2.5 text-sm bg-white dark:bg-[#111620] border border-slate-300/90 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-400"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search query"
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute right-2 top-1/2 -translate-y-1/2"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={loading || (source !== 'earthquakes' && !query.trim())}
                className="px-4 py-2.5 rounded-xl bg-[#1E40AF] hover:bg-[#1D3A9E] dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-semibold transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {loading ? 'Searching…' : 'Search'}
              </button>
            </form>

            {/* Interactive category filter tabs */}
            <div
              role="tablist"
              aria-label="Research source category"
              className="flex items-center justify-between gap-0.5 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800/80 overflow-x-auto"
            >
              {SOURCE_TABS.map((tab) => {
                const active = tab.id === source;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setSource(tab.id);
                      if (tab.id === 'earthquakes') {
                        void executeLookup('recent significant earthquakes', 'earthquakes');
                      } else if (query.trim()) {
                        void executeLookup(query, tab.id);
                      }
                    }}
                    className={`px-2 py-1.5 rounded-lg text-[11.5px] transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white font-semibold shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="px-4 py-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {/* Loading skeletons */}
          {loading && (
            <div className="space-y-3" aria-busy="true" aria-label="Searching public sources">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5 animate-pulse"
                >
                  <div className="h-3 w-40 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-full rounded bg-slate-100 dark:bg-slate-800/70" />
                </div>
              ))}
            </div>
          )}

          {/* Results */}
          {!loading && output && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-2 tabular-nums">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {output.results.length} result{output.results.length === 1 ? '' : 's'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Routed to {output.selectedSources.join(', ')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {okProvidersCount}/{output.providers.length} sources returned data
                  </span>
                  {output.cached && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Cached</span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setProvidersOpen((v) => !v)}
                  aria-expanded={providersOpen}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                >
                  {providersOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  <span>Source breakdown</span>
                </button>
              </div>

              {providersOpen && (
                <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                      <tr>
                        <th className="py-2 px-4 font-semibold">Provider</th>
                        <th className="py-2 px-4 font-semibold">Status</th>
                        <th className="py-2 px-4 font-semibold text-right">Items</th>
                        <th className="py-2 px-4 font-semibold">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {output.providers.map((p) => (
                        <tr key={p.provider}>
                          <td className="py-2 px-4 font-medium text-slate-900 dark:text-slate-100">{p.provider}</td>
                          <td className="py-2 px-4">
                            <span
                              className={
                                p.status === 'ok'
                                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                  : p.status === 'error'
                                    ? 'text-red-700 dark:text-red-400 font-medium'
                                    : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {p.status}
                            </span>
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums">{p.count}</td>
                          <td className="py-2 px-4 text-slate-500 dark:text-slate-400">{p.note || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {output.results.length === 0 ? (
                <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    No matching results found
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Try broader keywords or switch to a different category tab above.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {output.results.map((item, idx) => {
                    const safeUrl = isSafeHref(item.url) ? item.url : null;
                    const host = getHostLabel(item.url);
                    return (
                      <article
                        key={`${item.url}-${idx}`}
                        className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-2 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">{item.source}</span>
                          {item.publishedAt && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">{item.publishedAt}</span>
                            </>
                          )}
                          {host && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono truncate max-w-[240px]">{host}</span>
                            </>
                          )}
                        </div>

                        <h2 className="font-display text-[15px] font-semibold leading-snug text-slate-950 dark:text-white">
                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
                            >
                              {item.title}
                            </a>
                          ) : (
                            item.title
                          )}
                        </h2>

                        {item.snippet && (
                          <p className="text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
                            {item.snippet}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-4 pt-1.5 text-xs">
                          <button
                            type="button"
                            onClick={() => handleAskAbout(item)}
                            className="inline-flex items-center gap-1.5 font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                          >
                            <MessageSquarePlus className="w-3.5 h-3.5" />
                            <span>Ask Ω about this</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleSaveToKnowledge(item)}
                            disabled={savingUrl === item.url || Boolean(savedUrls[item.url])}
                            className={`inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                              savedUrls[item.url]
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            } disabled:cursor-default`}
                          >
                            {savingUrl === item.url ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : savedUrls[item.url] ? (
                              <BookmarkCheck className="w-3.5 h-3.5" />
                            ) : (
                              <BookmarkPlus className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {savingUrl === item.url
                                ? 'Saving…'
                                : savedUrls[item.url] === 'full'
                                  ? 'Saved page'
                                  : savedUrls[item.url] === 'summary'
                                    ? 'Saved summary'
                                    : 'Save to Knowledge'}
                            </span>
                          </button>

                          {safeUrl && (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                            >
                              <span>Open source</span>
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            </a>
                          )}

                          {safeUrl && (
                            <button
                              type="button"
                              onClick={() => void handleCopyLink(safeUrl)}
                              className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                            >
                              {copiedUrl === safeUrl ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedUrl === safeUrl ? 'Copied' : 'Copy link'}</span>
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {output.limitationsNote && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                  {output.limitationsNote}
                </p>
              )}
            </div>
          )}

          {/* Initial discovery state */}
          {!loading && !output && (
            <div className="space-y-4 pt-2">
              <div className="space-y-1">
                <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white text-balance">
                  Instant lookup across free public sources
                </h2>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400 max-w-2xl">
                  Search live news wires, Wikipedia summaries, scientific papers, clinical trials, FDA drug labels, code registries, books, space missions, weather and air quality, exchange rates, crypto, and earthquakes—then send any source directly into chat.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {QUICK_LOOKUPS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => void executeLookup(item.query, item.source)}
                    className="p-3.5 text-left rounded-xl bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors space-y-1"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">{item.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.query}
                    </div>
                  </button>
                ))}
              </div>

              {recentSearches.length > 0 && (
                <div className="pt-2 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-medium">Recent lookups</span>
                    <button
                      type="button"
                      onClick={() => setRecentSearches([])}
                      className="hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {recentSearches.map((r) => (
                      <button
                        key={`${r.source}-${r.query}`}
                        type="button"
                        onClick={() => void executeLookup(r.query, r.source)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111620] hover:border-slate-300 dark:hover:border-slate-700 text-xs text-slate-700 dark:text-slate-300 transition-colors"
                      >
                        {r.query}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
