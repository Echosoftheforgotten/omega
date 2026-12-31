import { config } from '../config';
import type { AdapterGenerateRequest, AdapterGenerateResult, ModelInfo } from '../types';
import { ProviderError, type ProviderAdapter } from './base';

export const ollamaAdapter: ProviderAdapter = {
  id: 'ollama',
  displayName: 'Ollama (Local)',

  isConfigured(): boolean {
    return Boolean(config.ollamaBaseUrl);
  },

  listModels(): ModelInfo[] {
    const configured = this.isConfigured();
    return [
      {
        id: 'llama3.2',
        provider: 'ollama',
        displayName: 'Ollama Local Server',
        description: 'Connects to a local Ollama daemon when OLLAMA_BASE_URL is configured and reachable.',
        contextWindow: 32_768,
        maxOutputTokens: 4_096,
        capabilities: {
          streaming: true,
          toolCalling: false,
          vision: false,
          reasoning: false,
          coding: 'basic',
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
        costTier: 'local',
        estimatedCostPer1MInputUsd: 0,
        estimatedCostPer1MOutputUsd: 0,
        available: configured,
        availabilityReason: configured
          ? `Configured for ${config.ollamaBaseUrl}`
          : 'OLLAMA_BASE_URL is not configured (no local Ollama daemon detected)',
        latencyClass: 'balanced',
        requiresPaidKey: false,
      },
    ];
  },

  async checkAvailability(): Promise<{ available: boolean; reason: string }> {
    if (!config.ollamaBaseUrl) {
      return { available: false, reason: 'OLLAMA_BASE_URL is not configured.' };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${config.ollamaBaseUrl}/api/tags`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return { available: false, reason: `Ollama returned HTTP ${res.status}.` };
      return { available: true, reason: `Reachable at ${config.ollamaBaseUrl}.` };
    } catch {
      return { available: false, reason: `Cannot reach Ollama at ${config.ollamaBaseUrl}.` };
    }
  },

  async generateStream(req: AdapterGenerateRequest): Promise<AdapterGenerateResult> {
    if (!config.ollamaBaseUrl) {
      throw new ProviderError('Ollama is not configured (OLLAMA_BASE_URL unset).', 'ollama', 503, false, 'MISSING_HOST');
    }

    const messages = [
      { role: 'system', content: req.systemInstruction },
      ...req.messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({ role: m.role, content: m.content })),
    ];

    const res = await fetch(`${config.ollamaBaseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: req.model.id,
        messages,
        stream: true,
        options: {
          ...(typeof req.params.temperature === 'number' ? { temperature: req.params.temperature } : {}),
          ...(typeof req.params.topP === 'number' ? { top_p: req.params.topP } : {}),
          ...(typeof req.params.seed === 'number' ? { seed: Math.round(req.params.seed) } : {}),
          ...(typeof req.params.maxOutputTokens === 'number' ? { num_predict: Math.round(req.params.maxOutputTokens) } : {}),
        },
      }),
      signal: req.signal,
    });

    if (!res.ok || !res.body) {
      throw new ProviderError(`Ollama request failed (HTTP ${res.status}).`, 'ollama', res.status, res.status >= 500);
    }

    const reader = res.body.getReader();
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
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
          if (parsed.message?.content) {
            fullText += parsed.message.content;
            req.onEvent({ type: 'text_delta', text: parsed.message.content });
          }
        } catch {
          // Ignore malformed fragments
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
