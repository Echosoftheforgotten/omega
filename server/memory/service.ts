import { getDb, newId } from '../db';
import type { MemoryCategory, MemoryRecord } from '../types';

const SENSITIVE_MEMORY_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bAIza[0-9A-Za-z\-_]{20,}\b/, reason: 'Appears to contain a Google API key.' },
  { pattern: /\bsk-[0-9A-Za-z\-_]{16,}\b/, reason: 'Appears to contain an API secret key.' },
  { pattern: /\bghp_[0-9A-Za-z]{20,}\b/, reason: 'Appears to contain a GitHub token.' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, reason: 'Appears to contain an AWS access key.' },
  { pattern: /\bBearer\s+[0-9A-Za-z\-_.]{16,}\b/i, reason: 'Appears to contain a bearer token.' },
  { pattern: /\b(password|passwd|api[_-]?key|secret[_-]?key|private[_-]?key)\s*[:=]\s*\S+/i, reason: 'Appears to contain a password or credential assignment.' },
  { pattern: /-----BEGIN [A-Z ]+ PRIVATE KEY-----/, reason: 'Appears to contain a private cryptographic key.' },
];

export function detectSensitiveMemoryContent(text: string): string | null {
  for (const check of SENSITIVE_MEMORY_PATTERNS) {
    if (check.pattern.test(text)) {
      return check.reason;
    }
  }
  return null;
}

function rowToMemory(row: Record<string, unknown>): MemoryRecord {
  let tags: string[] = [];
  try {
    tags = JSON.parse(String(row.tags_json || '[]'));
  } catch {
    tags = [];
  }
  return {
    id: String(row.id),
    userId: String(row.user_id),
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    category: String(row.category) as MemoryCategory,
    content: String(row.content),
    tags: Array.isArray(tags) ? tags : [],
    relevanceScore: Number(row.relevance_score ?? 1),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listUserMemories(userId: string, category?: MemoryCategory): MemoryRecord[] {
  const nowIso = new Date().toISOString();
  const db = getDb();
  const rows = category
    ? db
        .prepare(
          `SELECT * FROM memories
           WHERE user_id = ? AND category = ? AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY updated_at DESC`
        )
        .all(userId, category, nowIso)
    : db
        .prepare(
          `SELECT * FROM memories
           WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY category ASC, updated_at DESC`
        )
        .all(userId, nowIso);
  return rows.map(rowToMemory);
}

export function createMemory(params: {
  userId: string;
  conversationId?: string | null;
  category: MemoryCategory;
  content: string;
  tags?: string[];
  expiresAt?: string | null;
}): MemoryRecord {
  const trimmed = params.content.trim();
  if (!trimmed) throw new Error('Memory content cannot be empty.');
  if (trimmed.length > 2000) throw new Error('Memory content exceeds 2000 character limit.');

  const sensitiveReason = detectSensitiveMemoryContent(trimmed);
  if (sensitiveReason) {
    throw new Error(`Refused to store sensitive credential in long-term memory: ${sensitiveReason}`);
  }

  const now = new Date().toISOString();
  const id = newId('mem');
  const tags = (params.tags ?? [])
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 8);

  getDb()
    .prepare(
      `INSERT INTO memories (id, user_id, conversation_id, category, content, tags_json, relevance_score, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1.0, ?, ?, ?)`
    )
    .run(
      id,
      params.userId,
      params.conversationId ?? null,
      params.category,
      trimmed,
      JSON.stringify(tags),
      params.expiresAt ?? null,
      now,
      now
    );

  const row = getDb().prepare('SELECT * FROM memories WHERE id = ? AND user_id = ?').get(id, params.userId);
  return rowToMemory(row!);
}

export function updateMemory(
  userId: string,
  memoryId: string,
  patch: { content?: string; category?: MemoryCategory; tags?: string[]; expiresAt?: string | null }
): MemoryRecord | null {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM memories WHERE id = ? AND user_id = ?').get(memoryId, userId);
  if (!existing) return null;

  const content = patch.content !== undefined ? patch.content.trim() : String(existing.content);
  if (!content) throw new Error('Memory content cannot be empty.');
  if (content.length > 2000) throw new Error('Memory content exceeds 2000 character limit.');

  const sensitiveReason = detectSensitiveMemoryContent(content);
  if (sensitiveReason) {
    throw new Error(`Refused to store sensitive credential in long-term memory: ${sensitiveReason}`);
  }

  const category = patch.category ?? (String(existing.category) as MemoryCategory);
  const tags =
    patch.tags !== undefined
      ? patch.tags.map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 8)
      : JSON.parse(String(existing.tags_json || '[]'));
  const expiresAt = patch.expiresAt !== undefined ? patch.expiresAt : existing.expires_at ? String(existing.expires_at) : null;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE memories SET content = ?, category = ?, tags_json = ?, expires_at = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(content, category, JSON.stringify(tags), expiresAt, now, memoryId, userId);

  const updated = db.prepare('SELECT * FROM memories WHERE id = ? AND user_id = ?').get(memoryId, userId);
  return updated ? rowToMemory(updated) : null;
}

export function deleteMemory(userId: string, memoryId: string): boolean {
  const res = getDb().prepare('DELETE FROM memories WHERE id = ? AND user_id = ?').run(memoryId, userId);
  return Number(res.changes) > 0;
}

function tokenizeForScore(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2)
  );
}

export function retrieveRelevantMemories(
  userId: string,
  query: string,
  conversationId?: string,
  limit = 8
): MemoryRecord[] {
  const all = listUserMemories(userId);
  const qTokens = tokenizeForScore(query);

  const scored = all
    .filter((m) => m.category !== 'conversation' || m.conversationId === conversationId)
    .map((m) => {
      let score = m.category === 'preference' ? 0.65 : m.category === 'context' ? 0.45 : 0.55;
      const mTokens = tokenizeForScore(`${m.content} ${m.tags.join(' ')}`);
      let overlap = 0;
      for (const t of qTokens) {
        if (mTokens.has(t)) overlap++;
      }
      if (qTokens.size > 0) {
        score += (overlap / Math.max(1, Math.min(qTokens.size, 6))) * 0.6;
      }
      return { ...m, relevanceScore: Number(score.toFixed(3)) };
    })
    .sort((a, b) => b.relevanceScore - a.relevanceScore);

  return scored.slice(0, limit);
}
