import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api, setSessionToken, streamChatRequest } from './api/client';
import { AuthScreen } from './components/AuthScreen';
import { BenchmarksView } from './components/BenchmarksView';
import { ChatView } from './components/ChatView';
import { KnowledgeView } from './components/KnowledgeView';
import { MemoryView } from './components/MemoryView';
import { ModelsView } from './components/ModelsView';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import type {
  ChatAttachmentPayload,
  ChatMessage,
  Citation,
  ConversationSummary,
  GenerationSettings,
  ModelInfo,
  ProviderHealth,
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

  const [view, setView] = useState<WorkspaceView>('chat');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [models, setModels] = useState<ModelInfo[]>([]);
  const [providers, setProviders] = useState<ProviderHealth[]>([]);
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

  // Global keyboard shortcuts: Ctrl/Cmd+K focuses search, Alt+N starts a new chat
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (window.innerWidth < 1024) {
          setMobileSidebarOpen(true);
        }
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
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

  // Initial session check
  useEffect(() => {
    void (async () => {
      try {
        const res = await api.session();
        setUser(res.authenticated ? res.user : null);
      } catch {
        setUser(null);
      } finally {
        setAuthChecking(false);
      }
    })();
  }, []);

  const refreshModels = useCallback(async () => {
    const [mRes, tRes] = await Promise.all([api.models(), api.tools()]);
    setModels(mRes.models);
    setProviders(mRes.providers);
    setTools(tRes.tools);
  }, []);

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
  }) => {
    const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    activeReqIdRef.current = requestId;
    const controller = new AbortController();
    streamAbortRef.current = controller;

    setErrorBanner(null);
    setStreaming({
      requestId,
      content: '',
      thought: '',
      modelId: settings.modelId === 'auto' ? 'auto' : settings.modelId,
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

    const selectedMeta = models.find((m) => m.id === settings.modelId);

    try {
      await streamChatRequest(
        {
          requestId,
          conversationId: opts.convId,
          prompt: opts.prompt,
          attachments: opts.attachments,
          settings,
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

  const handleRegenerate = async (assistantMsgId: string) => {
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
    try {
      await api.deleteMessage(activeConversationId, assistantMsgId);
      setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
      await runStreamTurn({
        convId: activeConversationId,
        prompt: lastUserMsg.content,
        attachments: [],
        skipPersistUserMessage: true,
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

  const handleRenameConversation = async (id: string, title: string) => {
    try {
      await api.renameConversation(id, title);
      if (id === activeConversationId) setActiveTitle(title);
      await refreshConversations(searchQuery.trim() || undefined);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to rename conversation.');
    }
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
        onDeleteConversation={handleDeleteConversation}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onOpenSettings={() => setSettingsOpen(true)}
        onSignOut={handleSignOut}
        searchInputRef={searchInputRef}
      />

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
            onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onExport={handleExport}
          />
        )}
        {view === 'memory' && <MemoryView onOpenMobileSidebar={() => setMobileSidebarOpen(true)} />}
        {view === 'knowledge' && <KnowledgeView onOpenMobileSidebar={() => setMobileSidebarOpen(true)} />}
        {view === 'models' && (
          <ModelsView
            models={models}
            providers={providers}
            onRefreshModels={refreshModels}
            onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          />
        )}
        {view === 'benchmarks' && <BenchmarksView onOpenMobileSidebar={() => setMobileSidebarOpen(true)} />}
      </div>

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
