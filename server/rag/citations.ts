import type { CitationValidationFinding, CitationValidationResult, RetrievedChunk } from '../types';

/**
 * Verified registry of retrieved indexed evidence chunks for a single turn.
 * Guarantees citations can only reference actual retrieved document IDs,
 * chunk IDs, chunk indexes, and stored document titles.
 */
export class EvidenceRegistry {
  private byChunkId = new Map<string, RetrievedChunk>();
  private byDocId = new Map<string, RetrievedChunk[]>();

  add(chunks: RetrievedChunk[]): void {
    for (const c of chunks) {
      if (!c.documentId || !c.chunkId) continue;
      if (!this.byChunkId.has(c.chunkId)) {
        this.byChunkId.set(c.chunkId, c);
        const list = this.byDocId.get(c.documentId) ?? [];
        list.push(c);
        this.byDocId.set(c.documentId, list);
      }
    }
  }

  addFromToolOutput(toolName: string, output: unknown): void {
    if (toolName !== 'document_search' || !output || typeof output !== 'object') return;
    const obj = output as {
      results?: unknown[];
      chunks?: unknown[];
      chunk?: unknown;
      surroundingChunks?: unknown[];
    };
    const candidates: unknown[] = [];
    if (Array.isArray(obj.results)) candidates.push(...obj.results);
    if (Array.isArray(obj.chunks)) candidates.push(...obj.chunks);
    if (obj.chunk) candidates.push(obj.chunk);
    if (Array.isArray(obj.surroundingChunks)) candidates.push(...obj.surroundingChunks);

    const parsed: RetrievedChunk[] = [];
    for (const raw of candidates) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const chunkId = typeof r.chunkId === 'string' ? r.chunkId : typeof r.id === 'string' ? r.id : '';
      const documentId = typeof r.documentId === 'string' ? r.documentId : typeof r.document_id === 'string' ? r.document_id : '';
      const chunkIndex =
        typeof r.chunkIndex === 'number'
          ? r.chunkIndex
          : typeof r.chunk_index === 'number'
            ? r.chunk_index
            : NaN;
      const content = typeof r.content === 'string' ? r.content : '';
      if (!chunkId || !documentId || !Number.isInteger(chunkIndex) || !content) continue;
      parsed.push({
        chunkId,
        documentId,
        documentTitle:
          typeof r.documentTitle === 'string' && r.documentTitle.trim()
            ? r.documentTitle
            : 'Metadata unavailable',
        sourceUrl: typeof r.sourceUrl === 'string' ? r.sourceUrl : null,
        sectionTitle: typeof r.sectionTitle === 'string' ? r.sectionTitle : null,
        subsectionTitle: typeof r.subsectionTitle === 'string' ? r.subsectionTitle : null,
        chunkIndex,
        content,
        score: typeof r.score === 'number' ? r.score : 0,
        method:
          r.method === 'vector' || r.method === 'hybrid' || r.method === 'lexical'
            ? r.method
            : 'lexical',
      });
    }
    this.add(parsed);
  }

  getAll(): RetrievedChunk[] {
    return Array.from(this.byChunkId.values());
  }

  getByChunkId(chunkId: string): RetrievedChunk | undefined {
    return this.byChunkId.get(chunkId);
  }

  getByDocumentId(documentId: string): RetrievedChunk[] {
    return this.byDocId.get(documentId) ?? [];
  }

  get size(): number {
    return this.byChunkId.size;
  }
}

/**
 * Validates every document/chunk citation emitted in an assistant response
 * against the exact retrieved EvidenceRegistry. Rejects nonexistent document IDs,
 * nonexistent chunk IDs, mismatched chunk indexes, and doc/chunk mismatches.
 */
