import { useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  Brain,
  Check,
  Compass,
  FlaskConical,
  LogOut,
  MessageSquare,
  Moon,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { ConversationSummary, UserProfile, WorkspaceView } from '../types';
import { groupConversationsByDate } from '../utils/chatHelpers';
import { formatRelativeTime } from '../utils/format';

interface SidebarProps {
  open: boolean;
  onCloseMobile: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  user: UserProfile;
  view: WorkspaceView;
  onSelectView: (v: WorkspaceView) => void;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => void;
  onTogglePinConversation?: (id: string, pinned: boolean) => void;
  onDeleteConversation: (id: string) => void;
  onOpenCommandPalette?: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onSignOut: () => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
}

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string; icon: typeof MessageSquare }> = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'research', label: 'Research', icon: Compass },
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'knowledge', label: 'Knowledge', icon: BookOpen },
  { id: 'models', label: 'Models & Usage', icon: Activity },
  { id: 'benchmarks', label: 'Benchmarks', icon: FlaskConical },
];

export function Sidebar({
  open,
  onCloseMobile,
  collapsed = false,
  onToggleCollapse,
  user,
  view,
  onSelectView,
  conversations,
  activeConversationId,
  searchQuery,
  onSearchChange,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onTogglePinConversation,
  onDeleteConversation,
  onOpenCommandPalette,
  darkMode,
  onToggleTheme,
  onOpenSettings,
  onSignOut,
  searchInputRef,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const groupedConversations = useMemo(
    () => groupConversationsByDate(conversations),
    [conversations]
  );

  const commitRename = (id: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) onRenameConversation(id, trimmed);
    setEditingId(null);
  };

  const renderSidebarBody = (attachSearchRef: boolean) => (
    <aside
      aria-label="Workspace navigation"
      className="h-full w-[272px] flex flex-col bg-[#F1F3F7] dark:bg-[#0E1219] border-r border-slate-200 dark:border-slate-800/90"
    >
      {/* Brand & New chat */}
      <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2">
        <span className="font-display text-base font-bold tracking-tight text-slate-950 dark:text-white whitespace-nowrap shrink-0">
          Project Ω
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onNewChat}
            aria-label="Start new chat"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E40AF] hover:bg-[#1D3A9E] dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New chat</span>
          </button>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Workspace sections" className="px-2.5 pb-3 space-y-0.5 border-b border-slate-200/80 dark:border-slate-800/80">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = view === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                onSelectView(id);
                onCloseMobile();
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white dark:bg-slate-800/90 text-slate-950 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Conversation search */}
      <div className="px-3 pt-3 pb-2 space-y-1.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={attachSearchRef ? searchInputRef : undefined}
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search chats & messages"
            aria-label="Search conversations"
            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 dark:focus:border-blue-400"
          />
        </div>
        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onOpenCommandPalette();
            }}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/60 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            <span>Quick jump</span>
            <kbd className="font-mono text-[10px] px-1 py-0.5 rounded border border-slate-300/80 dark:border-slate-700">
              Ctrl+K
            </kbd>
          </button>
        )}
      </div>

      {/* Date-grouped conversations */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-3">
        {conversations.length === 0 ? (
          <div className="space-y-1">
            <div className="px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Recent conversations
            </div>
            <p className="px-2 py-3 text-xs text-slate-500 dark:text-slate-400">
              {searchQuery ? 'No matching conversations.' : 'Start a conversation to build history.'}
            </p>
          </div>
        ) : (
          groupedConversations.map((group) => (
            <div key={group.label} className="space-y-0.5">
              <div className="px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {group.label}
              </div>
              {group.items.map((conv) => {
                const active = view === 'chat' && conv.id === activeConversationId;
                const isEditing = editingId === conv.id;

                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors ${
                      active
                        ? 'bg-white dark:bg-slate-800/90 text-slate-950 dark:text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    {isEditing ? (
                      <div className="flex-1 flex items-center gap-1">
                        <input
                          autoFocus
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(conv.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          aria-label="Rename conversation title"
                          className="flex-1 min-w-0 px-1.5 py-0.5 text-xs bg-slate-50 dark:bg-slate-950 border border-blue-600 rounded focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => commitRename(conv.id)}
                          aria-label="Save conversation name"
                          className="p-1 text-emerald-700 dark:text-emerald-400"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectConversation(conv.id);
                            onSelectView('chat');
                            onCloseMobile();
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="flex items-center gap-1 min-w-0">
                            {conv.pinned && <Pin className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />}
                            <div className="text-[12.5px] font-medium truncate">{conv.title}</div>
                          </div>
                          {conv.matchSnippet ? (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {conv.matchSnippet}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                              {formatRelativeTime(conv.updatedAt)} · {conv.messageCount} msgs
                            </div>
                          )}
                        </button>
                        {confirmDeleteId === conv.id ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                onDeleteConversation(conv.id);
                              }}
                              aria-label={`Confirm delete ${conv.title}`}
                              className="px-1.5 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-semibold"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              aria-label="Cancel delete"
                              className="p-0.5 rounded text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                            {onTogglePinConversation && (
                              <button
                                type="button"
                                onClick={() => onTogglePinConversation(conv.id, !conv.pinned)}
                                aria-label={conv.pinned ? `Unpin ${conv.title}` : `Pin ${conv.title}`}
                                title={conv.pinned ? 'Unpin' : 'Pin to top'}
                                className="p-1 rounded text-slate-400 hover:text-blue-700 dark:hover:text-blue-400"
                              >
                                {conv.pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(conv.id);
                                setEditTitle(conv.title);
                                setConfirmDeleteId(null);
                              }}
                              aria-label={`Rename conversation ${conv.title}`}
                              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(conv.id)}
                              aria-label={`Delete conversation ${conv.title}`}
                              className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      {/* Footer: user & utility actions */}
      <div className="px-3 py-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {user.displayName}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {user.isGuest ? 'Isolated local session' : user.email}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open settings"
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Settings</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {!collapsed && <div className="hidden lg:block h-full shrink-0">{renderSidebarBody(!open)}</div>}
      {open && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="fixed inset-0 bg-slate-950/40" onClick={onCloseMobile} aria-hidden="true" />
          <div className="relative z-50 h-full">{renderSidebarBody(true)}</div>
        </div>
      )}
    </>
  );
}
