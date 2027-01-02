import { useEffect, useState, type FormEvent } from 'react';
import { Check, Loader2, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { PromptCategory, PromptTemplate } from '../types';

interface PromptLibraryModalProps {
  open: boolean;
  onClose: () => void;
  prompts: PromptTemplate[];
  loading: boolean;
  onCreate: (payload: { title: string; category: PromptCategory; content: string }) => Promise<void>;
  onUpdate: (id: string, payload: { title: string; category: PromptCategory; content: string }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onUsePrompt: (content: string) => void;
}

const CATEGORIES: Array<{ id: PromptCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'general', label: 'General' },
  { id: 'coding', label: 'Coding' },
  { id: 'research', label: 'Research' },
  { id: 'writing', label: 'Writing' },
  { id: 'analysis', label: 'Analysis' },
];

const STARTER_TEMPLATES: Array<{ title: string; category: PromptCategory; content: string }> = [
  {
    title: 'Executive brief (3 bullets + risks)',
    category: 'writing',
    content: 'Summarize the following in 3 crisp bullet points, followed by 2 key risks or open questions:\n\n',
  },
  {
    title: 'Strict code review',
    category: 'coding',
    content: 'Review this code for correctness bugs, security issues, edge cases, and simpler structure. Be direct and concise:\n\n',
  },
  {
    title: 'Verify claim with live sources',
    category: 'research',
    content: 'Use public_research to fact-check the following claim against at least 2 independent sources and cite exact URLs:\n\n',
  },
  {
    title: 'Analyze CSV & highlight outliers',
    category: 'analysis',
    content: 'Use data_analysis on the CSV below, summarize the main trends, flag outliers, and explain the likely drivers:\n\n',
  },
];

export function PromptLibraryModal({
  open,
  onClose,
  prompts,
  loading,
  onCreate,
  onUpdate,
  onDelete,
  onUsePrompt,
}: PromptLibraryModalProps) {
  const [filter, setFilter] = useState<PromptCategory | 'all'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<PromptCategory>('general');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const resetForm = () => {
    setEditingId(null);
    setCreating(false);
    setTitle('');
    setCategory('general');
    setContent('');
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await onUpdate(editingId, { title: title.trim(), category, content: content.trim() });
      } else {
        await onCreate({ title: title.trim(), category, content: content.trim() });
      }
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save prompt template.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = filter === 'all' ? prompts : prompts.filter((p) => p.category === filter);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Prompt library"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[84vh] rounded-2xl bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Prompt library
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {!creating && !editingId && (
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setCreating(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1E40AF] hover:bg-[#1D3A9E] text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New prompt</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close prompt library"
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {(creating || editingId) && (
            <form
              onSubmit={handleSubmit}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Template title"
                  maxLength={80}
                  required
                  className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111620] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-700"
                />
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as PromptCategory)}
                  aria-label="Prompt category"
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111620] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-700"
                >
                  {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </div>
              <textarea
                rows={4}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Write a reusable prompt or instruction…"
                maxLength={4000}
                required
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111620] text-slate-900 dark:text-slate-100 resize-y focus:outline-none focus:border-blue-700"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !title.trim() || !content.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E40AF] hover:bg-[#1D3A9E] text-white text-xs font-medium disabled:opacity-40"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>{editingId ? 'Save changes' : 'Create template'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Saved prompts */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setFilter(c.id)}
                    className={`px-2 py-1 rounded-md text-[11px] transition-colors ${
                      filter === c.id
                        ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white font-semibold'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-slate-400 tabular-nums">{filtered.length} saved</span>
            </div>

            {loading ? (
              <div className="py-8 text-center text-xs text-slate-400">Loading saved prompts…</div>
            ) : filtered.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                No saved templates yet in this category. Create one above or start from a built-in starter below.
              </p>
            ) : (
              <div className="space-y-2">
                {filtered.map((p) => (
                  <div
                    key={p.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {p.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                          {p.category}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onUsePrompt(p.content);
                            onClose();
                          }}
                          className="px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-medium"
                        >
                          Insert
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCreating(false);
                            setEditingId(p.id);
                            setTitle(p.title);
                            setCategory(p.category);
                            setContent(p.content);
                          }}
                          aria-label={`Edit ${p.title}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDelete(p.id)}
                          aria-label={`Delete ${p.title}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-400 line-clamp-2 whitespace-pre-wrap">
                      {p.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Built-in starters */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Starter templates
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {STARTER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.title}
                  type="button"
                  onClick={() => {
                    onUsePrompt(tpl.content);
                    onClose();
                  }}
                  className="p-3 text-left rounded-xl border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40 transition-colors space-y-1"
                >
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{tpl.title}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                    {tpl.content}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
