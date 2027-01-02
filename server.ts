import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config } from './server/config';
import { initDb } from './server/db';
import { logger } from './server/logger';
import { recoverBoilerplateDocumentMetadata } from './server/rag/retriever';
import { authRouter } from './server/routes/authRoutes';
import { benchmarkRouter } from './server/routes/benchmarkRoutes';
import { chatRouter } from './server/routes/chatRoutes';
import { conversationRouter } from './server/routes/conversationRoutes';
import { documentRouter } from './server/routes/documentRoutes';
import { healthRouter } from './server/routes/healthRoutes';
import { memoryRouter } from './server/routes/memoryRoutes';
import { promptRouter } from './server/routes/promptRoutes';
import { researchRouter } from './server/routes/researchRoutes';
import { usageRouter } from './server/routes/usageRoutes';

async function bootstrap() {
  initDb();
  try {
    const recovery = recoverBoilerplateDocumentMetadata();
    if (recovery.inspected > 0) {
      logger.info('rag_metadata_recovery_startup', recovery);
    }
  } catch (err) {
    logger.warn('rag_metadata_recovery_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers (never set X-Frame-Options so AI Studio preview iframe loads cleanly)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    next();
  });

  app.use(express.json({ limit: config.maxRequestBodyBytes }));

  // Mount API routes
  app.use('/api', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/conversations', conversationRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/memory', memoryRouter);
  app.use('/api/prompts', promptRouter);
  app.use('/api/documents', documentRouter);
  app.use('/api/benchmarks', benchmarkRouter);
  app.use('/api/research', researchRouter);
  app.use('/api/usage', usageRouter);

  // Unknown API routes return clean JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global error handler for malformed JSON / oversized bodies
  app.use((err: Error & { status?: number; type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
    logger.error('http_error', { status, message: err.message });
    if (res.headersSent) {
      next(err);
      return;
    }
    res.status(status).json({
      error: status === 413 ? 'Request payload exceeds size limit.' : status === 400 ? 'Malformed JSON payload.' : 'Internal server error.',
    });
  });

  if (!config.isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(503).send('Application build missing.');
      }
    });
  }

  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info('server_started', {
      port: config.port,
      env: config.nodeEnv,
      geminiConfigured: Boolean(config.geminiApiKey),
      pythonTool: config.enablePythonTool,
    });
  });

  // Keep-alive longer than reverse proxy (nginx) idle timeout to avoid 502 race resets
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

process.on('unhandledRejection', (reason) => {
  logger.error('unhandled_rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
  });
});

process.on('uncaughtException', (err) => {
  logger.error('uncaught_exception', {
    message: err instanceof Error ? err.message : String(err),
  });
});

bootstrap().catch((err) => {
  logger.error('server_bootstrap_failed', { message: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
