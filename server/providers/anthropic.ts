import { config } from '../config';
import type { AdapterGenerateRequest, AdapterGenerateResult, ModelInfo } from '../types';
import { ProviderError, type ProviderAdapter } from './base';

export const anthropicAdapter: ProviderAdapter = {
  id: 'anthropic',
  displayName: 'Anthropic Messages',

  isConfigured(): boolean {
    return Boolean(config.anthropicApiKey);
  },

  listModels(): ModelInfo[] {
    const configured = this.isConfigured();
    return [
      {
        id: 'claude-sonnet-4-20250514',
        provider: 'anthropic',
        displayName: 'Claude Sonnet 4',
        description: 'Anthropic Messages API adapter. Requires ANTHROPIC_API_KEY in server environment.',
        contextWindow: 200_000,
        maxOutputTokens: 8_192,
        capabilities: {
          streaming: true,
          toolCalling: true,
          vision: true,
          reasoning: true,
          coding: 'frontier',
          jsonMode: false,
          searchGrounding: false,
          embeddings: false,
          supportedThinkingLevels: [],
          supportsTemperature: true,
          supportsTopP: true,
          supportsSeed: false,
          supportsStopSequences: true,
          supportsMaxOutputTokens: true,
        },
        costTier: 'external_key',
        estimatedCostPer1MInputUsd: null,
        estimatedCostPer1MOutputUsd: null,
        available: configured,
        availabilityReason: configured
          ? 'Configured via server-side ANTHROPIC_API_KEY'
          : 'ANTHROPIC_API_KEY is not configured in server environment',
        latencyClass: 'balanced',
        requiresPaidKey: true,
      },
    ];
  },

  async checkAvailability(): Promise<{ available: boolean; reason: string }> {
    if (!this.isConfigured()) {
      return { available: false, reason: 'ANTHROPIC_API_KEY is not configured.' };
    }
    return { available: true, reason: 'Configured via ANTHROPIC_API_KEY.' };
  },

  async generateStream(req: AdapterGenerateRequest): Promise<AdapterGenerateResult> {
    if (!config.anthropicApiKey) {
      throw new ProviderError(
        'Anthropic provider is unavailable because ANTHROPIC_API_KEY is not configured.',
        'anthropic',
        503,
        false,
        'MISSING_API_KEY'
      );
    }
    const messages = req.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    const body: Record<string, unknown> = {
      model: req.model.id,
      system: req.systemInstruction,
      messages,
      max_tokens: req.params.maxOutputTokens || 4096,
      stream: true,
    };
    if (typeof req.params.temperature === 'number') body.temperature = req.params.temperature;
    if (typeof req.params.topP === 'number') body.top_p = req.params.topP;
    if (req.params.stopSequences?.length) body.stop_sequences = req.params.stopSequences;

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.anthropicApiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new ProviderError(
        `Anthropic API error HTTP ${res.status}: ${txt.slice(0, 200)}`,
        'anthropic',
        res.status,
        res.status === 429 || res.status >= 500
      );
    }

    const reader = res.body?.getReader();
    if (!reader) {
      throw new ProviderError('Anthropic stream body unavailable.', 'anthropic', 502, true);
    }
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        try {
          const payload = JSON.parse(line.slice(5).trim()) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (payload.type === 'content_block_delta' && payload.delta?.type === 'text_delta' && payload.delta.text) {
            fullText += payload.delta.text;
            req.onEvent({ type: 'text_delta', text: payload.delta.text });
          }
        } catch {
          // Ignore non-JSON lines
        }
      }
    }
    req.onEvent({ type: 'completed' });
    return {
      text: fullText,
      thoughtSummary: '',
      toolCalls: [],
      citations: [],
      usage: { inputTokens: null, outputTokens: null, totalTokens: null, estimated: false },
      steps: [],
      nativeStreaming: true,
    };
  },

  async generate(req: AdapterGenerateRequest): Promise<AdapterGenerateResult> {
    return this.generateStream(req);
  },
};
