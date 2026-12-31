export type ProviderId = 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'ollama';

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

export type CostTier = 'free_tier' | 'paid_tier' | 'local' | 'external_key';

export interface ModelInfo {
  id: string;
  provider: ProviderId;
  displayName: string;
  description: string;
  contextWindow: number;
  maxOutputTokens: number;
  capabilities: ModelCapabilities;
  costTier: CostTier;
  estimatedCostPer1MInputUsd: number | null;
  estimatedCostPer1MOutputUsd: number | null;
  available: boolean;
  availabilityReason: string;
  latencyClass: 'ultra_fast' | 'fast' | 'balanced' | 'deep';
  requiresPaidKey: boolean;
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface AttachmentInput {
  name: string;
  mimeType: string;
  /** base64 without data: prefix for images/PDFs, or UTF-8 text for text documents */
  data: string;
  kind: 'image' | 'text' | 'document';
  sizeBytes: number;
}

export interface ToolExecutionRecord {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  output: unknown;
  status: 'ok' | 'error' | 'timeout' | 'denied';
  durationMs: number;
  errorMessage?: string;
}

export interface CitationSource {
  title?: string;
  url: string;
  sourceType: 'web' | 'document';
  snippet?: string;
}

export interface ChatTurnMessage {
  role: MessageRole;
  content: string;
  attachments?: AttachmentInput[];
  toolCalls?: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }>;
  toolResults?: Array<{
    callId: string;
    name: string;
    result: string;
  }>;
  /** Provider-specific opaque turn steps (never sent cross-provider) */
  providerSteps?: unknown[];
}

export interface GenerationParams {
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  stopSequences?: string[];
  seed?: number;
  thinkingLevel?: ThinkingLevel;
}

export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface TokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  estimated: boolean;
}

export interface AdapterStreamEvent {
  type: 'text_delta' | 'thought_delta' | 'tool_call' | 'citation' | 'usage' | 'completed';
  text?: string;
  toolCall?: {
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  };
  citation?: CitationSource;
  usage?: TokenUsage;
  interactionId?: string;
  steps?: unknown[];
}

export interface AdapterGenerateRequest {
  requestId: string;
  model: ModelInfo;
  systemInstruction: string;
  messages: ChatTurnMessage[];
  params: GenerationParams;
  tools: ToolDeclaration[];
  enableSearchGrounding: boolean;
  signal: AbortSignal;
  onEvent: (event: AdapterStreamEvent) => void;
}

export interface AdapterGenerateResult {
  text: string;
  thoughtSummary: string;
  toolCalls: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }>;
  citations: CitationSource[];
  usage: TokenUsage;
  steps: unknown[];
  interactionId?: string;
  nativeStreaming: boolean;
}

export type MemoryCategory = 'preference' | 'context' | 'conversation';

export interface MemoryRecord {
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

export interface DocumentRecord {
  id: string;
  userId: string;
  title: string;
  mimeType: string;
  fileSize: number;
  chunkCount: number;
  embeddingMethod: 'gemini-embedding-2' | 'lexical-tfidf';
  createdAt: string;
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  score: number;
  method: 'vector' | 'lexical' | 'hybrid';
}
