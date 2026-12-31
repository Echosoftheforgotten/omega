import { Router } from 'express';
import { requireAuth } from '../auth';
import { config } from '../config';
import { getDb } from '../db';

export const usageRouter = Router();
usageRouter.use(requireAuth);

usageRouter.get('/', (req, res) => {
  const db = getDb();
  const userId = req.user!.id;

  const aggregates = db
    .prepare(
      `SELECT provider, model_id, SUM(request_count) AS requests, SUM(error_count) AS errors,
              SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
              SUM(estimated_cost_usd) AS estimated_cost_usd
       FROM usage_records
       WHERE user_id = ?
       GROUP BY provider, model_id
       ORDER BY requests DESC`
    )
    .all(userId);

  const recentRequests = db
    .prepare(
      `SELECT id, provider, model_id, routing_mode, status, first_token_ms, total_latency_ms,
              input_tokens, output_tokens, tokens_estimated, error_message, created_at
       FROM model_requests
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 25`
    )
    .all(userId);

  const recentTools = db
    .prepare(
      `SELECT id, tool_name, status, duration_ms, error_message, created_at
       FROM tool_executions
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 25`
    )
    .all(userId);

  const totals = aggregates.reduce<{
    requests: number;
    errors: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>(
    (acc, r) => ({
      requests: acc.requests + Number(r.requests || 0),
      errors: acc.errors + Number(r.errors || 0),
      inputTokens: acc.inputTokens + Number(r.input_tokens || 0),
      outputTokens: acc.outputTokens + Number(r.output_tokens || 0),
      estimatedCostUsd: acc.estimatedCostUsd + Number(r.estimated_cost_usd || 0),
    }),
    { requests: 0, errors: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 }
  );

  res.json({
    limits: {
      requestsPerMinute: config.userRateLimitRpm,
      maxConcurrent: config.maxConcurrentPerUser,
    },
    totals,
    byModel: aggregates.map((r) => ({
      provider: String(r.provider),
      modelId: String(r.model_id),
      requests: Number(r.requests || 0),
      errors: Number(r.errors || 0),
      inputTokens: Number(r.input_tokens || 0),
      outputTokens: Number(r.output_tokens || 0),
      estimatedCostUsd: Number(r.estimated_cost_usd || 0),
    })),
    recentRequests: recentRequests.map((r) => ({
      id: String(r.id),
      provider: String(r.provider),
      modelId: String(r.model_id),
      routingMode: String(r.routing_mode),
      status: String(r.status),
      firstTokenMs: r.first_token_ms !== null ? Number(r.first_token_ms) : null,
      totalLatencyMs: Number(r.total_latency_ms || 0),
      inputTokens: r.input_tokens !== null ? Number(r.input_tokens) : null,
      outputTokens: r.output_tokens !== null ? Number(r.output_tokens) : null,
      tokensEstimated: Number(r.tokens_estimated) === 1,
      errorMessage: r.error_message ? String(r.error_message) : null,
      createdAt: String(r.created_at),
    })),
    recentTools: recentTools.map((r) => ({
      id: String(r.id),
      toolName: String(r.tool_name),
      status: String(r.status),
      durationMs: Number(r.duration_ms || 0),
      errorMessage: r.error_message ? String(r.error_message) : null,
      createdAt: String(r.created_at),
    })),
  });
});
