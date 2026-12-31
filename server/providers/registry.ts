import type { ModelInfo, ProviderId } from '../types';
import { anthropicAdapter } from './anthropic';
import { ProviderError, type ProviderAdapter, type ProviderHealth } from './base';
import { geminiAdapter } from './gemini';
import { ollamaAdapter } from './ollama';
import { openaiAdapter, openrouterAdapter } from './openaiCompat';

const ADAPTERS: Record<ProviderId, ProviderAdapter> = {
  gemini: geminiAdapter,
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  openrouter: openrouterAdapter,
  ollama: ollamaAdapter,
};

interface ProviderCircuitState {
  consecutiveFailures: number;
  cooldownUntilMs: number;
  lastError: string | null;
  lastLatencyMs: number | null;
}

const circuitState = new Map<ProviderId, ProviderCircuitState>();
const modelCooldowns = new Map<string, number>();

export function recordModelTransientFailure(modelId: string, cooldownMs = 60_000) {
  modelCooldowns.set(modelId, Date.now() + cooldownMs);
}

export function isModelInCooldown(modelId: string): boolean {
  const until = modelCooldowns.get(modelId) || 0;
  if (until <= Date.now()) {
    if (until > 0) modelCooldowns.delete(modelId);
    return false;
  }
  return true;
}

function getState(id: ProviderId): ProviderCircuitState {
  let s = circuitState.get(id);
  if (!s) {
    s = { consecutiveFailures: 0, cooldownUntilMs: 0, lastError: null, lastLatencyMs: null };
    circuitState.set(id, s);
  }
  return s;
}

export function recordProviderSuccess(provider: ProviderId, latencyMs: number) {
  const s = getState(provider);
  s.consecutiveFailures = 0;
  s.cooldownUntilMs = 0;
  s.lastError = null;
  s.lastLatencyMs = latencyMs;
}

const NON_CIRCUIT_ERROR_CODES = new Set([
  'PROVIDER_COOLDOWN',
  'NO_ELIGIBLE_MODEL',
  'MISSING_API_KEY',
  'USER_RATE_LIMITED',
  'CANCELLED',
  'OUTPUT_TOKEN_LIMIT',
  'SEARCH_GROUNDING_QUOTA',
  'UNKNOWN_MODEL',
  'MODEL_UNAVAILABLE',
]);

export function recordProviderFailure(provider: ProviderId, err: unknown) {
  if (err instanceof ProviderError && err.errorCode && NON_CIRCUIT_ERROR_CODES.has(err.errorCode)) {
    return;
  }
  const s = getState(provider);
  s.consecutiveFailures += 1;
  s.lastError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
  const isRateLimit = err instanceof ProviderError && err.statusCode === 429;
  const backoffSec = isRateLimit
    ? Math.min(20, 10 * s.consecutiveFailures)
    : s.consecutiveFailures >= 3
      ? Math.min(20, 5 * (s.consecutiveFailures - 1))
      : 0;
  if (backoffSec > 0) {
    s.cooldownUntilMs = Date.now() + backoffSec * 1000;
  }
}

export function isProviderInCooldown(provider: ProviderId): boolean {
  return getState(provider).cooldownUntilMs > Date.now();
}

export function resetProviderCooldown(provider: ProviderId) {
  const s = getState(provider);
  s.consecutiveFailures = 0;
  s.cooldownUntilMs = 0;
  s.lastError = null;
  if (provider === 'gemini') {
    modelCooldowns.clear();
  }
}

export function getAdapter(provider: ProviderId): ProviderAdapter {
  return ADAPTERS[provider];
}

export function listAllModels(): ModelInfo[] {
  const out: ModelInfo[] = [];
  for (const adapter of Object.values(ADAPTERS)) {
    for (const m of adapter.listModels()) {
      const inCooldown = isProviderInCooldown(m.provider);
      out.push({
        ...m,
        available: m.available && !inCooldown,
        availabilityReason: inCooldown
          ? `Provider temporarily in cooldown until ${new Date(getState(m.provider).cooldownUntilMs).toISOString()}`
          : m.availabilityReason,
      });
    }
  }
  return out;
}

export async function getProvidersHealth(): Promise<ProviderHealth[]> {
  const results: ProviderHealth[] = [];
  for (const adapter of Object.values(ADAPTERS)) {
    const s = getState(adapter.id);
    const configured = adapter.isConfigured();
    const avail = configured
      ? await adapter.checkAvailability()
      : { available: false, reason: adapter.listModels()[0]?.availabilityReason || 'Not configured.' };
    const inCooldown = s.cooldownUntilMs > Date.now();
    results.push({
      provider: adapter.id,
      configured,
      available: avail.available && !inCooldown,
      reason: inCooldown ? `Cooldown active after ${s.consecutiveFailures} failure(s)` : avail.reason,
      cooldownUntil: inCooldown ? new Date(s.cooldownUntilMs).toISOString() : null,
      consecutiveFailures: s.consecutiveFailures,
      lastError: s.lastError,
      lastLatencyMs: s.lastLatencyMs,
    });
  }
  return results;
}

