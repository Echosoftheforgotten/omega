import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { FileText, Loader2, Menu, Search, Trash2, Upload } from 'lucide-react';
import { api } from '../api/client';
import type { DocumentChunk, DocumentItem, RagResult } from '../types';
import { formatBytes, formatRelativeTime } from '../utils/format';

interface KnowledgeViewProps {
  onOpenMobileSidebar: () => void;
}

export function KnowledgeView({ onOpenMobileSidebar }: KnowledgeViewProps) {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [mimeType, setMimeType] = useState('text/markdown');
  const [content, setContent] = useState('');
  const [ingesting, setIngesting] = useState(false);

  const [selectedDoc, setSelectedDoc] = useState<{ document: DocumentItem; chunks: DocumentChunk[] } | null>(null);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<RagResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.listDocuments();
      setDocs(res.documents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load documents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleIngest = async (e: FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    setError(null);
    setIngesting(true);
    try {
      await api.ingestDocument({
        title: title.trim() || undefined,
        mimeType,
        content,
      });
      setTitle('');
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
      setMimeType(file.type || (file.name.endsWith('.md') ? 'text/markdown' : file.name.endsWith('.csv') ? 'text/csv' : file.name.endsWith('.json') ? 'application/json' : file.name.endsWith('.html') ? 'text/html' : 'text/plain'));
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
    try {
      await api.deleteDocument(docId);
      setDocs((prev) => prev.filter((d) => d.id !== docId));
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
      const res = await api.searchDocuments(query.trim(), 5);
      setSearchResults(res.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[#F8F9FB] dark:bg-[#0B0E14]">
      <header className="shrink-0 h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111620] flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="Open navigation menu"
          className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <Menu className="w-5 h-5" />
        </button>
        <h1 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
          Knowledge base (RAG)
        </h1>
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-5xl mx-auto space-y-6">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Document retrieval & indexing
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Upload or paste TXT, Markdown, CSV, JSON, or HTML documents. Chunks are embedded via Gemini Embedding 2 (with transparent lexical fallback if embeddings are unavailable) and wrapped as untrusted data during inference so documents can never override system instructions.
            </p>
          </div>

          {error && (
            <div role="alert" className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-lg px-4 py-2.5">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Ingest form */}
            <form
              onSubmit={handleIngest}
              className="lg:col-span-7 bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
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
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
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
                    placeholder="Auto-generated from content if blank"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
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
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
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
                <label htmlFor="doc-body" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Content
                </label>
                <textarea
                  id="doc-body"
                  rows={5}
                  required
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Paste document content here to segment, index, and make searchable in chat…"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20"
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

            {/* Retrieval tester */}
            <div className="lg:col-span-5 bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Test retrieval</h3>
              <form onSubmit={handleSearch} className="flex gap-2">
                <label htmlFor="rag-query" className="sr-only">
                  Search query
                </label>
                <input
                  id="rag-query"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ask a question against your docs…"
                  className="flex-1 min-w-0 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={searching || !query.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-40"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Search</span>
                </button>
              </form>

              {searchResults !== null && (
                <div className="space-y-2.5 max-h-72 overflow-y-auto">
                  {searchResults.length === 0 ? (
                    <p className="text-xs text-slate-500">No matching document chunks found.</p>
                  ) : (
                    searchResults.map((r) => (
                      <div key={r.chunkId} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="font-semibold text-slate-700 dark:text-slate-300 truncate">
                            {r.documentTitle} · chunk {r.chunkIndex + 1}
                          </span>
                          <span className="font-mono tabular-nums shrink-0">
                            {r.method} · {r.score.toFixed(3)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-4">{r.content}</p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Document library */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Indexed documents ({docs.length})
            </h3>
            {loading ? (
              <div className="py-8 text-center text-sm text-slate-500">Loading library…</div>
            ) : docs.length === 0 ? (
              <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
                No documents indexed yet. Upload or paste a document above to enable RAG retrieval in chat.
              </div>
            ) : (
              <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Document</th>
                      <th className="py-2.5 px-4 font-semibold">Index method</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Chunks</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Size</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {docs.map((doc) => (
                      <tr key={doc.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => handleInspect(doc.id)}
                            className="inline-flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-400"
                          >
                            <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate max-w-[260px]">{doc.title}</span>
                          </button>
                          <div className="text-[11px] text-slate-500 pl-5">
                            {doc.mimeType} · {formatRelativeTime(doc.createdAt)}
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
                            onClick={() => handleDelete(doc.id)}
                            aria-label={`Delete document ${doc.title}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {selectedDoc && (
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Chunks for {selectedDoc.document.title}
                </h3>
                <button
                  type="button"
                  onClick={() => setSelectedDoc(null)}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Close
                </button>
              </div>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {selectedDoc.chunks.map((c) => (
                  <div key={c.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                    <div className="text-[11px] font-mono tabular-nums text-slate-500">
                      Chunk {c.chunkIndex + 1} · ~{c.tokenEstimate} tokens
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
