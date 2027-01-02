import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api, setSessionToken, streamChatRequest } from './api/client';
import { AuthScreen } from './components/AuthScreen';
import { BenchmarksView } from './components/BenchmarksView';
import { ChatView } from './components/ChatView';
import { CommandPalette } from './components/CommandPalette';
import { DockedPreviewPane } from './components/DockedPreviewPane';
import { KnowledgeView } from './components/KnowledgeView';
import { MemoryView } from './components/MemoryView';
import { ModelsView } from './components/ModelsView';
import { PromptLibraryModal } from './components/PromptLibraryModal';
import { ResearchView } from './components/ResearchView';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import type {
  ChatAttachmentPayload,
  ChatMessage,
  Citation,
  ConversationSummary,
  DockedPreviewArtifact,
  GenerationSettings,
  ModelInfo,
  PromptCategory,
  PromptTemplate,
  ProviderHealth,
  SearchProviderInfo,
  ToolExecution,
  ToolMeta,
  UserProfile,
  WorkspaceView,
} from './types';
import { downloadTextFile } from './utils/format';
import { sanitizeStoredSettings } from './utils/quickCommands';

const DEFAULT_SETTINGS: GenerationSettings = {
  modelId: 'auto',
  thinkingLevel: 'high',
  temperature: 0.7,
  topP: 0.95,
  maxOutputTokens: 16384,
  seed: '',
  systemPrompt: '',
  enableRag: true,
  enableMemory: true,
  enableSearchGrounding: false,
  strictEvidenceMode: false,
  enabledTools: [
    'calculator',
    'datetime',
    'python_compute',
    'data_analysis',
    'document_search',
    'public_research',
    'fetch_url',
  ],
};

const LAST_CONV_STORAGE_KEY = 'omega_last_conv_id';
const THEME_STORAGE_KEY = 'omega_theme';
const SETTINGS_STORAGE_KEY = 'omega_settings_v2';
const SIDEBAR_COLLAPSED_KEY = 'omega_sidebar_collapsed';
const ACTIVE_VIEW_STORAGE_KEY = 'omega_active_view';
const VALID_VIEWS: WorkspaceView[] = ['chat', 'research', 'memory', 'knowledge', 'models', 'benchmarks'];

function loadInitialView(): WorkspaceView {
  try {
    const raw = localStorage.getItem(ACTIVE_VIEW_STORAGE_KEY);
    if (raw && VALID_VIEWS.includes(raw as WorkspaceView)) return raw as WorkspaceView;
  } catch {
    // Ignore storage errors
  }
  return 'chat';
}

