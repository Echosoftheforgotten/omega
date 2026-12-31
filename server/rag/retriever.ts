import crypto from 'node:crypto';
import { config } from '../config';
import { getDb, newId, withTransaction } from '../db';
import { logger } from '../logger';
import { generateGeminiEmbeddings } from '../providers/gemini';
import type { DocumentRecord, RetrievedChunk } from '../types';
import { chunkText, cosineSimilarity, extractTextFromDocument, lexicalScore } from './chunker';

function rowToDoc(row: Record<string, unknown>): DocumentRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    mimeType: String(row.mime_type),
    fileSize: Number(row.file_size),
    chunkCount: Number(row.chunk_count),
    embeddingMethod: String(row.embedding_method) === 'gemini-embedding-2' ? 'gemini-embedding-2' : 'lexical-tfidf',
    createdAt: String(row.created_at),
  };
}

export function listUserDocuments(userId: string): DocumentRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM documents WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId);
  return rows.map(rowToDoc);
}

export function getDocumentWithChunks(userId: string, docId: string) {
  const db = getDb();
  const docRow = db.prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?').get(docId, userId);
  if (!docRow) return null;
  const chunks = db
    .prepare(
      'SELECT id, chunk_index, content, token_estimate, created_at FROM document_chunks WHERE document_id = ? AND user_id = ? ORDER BY chunk_index ASC'
    )
    .all(docId, userId);
  return {
    document: rowToDoc(docRow),
    chunks: chunks.map((c) => ({
      id: String(c.id),
      chunkIndex: Number(c.chunk_index),
      content: String(c.content),
      tokenEstimate: Number(c.token_estimate),
      createdAt: String(c.created_at),
    })),
  };
}

export function deleteUserDocument(userId: string, docId: string): boolean {
  const res = getDb().prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(docId, userId);
  return Number(res.changes) > 0;
}

export async function ingestDocument(params: {
  userId: string;
  title: string;
  mimeType: string;
  rawContent: string;
}): Promise<DocumentRecord> {
  const cleanText = extractTextFromDocument(params.rawContent, params.mimeType, params.title);
  if (!cleanText) {
    throw new Error('Document produced no readable text content.');
  }
  const chunks = chunkText(cleanText, 900, 120);
  if (chunks.length === 0) {
    throw new Error('Could not segment document into readable chunks.');
  }
  const cappedChunks = chunks.slice(0, 80);

  let vectors: number[][] | null = null;
  let embeddingMethod: 'gemini-embedding-2' | 'lexical-tfidf' = 'lexical-tfidf';

  if (config.geminiApiKey) {
    try {
      const batchTexts = cappedChunks.map((c) => c.content.slice(0, 2000));
      const embedded = await generateGeminiEmbeddings(batchTexts);
      if (embedded.length === cappedChunks.length && embedded.every((v) => v.length > 0)) {
        vectors = embedded;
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
  const contentHash = crypto.createHash('sha256').update(cleanText).digest('hex');

  const derivedTitle =
    params.title.trim() ||
    cleanText
      .split('\n')
      .map((line) => line.replace(/^#+\s*/, '').trim())
      .find((line) => line.length > 0)
      ?.slice(0, 80) ||
    'Untitled document';

  withTransaction((db) => {
    db.prepare(
      `INSERT INTO documents (id, user_id, title, mime_type, file_size, content_hash, chunk_count, embedding_method, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?)`
    ).run(
      docId,
      params.userId,
      derivedTitle.slice(0, 180),
      params.mimeType.slice(0, 80) || 'text/plain',
      Buffer.byteLength(params.rawContent, 'utf8'),
      contentHash,
      cappedChunks.length,
      embeddingMethod,
      now
    );

    const insertChunk = db.prepare(
      `INSERT INTO document_chunks (id, document_id, user_id, chunk_index, content, token_estimate, embedding_json, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '{}', ?)`
    );
    cappedChunks.forEach((chunk, idx) => {
      insertChunk.run(
        newId('chk'),
        docId,
        params.userId,
        chunk.index,
        chunk.content,
        chunk.tokenEstimate,
        vectors ? JSON.stringify(vectors[idx]) : null,
        now
      );
    });
  });

  const saved = getDb().prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?').get(docId, params.userId);
  return rowToDoc(saved!);
}

export async function searchUserDocuments(
  userId: string,
  query: string,
  topK = 4
): Promise<RetrievedChunk[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const rows = getDb()
    .prepare(
      `SELECT c.id, c.document_id, c.chunk_index, c.content, c.embedding_json, d.title
       FROM document_chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.user_id = ? AND d.user_id = ?
       LIMIT 500`
    )
    .all(userId, userId);

  if (rows.length === 0) return [];

  const hasVectors = rows.some((r) => typeof r.embedding_json === 'string' && r.embedding_json.length > 2);
  let queryVec: number[] | null = null;
  if (hasVectors && config.geminiApiKey) {
    try {
      const embedded = await generateGeminiEmbeddings([cleanQuery.slice(0, 1500)]);
      if (embedded[0] && embedded[0].length > 0) queryVec = embedded[0];
    } catch {
      queryVec = null;
    }
  }

  const scored: RetrievedChunk[] = [];
  for (const r of rows) {
    const content = String(r.content);
    const lex = lexicalScore(cleanQuery, content);
    let vec = 0;
    let method: RetrievedChunk['method'] = 'lexical';

    if (queryVec && typeof r.embedding_json === 'string' && r.embedding_json.length > 2) {
      try {
        const parsedVec = JSON.parse(r.embedding_json) as number[];
        vec = Math.max(0, cosineSimilarity(queryVec, parsedVec));
        method = lex > 0 ? 'hybrid' : 'vector';
      } catch {
        vec = 0;
      }
    }

    const combined = queryVec ? vec * 0.72 + Math.min(1, lex / 3) * 0.28 : lex;
    if (combined > 0.08) {
      scored.push({
        chunkId: String(r.id),
        documentId: String(r.document_id),
        documentTitle: String(r.title),
        chunkIndex: Number(r.chunk_index),
        content,
        score: Number(combined.toFixed(4)),
        method,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}