export function validateCitationsInText(
  answerText: string,
  registry: EvidenceRegistry
): CitationValidationResult {
  const validReferences: CitationValidationResult['validReferences'] = [];
  const invalidReferences: CitationValidationFinding[] = [];
  const seenValid = new Set<string>();
  const seenInvalid = new Set<string>();

  if (!answerText.trim()) {
    return { validCount: 0, invalidCount: 0, validReferences, invalidReferences };
  }

  // Pattern 1: Structured citations like [doc_abc | chk_def | chunk 23] or (doc_abc, chk_def, chunk 23)
  const structuredRe = /[\[(]\s*(doc_[a-zA-Z0-9]+)\s*(?:[|,;·\-]\s*(?:chunk\s*id\s*[:=]?\s*)?(chk_[a-zA-Z0-9]+))?(?:\s*[|,;·\-]\s*chunk\s*(?:index\s*)?(\d+))?\s*[\])]/gi;
  const handledSpans: Array<[number, number]> = [];
  const isInsideHandledSpan = (offset: number | undefined): boolean => {
    if (typeof offset !== 'number') return false;
    return handledSpans.some(([start, end]) => offset >= start && offset < end);
  };

  for (const m of answerText.matchAll(structuredRe)) {
    const rawMatch = m[0];
    const docId = m[1];
    const chunkId = m[2];
    const chunkIdx = m[3] !== undefined ? Number(m[3]) : undefined;
    if (typeof m.index === 'number') {
      handledSpans.push([m.index, m.index + rawMatch.length]);
    }

    const docChunks = registry.getByDocumentId(docId);
    if (docChunks.length === 0) {
      if (!seenInvalid.has(rawMatch)) {
        seenInvalid.add(rawMatch);
        invalidReferences.push({ rawMatch, documentId: docId, chunkId, chunkIndex: chunkIdx, reason: 'unknown_document' });
      }
      continue;
    }

    if (chunkId) {
      const rec = registry.getByChunkId(chunkId);
      if (!rec) {
        if (!seenInvalid.has(rawMatch)) {
          seenInvalid.add(rawMatch);
          invalidReferences.push({ rawMatch, documentId: docId, chunkId, chunkIndex: chunkIdx, reason: 'unknown_chunk' });
        }
        continue;
      }
      if (rec.documentId !== docId) {
        if (!seenInvalid.has(rawMatch)) {
          seenInvalid.add(rawMatch);
          invalidReferences.push({ rawMatch, documentId: docId, chunkId, chunkIndex: chunkIdx, reason: 'document_chunk_mismatch' });
        }
        continue;
      }
      if (chunkIdx !== undefined && rec.chunkIndex !== chunkIdx) {
        if (!seenInvalid.has(rawMatch)) {
          seenInvalid.add(rawMatch);
          invalidReferences.push({ rawMatch, documentId: docId, chunkId, chunkIndex: chunkIdx, reason: 'chunk_index_mismatch' });
        }
        continue;
      }
      const key = `${rec.documentId}:${rec.chunkId}`;
      if (!seenValid.has(key)) {
        seenValid.add(key);
        validReferences.push({
          documentId: rec.documentId,
          chunkId: rec.chunkId,
          chunkIndex: rec.chunkIndex,
          documentTitle: rec.documentTitle,
        });
      }
      continue;
    }

    if (chunkIdx !== undefined) {
      const matchChunk = docChunks.find((c) => c.chunkIndex === chunkIdx);
      if (!matchChunk) {
        if (!seenInvalid.has(rawMatch)) {
          seenInvalid.add(rawMatch);
          invalidReferences.push({ rawMatch, documentId: docId, chunkIndex: chunkIdx, reason: 'chunk_index_mismatch' });
        }
        continue;
      }
      const key = `${matchChunk.documentId}:${matchChunk.chunkId}`;
      if (!seenValid.has(key)) {
        seenValid.add(key);
        validReferences.push({
          documentId: matchChunk.documentId,
          chunkId: matchChunk.chunkId,
          chunkIndex: matchChunk.chunkIndex,
          documentTitle: matchChunk.documentTitle,
        });
      }
      continue;
    }

    const first = docChunks[0];
    const key = `${first.documentId}:doc`;
    if (!seenValid.has(key)) {
      seenValid.add(key);
      validReferences.push({ documentId: first.documentId, documentTitle: first.documentTitle });
    }
  }

  // Pattern 2: Standalone doc_* IDs mentioned in prose
  for (const m of answerText.matchAll(/\b(doc_[a-f0-9]{10,})\b/gi)) {
    const docId = m[1];
    if (isInsideHandledSpan(m.index)) continue;
    const docChunks = registry.getByDocumentId(docId);
    if (docChunks.length === 0) {
      if (!seenInvalid.has(docId)) {
        seenInvalid.add(docId);
        invalidReferences.push({ rawMatch: docId, documentId: docId, reason: 'unknown_document' });
      }
    }
  }

  // Pattern 3: Standalone chk_* IDs mentioned in prose
  for (const m of answerText.matchAll(/\b(chk_[a-f0-9]{10,})\b/gi)) {
    const chunkId = m[1];
    if (isInsideHandledSpan(m.index)) continue;
    if (!registry.getByChunkId(chunkId)) {
      if (!seenInvalid.has(chunkId)) {
        seenInvalid.add(chunkId);
        invalidReferences.push({ rawMatch: chunkId, chunkId, reason: 'unknown_chunk' });
      }
    }
  }

  return {
    validCount: validReferences.length,
    invalidCount: invalidReferences.length,
    validReferences,
    invalidReferences,
  };
}

/**
 * Generates a concise, strictly verified fallback evidence report whenever
 * upstream model generation fails, rate-limits, or returns empty text after
 * document retrieval has already succeeded.
 */
export function buildFallbackEvidenceReport(params: {
  query: string;
  chunks: RetrievedChunk[];
  reason: string;
  strictEvidenceMode?: boolean;
}): string {
  const { query, chunks, reason, strictEvidenceMode } = params;
  const lines: string[] = [
    `### Retrieved Evidence Summary (Model Synthesis Unavailable)`,
    '',
    `The language model could not complete synthesis (${reason}), so no unverified prose answer was generated. Below are the exact retrieved passages from your indexed knowledge base for **"${query}"**:`,
    '',
  ];

  if (chunks.length === 0) {
    lines.push(
      `**[NOT FOUND IN INDEX]** No matching indexed passages were returned during retrieval.`,
      '',
      `*Try running a full-index coverage diagnostic in Knowledge to distinguish a ranking gap from genuinely absent content.*`
    );
  } else {
    chunks.slice(0, 8).forEach((c, idx) => {
      const section = c.sectionTitle ? ` · § ${c.sectionTitle}` : '';
      const excerpt = c.content.length > 380 ? `${c.content.slice(0, 377).trim()}…` : c.content;
      lines.push(
        `${idx + 1}. **[SUPPORTED EXCERPT]** ${c.documentTitle}${section} — \`[${c.documentId} | ${c.chunkId} | chunk ${c.chunkIndex}]\` (${c.method}, score ${c.score.toFixed(3)})`,
        `   > ${excerpt.replace(/\n+/g, ' ')}`,
        ''
      );
    });
  }

  if (strictEvidenceMode) {
    lines.push(
      '---',
      '*Strict indexed-only mode is active. No external search or pretrained facts were added. General educational context only — not patient-specific clinical advice.*'
    );
  }

  return lines.join('\n');
}