function loadInitialSettings(): GenerationSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return sanitizeStoredSettings(JSON.parse(raw), DEFAULT_SETTINGS);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  const [view, setView] = useState<WorkspaceView>(loadInitialView);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [promptLibraryOpen, setPromptLibraryOpen] = useState(false);
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [promptsLoading, setPromptsLoading] = useState(false);
  const [dockedArtifact, setDockedArtifact] = useState<DockedPreviewArtifact | null>(null);
  const [insertedPrompt, setInsertedPrompt] = useState<{ id: number; content: string } | null>(null);
  const [researchResetKey, setResearchResetKey] = useState(0);

  const [models, setModels] = useState<ModelInfo[]>([]);
  const [providers, setProviders] = useState<ProviderHealth[]>([]);
  const [searchProviders, setSearchProviders] = useState<SearchProviderInfo[]>([]);
  const [tools, setTools] = useState<ToolMeta[]>([]);
  const [settings, setSettings] = useState<GenerationSettings>(loadInitialSettings);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState('New conversation');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [streaming, setStreaming] = useState<{
    requestId: string;
    content: string;
    thought: string;
    modelId: string;
    provider: string;
    routingMode: string;
    routingReason: string;
    nativeStreaming: boolean;
    tools: ToolExecution[];
    pendingToolName: string | null;
    pendingToolArgs: Record<string, unknown> | null;
    citations: Citation[];
    memoryCount: number;
    truncatedMessageCount: number;
    ragSources: Array<{ documentTitle: string; chunkIndex: number; score: number; method: string }>;
  } | null>(null);

  const streamAbortRef = useRef<AbortController | null>(null);
  const activeReqIdRef = useRef<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  // Persist generation settings safely
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }, [settings]);

  // Global keyboard shortcuts: Ctrl/Cmd+K opens Command Palette, Alt+R Research, Alt+N new chat
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      } else if (e.altKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        setView('research');
        setMobileSidebarOpen(false);
      } else if (e.altKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setErrorBanner(null);
        setView('chat');
        setMobileSidebarOpen(false);
        setActiveConversationId(null);
        setActiveTitle('New conversation');
        setMessages([]);
        try {
          localStorage.removeItem(LAST_CONV_STORAGE_KEY);
        } catch {
          // Ignore
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_VIEW_STORAGE_KEY, view);
    } catch {
      // Ignore storage errors
    }
  }, [view]);

  // Initial session check (retries once on transient network/restart errors so users stay signed in)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        let res: { authenticated: boolean; user: UserProfile | null } | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            res = await api.session();
            break;
          } catch (err) {
            const status = (err as { status?: number })?.status;
            const isTransient = !status || status === 502 || status === 503 || status === 504;
            if (attempt === 0 && isTransient) {
              await new Promise((r) => setTimeout(r, 800));
              continue;
            }
            throw err;
          }
        }
        if (cancelled) return;
        if (res?.authenticated && res.user) {
          setUser(res.user);
        } else {
          // Server explicitly confirmed the session is absent/expired/revoked
          setSessionToken(null);
          setUser(null);
        }
      } catch {
        if (!cancelled) {
          setUser(null);
        }
      } finally {
        if (!cancelled) {
          setAuthChecking(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshModels = useCallback(async () => {
    const [mRes, tRes] = await Promise.all([api.models(), api.tools()]);
    setModels(mRes.models);
    setProviders(mRes.providers);
    setSearchProviders(mRes.searchProviders ?? []);
    setTools(tRes.tools);
  }, []);

  const refreshPrompts = useCallback(async () => {
    setPromptsLoading(true);
    try {
      const res = await api.listPrompts();
      setPrompts(res.prompts);
    } catch {
      // Ignore prompt load errors silently on boot
    } finally {
      setPromptsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void refreshPrompts();
    } else {
      setPrompts([]);
    }
  }, [user, refreshPrompts]);

  const refreshConversations = useCallback(async (q?: string) => {
    const res = await api.listConversations(q);
    setConversations(res.conversations);
    return res.conversations;
  }, []);

  const clearStaleConversation = useCallback(
    (message: string) => {
      setActiveConversationId(null);
      setActiveTitle('New conversation');
      setMessages([]);
      try {
        localStorage.removeItem(LAST_CONV_STORAGE_KEY);
      } catch {
        // Ignore
      }
      setErrorBanner(message);
      void refreshConversations(searchQuery.trim() || undefined).catch(() => {});
    },
    [refreshConversations, searchQuery]
  );

  const loadConversation = useCallback(
    async (convId: string) => {
      try {
        const res = await api.getConversation(convId);
        setActiveConversationId(res.conversation.id);
        setActiveTitle(res.conversation.title);
        setMessages(res.messages);
        setErrorBanner(null);
        try {
          localStorage.setItem(LAST_CONV_STORAGE_KEY, res.conversation.id);
        } catch {
          // Ignore
        }
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 404) {
          clearStaleConversation('That conversation is no longer available. Started a fresh chat.');
        } else {
          setErrorBanner(err instanceof Error ? err.message : 'Unable to load conversation.');
        }
      }
    },
    [clearStaleConversation]
  );

  // Load workspace data once authenticated
  useEffect(() => {
    if (!user) return;
    void (async () => {
      try {
        await refreshModels();
        const convs = await refreshConversations();
        let savedId: string | null = null;
        try {
          savedId = localStorage.getItem(LAST_CONV_STORAGE_KEY);
        } catch {
          savedId = null;
        }
        const toOpen = convs.find((c) => c.id === savedId) ?? convs[0];
        if (toOpen) {
          await loadConversation(toOpen.id);
        } else {
          setActiveConversationId(null);
          setActiveTitle('New conversation');
          setMessages([]);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to initialize workspace.');
      }
    })();
  }, [user, refreshModels, refreshConversations, loadConversation]);

  // Debounced conversation search
  useEffect(() => {
    if (!user) return;
    const t = setTimeout(() => {
      void refreshConversations(searchQuery.trim() || undefined).catch(() => {
        // Keep existing sidebar list during transient network blips
      });
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery, user, refreshConversations]);

  const handleNewChat = async () => {
    setErrorBanner(null);
    setView('chat');
    setMobileSidebarOpen(false);
    setActiveConversationId(null);
    setActiveTitle('New conversation');
    setMessages([]);
    try {
      localStorage.removeItem(LAST_CONV_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  const runStreamTurn = async (opts: {
    convId: string;
    prompt: string;
    attachments: ChatAttachmentPayload[];
    skipPersistUserMessage?: boolean;
    overrideSettings?: Partial<GenerationSettings>;
  }) => {
    const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    activeReqIdRef.current = requestId;
    const controller = new AbortController();
    streamAbortRef.current = controller;
    const effectiveSettings = opts.overrideSettings ? { ...settings, ...opts.overrideSettings } : settings;

    setErrorBanner(null);
    setStreaming({
      requestId,
      content: '',
      thought: '',
      modelId: effectiveSettings.modelId === 'auto' ? 'auto' : effectiveSettings.modelId,
      provider: '',
      routingMode: 'auto',
      routingReason: '',
      nativeStreaming: true,
      tools: [],
      pendingToolName: null,
      pendingToolArgs: null,
      citations: [],
      memoryCount: 0,
      truncatedMessageCount: 0,
      ragSources: [],
    });

    const selectedMeta = models.find((m) => m.id === effectiveSettings.modelId);

    try {
      await streamChatRequest(
        {
          requestId,
          conversationId: opts.convId,
          prompt: opts.prompt,
          attachments: opts.attachments,
          settings: effectiveSettings,
          modelMeta: selectedMeta,
          skipPersistUserMessage: opts.skipPersistUserMessage,
        },
        controller.signal,
        {
          onMeta: (meta) => {
            setStreaming((prev) =>
              prev && prev.requestId === requestId
                ? {
                    ...prev,
                    modelId: meta.modelId,
                    provider: meta.provider,
                    routingMode: meta.routingMode,
                    routingReason: meta.routingReason,
                    nativeStreaming: meta.nativeStreaming,
                    memoryCount: meta.memoryCount || 0,
                    truncatedMessageCount: meta.truncatedMessageCount || 0,
                    ragSources: meta.ragSources || [],
                  }
                : prev
            );
          },
          onDelta: (text) => {
            setStreaming((prev) =>
              prev && prev.requestId === requestId ? { ...prev, content: prev.content + text } : prev
            );
          },
          onThought: (text) => {
            setStreaming((prev) =>
              prev && prev.requestId === requestId ? { ...prev, thought: prev.thought + text } : prev
            );
          },
          onToolStart: (tc) => {
            setStreaming((prev) =>
              prev && prev.requestId === requestId
                ? { ...prev, pendingToolName: tc.name, pendingToolArgs: tc.arguments || null }
                : prev
            );
          },
          onToolResult: (exec) => {
            setStreaming((prev) =>
              prev && prev.requestId === requestId
                ? { ...prev, pendingToolName: null, pendingToolArgs: null, tools: [...prev.tools, exec] }
                : prev
            );
          },
          onCitation: (citation) => {
            setStreaming((prev) =>
              prev && prev.requestId === requestId
                ? { ...prev, citations: [...prev.citations, citation] }
                : prev
            );
          },
          onError: (msg) => {
            setErrorBanner(msg);
          },
          onDone: (done) => {
            if (done.status === 'error' && done.errorMessage) {
              setErrorBanner(done.errorMessage);
            }
          },
        }
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        setErrorBanner(err instanceof Error ? err.message : 'Streaming failed.');
      }
    } finally {
      setStreaming(null);
      streamAbortRef.current = null;
      activeReqIdRef.current = null;
      try {
        await Promise.allSettled([
          loadConversation(opts.convId),
          refreshConversations(searchQuery.trim() || undefined),
        ]);
      } catch {
        // Handled cleanly inside loadConversation / transient error recovery
      }
    }
  };

  const handleSend = async (prompt: string, attachments: ChatAttachmentPayload[]) => {
    setErrorBanner(null);
    let convId = activeConversationId;
    if (!convId) {
      try {
        const created = await api.createConversation(undefined, settings.modelId === 'auto' ? undefined : settings.modelId);
        convId = created.conversation.id;
        setActiveConversationId(convId);
        setActiveTitle(created.conversation.title);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to create conversation.');
        return;
      }
    }

    // Optimistic user message display
    const optimisticMsg: ChatMessage = {
      id: `temp_${Date.now()}`,
      conversationId: convId,
      role: 'user',
      content: prompt,
      modelId: null,
      provider: null,
      thoughtSummary: null,
      citations: [],
      toolExecutions: [],
      attachments: attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        kind: a.kind,
        sizeBytes: a.sizeBytes,
      })),
      usage: null,
      status: 'completed',
      errorMessage: null,
      latencyMs: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    await runStreamTurn({ convId, prompt, attachments });
  };

  const handleStop = async () => {
    const reqId = activeReqIdRef.current;
    streamAbortRef.current?.abort();
    if (reqId) {
      try {
        await api.cancelChat(reqId);
      } catch {
        // Already terminated server-side
      }
    }
  };

  const handleRegenerate = async (assistantMsgId: string, overrideSettings?: Partial<GenerationSettings>) => {
    if (!activeConversationId || streaming) return;
    const idx = messages.findIndex((m) => m.id === assistantMsgId);
    if (idx <= 0) return;
    let lastUserMsg: ChatMessage | null = null;
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        lastUserMsg = messages[i];
        break;
      }
    }
    if (!lastUserMsg) return;
    if (overrideSettings) {
      setSettings((prev) => ({ ...prev, ...overrideSettings }));
    }
    try {
      await api.deleteMessage(activeConversationId, assistantMsgId);
      setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
      await runStreamTurn({
        convId: activeConversationId,
        prompt: lastUserMsg.content,
        attachments: [],
        skipPersistUserMessage: true,
        overrideSettings,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Regeneration failed.');
    }
  };

  const handleEditUserMessage = async (msgId: string, newContent: string) => {
    if (!activeConversationId || streaming) return;
    try {
      await api.editMessage(activeConversationId, msgId, newContent, true);
      await loadConversation(activeConversationId);
      await runStreamTurn({
        convId: activeConversationId,
        prompt: newContent,
        attachments: [],
        skipPersistUserMessage: true,
      });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 404) {
        clearStaleConversation('That conversation or message is no longer available. Started a fresh chat.');
      } else {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to edit message.');
      }
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!activeConversationId) return;
    try {
      await api.deleteMessage(activeConversationId, msgId);
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete message.');
    }
  };

  const handleForkFromMessage = async (msgId: string) => {
    if (!activeConversationId || streaming) return;
    try {
      const forked = await api.forkConversation(activeConversationId, msgId);
      await refreshConversations(searchQuery.trim() || undefined);
      await loadConversation(forked.conversation.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to branch conversation.');
    }
  };

  const handleSaveMemory = async (content: string) => {
    await api.createMemory({ category: 'conversation', content, tags: ['saved-from-chat'] });
  };

  const handleAskFromResearch = (prompt: string) => {
    setErrorBanner(null);
    setView('chat');
    setMobileSidebarOpen(false);
    setActiveConversationId(null);
    setActiveTitle('New conversation');
    setMessages([]);
    try {
      localStorage.removeItem(LAST_CONV_STORAGE_KEY);
    } catch {
      // Ignore
    }
    void (async () => {
      try {
        const created = await api.createConversation(undefined, settings.modelId === 'auto' ? undefined : settings.modelId);
        const convId = created.conversation.id;
        setActiveConversationId(convId);
        setActiveTitle(created.conversation.title);
        const optimisticMsg: ChatMessage = {
          id: `temp_${Date.now()}`,
          conversationId: convId,
          role: 'user',
          content: prompt,
          modelId: null,
          provider: null,
          thoughtSummary: null,
          citations: [],
          toolExecutions: [],
          attachments: [],
          usage: null,
          status: 'completed',
          errorMessage: null,
          latencyMs: null,
          createdAt: new Date().toISOString(),
        };
        setMessages([optimisticMsg]);
        await runStreamTurn({ convId, prompt, attachments: [] });
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to start chat from research.');
      }
    })();
  };

  const handleRenameConversation = async (id: string, title: string) => {
    try {
      await api.renameConversation(id, title);
      if (id === activeConversationId) setActiveTitle(title);
      await refreshConversations(searchQuery.trim() || undefined);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to rename conversation.');
    }
  };

  const handleTogglePinConversation = async (id: string, pinned: boolean) => {
    try {
      await api.pinConversation(id, pinned);
      await refreshConversations(searchQuery.trim() || undefined);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update pinned state.');
    }
  };

  const handleCreatePrompt = async (payload: { title: string; category: PromptCategory; content: string }) => {
    const res = await api.createPrompt(payload);
    setPrompts((prev) => [res.prompt, ...prev]);
  };

  const handleUpdatePrompt = async (
    id: string,
    payload: { title: string; category: PromptCategory; content: string }
  ) => {
    const res = await api.updatePrompt(id, payload);
    setPrompts((prev) => prev.map((p) => (p.id === id ? res.prompt : p)));
  };

  const handleDeletePrompt = async (id: string) => {
    try {
      await api.deletePrompt(id);
      setPrompts((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete prompt template.');
    }
  };

  const handleInsertPrompt = (content: string) => {
    setView('chat');
    setInsertedPrompt({ id: Date.now(), content });
  };

  const handleAskResearchFromPalette = (query: string) => {
    try {
      const existingRaw = sessionStorage.getItem('omega_research_view_state_v1');
      const existing = existingRaw ? (JSON.parse(existingRaw) as Record<string, unknown>) : {};
      sessionStorage.setItem(
        'omega_research_view_state_v1',
        JSON.stringify({
          query,
          source: 'auto',
          output: null,
          recentSearches: Array.isArray(existing.recentSearches) ? existing.recentSearches : [],
          savedUrls: existing.savedUrls && typeof existing.savedUrls === 'object' ? existing.savedUrls : {},
        })
      );
    } catch {
      // Ignore storage failures
    }
    setResearchResetKey((k) => k + 1);
    setView('research');
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await api.deleteConversation(id);
      if (id === activeConversationId) {
        setActiveConversationId(null);
        setActiveTitle('New conversation');
        setMessages([]);
      }
      await refreshConversations(searchQuery.trim() || undefined);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  };

  const handleExport = async (format: 'markdown' | 'json') => {
    if (!activeConversationId) return;
    try {
      const file = await api.exportConversation(activeConversationId, format);
      downloadTextFile(file.filename, file.content, file.mimeType);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to export conversation.');
    }
  };

  const handleSignOut = async () => {
    try {
      await api.logout();
    } catch {
      // Ignore logout network error
    }
    setSessionToken(null);
    setUser(null);
    setConversations([]);
    setMessages([]);
    setActiveConversationId(null);
    try {
      localStorage.removeItem(LAST_CONV_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  if (authChecking) {
    return (
      <div className="h-full flex items-center justify-center bg-[#F8F9FB] dark:bg-[#0B0E14] text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }

  const selectedModel = models.find((m) => m.id === settings.modelId);

  return (
    <div className="h-full flex overflow-hidden bg-[#F8F9FB] dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100">
      <Sidebar
        open={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        user={user}
        view={view}
        onSelectView={setView}
        conversations={conversations}
        activeConversationId={activeConversationId}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onNewChat={handleNewChat}
        onSelectConversation={loadConversation}
        onRenameConversation={handleRenameConversation}
        onTogglePinConversation={handleTogglePinConversation}
        onDeleteConversation={handleDeleteConversation}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onOpenSettings={() => setSettingsOpen(true)}
        onSignOut={handleSignOut}
        searchInputRef={searchInputRef}
      />

      <div className="flex-1 min-w-0 h-full overflow-hidden flex">
        <div className="flex-1 min-w-0 h-full overflow-hidden">
          {view === 'chat' && (
            <ChatView
              conversationId={activeConversationId}
              conversationTitle={activeTitle}
              messages={messages}
              models={models}
              tools={tools}
              settings={settings}
              onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
              streaming={streaming}
              errorBanner={errorBanner}
              onDismissError={() => setErrorBanner(null)}
              onSend={handleSend}
              onStop={handleStop}
              onRegenerate={handleRegenerate}
              onEditUserMessage={handleEditUserMessage}
              onDeleteMessage={handleDeleteMessage}
              onForkFromMessage={handleForkFromMessage}
              onSaveMemory={handleSaveMemory}
              onOpenResearch={() => setView('research')}
              onOpenPromptLibrary={() => setPromptLibraryOpen(true)}
              onDockPreview={setDockedArtifact}
              insertedPrompt={insertedPrompt}
              onConsumeInsertedPrompt={() => setInsertedPrompt(null)}
              sidebarCollapsed={sidebarCollapsed}
              onExpandSidebar={() => setSidebarCollapsed(false)}
              onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
              onOpenSettings={() => setSettingsOpen(true)}
              onExport={handleExport}
            />
          )}
          {view === 'research' && (
            <ResearchView
              key={researchResetKey}
              onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
              onAskInChat={handleAskFromResearch}
            />
          )}
          {view === 'memory' && <MemoryView onOpenMobileSidebar={() => setMobileSidebarOpen(true)} />}
          {view === 'knowledge' && <KnowledgeView onOpenMobileSidebar={() => setMobileSidebarOpen(true)} />}
          {view === 'models' && (
            <ModelsView
              models={models}
              providers={providers}
              searchProviders={searchProviders}
              onRefreshModels={refreshModels}
              onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
            />
          )}
          {view === 'benchmarks' && <BenchmarksView onOpenMobileSidebar={() => setMobileSidebarOpen(true)} />}
        </div>

        {view === 'chat' && dockedArtifact && (
          <DockedPreviewPane artifact={dockedArtifact} onClose={() => setDockedArtifact(null)} />
        )}
      </div>

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        conversations={conversations}
        prompts={prompts}
        darkMode={darkMode}
        onNewChat={handleNewChat}
        onSelectConversation={(id) => {
          void loadConversation(id);
          setView('chat');
        }}
        onNavigate={setView}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onInsertPrompt={handleInsertPrompt}
        onOpenPromptLibrary={() => setPromptLibraryOpen(true)}
        onAskResearch={handleAskResearchFromPalette}
      />

      <PromptLibraryModal
        open={promptLibraryOpen}
        onClose={() => setPromptLibraryOpen(false)}
        prompts={prompts}
        loading={promptsLoading}
        onCreate={handleCreatePrompt}
        onUpdate={handleUpdatePrompt}
        onDelete={handleDeletePrompt}
        onUsePrompt={handleInsertPrompt}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        selectedModel={selectedModel}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onExportJson={() => handleExport('json')}
        onExportMarkdown={() => handleExport('markdown')}
        canExport={Boolean(activeConversationId && messages.length > 0)}
      />
    </div>
  );
}
