import path from 'node:path';

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  databasePath: string;
  geminiApiKey: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  anthropicApiKey: string;
  openrouterApiKey: string;
  ollamaBaseUrl: string;
  userRateLimitRpm: number;
  maxRequestBodyBytes: number;
  maxConcurrentPerUser: number;
  enablePythonTool: boolean;
  requestTimeoutMs: number;
  appUrl: string;
}

export function loadConfig(): ServerConfig {
  const port = Number(process.env.PORT || 3000);
  const nodeEnv = process.env.NODE_ENV || 'development';
  const dbPath = process.env.DATABASE_PATH?.trim() || path.resolve(process.cwd(), 'data', 'project-omega.db');

  return {
    port: Number.isFinite(port) && port > 0 ? port : 3000,
    nodeEnv,
    isProduction: nodeEnv === 'production',
    databasePath: dbPath,
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
    openaiBaseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, ''),
    anthropicApiKey: (process.env.ANTHROPIC_API_KEY || '').trim(),
    openrouterApiKey: (process.env.OPENROUTER_API_KEY || '').trim(),
    ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || '').trim().replace(/\/+$/, ''),
    userRateLimitRpm: Math.max(5, Math.min(300, Number(process.env.USER_RATE_LIMIT_RPM || 30))),
    maxRequestBodyBytes: 8 * 1024 * 1024,
    maxConcurrentPerUser: 3,
    enablePythonTool: (process.env.ENABLE_PYTHON_TOOL || 'true').toLowerCase() !== 'false',
    requestTimeoutMs: Math.max(
      30_000,
      Math.min(600_000, Number(process.env.REQUEST_TIMEOUT_MS || 240_000) || 240_000)
    ),
    appUrl: (process.env.APP_URL || '').trim(),
  };
}

export const config = loadConfig();
