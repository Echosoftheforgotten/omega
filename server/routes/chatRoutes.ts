import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { newId } from '../db';
import { cancelActiveRequest, runInferencePipeline } from '../inference/pipeline';
import { logger } from '../logger';
import { ProviderError } from '../providers/base';

export const chatRouter = Router();
chatRouter.use(requireAuth);

const attachmentSchema = z.object({
  name: z.string().min(1).max(160),
  mimeType: z.string().min(1).max(100),
  data: z.string().max(4_000_000),
  kind: z.enum(['image', 'text', 'document']),
  sizeBytes: z.number().int().min(0).max(5_000_000),
});

const chatSchema = z.object({
  requestId: z.string().min(6).max(80).optional(),
  conversationId: z.string().min(3).max(80),
  prompt: z.string().min(1).max(32_000),
  attachments: z.array(attachmentSchema).max(4).optional(),
  modelId: z.string().max(100).optional(),
  systemPrompt: z.string().max(2000).optional(),
  enabledTools: z.array(z.string().max(40)).max(10).optional(),
  enableRag: z.boolean().optional(),
  enableMemory: z.boolean().optional(),
  enableSearchGrounding: z.boolean().optional(),
  strictEvidenceMode: z.boolean().optional(),
  skipPersistUserMessage: z.boolean().optional(),
  params: z
    .object({
      temperature: z.number().min(0).max(2).optional(),
      topP: z.number().min(0).max(1).optional(),
      maxOutputTokens: z.number().int().min(64).max(32768).optional(),
      stopSequences: z.array(z.string().max(40)).max(5).optional(),
      seed: z.number().int().optional(),
      thinkingLevel: z.enum(['minimal', 'low', 'medium', 'high']).optional(),
    })
    .optional(),
});

const cancelSchema = z.object({
  requestId: z.string().min(1).max(80),
});

chatRouter.post('/', async (req, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    logger.warn('chat_validation_failed', {
      route: '/api/chat',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat request payload.' });
    return;
  }

  const requestId = parsed.data.requestId || newId('req');
  try {
    const out = await runInferencePipeline({
      ...parsed.data,
      requestId,
      userId: req.user!.id,
      stream: false,
    });
    const status = out.status === 'error' ? (out.errorStatusCode || 502) : 200;
    res.status(status).json(out);
  } catch (err) {
    if (err instanceof ProviderError) {
      res.status(err.statusCode).json({ error: err.message, code: err.errorCode, provider: err.provider });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Inference request failed.' });
  }
});

chatRouter.post('/stream', async (req, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    logger.warn('chat_validation_failed', {
      route: '/api/chat/stream',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid streaming chat request.' });
    return;
  }

  const requestId = parsed.data.requestId || newId('req');
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  const markClosed = () => {
    if (!clientClosed) {
      clientClosed = true;
      cancelActiveRequest(req.user!.id, requestId);
    }
  };

  // Listen on response socket close (NOT req 'close', which fires immediately after JSON body is read in Node 22)
  res.on('close', () => {
    if (!res.writableEnded) {
      markClosed();
    }
  });
  res.on('error', () => {
    markClosed();
  });

  const canWrite = () => !clientClosed && !res.writableEnded && !res.destroyed;

  const writeSse = (event: string, data: Record<string, unknown>) => {
    if (!canWrite()) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      markClosed();
    }
  };

  // Send SSE keepalive comments so reverse proxies do not drop long-running inference streams
  const heartbeat = setInterval(() => {
    if (!canWrite()) {
      clearInterval(heartbeat);
      return;
    }
    try {
      res.write(': keepalive\n\n');
    } catch {
      markClosed();
      clearInterval(heartbeat);
    }
  }, 15_000);

  try {
    await runInferencePipeline({
      ...parsed.data,
      requestId,
      userId: req.user!.id,
      stream: true,
      onSseEvent: writeSse,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Streaming request failed.';
    writeSse('error', { error: msg, requestId });
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded && !res.destroyed) {
      try {
        res.end();
      } catch {
        // Response already closed
      }
    }
  }
});

chatRouter.post('/cancel', (req, res) => {
  const parsed = cancelSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'requestId is required.' });
    return;
  }
  const cancelled = cancelActiveRequest(req.user!.id, parsed.data.requestId);
  res.json({ ok: true, cancelled });
});
