import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import {
  deleteUserDocument,
  getDocumentWithChunks,
  ingestDocument,
  listUserDocuments,
  searchUserDocuments,
} from '../rag/retriever';

export const documentRouter = Router();
documentRouter.use(requireAuth);

const ingestSchema = z.object({
  title: z.string().max(180).optional().default(''),
  mimeType: z.string().min(1).max(80).default('text/plain'),
  content: z.string().min(1).max(400_000),
});

const searchSchema = z.object({
  query: z.string().min(1).max(500),
  topK: z.number().int().min(1).max(10).default(5),
});

documentRouter.get('/', (req, res) => {
  res.json({ documents: listUserDocuments(req.user!.id) });
});

documentRouter.post('/', async (req, res) => {
  const parsed = ingestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid document payload.' });
    return;
  }
  try {
    const doc = await ingestDocument({
      userId: req.user!.id,
      title: parsed.data.title,
      mimeType: parsed.data.mimeType,
      rawContent: parsed.data.content,
    });
    res.status(201).json({ document: doc });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Document ingestion failed.' });
  }
});

documentRouter.post('/search', async (req, res) => {
  const parsed = searchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Search query is required.' });
    return;
  }
  try {
    const results = await searchUserDocuments(req.user!.id, parsed.data.query, parsed.data.topK);
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Search failed.' });
  }
});

documentRouter.get('/:id', (req, res) => {
  const doc = getDocumentWithChunks(req.user!.id, String(req.params.id));
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  res.json(doc);
});

documentRouter.delete('/:id', (req, res) => {
  const ok = deleteUserDocument(req.user!.id, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  res.json({ ok: true });
});
