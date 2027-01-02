import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Activity,
  BarChart3,
  ExternalLink,
  FileText,
  Loader2,
  Menu,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  DetailedRagSearchResponse,
  DocumentChunk,
  DocumentItem,
  RetrievalBenchmarkReport,
  RetrievalCoverageReport,
} from '../types';
import { formatBytes, formatRelativeTime } from '../utils/format';

interface KnowledgeViewProps {
  onOpenMobileSidebar: () => void;
}

function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function formatScore(value: number): string {
  return value.toFixed(3);
}

function coverageTone(status: RetrievalCoverageReport['status']): string {
  if (status === 'FOUND') {
    return 'text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30';
  }
  if (status === 'RANKING_GAP') {
    return 'text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30';
  }
  return 'text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60';
}

export function KnowledgeView({ onOpenMobileSidebar }: KnowledgeViewProps) {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [totalDocs, setTotalDocs] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [mimeType, setMimeType] = useState('text/markdown');
  const [content, setContent] = useState('');
  const [ingesting, setIngesting] = useState(false);

  const [selectedDoc, setSelectedDoc] = useState<{
    document: DocumentItem;
    chunks: DocumentChunk[];
    totalChunks?: number;
  } | null>(null);

  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(8);
  const [expandTerms, setExpandTerms] = useState(true);
  const [searchResponse, setSearchResponse] = useState<DetailedRagSearchResponse | null>(null);
  const [coverageReport, setCoverageReport] = useState<RetrievalCoverageReport | null>(null);
  const [searching, setSearching] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);

  const [recovering, setRecovering] = useState(false);
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchmarkReport, setBenchmarkReport] = useState<RetrievalBenchmarkReport | null>(null);
  const [showBenchmarkQueries, setShowBenchmarkQueries] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.listDocuments();
      setDocs(res.documents);
      setTotalDocs(res.total ?? res.documents.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load documents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const totalChunksCount = docs.reduce((acc, d) => acc + d.chunkCount, 0);
  const boilerplateCount = docs.filter((d) => /wikipedia\s*the\s*free\s*encyclopedia/i.test(d.title)).length;

  const handleIngest = async (e: FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    setError(null);
    setNotice(null);
    setIngesting(true);
    try {
      const res = await api.ingestDocument({
        title: title.trim() || undefined,
        sourceUrl: sourceUrl.trim() || undefined,
        mimeType,
        content,
      });
      if (res.duplicate) {
        setNotice(
          `Duplicate detected — matched existing document "${res.document.title}" (${res.document.id}) without creating a duplicate copy.`
        );
      } else {
        setNotice(`Indexed "${res.document.title}" (${res.document.id}) across ${res.document.chunkCount} chunks.`);
      }
      setTitle('');
      setSourceUrl('');
      setContent('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ingestion failed.');
    } finally {
      setIngesting(false);
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.size > 380_000) {
      setError('Uploaded text document exceeds the 380 KB inline limit.');
      e.target.value = '';
      return;
    }
    try {
      const txt = await file.text();
      setTitle(file.name);
      setMimeType(
        file.type ||
          (file.name.endsWith('.md')
            ? 'text/markdown'
            : file.name.endsWith('.csv')
              ? 'text/csv'
              : file.name.endsWith('.json')
                ? 'application/json'
                : file.name.endsWith('.html')
                  ? 'text/html'
                  : 'text/plain')
      );
      setContent(txt);
    } catch {
      setError('Failed to read selected file.');
    }
    e.target.value = '';
  };

  const handleInspect = async (docId: string) => {
    setError(null);
    try {
      const res = await api.getDocument(docId);
      setSelectedDoc(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load document chunks.');
    }
  };

  const handleDelete = async (docId: string) => {
    setError(null);
    setNotice(null);
    try {
      await api.deleteDocument(docId);
      setDocs((prev) => prev.filter((d) => d.id !== docId));
      setTotalDocs((prev) => Math.max(0, prev - 1));
      if (selectedDoc?.document.id === docId) setSelectedDoc(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete document.');
    }
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError(null);
    try {
      const res = await api.searchDocuments(query.trim(), topK, {
        expandTerms,
        includeCoverage: true,
      });
      setSearchResponse(res);
      setCoverageReport(res.coverage ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleDiagnose = async () => {
    if (!query.trim()) return;
    setDiagnosing(true);
    setError(null);
    try {
      const res = await api.diagnoseDocuments(query.trim(), topK);
      setCoverageReport(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Coverage diagnostic failed.');
    } finally {
      setDiagnosing(false);
    }
  };

  const handleRecoverMetadata = async () => {
    setRecovering(true);
    setError(null);
    setNotice(null);
    try {
      const { summary } = await api.recoverDocumentMetadata();
      setNotice(
        `Metadata recovery complete: inspected ${summary.inspected}, recovered ${summary.recovered}, marked unavailable ${summary.markedUnavailable}, sections updated ${summary.sectionsUpdated}.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Metadata recovery failed.');
    } finally {
      setRecovering(false);
    }
  };

  const handleRunBenchmark = async () => {
    setBenchmarking(true);
    setError(null);
    try {
      const { report } = await api.runRetrievalBenchmark();
      setBenchmarkReport(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark failed.');
    } finally {
      setBenchmarking(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[#F8F9FB] dark:bg-[#0B0E14]">
      <header className="shrink-0 h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111620] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Open navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Menu className="w-5 h-5" />
          </button>
          <h1 className="font-display text-sm font-semibold text-slate-950 dark:text-white truncate">
            Knowledge base (RAG)
          </h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRecoverMetadata}
            disabled={recovering}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${recovering ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Recover metadata</span>
          </button>
          <button
            type="button"
            onClick={handleRunBenchmark}
            disabled={benchmarking}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            {benchmarking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BarChart3 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">Run 12-topic benchmark</span>
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1 max-w-3xl">
              <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                Document retrieval &amp; indexing
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Full-index hybrid retrieval combines BM25/IDF, exact phrase matching, clinical synonym expansion, and optional vector cosine similarity with 0-based chunk citations.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
              <span>{totalDocs} docs</span>
              <span>{totalChunksCount} chunks</span>
              {boilerplateCount > 0 && (
                <span className="text-amber-700 dark:text-amber-400">{boilerplateCount} generic titles</span>
              )}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-lg px-4 py-2.5"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="text-xs text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/50 rounded-lg px-4 py-2.5"
            >
              {notice}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Ingest form */}
            <form
              onSubmit={handleIngest}
              className="lg:col-span-6 bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Ingest document</h3>
                <div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".txt,.md,.csv,.json,.html,.htm"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Load file</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label htmlFor="doc-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Title (optional)
                  </label>
                  <input
                    id="doc-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Extracted from article content if blank"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="doc-mime" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Format
                  </label>
                  <select
                    id="doc-mime"
                    value={mimeType}
                    onChange={(e) => setMimeType(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="text/markdown">Markdown</option>
                    <option value="text/plain">Plain text</option>
                    <option value="text/csv">CSV</option>
                    <option value="application/json">JSON</option>
                    <option value="text/html">HTML</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="doc-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Source URL (optional)
                </label>
                <input
                  id="doc-url"
                  type="url"
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder="https://en.wikipedia.org/wiki/..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="doc-body" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Content
                </label>
                <textarea
                  id="doc-body"
                  rows={5}
                  required
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Paste document content here to segment with section headings, deduplicate, and index…"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={ingesting || !content.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1E40AF] hover:bg-[#1D3A9E] dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {ingesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Index document</span>
                </button>
              </div>
            </form>

            {/* Retrieval tester & coverage diagnostic */}
            <div className="lg:col-span-6 bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Test retrieval &amp; coverage</h3>
                <div className="flex items-center gap-2">
                  <label htmlFor="rag-topk" className="text-[11px] text-slate-500 dark:text-slate-400">
                    topK
                  </label>
                  <select
                    id="rag-topk"
                    value={topK}
                    onChange={(e) => setTopK(Number(e.target.value))}
                    className="px-2 py-1 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200"
                  >
                    {[5, 8, 12, 20, 30].map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <form onSubmit={handleSearch} className="space-y-2.5">
                <div className="flex gap-2">
                  <label htmlFor="rag-query" className="sr-only">
                    Search query
                  </label>
                  <input
                    id="rag-query"
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Test query against entire index…"
                    className="flex-1 min-w-0 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={searching || !query.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-40"
                  >
                    {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    <span>Search</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDiagnose}
                    disabled={diagnosing || !query.trim()}
                    title="Verify full-index coverage"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium disabled:opacity-40"
                  >
                    {diagnosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                    <span className="hidden sm:inline">Diagnose</span>
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={expandTerms}
                    onChange={(e) => setExpandTerms(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-700/30"
                  />
                  <span>Expand clinical terms</span>
                </label>
              </form>

              {coverageReport && (
                <div className={`p-3 rounded-lg border text-xs space-y-1.5 ${coverageTone(coverageReport.status)}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold tracking-tight">{coverageReport.status}</span>
                    <span className="font-mono tabular-nums text-[11px] opacity-85">
                      scanned {coverageReport.chunksScanned}/{coverageReport.totalChunks} chunks (
                      {coverageReport.completeScan ? 'complete' : 'partial'})
                    </span>
                  </div>
                  <p className="leading-snug opacity-95">{coverageReport.statusExplanation}</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums opacity-85">
                    <span>exact: {coverageReport.exactHitCount}</span>
                    <span>expanded: {coverageReport.expandedHitCount}</span>
                    <span>topK: {coverageReport.topKHits}</span>
                    <span>deduped: {coverageReport.duplicateCandidatesRemoved}</span>
                  </div>
                  {coverageReport.matchingDocuments.length > 0 && (
                    <div className="pt-1 border-t border-current/15 space-y-1">
                      {coverageReport.matchingDocuments.slice(0, 4).map((m) => (
                        <div key={m.documentId} className="flex items-center justify-between gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => void handleInspect(m.documentId)}
                            className="underline decoration-current/40 hover:decoration-current truncate text-left"
                          >
                            {m.documentTitle}
                          </button>
                          <span className="font-mono tabular-nums shrink-0">
                            {m.hitCount} hits (chk {m.sampleChunkIndexes.slice(0, 3).join(',')})
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {searchResponse !== null && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <span>
                      {searchResponse.results.length} of {searchResponse.totalMatched} matched · scanned{' '}
                      {searchResponse.totalChunksScanned} chunks
                    </span>
                    {searchResponse.expandedTerms.length > 0 && (
                      <span className="truncate max-w-full">
                        expanded: {searchResponse.expandedTerms.slice(0, 5).join(', ')}
                        {searchResponse.expandedTerms.length > 5 ? '…' : ''}
                      </span>
                    )}
                  </div>

                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {searchResponse.results.length === 0 ? (
                      <p className="text-xs text-slate-500">No matching document chunks found.</p>
                    ) : (
                      searchResponse.results.map((r) => (
                        <div
                          key={r.chunkId}
                          className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-800 dark:text-slate-200 break-words">
                                {r.documentTitle}
                              </span>
                              <span className="font-mono tabular-nums"> · chunk {r.chunkIndex}</span>
                              {r.sectionTitle && (
                                <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                  {r.sectionTitle}
                                  {r.subsectionTitle ? ` / ${r.subsectionTitle}` : ''}
                                </span>
                              )}
                            </div>
                            <span className="font-mono tabular-nums shrink-0 text-slate-700 dark:text-slate-300">
                              {r.method} · {formatScore(r.score)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-4">{r.content}</p>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            <span className="truncate">
                              {r.documentId} | {r.chunkId}
                            </span>
                            {r.scoreBreakdown && (
                              <span>
                                bm25:{formatScore(r.scoreBreakdown.bm25)} phr:{formatScore(r.scoreBreakdown.phrase)}{' '}
                                exp:{formatScore(r.scoreBreakdown.expansion)} vec:
                                {formatScore(r.scoreBreakdown.vector)}
                              </span>
                            )}
                          </div>
                          {r.matchedTerms && r.matchedTerms.length > 0 && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              Matched: {r.matchedTerms.join(', ')}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 12-Topic Retrieval Benchmark */}
          {benchmarkReport && (
            <section className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {benchmarkReport.suite}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Mode: <span className="font-mono">{benchmarkReport.mode}</span> ·{' '}
                    {benchmarkReport.corpusDocuments} docs · {benchmarkReport.corpusChunks} chunks · K=
                    {benchmarkReport.k}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowBenchmarkQueries((v) => !v)}
                    className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    {showBenchmarkQueries ? 'Hide query breakdown' : `Show ${benchmarkReport.queryResults.length} queries`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBenchmarkReport(null)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Dismiss
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-2 px-3 font-semibold">Metric</th>
                      <th className="py-2 px-3 font-semibold text-right">Baseline (LIMIT 500 TF)</th>
                      <th className="py-2 px-3 font-semibold text-right">Hybrid (Full-index BM25)</th>
                      <th className="py-2 px-3 font-semibold text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                    {[
                      ['Precision@K', benchmarkReport.baseline.precisionAtK, benchmarkReport.hybrid.precisionAtK, true],
                      ['Recall@K', benchmarkReport.baseline.recallAtK, benchmarkReport.hybrid.recallAtK, true],
                      ['MRR', benchmarkReport.baseline.mrr, benchmarkReport.hybrid.mrr, true],
                      ['NDCG@K', benchmarkReport.baseline.ndcgAtK, benchmarkReport.hybrid.ndcgAtK, true],
                      ['Relevant-doc rate', benchmarkReport.baseline.relevantDocRate, benchmarkReport.hybrid.relevantDocRate, true],
                      ['Duplicate rate', benchmarkReport.baseline.duplicateRate, benchmarkReport.hybrid.duplicateRate, false],
                      ['Citation accuracy', benchmarkReport.baseline.citationAccuracy, benchmarkReport.hybrid.citationAccuracy, true],
                    ].map(([label, base, hyb, higherIsBetter]) => {
                      const b = Number(base);
                      const h = Number(hyb);
                      const diff = h - b;
                      const good = higherIsBetter ? diff > 0.0001 : diff < -0.0001;
                      return (
                        <tr key={String(label)}>
                          <td className="py-2 px-3 font-sans font-medium text-slate-800 dark:text-slate-200">
                            {label}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">{formatPct(b)}</td>
                          <td className="py-2 px-3 text-right text-slate-900 dark:text-white font-semibold">
                            {formatPct(h)}
                          </td>
                          <td
                            className={`py-2 px-3 text-right ${
                              Math.abs(diff) < 0.0001
                                ? 'text-slate-500'
                                : good
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {diff >= 0 ? '+' : ''}
                            {formatPct(diff)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">{benchmarkReport.note}</p>

              {showBenchmarkQueries && (
                <div className="overflow-x-auto max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 sticky top-0">
                      <tr>
                        <th className="py-2 px-3 font-semibold">Topic</th>
                        <th className="py-2 px-3 font-semibold">Variant</th>
                        <th className="py-2 px-3 font-semibold">Query</th>
                        <th className="py-2 px-3 font-semibold text-right">Base</th>
                        <th className="py-2 px-3 font-semibold text-right">Hybrid</th>
                        <th className="py-2 px-3 font-semibold">Coverage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {benchmarkReport.queryResults.map((q, idx) => (
                        <tr key={`${q.topic}-${q.variant}-${idx}`}>
                          <td className="py-1.5 px-3 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {q.topic}
                          </td>
                          <td className="py-1.5 px-3 font-mono text-slate-500">{q.variant}</td>
                          <td className="py-1.5 px-3 text-slate-700 dark:text-slate-300">{q.query}</td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-500">
                            {q.baselineHits}/{q.expectedCount}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-white font-semibold">
                            {q.hybridHits}/{q.expectedCount}
                          </td>
                          <td className="py-1.5 px-3 font-mono text-slate-600 dark:text-slate-400">
                            {q.coverageStatus}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Document library */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Indexed documents ({totalDocs})
            </h3>
            {loading ? (
              <div className="py-8 text-center text-sm text-slate-500">Loading library…</div>
            ) : docs.length === 0 ? (
              <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
                No documents indexed yet. Upload or paste a document above to enable RAG retrieval in chat.
              </div>
            ) : (
              <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Document &amp; provenance</th>
                      <th className="py-2.5 px-4 font-semibold">Index method</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Chunks</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Size</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {docs.map((doc) => {
                      const extUrl = safeExternalUrl(doc.sourceUrl);
                      return (
                        <tr key={doc.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleInspect(doc.id)}
                                className="inline-flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-400 text-left"
                              >
                                <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span className="truncate max-w-[300px]">{doc.title}</span>
                              </button>
                              {extUrl && (
                                <a
                                  href={extUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`Open source URL for ${doc.title}`}
                                  className="text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 shrink-0"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 pl-5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono">{doc.id}</span>
                              <span>·</span>
                              <span>{doc.mimeType}</span>
                              <span>·</span>
                              <span>{formatRelativeTime(doc.createdAt)}</span>
                              {doc.metadataStatus && doc.metadataStatus !== 'original' && (
                                <>
                                  <span>·</span>
                                  <span
                                    className={`font-mono ${
                                      doc.metadataStatus === 'recovered'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    metadata:{doc.metadataStatus}
                                  </span>
                                </>
                              )}
                              {doc.sourceVersion && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono">v:{doc.sourceVersion}</span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                            {doc.embeddingMethod}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">{doc.chunkCount}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatBytes(doc.fileSize)}</td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDelete(doc.id)}
                              aria-label={`Delete document ${doc.title}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {selectedDoc && (
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white break-words">
                    Chunks for {selectedDoc.document.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    <span>{selectedDoc.document.id}</span>
                    <span>
                      {selectedDoc.chunks.length}
                      {selectedDoc.totalChunks && selectedDoc.totalChunks > selectedDoc.chunks.length
                        ? ` / ${selectedDoc.totalChunks}`
                        : ''}{' '}
                      chunks (0-based index)
                    </span>
                    {safeExternalUrl(selectedDoc.document.sourceUrl) && (
                      <a
                        href={safeExternalUrl(selectedDoc.document.sourceUrl)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                      >
                        <span>source</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDoc(null)}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 shrink-0"
                >
                  Close
                </button>
              </div>
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {selectedDoc.chunks.map((c) => (
                  <div
                    key={c.id}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>
                        Chunk {c.chunkIndex} · {c.id} · ~{c.tokenEstimate} tok
                      </span>
                      {c.sectionTitle && (
                        <span className="font-sans text-slate-600 dark:text-slate-300 truncate">
                          {c.sectionTitle}
                          {c.subsectionTitle ? ` / ${c.subsectionTitle}` : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{c.content}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
