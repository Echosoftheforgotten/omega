import { config } from '../config';
import type { AdapterGenerateRequest, AdapterGenerateResult, ModelInfo, ProviderId } from '../types';
import { ProviderError, type ProviderAdapter } from './base';

function createOpenAICompatAdapter(opts: {
  id: Extract<ProviderId, 'openai' | 'openrouter'>;
  displayName: string;
  apiKey: () => string;
  baseUrl: () => string;
  models: Array<{
    id: string;
    displayName: string;
    description: string;
    contextWindow: number;
    maxOutputTokens: number;
    coding: 'basic' | 'strong' | 'frontier';
    reasoning: boolean;
    vision: boolean;
  }>;
}): ProviderAdapter {
  const isConfigured = () => Boolean(opts.apiKey());

  const listModels = (): ModelInfo[] =>
    opts.models.map((m) => ({
      id: m.id,
      provider: opts.id,
      displayName: m.displayName,
      description: m.description,
      contextWindow: m.contextWindow,
      maxOutputTokens: m.maxOutputTokens,
      capabilities: {
        streaming: true,
        toolCalling: true,
        vision: m.vision,
        reasoning: m.reasoning,
        coding: m.coding,
        jsonMode: true,
        searchGrounding: false,
        embeddings: false,
        supportedThinkingLevels: [],
        supportsTemperature: true,
        supportsTopP: true,
        supportsSeed: true,
        supportsStopSequences: true,
        supportsMaxOutputTokens: true,
      },
      costTier: 'external_key',
      estimatedCostPer1MInputUsd: null,
      estimatedCostPer1MOutputUsd: null,
      available: isConfigured(),
      availabilityReason: isConfigured()
        ? `Configured via server-side ${opts.id.toUpperCase()}_API_KEY`
        : `${opts.id.toUpperCase()}_API_KEY is not configured in server environment`,
      latencyClass: 'balanced',
      requiresPaidKey: true,
    }));

  const formatMessages = (req: AdapterGenerateRequest) => {
    const out: Array<Record<string, unknown>> = [
      { role: 'system', content: req.systemInstruction },
    ];
    for (const msg of req.messages) {
      if (msg.role === 'user') {
        out.push({ role: 'user', content: msg.content });
      } else if (msg.role === 'assistant') {
        out.push({
          role: 'assistant',
          content: msg.content || '',
          ...(msg.toolCalls && msg.toolCalls.length > 0
            ? {
                tool_calls: msg.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: 'function',
                  function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
                })),
              }
            : {}),
        });
      } else if (msg.role === 'tool' && msg.toolResults) {
        for (const tr of msg.toolResults) {
          out.push({
            role: 'tool',
            tool_call_id: tr.callId,
            content: tr.result,
          });
        }
      }
    }
    return out;
  };

  async function callApi(req: AdapterGenerateRequest, stream: boolean): Promise<AdapterGenerateResult> {
    const apiKey = opts.apiKey();
    if (!apiKey) {
      throw new ProviderError(
        `${opts.displayName} is unavailable because ${opts.id.toUpperCase()}_API_KEY is not set.`,
        opts.id,
        503,
        false,
        'MISSING_API_KEY'
      );
    }

    const body: Record<string, unknown> = {
      model: req.model.id,
      messages: formatMessages(req),
      stream,
    };
    if (typeof req.params.temperature === 'number') body.temperature = req.params.temperature;
    if (typeof req.params.topP === 'number') body.top_p = req.params.topP;
    if (typeof req.params.maxOutputTokens === 'number') body.max_tokens = req.params.maxOutputTokens;
    if (typeof req.params.seed === 'number') body.seed = Math.round(req.params.seed);
    if (req.params.stopSequences?.length) body.stop = req.params.stopSequences;
    if (req.tools.length > 0) {
      body.tools = req.tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
    }

    const res = await fetch(`${opts.baseUrl()}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new ProviderError(
        `${opts.displayName} returned HTTP ${res.status}: ${errText.slice(0, 200)}`,
        opts.id,
        res.status,
        res.status === 429 || res.status >= 500
      );
    }

    if (!stream) {
      const data = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string;
            tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const msg = data.choices?.[0]?.message;
      const toolCalls = (msg?.tool_calls ?? []).map((tc) => {
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(tc.function.arguments || '{}');
        } catch {
          parsed = {};
        }
        return { id: tc.id, name: tc.function.name, arguments: parsed };
      });
      return {
        text: msg?.content || '',
        thoughtSummary: '',
        toolCalls,
        citations: [],
        usage: {
          inputTokens: data.usage?.prompt_tokens ?? null,
          outputTokens: data.usage?.completion_tokens ?? null,
          totalTokens: data.usage?.total_tokens ?? null,
          estimated: false,
        },
        steps: [],
        nativeStreaming: false,
      };
    }

    const reader = res.body?.getReader();
    if (!reader) {
      throw new ProviderError(`${opts.displayName} stream body unavailable.`, opts.id, 502, true);
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    const tcAcc = new Map<number, { id: string; name: string; args: string }>();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{
              delta?: {
                content?: string;
                tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
              };
            }>;
          };
          const delta = parsed.choices?.[0]?.delta;
          if (delta?.content) {
            fullText += delta.content;
            req.onEvent({ type: 'text_delta', text: delta.content });
          }
          if (Array.isArray(delta?.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0;
              const existing = tcAcc.get(idx) ?? { id: tc.id || `call_${idx}`, name: '', args: '' };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.name += tc.function.name;
              if (tc.function?.arguments) existing.args += tc.function.arguments;
              tcAcc.set(idx, existing);
            }
          }
        } catch {
          // Ignore malformed keepalive fragments
        }
      }
    }

    const toolCalls = Array.from(tcAcc.values()).map((t) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(t.args || '{}');
      } catch {
        args = {};
      }
      return { id: t.id, name: t.name, arguments: args };
    });
    for (const tc of toolCalls) req.onEvent({ type: 'tool_call', toolCall: tc });
    req.onEvent({ type: 'completed' });

    return {
      text: fullText,
      thoughtSummary: '',
      toolCalls,
      citations: [],
      usage: { inputTokens: null, outputTokens: null, totalTokens: null, estimated: false },
      steps: [],
      nativeStreaming: true,
    };
  }

  return {
    id: opts.id,
    displayName: opts.displayName,
    isConfigured,
    listModels,
    async checkAvailability() {
      if (!isConfigured()) {
        return { available: false, reason: `${opts.id.toUpperCase()}_API_KEY is not configured.` };
      }
      return { available: true, reason: `Configured via ${opts.id.toUpperCase()}_API_KEY.` };
    },
    generateStream: (req) => callApi(req, true),
    generate: (req) => callApi(req, false),
  };
}

export const openaiAdapter = createOpenAICompatAdapter({
  id: 'openai',
  displayName: 'OpenAI Compatible',
  apiKey: () => config.openaiApiKey,
  baseUrl: () => config.openaiBaseUrl,
  models: [
    {
      id: 'gpt-4o-mini',
      displayName: 'GPT-4o mini (OpenAI)',
      description: 'OpenAI-compatible endpoint model. Requires OPENAI_API_KEY in server environment.',
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      coding: 'strong',
      reasoning: false,
      vision: true,
    },
  ],
});

export const openrouterAdapter = createOpenAICompatAdapter({
  id: 'openrouter',
  displayName: 'OpenRouter',
  apiKey: () => config.openrouterApiKey,
  baseUrl: () => 'https://openrouter.ai/api/v1',
  models: [
    {
      id: 'openrouter/auto',
      displayName: 'OpenRouter Auto',
      description: 'Routes through OpenRouter catalog. Requires OPENROUTER_API_KEY in server environment.',
      contextWindow: 128_000,
      maxOutputTokens: 8_192,
      coding: 'strong',
      reasoning: false,
      vision: false,
    },
  ],
});
