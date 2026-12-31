import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { createMemory, deleteMemory, listUserMemories, updateMemory } from '../memory/service';

export const memoryRouter = Router();
memoryRouter.use(requireAuth);

const createSchema = z.object({
  category: z.enum(['preference', 'context', 'conversation']),
  content: z.string().min(1).max(2000),
  tags: z.array(z.string().max(40)).max(8).optional(),
  conversationId: z.string().max(80).nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

const updateSchema = z.object({
  category: z.enum(['preference', 'context', 'conversation']).optional(),
  content: z.string().min(1).max(2000).optional(),
  tags: z.array(z.string().max(40)).max(8).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

memoryRouter.get('/', (req, res) => {
  const cat =
    req.query.category === 'preference' ||
    req.query.category === 'context' ||
    req.query.category === 'conversation'
      ? req.query.category
      : undefined;
  res.json({ memories: listUserMemories(req.user!.id, cat) });
});

memoryRouter.post('/', (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid memory payload.' });
    return;
  }
  try {
    const memory = createMemory({
      userId: req.user!.id,
      ...parsed.data,
    });
    res.status(201).json({ memory });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create memory.' });
  }
});

memoryRouter.patch('/:id', (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid memory update.' });
    return;
  }
  try {
    const updated = updateMemory(req.user!.id, String(req.params.id), parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Memory not found.' });
      return;
    }
    res.json({ memory: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update memory.' });
  }
});

memoryRouter.delete('/:id', (req, res) => {
  const ok = deleteMemory(req.user!.id, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  res.json({ ok: true });
});
