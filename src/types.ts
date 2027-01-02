export type WorkspaceView = 'chat' | 'research' | 'memory' | 'knowledge' | 'models' | 'benchmarks';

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
  pinned?: boolean;
  matchSnippet?: string;
  createdAt: string;
  updatedAt: string;
}

export type PromptCategory = 'general' | 'coding' | 'research' | 'writing' | 'analysis';

export interface PromptTemplate {
  id: string;
  title: string;
  category: PromptCategory;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface DockedPreviewArtifact {
  id: string;
  title: string;
  code: string;
  language: string;
  kind: 'sandbox' | 'json' | 'markdown' | 'csv';
  sandboxMode?: 'html' | 'svg' | 'css' | 'javascript';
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

export interface SearchProviderInfo {
  id: string;
  name: string;
  kind: 'keyless';
  configured: boolean;
  scope: string;
}

export type ResearchSource =
  | 'auto'
  | 'web'
  | 'news'
  | 'papers'
  | 'biomed'
  | 'code'
  | 'weather'
  | 'finance'
  | 'earthquakes'
  | 'dictionary'
  | 'books'
  | 'space'
  | 'geography'
  | 'biology';

export interface ResearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source: string;
  publishedAt?: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ResearchProviderStatus {
  provider: string;
  status: 'ok' | 'empty' | 'error';
  count: number;
  note?: string;
}

export interface PublicResearchOutput {
  query: string;
  requestedSource: ResearchSource;
  selectedSources: Exclude<ResearchSource, 'auto'>[];
  retrievedAt: string;
  cached: boolean;
  untrustedSourceNotice: string;
  limitationsNote?: string;
  providers: ResearchProviderStatus[];
  results: ResearchResultItem[];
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
  updatedAt?: string;
  sourceUrl?: string | null;
  sourceVersion?: string | null;
  metadataRecovered?: boolean;
  metadataStatus?: 'original' | 'recovered' | 'unavailable';
}

export interface DocumentChunk {
  id: string;
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  sectionTitle?: string | null;
  subsectionTitle?: string | null;
  createdAt: string;
}

export interface RagResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sourceUrl?: string | null;
  sectionTitle?: string | null;
  subsectionTitle?: string | null;
  chunkIndex: number;
  content: string;
  score: number;
  method: 'vector' | 'lexical' | 'hybrid';
  matchedTerms?: string[];
  scoreBreakdown?: {
    bm25: number;
    phrase: number;
    expansion: number;
    vector: number;
    combined: number;
  };
}

export interface RetrievalCoverageReport {
  originalQuery: string;
  normalizedQuery: string;
  expandedTerms: string[];
  status: 'FOUND' | 'RANKING_GAP' | 'ABSENT';
  statusExplanation: string;
  totalDocuments: number;
  totalChunks: number;
  chunksScanned: number;
  completeScan: boolean;
  exactHitCount: number;
  expandedHitCount: number;
  topKHits: number;
  duplicateCandidatesRemoved: number;
  matchingDocuments: Array<{
    documentId: string;
    documentTitle: string;
    hitCount: number;
    sampleChunkIndexes: number[];
    sampleSections: string[];
  }>;
  searchTimestamp: string;
}

export interface DetailedRagSearchResponse {
  originalQuery: string;
  normalizedQuery: string;
  expandedTerms: string[];
  results: RagResult[];
  totalMatched: number;
  totalDocuments: number;
  totalChunksScanned: number;
  completeScan: boolean;
  duplicateCandidatesRemoved: number;
  offset: number;
  topK: number;
  hasMore: boolean;
  searchTimestamp: string;
  coverage?: RetrievalCoverageReport;
}

export interface RetrievalBenchmarkMetrics {
  precisionAtK: number;
  recallAtK: number;
  mrr: number;
  ndcgAtK: number;
  duplicateRate: number;
  relevantDocRate: number;
  citationAccuracy: number;
}

export interface RetrievalBenchmarkReport {
  suite: string;
  mode: 'synthetic_fixture' | 'live_user_corpus';
  k: number;
  corpusDocuments: number;
  corpusChunks: number;
  baseline: RetrievalBenchmarkMetrics;
  hybrid: RetrievalBenchmarkMetrics;
  queryResults: Array<{
    topic: string;
    variant: 'exact' | 'alternative' | 'paraphrased' | 'multi_passage';
    query: string;
    baselineHits: number;
    hybridHits: number;
    expectedCount: number;
    baselineTopRank: number | null;
    hybridTopRank: number | null;
    coverageStatus: 'FOUND' | 'RANKING_GAP' | 'ABSENT';
  }>;
  ranAt: string;
  note: string;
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
  strictEvidenceMode?: boolean;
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