export interface RoutingRequest {
  explicitModelId?: string | null;
  requiresVision: boolean;
  requiresTools: boolean;
  prefersReasoning: boolean;
  prefersCoding: boolean;
  estimatedContextTokens: number;
  allowFallback: boolean;
  excludeModelIds?: string[];
}

export interface RoutingDecision {
  model: ModelInfo;
  adapter: ProviderAdapter;
  routingMode: 'explicit' | 'auto' | 'fallback';
  reason: string;
}

export function selectModel(req: RoutingRequest, modelsOverride?: ModelInfo[]): RoutingDecision {
  const all = modelsOverride ?? listAllModels();

  // Respect explicit selection — NEVER silently override unless unavailable AND allowFallback is explicitly true
  if (req.explicitModelId && req.explicitModelId !== 'auto') {
    const chosen = all.find((m) => m.id === req.explicitModelId);
    if (!chosen) {
      throw new ProviderError(`Requested model "${req.explicitModelId}" does not exist.`, 'gemini', 400, false, 'UNKNOWN_MODEL');
    }
    if (!chosen.available) {
      throw new ProviderError(
        `Selected model "${chosen.displayName}" is unavailable: ${chosen.availabilityReason}`,
        chosen.provider,
        503,
        false,
        'MODEL_UNAVAILABLE'
      );
    }
    return {
      model: chosen,
      adapter: ADAPTERS[chosen.provider],
      routingMode: 'explicit',
      reason: `User explicitly selected ${chosen.displayName}.`,
    };
  }

  // Automatic routing: ONLY consider available, non-paid-tier (unless explicitly selected) models
  const excluded = new Set(req.excludeModelIds || []);
  const eligibleBase = all.filter((m) => {
    if (excluded.has(m.id)) return false;
    if (!m.available) return false;
    if (m.requiresPaidKey) return false; // Never quietly switch users to a paid service
    if (req.requiresVision && !m.capabilities.vision) return false;
    if (req.requiresTools && !m.capabilities.toolCalling) return false;
    if (m.contextWindow < req.estimatedContextTokens + 2048) return false;
    return true;
  });
  const cooledFiltered = eligibleBase.filter((m) => !isModelInCooldown(m.id));
  const eligible = cooledFiltered.length > 0 ? cooledFiltered : eligibleBase;

  if (eligible.length === 0) {
    const anyFreeConfigured = all.some((m) => !m.requiresPaidKey && ADAPTERS[m.provider].isConfigured());
    if (!anyFreeConfigured) {
      throw new ProviderError(
        'No AI provider API key is configured on this server. Add GEMINI_API_KEY in your hosting environment variables (e.g., Railway Variables or Settings > Secrets) and restart/redeploy.',
        'gemini',
        503,
        false,
        'MISSING_API_KEY'
      );
    }
    const anyCooldown = all.some((m) => !m.requiresPaidKey && isProviderInCooldown(m.provider));
    if (anyCooldown) {
      const cooledProviders = all
        .filter((m) => !m.requiresPaidKey && isProviderInCooldown(m.provider))
        .map((m) => getState(m.provider).cooldownUntilMs);
      const waitSec = Math.max(1, Math.ceil((Math.min(...cooledProviders) - Date.now()) / 1000));
      throw new ProviderError(
        `The configured AI provider is temporarily in cooldown after recent upstream errors. Try again in ~${waitSec}s (or reset the cooldown in Models & Usage).`,
        'gemini',
        503,
        false,
        'PROVIDER_COOLDOWN'
      );
    }
    throw new ProviderError(
      'No free-tier configured model is currently available to satisfy this request.',
      'gemini',
      503,
      false,
      'NO_ELIGIBLE_MODEL'
    );
  }

  // Score eligible models based on task requirements & latency
  const scored = eligible.map((m) => {
    let score = 0;
    if (req.prefersReasoning && m.capabilities.reasoning) score += 30;
    if (req.prefersCoding) {
      score += m.capabilities.coding === 'frontier' ? 35 : m.capabilities.coding === 'strong' ? 20 : 5;
    }
    if (req.requiresTools && m.capabilities.toolCalling) score += 15;
    if (req.requiresVision && m.capabilities.vision) score += 15;
    if (!req.prefersReasoning && !req.prefersCoding && m.latencyClass === 'ultra_fast') score += 15;
    if (m.costTier === 'local') score += 5;
    if (m.costTier === 'free_tier') score += 10;
    if (m.provider === 'gemini' && m.id === 'gemini-helium') score += 8;
    return { model: m, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const winner = scored[0].model;
  return {
    model: winner,
    adapter: ADAPTERS[winner.provider],
    routingMode: 'auto',
    reason: `Automatically routed to ${winner.displayName} (${winner.costTier === 'free_tier' ? 'free tier' : winner.costTier}) matching task capabilities.`,
  };
}
