import type {
  AdapterGenerateRequest,
  AdapterGenerateResult,
  ModelInfo,
  ProviderId,
} from '../types';

export interface ProviderHealth {
  provider: ProviderId;
  configured: boolean;
  available: boolean;
  reason: string;
  cooldownUntil: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastLatencyMs: number | null;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly provider: ProviderId,
    public readonly statusCode: number,
    public readonly retryable: boolean,
    public readonly errorCode?: string
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly displayName: string;
  listModels(): ModelInfo[];
  isConfigured(): boolean;
  checkAvailability(): Promise<{ available: boolean; reason: string }>;
  generateStream(req: AdapterGenerateRequest): Promise<AdapterGenerateResult>;
  generate(req: AdapterGenerateRequest): Promise<AdapterGenerateResult>;
}
