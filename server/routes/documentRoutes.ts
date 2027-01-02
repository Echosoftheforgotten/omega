import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { runCardiologyRetrievalBenchmark } from '../rag/benchmark';
import {
  countUserDocuments,
  deleteUserDocument,
  getChunkWithContext,
  getDocumentWithChunks,
  ingestDocumentWithDuplicateCheck,
  listUserDocuments,
  recoverBoilerplateDocumentMetadata,
  searchUserDocumentsDetailed,
  verifyIndexCoverage,
} from '../rag/retriever';

export const documentRouter = Router();
documentRouter.use(requireAuth);

const ingestSchema = z.object({
  title: z.string().max(180).optional().default(''),
  mimeType: z.string().min(1).max(80).default('text/plain'),
  content: z.string().min(1).max(400_000),
  sourceUrl: z.string().url().max(2000).optional(),
  sourceVersion: z.string().max(60).optional(),
  allowDuplicate: z.boolean().optional().default(false),
});

const searchSchema = z.object({
  query: z.string().min(1).max(500),
  topK: z.number().int().min(1).max(30).default(8),
  offset: z.number().int().min(0).max(5000).default(0),
  documentId: z.string().max(100).optional(),
  expandTerms: z.boolean().optional().default(true),
  includeCoverage: z.boolean().optional().default(true),
});

const diagnoseSchema = z.object({
  query: z.string().min(1).max(500),
  topK: z.number().int().min(1).max(30).default(8),
});

documentRouter.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const limit = Number(req.query.limit || 500);
  const offset = Number(req.query.offset || 0);
  const total = countUserDocuments(req.user!.id);
  const documents = listUserDocuments(req.user!.id, {
    limit: Number.isFinite(limit) ? limit : 500,
    offset: Number.isFinite(offset) ? offset : 0,
  });
  res.json({ documents, total });
});

documentRouter.post('/', async (req, res) => {
  const parsed = ingestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid document payload.' });
    return;
  }
  try {
    const result = await ingestDocumentWithDuplicateCheck({
      userId: req.user!.id,
      title: parsed.data.title,
      mimeType: parsed.data.mimeType,
      rawContent: parsed.data.content,
      sourceUrl: parsed.data.sourceUrl,
      sourceVersion: parsed.data.sourceVersion,
      allowDuplicate: parsed.data.allowDuplicate,
    });
    res.status(result.duplicate ? 200 : 201).json({
      document: result.document,
      duplicate: result.duplicate,
    });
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
    const detailed = await searchUserDocumentsDetailed(req.user!.id, parsed.data.query, {
      topK: parsed.data.topK,
      offset: parsed.data.offset,
      documentId: parsed.data.documentId,
      expandTerms: parsed.data.expandTerms,
    });
    const coverage = parsed.data.includeCoverage
      ? await verifyIndexCoverage(req.user!.id, parsed.data.query, parsed.data.topK)
      : undefined;
    res.json({
      ...detailed,
      coverage,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Search failed.' });
  }
});

documentRouter.post('/diagnose', async (req, res) => {
  const parsed = diagnoseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Search query is required.' });
    return;
  }
  try {
    const report = await verifyIndexCoverage(req.user!.id, parsed.data.query, parsed.data.topK);
    res.json({ report });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Coverage diagnostic failed.' });
  }
});

documentRouter.post('/recover-metadata', (req, res) => {
  try {
    const summary = recoverBoilerplateDocumentMetadata(req.user!.id);
    res.json({ summary });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Metadata recovery failed.' });
  }
});

documentRouter.post('/benchmark', async (req, res) => {
  try {
    const report = await runCardiologyRetrievalBenchmark({ userId: req.user!.id });
    res.json({ report });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Retrieval benchmark failed.' });
  }
});

documentRouter.get('/:id/chunks/:chunkIndex', (req, res) => {
  const chunkIndex = Number(req.params.chunkIndex);
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    res.status(400).json({ error: 'Invalid chunkIndex.' });
    return;
  }
  const radiusRaw = Number(req.query.contextRadius ?? 1);
  const found = getChunkWithContext(req.user!.id, {
    documentId: String(req.params.id),
    chunkIndex,
    contextRadius: Number.isFinite(radiusRaw) ? radiusRaw : 1,
  });
  if (!found) {
    res.status(404).json({ error: 'Chunk not found.' });
    return;
  }
  res.json(found);
});

documentRouter.get('/:id', (req, res) => {
  const offset = Number(req.query.offset ?? 0);
  const limit = Number(req.query.limit ?? 200);
  const doc = getDocumentWithChunks(req.user!.id, String(req.params.id), {
    offset: Number.isFinite(offset) ? offset : 0,
    limit: Number.isFinite(limit) ? limit : 200,
  });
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
