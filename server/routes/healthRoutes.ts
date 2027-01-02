import { Router } from 'express';
import { requireAuth } from '../auth';
import { getDb, getSchemaVersion } from '../db';
import { getProvidersHealth, listAllModels, resetProviderCooldown } from '../providers/registry';
import { getSearchProvidersStatus } from '../tools/publicResearch';
import { getPythonRuntimeStatus } from '../tools/pythonRunner';
import { listToolsMetadata } from '../tools/registry';
import type { ProviderId } from '../types';

export const healthRouter = Router();

healthRouter.get('/health', async (_req, res) => {
  let dbOk = false;
  let schemaVersion = 0;
  try {
    getDb().prepare('SELECT 1 AS ok').get();
    schemaVersion = getSchemaVersion();
    dbOk = true;
  } catch {
    dbOk = false;
  }

  const providers = await getProvidersHealth();
  const anyModelAvailable = providers.some((p) => p.available);
  const pythonRuntime = getPythonRuntimeStatus();

  res.json({
    status: dbOk && anyModelAvailable ? 'healthy' : dbOk ? 'degraded' : 'error',
    timestamp: new Date().toISOString(),
    runtime: `Node.js ${process.version}`,
    database: {
      engine: 'sqlite (node:sqlite)',
      ok: dbOk,
      schemaVersion,
    },
    pythonSandboxEnabled: pythonRuntime.available,
    pythonRuntime,
    searchProviders: getSearchProvidersStatus(),
    providers,
  });
});

healthRouter.get('/models', requireAuth, async (_req, res) => {
  const models = listAllModels();
  const providers = await getProvidersHealth();
  res.json({
    models,
    providers,
    searchProviders: getSearchProvidersStatus(),
    defaultRoutingMode: 'auto',
    note: 'Paid-tier models and unconfigured providers are never silently substituted during automatic routing.',
  });
});

healthRouter.get('/tools', requireAuth, (_req, res) => {
  res.json({ tools: listToolsMetadata() });
});

healthRouter.post('/providers/:id/reset-cooldown', requireAuth, (req, res) => {
  const id = String(req.params.id) as ProviderId;
  const valid: ProviderId[] = ['gemini', 'openai', 'anthropic', 'openrouter', 'ollama'];
  if (!valid.includes(id)) {
    res.status(400).json({ error: 'Unknown provider ID.' });
    return;
  }
  resetProviderCooldown(id);
  res.json({ ok: true, provider: id });
});
