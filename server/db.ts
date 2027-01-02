import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config';
import { logger } from './logger';

let dbInstance: DatabaseSync | null = null;

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_guest INTEGER NOT NULL DEFAULT 0,
        preferences_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT UNIQUE NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        model_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON conversations(user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system', 'tool')),
        content TEXT NOT NULL,
        model_id TEXT,
        provider TEXT,
        thought_summary TEXT,
        citations_json TEXT NOT NULL DEFAULT '[]',
        tool_executions_json TEXT NOT NULL DEFAULT '[]',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        usage_json TEXT,
        status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('completed', 'cancelled', 'error', 'streaming')),
        error_message TEXT,
        latency_ms INTEGER,
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id);

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        conversation_id TEXT,
        category TEXT NOT NULL CHECK(category IN ('preference', 'context', 'conversation')),
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        relevance_score REAL NOT NULL DEFAULT 1.0,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memories_user_cat ON memories(user_id, category);

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        embedding_method TEXT NOT NULL DEFAULT 'lexical-tfidf',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS document_chunks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        token_estimate INTEGER NOT NULL,
        embedding_json TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(document_id, chunk_index ASC);
      CREATE INDEX IF NOT EXISTS idx_chunks_user ON document_chunks(user_id);

      CREATE TABLE IF NOT EXISTS tool_executions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        conversation_id TEXT,
        message_id TEXT,
        request_id TEXT,
        tool_name TEXT NOT NULL,
        input_json TEXT NOT NULL,
        output_json TEXT,
        status TEXT NOT NULL CHECK(status IN ('ok', 'error', 'timeout', 'denied')),
        duration_ms INTEGER NOT NULL,
        error_message TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tool_exec_user ON tool_executions(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS model_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        conversation_id TEXT,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        routing_mode TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('completed', 'cancelled', 'error')),
        first_token_ms INTEGER,
        total_latency_ms INTEGER NOT NULL,
        input_tokens INTEGER,
        output_tokens INTEGER,
        tokens_estimated INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_model_req_user ON model_requests(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_model_req_provider ON model_requests(provider, created_at DESC);

      CREATE TABLE IF NOT EXISTS usage_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        period_day TEXT NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 0,
        error_count INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        UNIQUE(user_id, provider, model_id, period_day),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_usage_user_day ON usage_records(user_id, period_day DESC);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT,
        outcome TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id, created_at DESC);
    `,
  },
  {
    version: 2,
    name: 'benchmark_runs',
    sql: `
      CREATE TABLE IF NOT EXISTS benchmark_runs (
        id TEXT PRIMARY KEY,
        suite_name TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        results_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: 'prompt_templates',
    sql: `
      CREATE TABLE IF NOT EXISTS prompt_templates (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_prompts_user ON prompt_templates(user_id, updated_at DESC);
    `,
  },
];

export function initDb(customPath?: string): DatabaseSync {
  if (dbInstance && !customPath) return dbInstance;
  const targetPath = customPath || config.databasePath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const applied = new Set<number>(appliedRows.map((r) => Number(r.version)));

  for (const mig of MIGRATIONS) {
    if (!applied.has(mig.version)) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec(mig.sql);
        db.prepare(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
        ).run(mig.version, mig.name, new Date().toISOString());
        db.exec('COMMIT;');
        logger.info('db_migration_applied', { version: mig.version, name: mig.name });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    return initDb();
  }
  return dbInstance;
}

export function getSchemaVersion(): number {
  const row = getDb().prepare('SELECT MAX(version) as v FROM schema_migrations').get();
  return Number(row?.v || 0);
}

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if transaction already closed
    }
    throw err;
  }
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function recordAuditLog(entry: {
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: 'ok' | 'denied' | 'error';
  details?: Record<string, unknown>;
}) {
  try {
    getDb()
      .prepare(
        `INSERT INTO audit_logs (id, user_id, action, resource_type, resource_id, outcome, details_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        newId('aud'),
        entry.userId ?? null,
        entry.action,
        entry.resourceType,
        entry.resourceId ?? null,
        entry.outcome,
        JSON.stringify(entry.details ?? {}),
        new Date().toISOString()
      );
  } catch (err) {
    logger.warn('audit_log_failed', { message: err instanceof Error ? err.message : String(err) });
  }
}

export function recordUsageDelta(params: {
  userId: string;
  provider: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  error: boolean;
  estimatedCostUsd: number;
}) {
  const day = new Date().toISOString().slice(0, 10);
  const db = getDb();
  db.prepare(
    `INSERT INTO usage_records (id, user_id, provider, model_id, period_day, request_count, error_count, input_tokens, output_tokens, estimated_cost_usd)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
     ON CONFLICT(user_id, provider, model_id, period_day) DO UPDATE SET
       request_count = request_count + 1,
       error_count = error_count + excluded.error_count,
       input_tokens = input_tokens + excluded.input_tokens,
       output_tokens = output_tokens + excluded.output_tokens,
       estimated_cost_usd = estimated_cost_usd + excluded.estimated_cost_usd`
  ).run(
    newId('usg'),
    params.userId,
    params.provider,
    params.modelId,
    day,
    params.error ? 1 : 0,
    Math.max(0, Math.round(params.inputTokens)),
    Math.max(0, Math.round(params.outputTokens)),
    Math.max(0, params.estimatedCostUsd)
  );
}
