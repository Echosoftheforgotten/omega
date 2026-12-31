import type {
  BenchmarkReport,
  ChatAttachmentPayload,
  ChatMessage,
  Citation,
  Combo20Data,
  ConversationSummary,
  DocumentChunk,
  DocumentItem,
  GenerationSettings,
  MemoryCategory,
  MemoryItem,
  ModelInfo,
  ProviderHealth,
  RagResult,
  TokenUsage,
  ToolExecution,
  ToolMeta,
  UsageSummary,
  UserProfile,
} from '../types';

// Keep optional fallback bearer token in memory only (never in localStorage)
let inMemoryToken: string | null = null;

export function setSessionToken(token: string | null) {
  inMemoryToken = token;
}

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'omega',
    ...extra,
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return headers;
}

function formatHttpError(status: number, rawText: string, parsed: unknown): string {
  if (parsed && typeof parsed === 'object' && 'error' in parsed && (parsed as { error: unknown }).error) {
    const candidate = String((parsed as { error: unknown }).error).trim();
    if (candidate && !/^\s*<(!doctype|html)/i.test(candidate)) {
      return candidate;
    }
  }
  const trimmed = rawText.trim();
  if (status === 502 || status === 503 || status === 504) {
    return `The server is temporarily unavailable (HTTP ${status}). Please wait a moment and try again.`;
  }
  if (/^\s*<(!doctype|html)/i.test(trimmed)) {
    return `Server returned an unexpected error (HTTP ${status}). Please try again.`;
  }
  return trimmed ? trimmed.slice(0, 240) : `Request failed (HTTP ${status}).`;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: buildHeaders({
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    }),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(formatHttpError(res.status, text, data)) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const api = {
  // Auth
  session: () => apiJson<{ authenticated: boolean; user: UserProfile | null }>('/api/auth/session'),
  me: () => apiJson<{ user: UserProfile }>('/api/auth/me'),
  login: (email: string, password: string) =>
    apiJson<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (email: string, password: string, displayName: string) =>
    apiJson<{ user: UserProfile; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    }),
  startGuest: () =>
    apiJson<{ user: UserProfile; token: string }>('/api/auth/guest', { method: 'POST' }),
  logout: () => apiJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  updatePreferences: (payload: { displayName?: string; preferences?: Record<string, unknown> }) =>
    apiJson<{ user: UserProfile }>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Health & Models & Tools
  health: () =>
    apiJson<{
      status: string;
      runtime: string;
      database: { engine: string; ok: boolean; schemaVersion: number };
      pythonSandboxEnabled: boolean;
      providers: ProviderHealth[];
    }>('/api/health'),
  models: () => apiJson<{ models: ModelInfo[]; providers: ProviderHealth[]; note: string }>('/api/models'),
  tools: () => apiJson<{ tools: ToolMeta[] }>('/api/tools'),
  resetCooldown: (provider: string) =>
    apiJson<{ ok: boolean }>(`/api/providers/${encodeURIComponent(provider)}/reset-cooldown`, { method: 'POST' }),

  // Conversations
  listConversations: (query?: string) =>
    apiJson<{ conversations: ConversationSummary[] }>(
      query ? `/api/conversations?q=${encodeURIComponent(query)}` : '/api/conversations'
    ),
  createConversation: (title?: string, modelId?: string) =>
    apiJson<{ conversation: ConversationSummary }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title, modelId }),
    }),
  getConversation: (id: string) =>
    apiJson<{ conversation: ConversationSummary; messages: ChatMessage[] }>(
      `/api/conversations/${encodeURIComponent(id)}`
    ),
  renameConversation: (id: string, title: string) =>
    apiJson<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),
  deleteConversation: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  editMessage: (convId: string, msgId: string, content: string, truncateAfter = false) =>
    apiJson<{ ok: boolean }>(
      `/api/conversations/${encodeURIComponent(convId)}/messages/${encodeURIComponent(msgId)}?truncateAfter=${truncateAfter}`,
      { method: 'PATCH', body: JSON.stringify({ content }) }
    ),
  deleteMessage: (convId: string, msgId: string) =>
    apiJson<{ ok: boolean }>(
      `/api/conversations/${encodeURIComponent(convId)}/messages/${encodeURIComponent(msgId)}`,
      { method: 'DELETE' }
    ),
  exportConversation: async (convId: string, format: 'markdown' | 'json') => {
    const res = await fetch(
      `/api/conversations/${encodeURIComponent(convId)}/export?format=${format}`,
      { credentials: 'include', headers: buildHeaders() }
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      throw new Error(formatHttpError(res.status, text, parsed));
    }
    return {
      content: await res.text(),
      mimeType: format === 'markdown' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
      filename: `conversation-${convId.replace(/[^a-zA-Z0-9_-]/g, '_')}.${format === 'markdown' ? 'md' : 'json'}`,
    };
  },

  // Memory
  listMemories: (category?: MemoryCategory) =>
    apiJson<{ memories: MemoryItem[] }>(
      category ? `/api/memory?category=${encodeURIComponent(category)}` : '/api/memory'
    ),
  createMemory: (payload: { category: MemoryCategory; content: string; tags?: string[]; expiresAt?: string | null }) =>
    apiJson<{ memory: MemoryItem }>('/api/memory', { method: 'POST', body: JSON.stringify(payload) }),
  updateMemory: (id: string, payload: { category?: MemoryCategory; content?: string; tags?: string[] }) =>
    apiJson<{ memory: MemoryItem }>(`/api/memory/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteMemory: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/memory/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Documents / RAG
  listDocuments: () => apiJson<{ documents: DocumentItem[] }>('/api/documents'),
  ingestDocument: (payload: { title?: string; mimeType: string; content: string }) =>
    apiJson<{ document: DocumentItem }>('/api/documents', { method: 'POST', body: JSON.stringify(payload) }),
  getDocument: (id: string) =>
    apiJson<{ document: DocumentItem; chunks: DocumentChunk[] }>(`/api/documents/${encodeURIComponent(id)}`),
  deleteDocument: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  searchDocuments: (query: string, topK = 5) =>
    apiJson<{ results: RagResult[] }>('/api/documents/search', {
      method: 'POST',
      body: JSON.stringify({ query, topK }),
    }),

  // Benchmarks & Usage
  getCombo20: () => apiJson<{ combo20: Combo20Data }>('/api/benchmarks/combo20'),
  verifyCandidate: (candidate: string) =>
    apiJson<{ candidate: string; valid: boolean; errors: string[] }>('/api/benchmarks/verify-candidate', {
      method: 'POST',
      body: JSON.stringify({ candidate }),
    }),
  getLatestBenchmark: () => apiJson<{ report: BenchmarkReport | null }>('/api/benchmarks/latest'),
  runBenchmark: () => apiJson<{ report: BenchmarkReport }>('/api/benchmarks/run', { method: 'POST' }),
  getUsage: () => apiJson<UsageSummary>('/api/usage'),

  // Cancellation
  cancelChat: (requestId: string) =>
    apiJson<{ ok: boolean; cancelled: boolean }>('/api/chat/cancel', {
      method: 'POST',
      body: JSON.stringify({ requestId }),
    }),
};

export interface StreamHandlers {
  onMeta?: (meta: {
    requestId: string;
    userMessageId: string | null;
    assistantMessageId: string;
    modelId: string;
    provider: string;
    routingMode: string;
    routingReason: string;
    nativeStreaming: boolean;
    memoryCount: number;
    truncatedMessageCount: number;
    ragSources: Array<{ documentTitle: string; chunkIndex: number; score: number; method: string }>;
  }) => void;
  onDelta?: (text: string) => void;
  onThought?: (text: string) => void;
  onToolStart?: (tc: { id: string; name: string; arguments: Record<string, unknown> }) => void;
  onToolResult?: (exec: ToolExecution) => void;
  onCitation?: (citation: Citation) => void;
  onDone?: (payload: {
    requestId: string;
    assistantMessageId: string;
    status: 'completed' | 'cancelled' | 'error';
    errorMessage?: string;
    latencyMs: number;
    firstTokenMs: number | null;
    usage: TokenUsage;
    toolExecutions: ToolExecution[];
    citations: Citation[];
    thoughtSummary: string;
  }) => void;
  onError?: (message: string) => void;
}

export async function streamChatRequest(
  payload: {
    requestId: string;
    conversationId: string;
    prompt: string;
    attachments?: ChatAttachmentPayload[];
    settings: GenerationSettings;
    modelMeta?: ModelInfo;
    skipPersistUserMessage?: boolean;
  },
  signal: AbortSignal,
  handlers: StreamHandlers
): Promise<void> {
  const { settings, modelMeta } = payload;
  const params: Record<string, unknown> = {};
  if (modelMeta?.capabilities.supportedThinkingLevels.includes(settings.thinkingLevel)) {
    params.thinkingLevel = settings.thinkingLevel;
  } else if (settings.modelId === 'auto') {
    params.thinkingLevel = settings.thinkingLevel;
  }
  if (modelMeta?.capabilities.supportsTemperature) params.temperature = settings.temperature;
  if (modelMeta?.capabilities.supportsTopP) params.topP = settings.topP;
  if (modelMeta?.capabilities.supportsMaxOutputTokens && settings.maxOutputTokens > 0) {
    params.maxOutputTokens = Math.min(32768, Math.max(64, Math.round(settings.maxOutputTokens)));
  } else if (!modelMeta && settings.modelId === 'auto' && settings.maxOutputTokens > 0) {
    params.maxOutputTokens = Math.min(32768, Math.max(64, Math.round(settings.maxOutputTokens)));
  }
  if (modelMeta?.capabilities.supportsSeed && settings.seed.trim() !== '') {
    const n = Number(settings.seed);
    if (Number.isInteger(n)) params.seed = n;
  }

  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    credentials: 'include',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      requestId: payload.requestId,
      conversationId: payload.conversationId,
      prompt: payload.prompt,
      attachments: payload.attachments,
      modelId: settings.modelId,
      systemPrompt: settings.systemPrompt ? settings.systemPrompt.slice(0, 2000) : undefined,
      enabledTools: settings.enabledTools,
      enableRag: settings.enableRag,
      enableMemory: settings.enableMemory,
      enableSearchGrounding: settings.enableSearchGrounding,
      skipPersistUserMessage: payload.skipPersistUserMessage,
      params,
    }),
    signal,
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '');
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    throw new Error(formatHttpError(res.status, text, parsed));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processFrame = (frame: string) => {
    const lines = frame.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    const dataLine = dataLines.join('\n');
    if (!dataLine) return;
    try {
      const data = JSON.parse(dataLine);
      if (eventName === 'meta') handlers.onMeta?.(data);
      else if (eventName === 'delta' && typeof data.text === 'string') handlers.onDelta?.(data.text);
      else if (eventName === 'thought' && typeof data.text === 'string') handlers.onThought?.(data.text);
      else if (eventName === 'tool_start') handlers.onToolStart?.(data);
      else if (eventName === 'tool_result' && data.execution) handlers.onToolResult?.(data.execution);
      else if (eventName === 'citation' && data.citation) handlers.onCitation?.(data.citation);
      else if (eventName === 'done') handlers.onDone?.(data);
      else if (eventName === 'error' && data.error) handlers.onError?.(String(data.error));
    } catch {
      // Skip malformed frames safely
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() || '';
    for (const f of frames) {
      if (f.trim()) processFrame(f);
    }
  }
  if (buffer.trim()) processFrame(buffer);
}
