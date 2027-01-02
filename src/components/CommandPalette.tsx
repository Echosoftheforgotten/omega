import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Compass,
  FileText,
  FlaskConical,
  MessageSquare,
  Moon,
  Pin,
  Plus,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { ConversationSummary, PromptTemplate, WorkspaceView } from '../types';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  conversations: ConversationSummary[];
  prompts: PromptTemplate[];
  darkMode: boolean;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onNavigate: (view: WorkspaceView) => void;
  onToggleDarkMode: () => void;
  onInsertPrompt: (content: string) => void;
  onOpenPromptLibrary: () => void;
  onAskResearch: (query: string) => void;
}

interface PaletteEntry {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: typeof MessageSquare;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  conversations,
  prompts,
  darkMode,
  onNewChat,
  onSelectConversation,
  onNavigate,
  onToggleDarkMode,
  onInsertPrompt,
  onOpenPromptLibrary,
  onAskResearch,
}: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteEntry[] = [
      {
        id: 'act-new-chat',
        group: 'Actions',
        label: 'New chat',
        hint: 'Alt+N',
        icon: Plus,
        onSelect: onNewChat,
      },
      {
        id: 'act-prompts',
        group: 'Actions',
        label: 'Open Prompt Library',
        hint: 'Templates',
        icon: Sparkles,
        onSelect: onOpenPromptLibrary,
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: darkMode ? 'Switch to light theme' : 'Switch to dark theme',
        icon: darkMode ? Sun : Moon,
        onSelect: onToggleDarkMode,
      },
      {
        id: 'nav-chat',
        group: 'Navigate',
        label: 'Chat workspace',
        icon: MessageSquare,
        onSelect: () => onNavigate('chat'),
      },
      {
        id: 'nav-research',
        group: 'Navigate',
        label: 'Live research explorer',
        hint: 'Alt+R',
        icon: Compass,
        onSelect: () => onNavigate('research'),
      },
      {
        id: 'nav-memory',
        group: 'Navigate',
        label: 'Memory',
        icon: BookOpen,
        onSelect: () => onNavigate('memory'),
      },
      {
        id: 'nav-knowledge',
        group: 'Navigate',
        label: 'Knowledge (RAG)',
        icon: FileText,
        onSelect: () => onNavigate('knowledge'),
      },
      {
        id: 'nav-models',
        group: 'Navigate',
        label: 'Models & Usage',
        icon: Activity,
        onSelect: () => onNavigate('models'),
      },
      {
        id: 'nav-benchmarks',
        group: 'Navigate',
        label: 'Benchmarks',
        icon: FlaskConical,
        onSelect: () => onNavigate('benchmarks'),
      },
    ];

    for (const p of prompts.slice(0, 8)) {
      list.push({
        id: `prm-${p.id}`,
        group: 'Prompt templates',
        label: p.title,
        hint: p.category,
        icon: Sparkles,
        onSelect: () => onInsertPrompt(p.content),
      });
    }

    for (const c of conversations.slice(0, 20)) {
      list.push({
        id: `conv-${c.id}`,
        group: c.pinned ? 'Pinned chats' : 'Conversations',
        label: c.title,
        hint: c.matchSnippet || `${c.messageCount} msgs`,
        icon: c.pinned ? Pin : MessageSquare,
        onSelect: () => onSelectConversation(c.id),
      });
    }

    const filtered = q
      ? list.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            (item.hint?.toLowerCase().includes(q) ?? false) ||
            item.group.toLowerCase().includes(q)
        )
      : list;

    if (query.trim().length >= 2) {
      filtered.push({
        id: 'act-research-query',
        group: 'Live lookup',
        label: `Search live research for “${query.trim()}”`,
        hint: 'Keyless APIs',
        icon: Compass,
        onSelect: () => onAskResearch(query.trim()),
      });
    }

    return filtered;
  }, [
    query,
    conversations,
    prompts,
    darkMode,
    onNewChat,
    onOpenPromptLibrary,
    onToggleDarkMode,
    onNavigate,
    onInsertPrompt,
    onSelectConversation,
    onAskResearch,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const grouped: Array<{ group: string; items: Array<{ entry: PaletteEntry; idx: number }> }> = [];
  entries.forEach((entry, idx) => {
    let bucket = grouped.find((g) => g.group === entry.group);
    if (!bucket) {
      bucket = { group: entry.group, items: [] };
      grouped.push(bucket);
    }
    bucket.items.push({ entry, idx });
  });

  const execute = (entry: PaletteEntry) => {
    onClose();
    entry.onSelect();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-slate-950/50 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => (entries.length === 0 ? 0 : (i + 1) % entries.length));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => (entries.length === 0 ? 0 : (i - 1 + entries.length) % entries.length));
              } else if (e.key === 'Enter' && entries[activeIndex]) {
                e.preventDefault();
                execute(entries[activeIndex]);
              }
            }}
            placeholder="Jump to chats, views, prompts, or search live research…"
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-slate-400 border border-slate-200 dark:border-slate-700 rounded">
            Esc
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto py-2">
          {entries.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No matching commands or conversations.
            </div>
          ) : (
            grouped.map((g) => (
              <div key={g.group} className="mb-1.5 last:mb-0">
                <div className="px-4 pt-2 pb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {g.group}
                </div>
                {g.items.map(({ entry, idx }) => {
                  const Icon = entry.icon;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => execute(entry)}
                      className={`w-full px-4 py-2 flex items-center justify-between gap-3 text-left text-xs transition-colors ${
                        active
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-950 dark:text-white'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-medium truncate">{entry.label}</span>
                      </span>
                      {entry.hint && (
                        <span className="text-[11px] text-slate-400 truncate max-w-[200px] shrink-0">
                          {entry.hint}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
