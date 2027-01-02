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

const updateConvSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    pinned: z.boolean().optional(),
  })
  .refine((v) => v.title !== undefined || v.pinned !== undefined, {
    message: 'Provide a title or pinned state to update.',
  });

const editMsgSchema = z.object({
  content: z.string().min(1).max(20_000),
});

function parseMetadata(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function makeMatchSnippet(content: string | null | undefined, query: string): string | null {
  if (!content || !query) return null;
  const flat = content.replace(/\s+/g, ' ').trim();
  const idx = flat.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return null;
  const start = Math.max(0, idx - 32);
  const end = Math.min(flat.length, idx + query.length + 52);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

conversationRouter.get('/', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const db = getDb();

  let rows: Array<Record<string, unknown>>;
  if (q) {
    const escaped = q.replace(/[\\%_]/g, (m) => `\\${m}`);
    const pattern = `%${escaped}%`;
    rows = db
      .prepare(
        `SELECT c.*,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
           (SELECT m3.content FROM messages m3
             WHERE m3.conversation_id = c.id AND m3.user_id = ? AND m3.content LIKE ? ESCAPE '\\'
             ORDER BY m3.created_at DESC LIMIT 1) AS match_content
         FROM conversations c
         WHERE c.user_id = ? AND (
           c.title LIKE ? ESCAPE '\\' OR EXISTS (
             SELECT 1 FROM messages m2 WHERE m2.conversation_id = c.id AND m2.user_id = ? AND m2.content LIKE ? ESCAPE '\\'
           )
         )
         ORDER BY c.updated_at DESC
         LIMIT 100`
      )
      .all(req.user!.id, pattern, req.user!.id, pattern, req.user!.id, pattern);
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

  const mapped = rows.map((r) => {
    const meta = parseMetadata(r.metadata_json);
    const matchSnippet = q ? makeMatchSnippet(r.match_content ? String(r.match_content) : null, q) : null;
    return {
      id: String(r.id),
      title: String(r.title),
      modelId: r.model_id ? String(r.model_id) : null,
      messageCount: Number(r.message_count || 0),
      pinned: Boolean(meta.pinned),
      ...(matchSnippet ? { matchSnippet } : {}),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  });

  // Sort pinned conversations first while preserving updatedAt DESC ordering
  mapped.sort((a, b) => Number(b.pinned) - Number(a.pinned));

  res.json({ conversations: mapped });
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

  const convMeta = parseMetadata(conv.metadata_json);
  res.json({
    conversation: {
      id: String(conv.id),
      title: String(conv.title),
      modelId: conv.model_id ? String(conv.model_id) : null,
      messageCount: msgs.length,
      pinned: Boolean(convMeta.pinned),
      createdAt: String(conv.created_at),
      updatedAt: String(conv.updated_at),
    },
    messages: msgs.map(formatMessageRow),
  });
});

conversationRouter.patch('/:id', (req, res) => {
  const convId = String(req.params.id);
  const parsed = updateConvSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid conversation update.' });
    return;
  }
  const db = getDb();
  const existing = db
    .prepare('SELECT id, title, metadata_json, updated_at FROM conversations WHERE id = ? AND user_id = ?')
    .get(convId, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const meta = parseMetadata(existing.metadata_json);
  const nextTitle = parsed.data.title !== undefined ? parsed.data.title.trim() : String(existing.title);
  const nextPinned = parsed.data.pinned !== undefined ? parsed.data.pinned : Boolean(meta.pinned);
  meta.pinned = nextPinned;
  const nextUpdatedAt = parsed.data.title !== undefined ? new Date().toISOString() : String(existing.updated_at);

  db.prepare('UPDATE conversations SET title = ?, metadata_json = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    nextTitle,
    JSON.stringify(meta),
    nextUpdatedAt,
    convId,
    req.user!.id
  );
  res.json({ ok: true, id: convId, title: nextTitle, pinned: nextPinned, updatedAt: nextUpdatedAt });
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

const forkConvSchema = z.object({
  upToMessageId: z.string().min(1).max(120).optional(),
  title: z.string().min(1).max(160).optional(),
});

conversationRouter.post('/:id/fork', (req, res) => {
  const sourceConvId = String(req.params.id);
  const parsed = forkConvSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid fork request.' });
    return;
  }

  const created = withTransaction((db) => {
    const conv = db
      .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
      .get(sourceConvId, req.user!.id);
    if (!conv) return null;

    let msgs: Array<Record<string, unknown>>;
    if (parsed.data.upToMessageId) {
      const target = db
        .prepare('SELECT id, rowid, created_at FROM messages WHERE id = ? AND conversation_id = ? AND user_id = ?')
        .get(parsed.data.upToMessageId, sourceConvId, req.user!.id);
      if (!target) return null;
      msgs = db
        .prepare(
          `SELECT * FROM messages
           WHERE conversation_id = ? AND user_id = ?
             AND (created_at < ? OR (created_at = ? AND rowid <= ?))
           ORDER BY created_at ASC, rowid ASC`
        )
        .all(sourceConvId, req.user!.id, String(target.created_at), String(target.created_at), Number(target.rowid));
    } else {
      msgs = db
        .prepare('SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC, rowid ASC')
        .all(sourceConvId, req.user!.id);
    }

    const newConvId = newId('cnv');
    const now = new Date().toISOString();
    const baseTitle = parsed.data.title?.trim() || `${String(conv.title).replace(/\s*\(branch\)$/i, '')} (branch)`;
    const title = baseTitle.slice(0, 160);

    db.prepare(
      `INSERT INTO conversations (id, user_id, title, model_id, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newConvId,
      req.user!.id,
      title,
      conv.model_id ? String(conv.model_id) : null,
      JSON.stringify({ forkedFrom: sourceConvId }),
      now,
      now
    );

    const insertMsg = db.prepare(
      `INSERT INTO messages (
         id, conversation_id, user_id, role, content, model_id, provider,
         thought_summary, citations_json, tool_executions_json, attachments_json,
         usage_json, status, error_message, latency_ms, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const m of msgs) {
      insertMsg.run(
        newId('msg'),
        newConvId,
        req.user!.id,
        String(m.role),
        String(m.content),
        m.model_id ? String(m.model_id) : null,
        m.provider ? String(m.provider) : null,
        m.thought_summary ? String(m.thought_summary) : null,
        m.citations_json ? String(m.citations_json) : '[]',
        m.tool_executions_json ? String(m.tool_executions_json) : '[]',
        m.attachments_json ? String(m.attachments_json) : '[]',
        m.usage_json ? String(m.usage_json) : null,
        String(m.status),
        m.error_message ? String(m.error_message) : null,
        typeof m.latency_ms === 'number' ? m.latency_ms : null,
        String(m.created_at)
      );
    }

    return {
      id: newConvId,
      title,
      modelId: conv.model_id ? String(conv.model_id) : null,
      messageCount: msgs.length,
      createdAt: now,
      updatedAt: now,
    };
  });

  if (!created) {
    res.status(404).json({ error: 'Conversation or message not found.' });
    return;
  }
  res.status(201).json({ conversation: created });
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
