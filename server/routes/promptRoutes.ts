import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { getDb, newId } from '../db';

export const promptRouter = Router();
promptRouter.use(requireAuth);

const categoryEnum = z.enum(['general', 'coding', 'research', 'writing', 'analysis']);

const createPromptSchema = z.object({
  title: z.string().trim().min(1).max(80),
  category: categoryEnum.optional().default('general'),
  content: z.string().trim().min(1).max(4000),
});

const updatePromptSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  category: categoryEnum.optional(),
  content: z.string().trim().min(1).max(4000).optional(),
});

function formatPromptRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    title: String(r.title),
    category: String(r.category || 'general'),
    content: String(r.content),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

promptRouter.get('/', (req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM prompt_templates WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100')
    .all(req.user!.id);
  res.json({ prompts: rows.map(formatPromptRow) });
});

promptRouter.post('/', (req, res) => {
  const parsed = createPromptSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid prompt template.' });
    return;
  }
  const id = newId('prm');
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO prompt_templates (id, user_id, title, category, content, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, req.user!.id, parsed.data.title, parsed.data.category, parsed.data.content, now, now);

  res.status(201).json({
    prompt: {
      id,
      title: parsed.data.title,
      category: parsed.data.category,
      content: parsed.data.content,
      createdAt: now,
      updatedAt: now,
    },
  });
});

promptRouter.patch('/:id', (req, res) => {
  const id = String(req.params.id);
  const parsed = updatePromptSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid prompt update.' });
    return;
  }
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM prompt_templates WHERE id = ? AND user_id = ?')
    .get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Prompt template not found.' });
    return;
  }
  const now = new Date().toISOString();
  const nextTitle = parsed.data.title ?? String(existing.title);
  const nextCategory = parsed.data.category ?? String(existing.category || 'general');
  const nextContent = parsed.data.content ?? String(existing.content);

  db.prepare(
    'UPDATE prompt_templates SET title = ?, category = ?, content = ?, updated_at = ? WHERE id = ? AND user_id = ?'
  ).run(nextTitle, nextCategory, nextContent, now, id, req.user!.id);

  res.json({
    prompt: {
      id,
      title: nextTitle,
      category: nextCategory,
      content: nextContent,
      createdAt: String(existing.created_at),
      updatedAt: now,
    },
  });
});

promptRouter.delete('/:id', (req, res) => {
  const id = String(req.params.id);
  const result = getDb()
    .prepare('DELETE FROM prompt_templates WHERE id = ? AND user_id = ?')
    .run(id, req.user!.id);
  if (Number(result.changes) === 0) {
    res.status(404).json({ error: 'Prompt template not found.' });
    return;
  }
  res.json({ ok: true });
});
