import { config } from '../config';
import { getDb, newId, recordUsageDelta } from '../db';
import { logger } from '../logger';
import { retrieveRelevantMemories } from '../memory/service';
import { ProviderError } from '../providers/base';
import {
  recordModelTransientFailure,
  recordProviderFailure,
  recordProviderSuccess,
  selectModel,
} from '../providers/registry';
import { estimateTokens } from '../rag/chunker';
import { searchUserDocuments } from '../rag/retriever';
import { extractCitationsFromToolOutput } from '../tools/publicResearch';
import { getPythonRuntimeStatus } from '../tools/pythonRunner';
import { executeRegisteredTool, getToolDeclarations } from '../tools/registry';
import type {
  AttachmentInput,
  ChatTurnMessage,
  CitationSource,
  GenerationParams,
  RetrievedChunk,
  TokenUsage,
  ToolExecutionRecord,
} from '../types';
import { analyzeRoutingIntent, buildContextWindow } from './context';
import { detectUnexpectedScriptInMath } from './integrity';

// Active request cancellation registry (keyed by requestId with user ownership check)
const activeRequests = new Map<string, { userId: string; controller: AbortController; startedAt: number }>();

// In-memory per-user sliding-window rate limiter & concurrency tracker
const userRequestTimestamps = new Map<string, number[]>();
const userActiveCount = new Map<string, number>();

export function checkUserRateAndConcurrency(userId: string): { ok: true } | { ok: false; reason: string; status: number } {
  const now = Date.now();
  const windowMs = 60_000;
  const stamps = (userRequestTimestamps.get(userId) || []).filter((t) => now - t < windowMs);
  if (stamps.length >= config.userRateLimitRpm) {
    return {
      ok: false,
      status: 429,
      reason: `Rate limit reached (${config.userRateLimitRpm} requests/minute). Please wait briefly.`,
    };
  }
  const active = userActiveCount.get(userId) || 0;
  if (active >= config.maxConcurrentPerUser) {
    return {
      ok: false,
      status: 429,
      reason: `Concurrency limit reached (${config.maxConcurrentPerUser} simultaneous generations).`,
    };
  }
  stamps.push(now);
  userRequestTimestamps.set(userId, stamps);
  userActiveCount.set(userId, active + 1);
  return { ok: true };
}

function releaseUserConcurrency(userId: string) {
  const cur = userActiveCount.get(userId) || 0;
  if (cur <= 1) userActiveCount.delete(userId);
  else userActiveCount.set(userId, cur - 1);
}

export function cancelActiveRequest(userId: string, requestId: string): boolean {
  const entry = activeRequests.get(requestId);
  if (!entry) return false;
  if (entry.userId !== userId) return false; // Strict ownership check
  entry.controller.abort();
  return true;
}

export interface PipelineInput {
  requestId: string;
  userId: string;
  conversationId: string;
  prompt: string;
  attachments?: AttachmentInput[];
  modelId?: string;
  params?: GenerationParams;
  systemPrompt?: string;
  enabledTools?: string[];
  enableRag?: boolean;
  enableMemory?: boolean;
  enableSearchGrounding?: boolean;
  skipPersistUserMessage?: boolean;
  stream: boolean;
  onSseEvent?: (event: string, data: Record<string, unknown>) => void;
}

export interface PipelineOutput {
  requestId: string;
  conversationId: string;
  userMessageId: string | null;
  assistantMessageId: string;
  content: string;
  thoughtSummary: string;
  modelId: string;
  provider: string;
  routingMode: string;
  routingReason: string;
  toolExecutions: ToolExecutionRecord[];
  citations: CitationSource[];
  retrievedChunks: RetrievedChunk[];
  usage: TokenUsage;
  latencyMs: number;
  firstTokenMs: number | null;
  nativeStreaming: boolean;
  status: 'completed' | 'cancelled' | 'error';
  errorMessage?: string;
  errorStatusCode?: number;
}

