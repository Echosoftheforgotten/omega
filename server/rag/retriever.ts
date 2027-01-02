import crypto from 'node:crypto';
import { config } from '../config';
import { getDb, newId, withTransaction } from '../db';
import { logger } from '../logger';
import { generateGeminiEmbeddings } from '../providers/gemini';
import type {
  DocumentRecord,
  RetrievalCoverageReport,
  RetrievedChunk,
  ScoreBreakdown,
} from '../types';
import { chunkText, cosineSimilarity, extractTextFromDocument, lexicalScore } from './chunker';
import {
  extractDocumentMetadata,
  extractSectionFromChunkText,
  extractSourceUrl,
  extractTitleFromContent,
  isBoilerplateTitle,
  normalizeSourceUrl,
} from './metadata';
import { expandClinicalQuery, normalizeQueryText, stemTerm, tokenizeForSearch } from './queryExpansion';

interface ParsedDocMetadata {
  sourceUrl?: string | null;
  sourceVersion?: string | null;
  updatedAt?: string;
  metadataStatus?: 'original' | 'recovered' | 'unavailable';
  metadataRecovered?: boolean;
  originalTitleBeforeRecovery?: string;
}

interface ParsedChunkMetadata {
  sectionTitle?: string | null;
  subsectionTitle?: string | null;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToDoc(row: Record<string, unknown>): DocumentRecord {
  const meta = safeJsonParse<ParsedDocMetadata>(row.metadata_json, {});
  const createdAt = String(row.created_at);
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    mimeType: String(row.mime_type),
    fileSize: Number(row.file_size),
    chunkCount: Number(row.chunk_count),
    embeddingMethod: String(row.embedding_method) === 'gemini-embedding-2' ? 'gemini-embedding-2' : 'lexical-tfidf',
    createdAt,
    updatedAt: meta.updatedAt || createdAt,
    sourceUrl: meta.sourceUrl ?? null,
    sourceVersion: meta.sourceVersion ?? null,
    contentHash: typeof row.content_hash === 'string' ? row.content_hash : undefined,
    metadataRecovered: Boolean(meta.metadataRecovered),
    metadataStatus: meta.metadataStatus || (isBoilerplateTitle(String(row.title)) ? 'unavailable' : 'original'),
  };
}

