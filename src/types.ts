export type WorkspaceView = 'chat' | 'memory' | 'knowledge' | 'models' | 'benchmarks';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  isGuest: boolean;
  preferences: Record<string, unknown>;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  modelId: string | null;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ToolExecution {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  output: unknown;
  status: 'ok' | 'error' | 'timeout' | 'denied';
  durationMs: number;
  errorMessage?: string;
}

export interface Citation {
  title?: string;
  url: string;
  sourceType: 'web' | 'document';
  snippet?: string;
}

export interface TokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  estimated: boolean;
}

export interface AttachmentPreview {
  name: string;
  mimeType: string;
  kind: 'image' | 'text' | 'document';
  sizeBytes: number;
  preview?: string;
}

export interface ChatAttachmentPayload {
  name: string;
  mimeType: string;
  data: string;
  kind: 'image' | 'text' | 'document';
  sizeBytes: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  modelId: string | null;
  provider: string | null;
  thoughtSummary: string | null;
  citations: Citation[];
  toolExecutions: ToolExecution[];
  attachments: AttachmentPreview[];
  usage: TokenUsage | null;
  status: 'completed' | 'cancelled' | 'error' | 'streaming';
  errorMessage: string | null;
  latencyMs: number | null;
  createdAt: string;
}

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface ModelCapabilities {
  streaming: boolean;
  toolCalling: boolean;
  vision: boolean;
  reasoning: boolean;
  coding: 'basic' | 'strong' | 'frontier';
  jsonMode: boolean;
  searchGrounding: boolean;
  embeddings: boolean;
  supportedThinkingLevels: ThinkingLevel[];
  supportsTemperature: boolean;
  supportsTopP: boolean;
  supportsSeed: boolean;
  supportsStopSequences: boolean;
  supportsMaxOutputTokens: boolean;
}

export interface ModelInfo {
  id: string;
  provider: 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'ollama';
  displayName: string;
  description: string;
  contextWindow: number;
  maxOutputTokens: number;
  capabilities: ModelCapabilities;
  costTier: 'free_tier' | 'paid_tier' | 'local' | 'external_key';
  estimatedCostPer1MInputUsd: number | null;
  estimatedCostPer1MOutputUsd: number | null;
  available: boolean;
  availabilityReason: string;
  latencyClass: 'ultra_fast' | 'fast' | 'balanced' | 'deep';
  requiresPaidKey: boolean;
}

export interface ProviderHealth {
  provider: string;
  configured: boolean;
  available: boolean;
  reason: string;
  cooldownUntil: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastLatencyMs: number | null;
}

export interface ToolMeta {
  id: string;
  name: string;
  description: string;
  permission: 'safe_read' | 'sandbox_exec' | 'network_read';
  timeoutMs: number;
}

export type MemoryCategory = 'preference' | 'context' | 'conversation';

export interface MemoryItem {
  id: string;
  userId: string;
  conversationId: string | null;
  category: MemoryCategory;
  content: string;
  tags: string[];
  relevanceScore: number;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  mimeType: string;
  fileSize: number;
  chunkCount: number;
  embeddingMethod: 'gemini-embedding-2' | 'lexical-tfidf';
  createdAt: string;
}

export interface DocumentChunk {
  id: string;
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  createdAt: string;
}

export interface RagResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  score: number;
  method: 'vector' | 'lexical' | 'hybrid';
}

export interface GenerationSettings {
  modelId: string;
  thinkingLevel: ThinkingLevel;
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  seed: string;
  systemPrompt: string;
  enableRag: boolean;
  enableMemory: boolean;
  enableSearchGrounding: boolean;
  enabledTools: string[];
}

export interface UsageSummary {
  limits: {
    requestsPerMinute: number;
    maxConcurrent: number;
  };
  totals: {
    requests: number;
    errors: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  };
  byModel: Array<{
    provider: string;
    modelId: string;
    requests: number;
    errors: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;
  recentRequests: Array<{
    id: string;
    provider: string;
    modelId: string;
    routingMode: string;
    status: string;
    firstTokenMs: number | null;
    totalLatencyMs: number;
    inputTokens: number | null;
    outputTokens: number | null;
    tokensEstimated: boolean;
    errorMessage: string | null;
    createdAt: string;
  }>;
  recentTools: Array<{
    id: string;
    toolName: string;
    status: string;
    durationMs: number;
    errorMessage: string | null;
    createdAt: string;
  }>;
}

export interface Combo20Data {
  params: { length: number; targetEven: number; substring: string };
  exactCount: string;
  smallestValid: string | null;
  largestValid: string | null;
  smallestVerified: boolean;
  largestVerified: boolean;
  computeDurationMs: number;
  stateSpaceSize: number;
  recurrenceDescription: string;
}

export interface BenchmarkTestResult {
  id: string;
  category: string;
  name: string;
  description: string;
  expected: string;
  actual: string;
  passed: boolean;
  durationMs: number;
  evidence: string;
}

export interface BenchmarkReport {
  runId: string;
  createdAt: string;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  totalDurationMs: number;
  combo20: Combo20Data;
  pythonCrossCheck: Record<string, unknown> | null;
  results: BenchmarkTestResult[];
  limitations: string[];
}
