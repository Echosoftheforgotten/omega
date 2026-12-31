import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Menu, Pencil, Plus, Trash2, Check, X } from 'lucide-react';
import { api } from '../api/client';
import type { MemoryCategory, MemoryItem } from '../types';
import { formatRelativeTime } from '../utils/format';

interface MemoryViewProps {
  onOpenMobileSidebar: () => void;
}

const CATEGORIES: Array<{ id: MemoryCategory | 'all'; label: string; help: string }> = [
  { id: 'all', label: 'All memories', help: 'All user-approved memory entries.' },
  { id: 'preference', label: 'Preferences', help: 'Response style, formatting, languages.' },
  { id: 'context', label: 'Useful context', help: 'Ongoing projects and technical environment.' },
  { id: 'conversation', label: 'Conversation notes', help: 'Scoped to a single conversation.' },
];

export function MemoryView({ onOpenMobileSidebar }: MemoryViewProps) {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [filter, setFilter] = useState<MemoryCategory | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newCategory, setNewCategory] = useState<MemoryCategory>('preference');
  const [newContent, setNewContent] = useState('');
  const [newTags, setNewTags] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.listMemories(filter === 'all' ? undefined : filter);
      setMemories(res.memories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load memories.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [filter]);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const tags = newTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await api.createMemory({
        category: newCategory,
        content: newContent.trim(),
        tags,
      });
      setNewContent('');
      setNewTags('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save memory.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (id: string) => {
    setError(null);
    try {
      await api.updateMemory(id, { content: editContent.trim() });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update memory.');
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await api.deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.');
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
          Long-term memory
        </h1>
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-4xl mx-auto space-y-6">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Inspectable user memory
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Memory is strictly explicit and separate from model training. Messages are never silently saved as permanent memory, and credential-like strings (API keys, passwords, tokens) are automatically rejected.
            </p>
          </div>

          {/* Add memory form */}
          <form
            onSubmit={handleAdd}
            className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="mem-cat" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Category
                </label>
                <select
                  id="mem-cat"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="preference">User-approved preference</option>
                  <option value="context">Ongoing context</option>
                  <option value="conversation">Conversation note</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="mem-tags" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Tags (optional, comma-separated)
                </label>
                <input
                  id="mem-tags"
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="typescript, formatting, math"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label htmlFor="mem-content" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Memory entry
              </label>
              <textarea
                id="mem-content"
                rows={2}
                required
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="Example: Prefer concise TypeScript solutions with explicit return types and unit tests."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20"
              />
            </div>

            {error && (
              <div role="alert" className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting || !newContent.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1E40AF] hover:bg-[#1D3A9E] dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>Save memory</span>
              </button>
            </div>
          </form>

          {/* Filter tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-lg w-fit">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setFilter(c.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filter === c.id
                    ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          {/* Memory list */}
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading memories…</div>
          ) : memories.length === 0 ? (
            <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-1">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No memories stored yet</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add a preference or ongoing project detail above so Project Ω can tailor responses across conversations.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl">
              {memories.map((m) => (
                <div key={m.id} className="p-4 sm:px-5 flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-700 dark:text-slate-300 capitalize">
                        {m.category}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatRelativeTime(m.updatedAt)}</span>
                      {m.tags.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{m.tags.join(', ')}</span>
                        </>
                      )}
                    </div>

                    {editingId === m.id ? (
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          aria-label="Edit memory content"
                          className="flex-1 px-2.5 py-1.5 text-sm bg-slate-50 dark:bg-slate-900 border border-blue-600 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(m.id)}
                          aria-label="Save memory edit"
                          className="p-1.5 text-emerald-700 dark:text-emerald-400"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel memory edit"
                          className="p-1.5 text-slate-400"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">{m.content}</p>
                    )}
                  </div>

                  {editingId !== m.id && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(m.id);
                          setEditContent(m.content);
                        }}
                        aria-label="Edit memory"
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(m.id)}
                        aria-label="Delete memory"
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