export function listUserDocuments(
  userId: string,
  opts?: { limit?: number; offset?: number }
): DocumentRecord[] {
  const limit = Math.max(1, Math.min(500, opts?.limit ?? 500));
  const offset = Math.max(0, opts?.offset ?? 0);
  const rows = getDb()
    .prepare('SELECT * FROM documents WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .all(userId, limit, offset);
  return rows.map(rowToDoc);
}

export function countUserDocuments(userId: string): number {
  const row = getDb().prepare('SELECT COUNT(*) as n FROM documents WHERE user_id = ?').get(userId);
  return Number(row?.n ?? 0);
}

export function getDocumentWithChunks(
  userId: string,
  docId: string,
  opts?: { offset?: number; limit?: number }
) {
  const db = getDb();
  const docRow = db.prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?').get(docId, userId);
  if (!docRow) return null;

  const limit = Math.max(1, Math.min(200, opts?.limit ?? 200));
  const offset = Math.max(0, opts?.offset ?? 0);
  const totalChunksRow = db
    .prepare('SELECT COUNT(*) as n FROM document_chunks WHERE document_id = ? AND user_id = ?')
    .get(docId, userId);
  const totalChunks = Number(totalChunksRow?.n ?? 0);

  const chunks = db
    .prepare(
      'SELECT id, chunk_index, content, token_estimate, metadata_json, created_at FROM document_chunks WHERE document_id = ? AND user_id = ? ORDER BY chunk_index ASC LIMIT ? OFFSET ?'
    )
    .all(docId, userId, limit, offset);

  return {
    document: rowToDoc(docRow),
    totalChunks,
    offset,
    limit,
    hasMore: offset + chunks.length < totalChunks,
    chunks: chunks.map((c) => {
      const cMeta = safeJsonParse<ParsedChunkMetadata>(c.metadata_json, {});
      return {
        id: String(c.id),
        chunkIndex: Number(c.chunk_index),
        content: String(c.content),
        tokenEstimate: Number(c.token_estimate),
        sectionTitle: cMeta.sectionTitle ?? null,
        subsectionTitle: cMeta.subsectionTitle ?? null,
        createdAt: String(c.created_at),
      };
    }),
  };
}

export function getChunkWithContext(
  userId: string,
  params: { chunkId?: string; documentId?: string; chunkIndex?: number; contextRadius?: number }
): { chunk: RetrievedChunk; surroundingChunks: RetrievedChunk[] } | null {
  const db = getDb();
  const radius = Math.max(0, Math.min(3, params.contextRadius ?? 1));

  let targetRow: Record<string, unknown> | undefined;
  if (params.chunkId) {
    targetRow = db
      .prepare(
        `SELECT c.id, c.document_id, c.chunk_index, c.content, c.metadata_json, d.title, d.metadata_json as doc_meta
         FROM document_chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE c.id = ? AND c.user_id = ? AND d.user_id = ?`
      )
      .get(params.chunkId, userId, userId) as Record<string, unknown> | undefined;
  } else if (params.documentId && typeof params.chunkIndex === 'number') {
    targetRow = db
      .prepare(
        `SELECT c.id, c.document_id, c.chunk_index, c.content, c.metadata_json, d.title, d.metadata_json as doc_meta
         FROM document_chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE c.document_id = ? AND c.chunk_index = ? AND c.user_id = ? AND d.user_id = ?`
      )
      .get(params.documentId, params.chunkIndex, userId, userId) as Record<string, unknown> | undefined;
  }

  if (!targetRow) return null;

  const docId = String(targetRow.document_id);
  const idx = Number(targetRow.chunk_index);
  const minIdx = Math.max(0, idx - radius);
  const maxIdx = idx + radius;

  const neighbors = db
    .prepare(
      `SELECT c.id, c.document_id, c.chunk_index, c.content, c.metadata_json, d.title, d.metadata_json as doc_meta
       FROM document_chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.document_id = ? AND c.user_id = ? AND d.user_id = ? AND c.chunk_index BETWEEN ? AND ?
       ORDER BY c.chunk_index ASC`
    )
    .all(docId, userId, userId, minIdx, maxIdx) as Array<Record<string, unknown>>;

  const mapRow = (r: Record<string, unknown>): RetrievedChunk => {
    const cMeta = safeJsonParse<ParsedChunkMetadata>(r.metadata_json, {});
    const dMeta = safeJsonParse<ParsedDocMetadata>(r.doc_meta, {});
    return {
      chunkId: String(r.id),
      documentId: String(r.document_id),
      documentTitle: String(r.title),
      sourceUrl: dMeta.sourceUrl ?? null,
      sectionTitle: cMeta.sectionTitle ?? null,
      subsectionTitle: cMeta.subsectionTitle ?? null,
      chunkIndex: Number(r.chunk_index),
      content: String(r.content),
      score: 1,
      method: 'lexical',
    };
  };

  return {
    chunk: mapRow(targetRow),
    surroundingChunks: neighbors.map(mapRow).filter((c) => c.chunkIndex !== idx),
  };
}

export function deleteUserDocument(userId: string, docId: string): boolean {
  const res = getDb().prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(docId, userId);
  return Number(res.changes) > 0;
}

export interface IngestDocumentResult {
  document: DocumentRecord;
  duplicate: boolean;
}

export async function ingestDocument(params: {
  userId: string;
  title: string;
  mimeType: string;
  rawContent: string;
  sourceUrl?: string | null;
  sourceVersion?: string | null;
  allowDuplicate?: boolean;
}): Promise<DocumentRecord> {
  const res = await ingestDocumentWithDuplicateCheck(params);
  return res.document;
}

export async function ingestDocumentWithDuplicateCheck(params: {
  userId: string;
  title: string;
  mimeType: string;
  rawContent: string;
  sourceUrl?: string | null;
  sourceVersion?: string | null;
  allowDuplicate?: boolean;
}): Promise<IngestDocumentResult> {
  const meta = extractDocumentMetadata({
    rawContent: params.rawContent,
    explicitTitle: params.title,
    sourceUrl: params.sourceUrl,
    sourceVersion: params.sourceVersion,
  });

  const cleanText = extractTextFromDocument(params.rawContent, params.mimeType, meta.title);
  if (!cleanText) {
    throw new Error('Document produced no readable text content.');
  }

  const contentHash = crypto
    .createHash('sha256')
    .update(cleanText.replace(/\s+/g, ' ').trim().toLowerCase())
    .digest('hex');

  // Detect accidental duplicate ingestion by normalized content hash or normalized source URL
  if (!params.allowDuplicate) {
    const existingByHash = getDb()
      .prepare('SELECT * FROM documents WHERE user_id = ? AND content_hash = ? LIMIT 1')
      .get(params.userId, contentHash);
    if (existingByHash) {
      return { document: rowToDoc(existingByHash), duplicate: true };
    }
    const normUrl = normalizeSourceUrl(meta.sourceUrl);
    if (normUrl) {
      const userDocs = getDb()
        .prepare('SELECT * FROM documents WHERE user_id = ?')
        .all(params.userId);
      for (const d of userDocs) {
        const dMeta = safeJsonParse<ParsedDocMetadata>(d.metadata_json, {});
        if (dMeta.sourceUrl && normalizeSourceUrl(dMeta.sourceUrl) === normUrl && Math.abs(Number(d.file_size) - Buffer.byteLength(params.rawContent, 'utf8')) < 64) {
          return { document: rowToDoc(d), duplicate: true };
        }
      }
    }
  }

  const chunks = chunkText(cleanText, 1100, 180);
  if (chunks.length === 0) {
    throw new Error('Could not segment document into readable chunks.');
  }
  const cappedChunks = chunks.slice(0, 500);

  let vectors: number[][] | null = null;
  let embeddingMethod: 'gemini-embedding-2' | 'lexical-tfidf' = 'lexical-tfidf';

  // Batch embed chunks when Gemini API key is configured (up to 100 per call to avoid payload caps)
  if (config.geminiApiKey && cappedChunks.length <= 200) {
    try {
      const batchVectors: number[][] = [];
      for (let i = 0; i < cappedChunks.length; i += 50) {
        const slice = cappedChunks.slice(i, i + 50);
        const batchTexts = slice.map((c) => c.content.slice(0, 2000));
        const embedded = await generateGeminiEmbeddings(batchTexts);
        if (embedded.length !== slice.length || !embedded.every((v) => v.length > 0)) {
          throw new Error('Embedding batch size mismatch');
        }
        batchVectors.push(...embedded);
      }
      if (batchVectors.length === cappedChunks.length) {
        vectors = batchVectors;
        embeddingMethod = 'gemini-embedding-2';
      }
    } catch (err) {
      logger.warn('embedding_fallback_to_lexical', {
        reason: err instanceof Error ? err.message.slice(0, 150) : String(err),
      });
    }
  }

  const docId = newId('doc');
  const now = new Date().toISOString();
  const docMetadata: ParsedDocMetadata = {
    sourceUrl: meta.sourceUrl,
    sourceVersion: meta.sourceVersion || 'v1',
    updatedAt: now,
    metadataStatus: meta.metadataStatus,
    metadataRecovered: meta.metadataRecovered,
  };

  withTransaction((db) => {
    db.prepare(
      `INSERT INTO documents (id, user_id, title, mime_type, file_size, content_hash, chunk_count, embedding_method, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      params.userId,
      meta.title.slice(0, 180),
      params.mimeType.slice(0, 80) || 'text/plain',
      Buffer.byteLength(params.rawContent, 'utf8'),
      contentHash,
      cappedChunks.length,
      embeddingMethod,
      JSON.stringify(docMetadata),
      now
    );

    const insertChunk = db.prepare(
      `INSERT INTO document_chunks (id, document_id, user_id, chunk_index, content, token_estimate, embedding_json, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    cappedChunks.forEach((chunk, idx) => {
      const chunkMeta: ParsedChunkMetadata = {
        sectionTitle: chunk.sectionTitle ?? null,
        subsectionTitle: chunk.subsectionTitle ?? null,
      };
      insertChunk.run(
        newId('chk'),
        docId,
        params.userId,
        chunk.index,
        chunk.content,
        chunk.tokenEstimate,
        vectors ? JSON.stringify(vectors[idx]) : null,
        JSON.stringify(chunkMeta),
        now
      );
    });
  });

  const saved = getDb().prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?').get(docId, params.userId);
  return { document: rowToDoc(saved!), duplicate: false };
}

/**
 * Non-destructive metadata recovery for existing documents with generic/boilerplate
 * titles (such as "WikipediaThe Free Encyclopedia"). Preserves all existing
 * document IDs and chunk IDs untouched.
 */
export function recoverBoilerplateDocumentMetadata(userId?: string): {
  inspected: number;
  recovered: number;
  markedUnavailable: number;
  sectionsUpdated: number;
} {
  const db = getDb();
  const docs = userId
    ? db.prepare('SELECT * FROM documents WHERE user_id = ?').all(userId)
    : db.prepare('SELECT * FROM documents').all();

  let inspected = 0;
  let recovered = 0;
  let markedUnavailable = 0;
  let sectionsUpdated = 0;
  const now = new Date().toISOString();

  for (const doc of docs) {
    const currentTitle = String(doc.title || '');
    const docMeta = safeJsonParse<ParsedDocMetadata>(doc.metadata_json, {});
    const needsTitleRecovery = isBoilerplateTitle(currentTitle);
    const needsUrlRecovery = !docMeta.sourceUrl;

    if (!needsTitleRecovery && !needsUrlRecovery) continue;
    inspected++;

    const firstChunks = db
      .prepare(
        'SELECT id, chunk_index, content, metadata_json FROM document_chunks WHERE document_id = ? ORDER BY chunk_index ASC LIMIT 5'
      )
      .all(String(doc.id));

    const combinedHead = firstChunks.map((c) => String(c.content)).join('\n\n');
    const sourceUrl = docMeta.sourceUrl || extractSourceUrl(combinedHead);
    let nextTitle = currentTitle;
    let metadataStatus = docMeta.metadataStatus || 'original';
    let metadataRecovered = Boolean(docMeta.metadataRecovered);
    let originalBefore = docMeta.originalTitleBeforeRecovery;

    if (needsTitleRecovery) {
      const candidate = extractTitleFromContent(combinedHead, sourceUrl);
      if (candidate && !isBoilerplateTitle(candidate)) {
        originalBefore = originalBefore || currentTitle;
        nextTitle = candidate.slice(0, 180);
        metadataStatus = 'recovered';
        metadataRecovered = true;
        recovered++;
      } else {
        originalBefore = originalBefore || currentTitle;
        nextTitle = 'Metadata unavailable';
        metadataStatus = 'unavailable';
        markedUnavailable++;
      }
    }

    const updatedMeta: ParsedDocMetadata = {
      ...docMeta,
      sourceUrl: sourceUrl ?? null,
      updatedAt: now,
      metadataStatus,
      metadataRecovered,
      ...(originalBefore ? { originalTitleBeforeRecovery: originalBefore } : {}),
    };

    db.prepare('UPDATE documents SET title = ?, metadata_json = ? WHERE id = ?').run(
      nextTitle,
      JSON.stringify(updatedMeta),
      String(doc.id)
    );

    // Backfill section titles on chunks that don't yet have them
    for (const c of firstChunks) {
      const cMeta = safeJsonParse<ParsedChunkMetadata>(c.metadata_json, {});
      if (cMeta.sectionTitle || cMeta.subsectionTitle) continue;
      const detected = extractSectionFromChunkText(String(c.content));
      if (detected.sectionTitle || detected.subsectionTitle) {
        db.prepare('UPDATE document_chunks SET metadata_json = ? WHERE id = ?').run(
          JSON.stringify({ ...cMeta, ...detected }),
          String(c.id)
        );
        sectionsUpdated++;
      }
    }
  }

  return { inspected, recovered, markedUnavailable, sectionsUpdated };
}

interface RawChunkJoinRow {
  id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  embedding_json: string | null;
  chunk_meta: string | null;
  title: string;
  doc_meta: string | null;
}

function normalizeForDedup(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 420);
}

/**
 * Legacy LIMIT 500 TF-only retrieval kept strictly for before/after
 * benchmark comparisons (never used for live production search).
 */
export function legacySearchUserDocuments(
  userId: string,
  query: string,
  topK = 8
): RetrievedChunk[] {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.document_id, c.chunk_index, c.content, d.title
       FROM document_chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.user_id = ? AND d.user_id = ?
       LIMIT 500`
    )
    .all(userId, userId);

  const scored: RetrievedChunk[] = [];
  for (const r of rows) {
    const lex = lexicalScore(cleanQuery, String(r.content));
    if (lex > 0.08) {
      scored.push({
        chunkId: String(r.id),
        documentId: String(r.document_id),
        documentTitle: String(r.title),
        chunkIndex: Number(r.chunk_index),
        content: String(r.content),
        score: Number(lex.toFixed(4)),
        method: 'lexical',
      });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

export interface SearchDocumentsOptions {
  topK?: number;
  offset?: number;
  documentId?: string;
  expandTerms?: boolean;
  includeVectors?: boolean;
}

export interface DetailedSearchResponse {
  originalQuery: string;
  normalizedQuery: string;
  expandedTerms: string[];
  results: RetrievedChunk[];
  totalMatched: number;
  totalDocuments: number;
  totalChunksScanned: number;
  completeScan: boolean;
  duplicateCandidatesRemoved: number;
  offset: number;
  topK: number;
  hasMore: boolean;
  searchTimestamp: string;
}

/**
 * Full-index hybrid BM25 + phrase + stem + clinical synonym expansion + optional
 * vector cosine retrieval. Scans 100% of the user's indexed chunks (no LIMIT 500).
 */
export async function searchUserDocumentsDetailed(
  userId: string,
  query: string,
  opts?: SearchDocumentsOptions
): Promise<DetailedSearchResponse> {
  const cleanQuery = query.trim();
  const topK = Math.max(1, Math.min(30, opts?.topK ?? 8));
  const offset = Math.max(0, opts?.offset ?? 0);
  const expandTerms = opts?.expandTerms !== false;
  const searchTimestamp = new Date().toISOString();
  const expanded = expandClinicalQuery(cleanQuery, expandTerms);

  if (!cleanQuery) {
    return {
      originalQuery: '',
      normalizedQuery: '',
      expandedTerms: [],
      results: [],
      totalMatched: 0,
      totalDocuments: countUserDocuments(userId),
      totalChunksScanned: 0,
      completeScan: true,
      duplicateCandidatesRemoved: 0,
      offset,
      topK,
      hasMore: false,
      searchTimestamp,
    };
  }

  const db = getDb();
  const totalDocuments = countUserDocuments(userId);
  const rows = (
    opts?.documentId
      ? db
          .prepare(
            `SELECT c.id, c.document_id, c.chunk_index, c.content, c.embedding_json, c.metadata_json as chunk_meta, d.title, d.metadata_json as doc_meta
             FROM document_chunks c
             JOIN documents d ON d.id = c.document_id
             WHERE c.user_id = ? AND d.user_id = ? AND c.document_id = ?`
          )
          .all(userId, userId, opts.documentId)
      : db
          .prepare(
            `SELECT c.id, c.document_id, c.chunk_index, c.content, c.embedding_json, c.metadata_json as chunk_meta, d.title, d.metadata_json as doc_meta
             FROM document_chunks c
             JOIN documents d ON d.id = c.document_id
             WHERE c.user_id = ? AND d.user_id = ?`
          )
          .all(userId, userId)
  ) as unknown as RawChunkJoinRow[];

  if (rows.length === 0) {
    return {
      originalQuery: cleanQuery,
      normalizedQuery: expanded.normalizedQuery,
      expandedTerms: expanded.expandedTerms,
      results: [],
      totalMatched: 0,
      totalDocuments,
      totalChunksScanned: 0,
      completeScan: true,
      duplicateCandidatesRemoved: 0,
      offset,
      topK,
      hasMore: false,
      searchTimestamp,
    };
  }

  // Optional query vector embedding when stored chunk vectors exist
  const hasVectors =
    opts?.includeVectors !== false &&
    rows.some((r) => typeof r.embedding_json === 'string' && r.embedding_json.length > 2);
  let queryVec: number[] | null = null;
  if (hasVectors && config.geminiApiKey) {
    try {
      const embedded = await generateGeminiEmbeddings([cleanQuery.slice(0, 1500)]);
      if (embedded[0] && embedded[0].length > 0) queryVec = embedded[0];
    } catch {
      queryVec = null;
    }
  }

  // Pre-tokenize corpus for true BM25 IDF weighting & document-length normalization
  const N = rows.length;
  const docTokensList: string[][] = new Array(N);
  const docTermCounts: Map<string, number>[] = new Array(N);
  const docStemCounts: Map<string, number>[] = new Array(N);
  const docLowerTexts: string[] = new Array(N);
  const dfExact = new Map<string, number>();
  const dfStem = new Map<string, number>();
  let totalDocLen = 0;

  for (let i = 0; i < N; i++) {
    const content = String(rows[i].content);
    const lower = normalizeQueryText(content);
    docLowerTexts[i] = lower;
    const tokens = tokenizeForSearch(content);
    docTokensList[i] = tokens;
    totalDocLen += tokens.length;

    const counts = new Map<string, number>();
    const stemCounts = new Map<string, number>();
    for (const tok of tokens) {
      counts.set(tok, (counts.get(tok) || 0) + 1);
      const st = stemTerm(tok);
      stemCounts.set(st, (stemCounts.get(st) || 0) + 1);
    }
    docTermCounts[i] = counts;
    docStemCounts[i] = stemCounts;

    for (const term of counts.keys()) {
      dfExact.set(term, (dfExact.get(term) || 0) + 1);
    }
    for (const st of stemCounts.keys()) {
      dfStem.set(st, (dfStem.get(st) || 0) + 1);
    }
  }

  const avgdl = Math.max(1, totalDocLen / N);
  const k1 = 1.4;
  const b = 0.72;
  const idf = (df: number) => Math.log(1 + (N - df + 0.5) / (df + 0.5));

  interface Candidate {
    idx: number;
    bm25: number;
    phrase: number;
    expansion: number;
    vector: number;
    titleBoost: number;
    matchedTerms: string[];
    method: RetrievedChunk['method'];
    rawCombined: number;
  }

  const candidates: Candidate[] = [];
  const origTermSet = new Set(expanded.originalTerms);

  for (let i = 0; i < N; i++) {
    const counts = docTermCounts[i];
    const stemCounts = docStemCounts[i];
    const dl = docTokensList[i].length;
    const lower = docLowerTexts[i];
    const titleLower = normalizeQueryText(String(rows[i].title || ''));
    const cMeta = safeJsonParse<ParsedChunkMetadata>(rows[i].chunk_meta, {});
    const sectionLower = normalizeQueryText(`${cMeta.sectionTitle || ''} ${cMeta.subsectionTitle || ''}`);

    let bm25 = 0;
    let exactMatched = 0;
    const matchedTerms: string[] = [];

    for (const term of expanded.originalTerms) {
      const exactTf = counts.get(term) || 0;
      const st = stemTerm(term);
      const stemTf = stemCounts.get(st) || 0;
      if (exactTf > 0) {
        const w = idf(dfExact.get(term) || 1);
        bm25 += w * ((exactTf * (k1 + 1)) / (exactTf + k1 * (1 - b + (b * dl) / avgdl)));
        exactMatched++;
        matchedTerms.push(term);
      } else if (stemTf > 0 && st.length >= 4) {
        const w = idf(dfStem.get(st) || 1) * 0.7;
        bm25 += w * ((stemTf * (k1 + 1)) / (stemTf + k1 * (1 - b + (b * dl) / avgdl)));
        exactMatched += 0.6;
        matchedTerms.push(term);
      }
    }

    // Coverage reward ensures chunks hitting ALL query terms outrank single-term repeats
    if (origTermSet.size > 0 && exactMatched > 0) {
      const coverage = Math.min(1, exactMatched / origTermSet.size);
      bm25 *= 0.65 + 0.75 * coverage;
    }

    // Exact phrase & bigram bonus
    let phrase = 0;
    for (const ph of expanded.phrases) {
      if (lower.includes(ph)) {
        const words = ph.split(' ').length;
        phrase += words >= 3 ? 3.5 : 1.4;
      }
    }

    // Clinical synonym expansion score (bounded below exact matches)
    let expansion = 0;
    if (expandTerms) {
      for (const eph of expanded.expandedPhrases) {
        if (lower.includes(eph)) {
          expansion += eph.split(' ').length >= 3 ? 1.8 : 0.9;
        }
      }
      let expTermsMatched = 0;
      for (const et of expanded.expandedTerms) {
        const tf = counts.get(et) || 0;
        if (tf > 0) {
          const w = idf(dfExact.get(et) || 1);
          expansion += w * 0.35 * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * dl) / avgdl)));
          expTermsMatched++;
          if (matchedTerms.length < 10) matchedTerms.push(`~${et}`);
        }
      }
      if (expTermsMatched > 0) {
        expansion = Math.min(expansion, 4.5);
      }
    }

    // Title & section heading boost (only when title is not boilerplate)
    let titleBoost = 0;
    if (!isBoilerplateTitle(rows[i].title)) {
      for (const term of expanded.originalTerms) {
        if (titleLower.includes(term)) titleBoost += 0.7;
        if (sectionLower.includes(term)) titleBoost += 0.9;
      }
      for (const ph of expanded.phrases) {
        if (titleLower.includes(ph)) titleBoost += 1.2;
        if (sectionLower.includes(ph)) titleBoost += 1.5;
      }
    }

    // Optional vector cosine similarity
    let vec = 0;
    if (queryVec && typeof rows[i].embedding_json === 'string' && rows[i].embedding_json!.length > 2) {
      try {
        const parsedVec = JSON.parse(rows[i].embedding_json!) as number[];
        vec = Math.max(0, cosineSimilarity(queryVec, parsedVec));
      } catch {
        vec = 0;
      }
    }

    const lexTotal = bm25 + phrase + expansion + titleBoost;
    if (lexTotal <= 0.05 && vec <= 0.25) continue;

    const method: RetrievedChunk['method'] =
      vec > 0.25 && lexTotal > 0.05 ? 'hybrid' : vec > 0.25 ? 'vector' : 'lexical';

    candidates.push({
      idx: i,
      bm25,
      phrase,
      expansion,
      vector: vec,
      titleBoost,
      matchedTerms: Array.from(new Set(matchedTerms)),
      method,
      rawCombined: lexTotal,
    });
  }

  if (candidates.length === 0) {
    return {
      originalQuery: cleanQuery,
      normalizedQuery: expanded.normalizedQuery,
      expandedTerms: expanded.expandedTerms,
      results: [],
      totalMatched: 0,
      totalDocuments,
      totalChunksScanned: N,
      completeScan: true,
      duplicateCandidatesRemoved: 0,
      offset,
      topK,
      hasMore: false,
      searchTimestamp,
    };
  }

  // Fuse lexical and vector rankings via Reciprocal Rank Fusion (RRF) when vectors are present
  const maxLex = Math.max(1, ...candidates.map((c) => c.rawCombined));
  let finalScores = new Map<number, number>();

  if (queryVec) {
    const lexRanked = [...candidates].sort((a, b) => b.rawCombined - a.rawCombined);
    const vecRanked = [...candidates].sort((a, b) => b.vector - a.vector);
    const rrfK = 60;
    const lexRank = new Map<number, number>();
    const vecRank = new Map<number, number>();
    lexRanked.forEach((c, r) => lexRank.set(c.idx, r + 1));
    vecRanked.forEach((c, r) => vecRank.set(c.idx, r + 1));

    for (const c of candidates) {
      const rrfScore =
        0.55 / (rrfK + (lexRank.get(c.idx) || candidates.length)) +
        0.45 / (rrfK + (vecRank.get(c.idx) || candidates.length));
      const directScore = 0.55 * (c.rawCombined / maxLex) + 0.45 * c.vector;
      finalScores.set(c.idx, directScore * 0.75 + rrfScore * 15 * 0.25);
    }
  } else {
    for (const c of candidates) {
      finalScores.set(c.idx, c.rawCombined / maxLex);
    }
  }

  candidates.sort((a, b) => (finalScores.get(b.idx) || 0) - (finalScores.get(a.idx) || 0));

  // Deduplicate exact/near-identical chunk content
  const deduped: Candidate[] = [];
  const seenFingerprints = new Set<string>();
  let duplicateCandidatesRemoved = 0;

  for (const c of candidates) {
    const fp = normalizeForDedup(String(rows[c.idx].content));
    if (seenFingerprints.has(fp)) {
      duplicateCandidatesRemoved++;
      continue;
    }
    seenFingerprints.add(fp);
    deduped.push(c);
  }

  const page = deduped.slice(offset, offset + topK);
  const results: RetrievedChunk[] = page.map((c) => {
    const r = rows[c.idx];
    const cMeta = safeJsonParse<ParsedChunkMetadata>(r.chunk_meta, {});
    const dMeta = safeJsonParse<ParsedDocMetadata>(r.doc_meta, {});
    const combined = Number((finalScores.get(c.idx) || 0).toFixed(4));
    const breakdown: ScoreBreakdown = {
      bm25: Number(c.bm25.toFixed(4)),
      phrase: Number(c.phrase.toFixed(4)),
      expansion: Number(c.expansion.toFixed(4)),
      vector: Number(c.vector.toFixed(4)),
      combined,
    };
    return {
      chunkId: String(r.id),
      documentId: String(r.document_id),
      documentTitle: String(r.title),
      sourceUrl: dMeta.sourceUrl ?? null,
      sectionTitle: cMeta.sectionTitle ?? null,
      subsectionTitle: cMeta.subsectionTitle ?? null,
      chunkIndex: Number(r.chunk_index),
      content: String(r.content),
      score: combined,
      method: c.method,
      matchedTerms: c.matchedTerms,
      scoreBreakdown: breakdown,
    };
  });

  return {
    originalQuery: cleanQuery,
    normalizedQuery: expanded.normalizedQuery,
    expandedTerms: expanded.expandedTerms,
    results,
    totalMatched: deduped.length,
    totalDocuments,
    totalChunksScanned: N,
    completeScan: true,
    duplicateCandidatesRemoved,
    offset,
    topK,
    hasMore: offset + results.length < deduped.length,
    searchTimestamp,
  };
}

export async function searchUserDocuments(
  userId: string,
  query: string,
  topK = 8
): Promise<RetrievedChunk[]> {
  const res = await searchUserDocumentsDetailed(userId, query, { topK });
  return res.results;
}

/**
 * Full-index coverage verification diagnostic.
 * Distinguishes:
 * - FOUND (Situation A): Direct matches appear in top-K retrieval.
 * - RANKING_GAP (Situation B): Exact or related terms exist in the index, but not in top-K.
 * - ABSENT (Situation C): Complete scan of every indexed chunk found zero matches.
 */
export async function verifyIndexCoverage(
  userId: string,
  query: string,
  topK = 8
): Promise<RetrievalCoverageReport> {
  const searchTimestamp = new Date().toISOString();
  const expanded = expandClinicalQuery(query, true);
  const db = getDb();
  const totalDocuments = countUserDocuments(userId);
  const rows = db
    .prepare(
      `SELECT c.id, c.document_id, c.chunk_index, c.content, c.metadata_json as chunk_meta, d.title
       FROM document_chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.user_id = ? AND d.user_id = ?`
    )
    .all(userId, userId) as Array<{
    id: string;
    document_id: string;
    chunk_index: number;
    content: string;
    chunk_meta: string | null;
    title: string;
  }>;

  const topSearch = await searchUserDocumentsDetailed(userId, query, {
    topK,
    includeVectors: false,
  });

  const exactPhraseLower = expanded.normalizedQuery.replace(/[-/]+/g, ' ').replace(/\s+/g, ' ').trim();
  let exactHitCount = 0;
  let expandedHitCount = 0;
  const docHits = new Map<
    string,
    { documentTitle: string; hitCount: number; chunkIndexes: Set<number>; sections: Set<string> }
  >();

  const topIds = new Set(topSearch.results.map((r) => r.chunkId));
  let topKHits = 0;

  for (const r of rows) {
    const lower = normalizeQueryText(r.content);
    const matchesAllOrig =
      expanded.originalTerms.length > 0 &&
      expanded.originalTerms.every((t) => lower.includes(t) || lower.includes(stemTerm(t)));
    const matchesExactPhrase = exactPhraseLower.length >= 4 && lower.includes(exactPhraseLower);
    const isExact = matchesExactPhrase || matchesAllOrig;

    const isExpanded =
      !isExact &&
      (expanded.expandedPhrases.some((ph) => lower.includes(ph)) ||
        expanded.expandedTerms.some((t) => {
          if (t.length < 4) return new RegExp(`\\b${t}\\b`, 'i').test(lower);
          return lower.includes(t);
        }));

    if (isExact) exactHitCount++;
    else if (isExpanded) expandedHitCount++;

    if (isExact || isExpanded) {
      if (topIds.has(r.id)) topKHits++;
      const entry = docHits.get(r.document_id) ?? {
        documentTitle: r.title,
        hitCount: 0,
        chunkIndexes: new Set<number>(),
        sections: new Set<string>(),
      };
      entry.hitCount++;
      entry.chunkIndexes.add(Number(r.chunk_index));
      const cMeta = safeJsonParse<ParsedChunkMetadata>(r.chunk_meta, {});
      if (cMeta.sectionTitle) entry.sections.add(cMeta.sectionTitle);
      docHits.set(r.document_id, entry);
    }
  }

  let status: RetrievalCoverageReport['status'] = 'ABSENT';
  let statusExplanation = '';
  if (exactHitCount > 0 && topKHits > 0) {
    status = 'FOUND';
    statusExplanation = `Found ${exactHitCount} direct match(es) across the full index (${rows.length} chunks scanned); ${topKHits} appear in top-${topK} results.`;
  } else if (exactHitCount > 0 || expandedHitCount > 0) {
    status = 'RANKING_GAP';
    statusExplanation =
      exactHitCount > 0
        ? `Ranking gap detected: ${exactHitCount} direct match(es) exist in the index, but ${topKHits} made it into top-${topK}. Inspect matchingDocuments or search deeper with offset/documentId.`
        : `Partial terminology match: 0 exact-phrase hits, but ${expandedHitCount} chunk(s) match related clinical terminology across ${docHits.size} document(s).`;
  } else {
    status = 'ABSENT';
    statusExplanation = `Complete scan of ${rows.length} chunk(s) across ${totalDocuments} document(s) found no exact or expanded terminology match.`;
  }

  const matchingDocuments = Array.from(docHits.entries())
    .map(([documentId, info]) => ({
      documentId,
      documentTitle: info.documentTitle,
      hitCount: info.hitCount,
      sampleChunkIndexes: Array.from(info.chunkIndexes).sort((a, b) => a - b).slice(0, 8),
      sampleSections: Array.from(info.sections).slice(0, 4),
    }))
    .sort((a, b) => b.hitCount - a.hitCount)
    .slice(0, 15);

  return {
    originalQuery: query.trim(),
    normalizedQuery: expanded.normalizedQuery,
    expandedTerms: expanded.expandedTerms,
    status,
    statusExplanation,
    totalDocuments,
    totalChunks: rows.length,
    chunksScanned: rows.length,
    completeScan: true,
    exactHitCount,
    expandedHitCount,
    topKHits,
    duplicateCandidatesRemoved: topSearch.duplicateCandidatesRemoved,
    matchingDocuments,
    searchTimestamp,
  };
}