function deriveConversationTitle(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'New conversation';
  return cleaned.length > 56 ? `${cleaned.slice(0, 55)}…` : cleaned;
}

export async function runInferencePipeline(input: PipelineInput): Promise<PipelineOutput> {
  const startTime = Date.now();
  const db = getDb();
  const emit = input.onSseEvent ?? (() => {});

  // 1. Validate conversation ownership
  const convRow = db
    .prepare('SELECT id, title, model_id FROM conversations WHERE id = ? AND user_id = ?')
    .get(input.conversationId, input.userId);
  if (!convRow) {
    throw new ProviderError('Conversation not found or access denied.', 'gemini', 404, false, 'NOT_FOUND');
  }

  // 2. Enforce per-user rate limit & concurrency
  const gate = checkUserRateAndConcurrency(input.userId);
  if (!gate.ok) {
    throw new ProviderError(gate.reason, 'gemini', gate.status, false, 'USER_RATE_LIMITED');
  }

  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => controller.abort(), config.requestTimeoutMs);
  activeRequests.set(input.requestId, { userId: input.userId, controller, startedAt: startTime });

  let firstTokenMs: number | null = null;
  let userMessageId: string | null = null;
  const assistantMessageId = newId('msg');
  let fullContent = '';
  let thoughtSummary = '';
  const allToolExecs: ToolExecutionRecord[] = [];
  const allCitations: CitationSource[] = [];
  const seenCitationUrls = new Set<string>();
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let tokensEstimated = false;
  let selectedModelId = input.modelId || 'auto';
  let selectedProvider = 'gemini';
  let routingMode = 'auto';
  let routingReason = '';
  let nativeStreaming = true;
  let finalStatus: 'completed' | 'cancelled' | 'error' = 'completed';
  let finalError: string | undefined;
  let errorStatusCode: number | undefined;
  let retrievedChunks: RetrievedChunk[] = [];

  try {
    // 3. Persist user message (unless regenerating an existing turn)
    if (!input.skipPersistUserMessage) {
      userMessageId = newId('msg');
      const now = new Date().toISOString();
      const safeAttachmentsForDb = (input.attachments ?? []).map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        kind: a.kind,
        sizeBytes: a.sizeBytes,
        // Avoid storing massive raw base64 blobs repeatedly in message list JSON
        preview: a.kind === 'text' ? a.data.slice(0, 600) : undefined,
      }));
      db.prepare(
        `INSERT INTO messages (id, conversation_id, user_id, role, content, attachments_json, status, created_at)
         VALUES (?, ?, ?, 'user', ?, ?, 'completed', ?)`
      ).run(userMessageId, input.conversationId, input.userId, input.prompt, JSON.stringify(safeAttachmentsForDb), now);

      // Update conversation title on first message
      if (String(convRow.title) === 'New conversation') {
        db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
          deriveConversationTitle(input.prompt),
          now,
          input.conversationId,
          input.userId
        );
      } else {
        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?').run(
          now,
          input.conversationId,
          input.userId
        );
      }
    }

    // 4. Retrieve conversation history (strictly scoped to user & conversation)
    const histRows = db
      .prepare(
        `SELECT role, content FROM messages
         WHERE conversation_id = ? AND user_id = ? AND status = 'completed'
         ORDER BY created_at ASC`
      )
      .all(input.conversationId, input.userId);

    const historyTurns: ChatTurnMessage[] = histRows.map((r) => ({
      role: String(r.role) as ChatTurnMessage['role'],
      content: String(r.content),
    }));

    // Attach multimodal files to the latest user turn in-memory
    if (input.attachments?.length && historyTurns.length > 0) {
      for (let i = historyTurns.length - 1; i >= 0; i--) {
        if (historyTurns[i].role === 'user') {
          historyTurns[i].attachments = input.attachments;
          break;
        }
      }
    }

    // 5. Retrieve relevant long-term memories & RAG documents
    const memories =
      input.enableMemory !== false
        ? retrieveRelevantMemories(input.userId, input.prompt, input.conversationId, 8)
        : [];

    if (input.enableRag !== false) {
      try {
        retrievedChunks = await searchUserDocuments(input.userId, input.prompt, 4);
      } catch (err) {
        logger.warn('rag_retrieval_failed', { reason: err instanceof Error ? err.message : String(err) });
      }
    }

    // 6. Select model via intelligent router (respects explicit user selection)
    const hasImage = Boolean(input.attachments?.some((a) => a.kind === 'image'));
    const intent = analyzeRoutingIntent(input.prompt, hasImage);
    const toolDecls = getToolDeclarations(input.enabledTools);
    let activeDecision = selectModel({
      explicitModelId: input.modelId || 'auto',
      requiresVision: intent.requiresVision,
      requiresTools: toolDecls.length > 0 && (input.enabledTools?.length ?? 1) > 0,
      prefersReasoning: intent.prefersReasoning,
      prefersCoding: intent.prefersCoding,
      estimatedContextTokens: estimateTokens(input.prompt) + historyTurns.reduce((a, b) => a + estimateTokens(b.content), 0),
      allowFallback: false,
    });

    selectedModelId = activeDecision.model.id;
    selectedProvider = activeDecision.model.provider;
    routingMode = activeDecision.routingMode;
    routingReason = activeDecision.reason;

    // 7. Build bounded context window with prompt-injection delimiters & live runtime capability status
    const pythonRuntime = getPythonRuntimeStatus();
    const ctxBuilt = buildContextWindow({
      userSystemPrompt: input.systemPrompt,
      runtimeNotice: pythonRuntime.available ? undefined : pythonRuntime.note,
      history: historyTurns,
      memories,
      retrievedChunks,
      contextWindow: activeDecision.model.contextWindow,
      reserveOutputTokens: input.params?.maxOutputTokens || Math.min(4096, activeDecision.model.maxOutputTokens),
    });

    const emitMeta = () => {
      emit('meta', {
        requestId: input.requestId,
        conversationId: input.conversationId,
        userMessageId,
        assistantMessageId,
        modelId: selectedModelId,
        provider: selectedProvider,
        routingMode,
        routingReason,
        nativeStreaming: activeDecision.model.capabilities.streaming,
        truncatedMessageCount: ctxBuilt.truncatedMessageCount,
        memoryCount: memories.length,
        ragSources: retrievedChunks.map((c) => ({
          documentTitle: c.documentTitle,
          chunkIndex: c.chunkIndex,
          score: c.score,
          method: c.method,
        })),
      });
    };
    emitMeta();

    // Record document citations immediately when RAG chunks are used
    for (const c of retrievedChunks) {
      const docUrl = `doc://${c.documentId}#chunk-${c.chunkIndex}`;
      if (!seenCitationUrls.has(docUrl)) {
        seenCitationUrls.add(docUrl);
        allCitations.push({
          title: `${c.documentTitle} (chunk ${c.chunkIndex + 1})`,
          url: docUrl,
          sourceType: 'document',
          snippet: c.content.slice(0, 180),
        });
      }
    }

    // 8. Bounded inference + tool-calling loop (max 4 rounds)
    const workingMessages: ChatTurnMessage[] = [...ctxBuilt.messages];
    const MAX_TOOL_ROUNDS = 4;
    let fallbackUsed = false;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (controller.signal.aborted) {
        finalStatus = 'cancelled';
        break;
      }

      let emittedAnyDelta = false;
      const attemptController = new AbortController();
      const onParentAbort = () => attemptController.abort();
      controller.signal.addEventListener('abort', onParentAbort, { once: true });
      let primaryTimedOut = false;
      let primaryFirstTokenTimer: ReturnType<typeof setTimeout> | null = null;
      if (round === 0 && !fallbackUsed && routingMode === 'auto') {
        primaryFirstTokenTimer = setTimeout(() => {
          if (!emittedAnyDelta && !controller.signal.aborted) {
            primaryTimedOut = true;
            attemptController.abort();
          }
        }, 12_000);
      }

      // Gently stabilize sampling temperature when auto-routing to flash-lite on reasoning/math prompts
      const effectiveParams: GenerationParams =
        routingMode === 'auto' && activeDecision.model.id === 'gemini-3.5-flash-lite' && intent.prefersReasoning
          ? {
              ...(input.params ?? {}),
              temperature: Math.min(input.params?.temperature ?? 0.3, 0.3),
            }
          : input.params ?? {};

      const callReq = {
        requestId: input.requestId,
        model: activeDecision.model,
        systemInstruction: ctxBuilt.systemInstruction,
        messages: workingMessages,
        params: effectiveParams,
        tools: toolDecls,
        enableSearchGrounding: Boolean(input.enableSearchGrounding),
        signal: attemptController.signal,
        onEvent: (ev: import('../types').AdapterStreamEvent) => {
          if (ev.type === 'text_delta' && ev.text) {
            emittedAnyDelta = true;
            if (primaryFirstTokenTimer) {
              clearTimeout(primaryFirstTokenTimer);
              primaryFirstTokenTimer = null;
            }
            if (firstTokenMs === null) firstTokenMs = Date.now() - startTime;
            fullContent += ev.text;
            emit('delta', { text: ev.text });
          } else if (ev.type === 'thought_delta' && ev.text) {
            emittedAnyDelta = true;
            if (primaryFirstTokenTimer) {
              clearTimeout(primaryFirstTokenTimer);
              primaryFirstTokenTimer = null;
            }
            if (round > 0 && thoughtSummary && !thoughtSummary.endsWith('\n')) {
              emit('thought', { text: '\n\n' });
            }
            emit('thought', { text: ev.text });
          }
        },
      };

      let result: import('../types').AdapterGenerateResult | undefined;
      try {
        result = input.stream
          ? await activeDecision.adapter.generateStream(callReq)
          : await activeDecision.adapter.generate(callReq);
      } catch (roundErr) {
        if (primaryFirstTokenTimer) {
          clearTimeout(primaryFirstTokenTimer);
          primaryFirstTokenTimer = null;
        }
        const errStatus = roundErr instanceof ProviderError ? roundErr.statusCode : 0;
        const errCode = roundErr instanceof ProviderError ? roundErr.errorCode : '';
        const isTransientSpike =
          primaryTimedOut ||
          (roundErr instanceof ProviderError &&
            roundErr.retryable &&
            (errStatus === 502 || errStatus === 503 || errStatus === 504 || errCode === 'UPSTREAM_ERROR'));
        const isRateLimit = roundErr instanceof ProviderError && (errStatus === 429 || errCode === 'RATE_LIMITED');

        if ((isTransientSpike || isRateLimit) && !emittedAnyDelta && !controller.signal.aborted) {
          let recovered = false;

          // 1. In auto mode, try switching to another healthy free-tier model (works on any round, including after tools!)
          if (!fallbackUsed && routingMode === 'auto') {
            recordModelTransientFailure(activeDecision.model.id, isRateLimit ? 60_000 : 120_000);
            try {
              const failedModelName = activeDecision.model.displayName;
              const statusLabel = primaryTimedOut
                ? 'timed out waiting for first token'
                : isRateLimit
                  ? 'hit its rate limit (429)'
                  : `returned a temporary error (${errStatus || 503})`;
              const fallbackDecision = selectModel({
                explicitModelId: 'auto',
                requiresVision: intent.requiresVision,
                requiresTools: toolDecls.length > 0 && (input.enabledTools?.length ?? 1) > 0,
                prefersReasoning: intent.prefersReasoning,
                prefersCoding: intent.prefersCoding,
                estimatedContextTokens: estimateTokens(input.prompt) + historyTurns.reduce((a, b) => a + estimateTokens(b.content), 0),
                allowFallback: true,
                excludeModelIds: [activeDecision.model.id],
              });
              fallbackUsed = true;
              activeDecision = fallbackDecision;
              selectedModelId = fallbackDecision.model.id;
              selectedProvider = fallbackDecision.model.provider;
              routingMode = 'fallback';
              routingReason = `${failedModelName} ${statusLabel}. Automatically switched to ${fallbackDecision.model.displayName}.`;
              emitMeta();
              const fallbackReq = { ...callReq, model: fallbackDecision.model, signal: controller.signal };
              result = input.stream
                ? await fallbackDecision.adapter.generateStream(fallbackReq)
                : await fallbackDecision.adapter.generate(fallbackReq);
              recovered = true;
            } catch {
              // Fall through to single backoff retry if this was a transient 5xx spike
            }
          }

          // 2. For brief 502/503/504 high-demand spikes, retry once after a short delay (especially valuable after tool runs!)
          if (!recovered && isTransientSpike && !primaryTimedOut && !controller.signal.aborted) {
            await new Promise((resolve) => setTimeout(resolve, 1200));
            if (!controller.signal.aborted) {
              const retryReq = { ...callReq, signal: controller.signal };
              result = input.stream
                ? await activeDecision.adapter.generateStream(retryReq)
                : await activeDecision.adapter.generate(retryReq);
              recovered = true;
            }
          }

          if (!recovered || !result) {
            throw roundErr;
          }
        } else {
          throw roundErr;
        }
      } finally {
        if (primaryFirstTokenTimer) {
          clearTimeout(primaryFirstTokenTimer);
          primaryFirstTokenTimer = null;
        }
        controller.signal.removeEventListener('abort', onParentAbort);
      }

      if (!result) throw new ProviderError('Model returned no result.', activeDecision.model.provider, 502, false, 'EMPTY_RESULT');
      nativeStreaming = result.nativeStreaming;
      if (!input.stream && result.text) {
        fullContent += result.text;
      }
      if (result.thoughtSummary) {
        thoughtSummary = thoughtSummary ? `${thoughtSummary}\n${result.thoughtSummary}` : result.thoughtSummary;
      }
      for (const c of result.citations) {
        if (!seenCitationUrls.has(c.url)) {
          seenCitationUrls.add(c.url);
          allCitations.push(c);
          emit('citation', { citation: c });
        }
      }

      if (result.usage.inputTokens !== null) {
        totalInputTokens += result.usage.inputTokens;
      } else {
        totalInputTokens += ctxBuilt.estimatedInputTokens;
        tokensEstimated = true;
      }
      if (result.usage.outputTokens !== null) {
        totalOutputTokens += result.usage.outputTokens;
      } else {
        totalOutputTokens += estimateTokens(result.text);
        tokensEstimated = true;
      }

      if (!result.toolCalls || result.toolCalls.length === 0) {
        break;
      }

      // Preserve exact provider steps for continuation turns (includes thought signatures!)
      if (result.steps.length > 0) {
        workingMessages.push({
          role: 'assistant',
          content: result.text,
          providerSteps: result.steps,
        });
      } else {
        workingMessages.push({
          role: 'assistant',
          content: result.text,
          toolCalls: result.toolCalls,
        });
      }

      const toolResultPayload: Array<{ callId: string; name: string; result: string }> = [];
      for (const tc of result.toolCalls) {
        if (controller.signal.aborted) {
          finalStatus = 'cancelled';
          break;
        }
        emit('tool_start', { id: tc.id, name: tc.name, arguments: tc.arguments });
        const execRec = await executeRegisteredTool(
          tc.name,
          tc.arguments,
          {
            userId: input.userId,
            conversationId: input.conversationId,
            requestId: input.requestId,
            allowPython: pythonRuntime.available,
            allowNetwork: true,
          },
          input.enabledTools
        );
        allToolExecs.push(execRec);
        emit('tool_result', { execution: execRec });

        if (execRec.status === 'ok') {
          const toolCitations = extractCitationsFromToolOutput(execRec.toolName, execRec.output);
          for (const c of toolCitations) {
            if (!seenCitationUrls.has(c.url)) {
              seenCitationUrls.add(c.url);
              allCitations.push(c);
              emit('citation', { citation: c });
            }
          }
        }

        toolResultPayload.push({
          callId: tc.id,
          name: tc.name,
          result: JSON.stringify(
            execRec.status === 'ok'
              ? { status: 'ok', data: execRec.output }
              : { status: execRec.status, error: execRec.errorMessage }
          ),
        });
      }

      if (finalStatus === 'cancelled') break;

      workingMessages.push({
        role: 'tool',
        content: '',
        toolResults: toolResultPayload,
      });

      // Add clean separation before next round's streamed text if we already emitted text
      if (fullContent && !fullContent.endsWith('\n')) {
        fullContent += '\n\n';
        emit('delta', { text: '\n\n' });
      }
    }

    // If tool loop exhausted all rounds without emitting final answer text, run one tool-free synthesis pass
    if (finalStatus === 'completed' && !fullContent.trim() && allToolExecs.length > 0 && !controller.signal.aborted) {
      const synthReq = {
        requestId: input.requestId,
        model: activeDecision.model,
        systemInstruction: ctxBuilt.systemInstruction,
        messages: [
          ...workingMessages,
          {
            role: 'user' as const,
            content: 'Using the tool results above, write the final complete answer now. Do not call any more tools.',
          },
        ],
        params: input.params ?? {},
        tools: [],
        enableSearchGrounding: false,
        signal: controller.signal,
        onEvent: (ev: import('../types').AdapterStreamEvent) => {
          if (ev.type === 'text_delta' && ev.text) {
            if (firstTokenMs === null) firstTokenMs = Date.now() - startTime;
            fullContent += ev.text;
            emit('delta', { text: ev.text });
          } else if (ev.type === 'thought_delta' && ev.text) {
            if (thoughtSummary && !thoughtSummary.endsWith('\n')) {
              emit('thought', { text: '\n\n' });
            }
            emit('thought', { text: ev.text });
          }
        },
      };
      const synthResult = input.stream
        ? await activeDecision.adapter.generateStream(synthReq)
        : await activeDecision.adapter.generate(synthReq);
      nativeStreaming = synthResult.nativeStreaming;
      if (!input.stream && synthResult.text) fullContent += synthResult.text;
      if (synthResult.thoughtSummary) {
        thoughtSummary = thoughtSummary ? `${thoughtSummary}\n${synthResult.thoughtSummary}` : synthResult.thoughtSummary;
      }
      if (synthResult.usage.inputTokens !== null) totalInputTokens += synthResult.usage.inputTokens;
      else {
        totalInputTokens += ctxBuilt.estimatedInputTokens;
        tokensEstimated = true;
      }
      if (synthResult.usage.outputTokens !== null) totalOutputTokens += synthResult.usage.outputTokens;
      else {
        totalOutputTokens += estimateTokens(synthResult.text);
        tokensEstimated = true;
      }
    }

    if (finalStatus === 'completed' && !fullContent.trim()) {
      finalStatus = 'error';
      errorStatusCode = 502;
      finalError =
        allToolExecs.length > 0
          ? 'The model finished running tools but returned no final answer text. Please retry.'
          : thoughtSummary
            ? 'The model ended after its reasoning summary without producing answer text. Try retrying, increasing Max output tokens in Settings, or lowering Reasoning depth.'
            : 'The model returned an empty response. Please retry or switch models.';
    } else {
      const latencyMs = Date.now() - startTime;
      recordProviderSuccess(activeDecision.model.provider, latencyMs);
    }
  } catch (err) {
    const latencyMs = Date.now() - startTime;
    if (controller.signal.aborted || (err instanceof ProviderError && err.errorCode === 'CANCELLED')) {
      finalStatus = 'cancelled';
      finalError = 'Generation cancelled.';
    } else {
      finalStatus = 'error';
      finalError = err instanceof Error ? err.message : String(err);
      if (err instanceof ProviderError) {
        errorStatusCode = err.statusCode;
        if (
          err.retryable &&
          err.errorCode !== 'PROVIDER_COOLDOWN' &&
          err.errorCode !== 'NO_ELIGIBLE_MODEL' &&
          err.errorCode !== 'MISSING_API_KEY'
        ) {
          recordProviderFailure(err.provider, err);
        }
      }
      logger.error('inference_pipeline_error', {
        requestId: input.requestId,
        provider: selectedProvider,
        modelId: selectedModelId,
        latencyMs,
        error: finalError,
      });
    }
  } finally {
    clearTimeout(timeoutTimer);
    activeRequests.delete(input.requestId);
    releaseUserConcurrency(input.userId);
  }

  const totalLatencyMs = Date.now() - startTime;
  const usage: TokenUsage = {
    inputTokens: totalInputTokens || null,
    outputTokens: totalOutputTokens || null,
    totalTokens: totalInputTokens + totalOutputTokens || null,
    estimated: tokensEstimated,
  };

  // 9. Persist assistant message (including partial cancelled text cleanly)
  try {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO messages
       (id, conversation_id, user_id, role, content, model_id, provider, thought_summary, citations_json, tool_executions_json, usage_json, status, error_message, latency_ms, created_at)
       VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      assistantMessageId,
      input.conversationId,
      input.userId,
      fullContent,
      selectedModelId,
      selectedProvider,
      thoughtSummary || null,
      JSON.stringify(allCitations),
      JSON.stringify(allToolExecs),
      JSON.stringify(usage),
      finalStatus,
      finalError ?? null,
      totalLatencyMs,
      now
    );

    db.prepare('UPDATE conversations SET updated_at = ?, model_id = ? WHERE id = ? AND user_id = ?').run(
      now,
      selectedModelId,
      input.conversationId,
      input.userId
    );

    db.prepare(
      `INSERT INTO model_requests
       (id, user_id, conversation_id, provider, model_id, routing_mode, status, first_token_ms, total_latency_ms, input_tokens, output_tokens, tokens_estimated, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.requestId,
      input.userId,
      input.conversationId,
      selectedProvider,
      selectedModelId,
      routingMode,
      finalStatus,
      firstTokenMs,
      totalLatencyMs,
      usage.inputTokens,
      usage.outputTokens,
      tokensEstimated ? 1 : 0,
      finalError ?? null,
      now
    );

    recordUsageDelta({
      userId: input.userId,
      provider: selectedProvider,
      modelId: selectedModelId,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      error: finalStatus === 'error',
      estimatedCostUsd: 0,
    });
  } catch (persistErr) {
    logger.error('inference_persist_failed', {
      requestId: input.requestId,
      conversationId: input.conversationId,
      error: persistErr instanceof Error ? persistErr.message : String(persistErr),
    });
  }

  const integrityFindings =
    finalStatus === 'completed' && fullContent
      ? detectUnexpectedScriptInMath(fullContent, input.prompt)
      : [];
  if (integrityFindings.length > 0) {
    logger.warn('output_script_integrity_warning', {
      requestId: input.requestId,
      modelId: selectedModelId,
      findings: integrityFindings,
    });
  }

  emit('done', {
    requestId: input.requestId,
    assistantMessageId,
    status: finalStatus,
    errorMessage: finalError,
    latencyMs: totalLatencyMs,
    firstTokenMs,
    usage,
    toolExecutions: allToolExecs,
    citations: allCitations,
    thoughtSummary,
    integrityWarnings: integrityFindings,
  });

  return {
    requestId: input.requestId,
    conversationId: input.conversationId,
    userMessageId,
    assistantMessageId,
    content: fullContent,
    thoughtSummary,
    modelId: selectedModelId,
    provider: selectedProvider,
    routingMode,
    routingReason,
    toolExecutions: allToolExecs,
    citations: allCitations,
    retrievedChunks,
    usage,
    latencyMs: totalLatencyMs,
    firstTokenMs,
    nativeStreaming,
    status: finalStatus,
    errorMessage: finalError,
    errorStatusCode,
  };
}
