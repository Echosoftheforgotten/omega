import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { getDb, newId, withTransaction } from '../db';

export const conversationRouter = Router();
conversationRouter.use(requireAuth);

const createConvSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  modelId: z.string().max(100).optional(),
});

const renameConvSchema = z.object({
  title: z.string().min(1).max(160),
});

const editMsgSchema = z.object({
  content: z.string().min(1).max(20_000),
});

conversationRouter.get('/', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const db = getDb();

  let rows: Array<Record<string, unknown>>;
  if (q) {
    const escaped = q.replace(/[\\%_]/g, (m) => `\\${m}`);
    const pattern = `%${escaped}%`;
    rows = db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
         FROM conversations c
         WHERE c.user_id = ? AND (
           c.title LIKE ? ESCAPE '\\' OR EXISTS (
             SELECT 1 FROM messages m2 WHERE m2.conversation_id = c.id AND m2.user_id = ? AND m2.content LIKE ? ESCAPE '\\'
           )
         )
         ORDER BY c.updated_at DESC
         LIMIT 100`
      )
      .all(req.user!.id, pattern, req.user!.id, pattern);
  } else {
    rows = db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
         FROM conversations c
         WHERE c.user_id = ?
         ORDER BY c.updated_at DESC
         LIMIT 100`
      )
      .all(req.user!.id);
  }

  res.json({
    conversations: rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      modelId: r.model_id ? String(r.model_id) : null,
      messageCount: Number(r.message_count || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    })),
  });
});

conversationRouter.post('/', (req, res) => {
  const parsed = createConvSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation input.' });
    return;
  }
  const id = newId('cnv');
  const now = new Date().toISOString();
  const title = parsed.data.title?.trim() || 'New conversation';

  getDb()
    .prepare(
      `INSERT INTO conversations (id, user_id, title, model_id, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, '{}', ?, ?)`
    )
    .run(id, req.user!.id, title, parsed.data.modelId ?? null, now, now);

  res.status(201).json({
    conversation: {
      id,
      title,
      modelId: parsed.data.modelId ?? null,
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    },
  });
});

function formatMessageRow(r: Record<string, unknown>) {
  const safeParse = <T,>(raw: unknown, fallback: T): T => {
    try {
      return typeof raw === 'string' && raw.length > 0 ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    id: String(r.id),
    conversationId: String(r.conversation_id),
    role: String(r.role),
    content: String(r.content),
    modelId: r.model_id ? String(r.model_id) : null,
    provider: r.provider ? String(r.provider) : null,
    thoughtSummary: r.thought_summary ? String(r.thought_summary) : null,
    citations: safeParse(r.citations_json, []),
    toolExecutions: safeParse(r.tool_executions_json, []),
    attachments: safeParse(r.attachments_json, []),
    usage: safeParse(r.usage_json, null),
    status: String(r.status),
    errorMessage: r.error_message ? String(r.error_message) : null,
    latencyMs: typeof r.latency_ms === 'number' ? r.latency_ms : null,
    createdAt: String(r.created_at),
  };
}

conversationRouter.get('/:id', (req, res) => {
  const convId = String(req.params.id);
  const db = getDb();
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
    .get(convId, req.user!.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const msgs = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(convId, req.user!.id);

  res.json({
    conversation: {
      id: String(conv.id),
      title: String(conv.title),
      modelId: conv.model_id ? String(conv.model_id) : null,
      messageCount: msgs.length,
      createdAt: String(conv.created_at),
      updatedAt: String(conv.updated_at),
    },
    messages: msgs.map(formatMessageRow),
  });
});

conversationRouter.patch('/:id', (req, res) => {
  const convId = String(req.params.id);
  const parsed = renameConvSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Title must be between 1 and 160 characters.' });
    return;
  }
  const now = new Date().toISOString();
  const result = getDb()
    .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(parsed.data.title.trim(), now, convId, req.user!.id);
  if (Number(result.changes) === 0) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ ok: true, id: convId, title: parsed.data.title.trim(), updatedAt: now });
});

conversationRouter.delete('/:id', (req, res) => {
  const convId = String(req.params.id);
  const result = getDb()
    .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
    .run(convId, req.user!.id);
  if (Number(result.changes) === 0) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ ok: true });
});

conversationRouter.patch('/:id/messages/:msgId', (req, res) => {
  const convId = String(req.params.id);
  const msgId = String(req.params.msgId);
  const parsed = editMsgSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid message content.' });
    return;
  }

  const truncateAfter = req.query.truncateAfter === 'true';
  const updated = withTransaction((db) => {
    const existing = db
      .prepare('SELECT id, rowid, created_at FROM messages WHERE id = ? AND conversation_id = ? AND user_id = ?')
      .get(msgId, convId, req.user!.id);
    if (!existing) return false;

    db.prepare('UPDATE messages SET content = ? WHERE id = ? AND user_id = ?').run(
      parsed.data.content.trim(),
      msgId,
      req.user!.id
    );
    if (truncateAfter) {
      db.prepare(
        `DELETE FROM messages
         WHERE conversation_id = ? AND user_id = ?
           AND (created_at > ? OR (created_at = ? AND rowid > ?))`
      ).run(
        convId,
        req.user!.id,
        String(existing.created_at),
        String(existing.created_at),
        Number(existing.rowid)
      );
    }
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?').run(
      new Date().toISOString(),
      convId,
      req.user!.id
    );
    return true;
  });

  if (!updated) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  res.json({ ok: true });
});

conversationRouter.delete('/:id/messages/:msgId', (req, res) => {
  const convId = String(req.params.id);
  const msgId = String(req.params.msgId);
  const result = getDb()
    .prepare('DELETE FROM messages WHERE id = ? AND conversation_id = ? AND user_id = ?')
    .run(msgId, convId, req.user!.id);
  if (Number(result.changes) === 0) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  res.json({ ok: true });
});

conversationRouter.get('/:id/export', (req, res) => {
  const convId = String(req.params.id);
  const format = req.query.format === 'markdown' ? 'markdown' : 'json';
  const db = getDb();
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
    .get(convId, req.user!.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const safeFileId = convId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'export';
  const msgs = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(convId, req.user!.id)
    .map(formatMessageRow);

  if (format === 'markdown') {
    const lines = [`# ${String(conv.title)}`, '', `Exported: ${new Date().toISOString()}`, ''];
    for (const m of msgs) {
      lines.push(`## ${m.role === 'user' ? 'User' : `Assistant (${m.modelId || 'model'})`}`, '', m.content, '');
    }
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="conversation-${safeFileId}.md"`);
    res.send(lines.join('\n'));
    return;
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="conversation-${safeFileId}.json"`);
  res.json({
    conversation: {
      id: String(conv.id),
      title: String(conv.title),
      modelId: conv.model_id ? String(conv.model_id) : null,
      createdAt: String(conv.created_at),
      updatedAt: String(conv.updated_at),
    },
    messages: msgs,
  });
});
