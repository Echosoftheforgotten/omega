import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb, initDb, newId } from '../server/db';
import { chunkText } from '../server/rag/chunker';
import {
  EvidenceRegistry,
  buildFallbackEvidenceReport,
  validateCitationsInText,
} from '../server/rag/citations';
import {
  extractDocumentMetadata,
  isBoilerplateTitle,
  normalizeSourceUrl,
} from '../server/rag/metadata';
import { expandClinicalQuery } from '../server/rag/queryExpansion';
import {
  ingestDocumentWithDuplicateCheck,
  legacySearchUserDocuments,
  recoverBoilerplateDocumentMetadata,
  searchUserDocumentsDetailed,
  verifyIndexCoverage,
} from '../server/rag/retriever';
import { runCardiologyRetrievalBenchmark } from '../server/rag/benchmark';
import { documentTool } from '../server/tools/documentTool';
import { buildContextWindow } from '../server/inference/context';

initDb();

function createTempUser(label: string): { userId: string; cleanup: () => void } {
  const userId = newId('usr');
  const email = `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.test`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      'INSERT INTO users (id, email, display_name, password_hash, is_guest, preferences_json, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)'
    )
    .run(userId, email, label, 'test-hash', '{}', now, now);

  return {
    userId,
    cleanup: () => {
      getDb().prepare('DELETE FROM users WHERE id = ?').run(userId);
    },
  };
}

test('metadata extraction strips Wikipedia chrome and recovers article title', () => {
  const raw = [
    'WikipediaThe Free Encyclopedia',
    'Jump to content',
    'Search',
    'Create account',
    'Log in',
    'Source: https://en.wikipedia.org/wiki/Right_ventricular_infarction',
    'Right ventricular infarction',
    'From Wikipedia, the free encyclopedia',
    'Right ventricular myocardial infarction commonly accompanies inferior-wall myocardial infarction.',
  ].join('\n');

  const meta = extractDocumentMetadata({ rawContent: raw, explicitTitle: '' });
  assert.equal(isBoilerplateTitle('WikipediaThe Free Encyclopedia'), true);
  assert.equal(meta.title, 'Right ventricular infarction');
  assert.equal(meta.sourceUrl, 'https://en.wikipedia.org/wiki/Right_ventricular_infarction');
  assert.equal(normalizeSourceUrl('https://en.wikipedia.org/wiki/Right_ventricular_infarction#Diagnosis'), 'https://en.wikipedia.org/wiki/Right_ventricular_infarction');
});

test('in-place metadata recovery preserves doc_* and chk_* IDs', () => {
  const { userId, cleanup } = createTempUser('rag_recover');
  try {
    const db = getDb();
    const docId = newId('doc');
    const chunkId = newId('chk');
    const unrecDocId = newId('doc');
    const unrecChunkId = newId('chk');
    const now = new Date().toISOString();

    db.prepare(
      'INSERT INTO documents (id, user_id, title, mime_type, file_size, chunk_count, embedding_method, content_hash, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(docId, userId, 'WikipediaThe Free Encyclopedia', 'text/plain', 240, 1, 'lexical-tfidf', 'legacy_hash_1', '{}', now);
    db.prepare(
      'INSERT INTO document_chunks (id, document_id, user_id, chunk_index, content, token_estimate, embedding_json, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)'
    ).run(
      chunkId,
      docId,
      userId,
      0,
      'WikipediaThe Free Encyclopedia\nJump to content\nhttps://en.wikipedia.org/wiki/Preload_(cardiology)\nPreload (cardiology)\nFrom Wikipedia, the free encyclopedia\n# Hemodynamics\nPreload depends on venous return.',
      40,
      '{}',
      now
    );

    db.prepare(
      'INSERT INTO documents (id, user_id, title, mime_type, file_size, chunk_count, embedding_method, content_hash, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(unrecDocId, userId, 'WikipediaThe Free Encyclopedia', 'text/plain', 40, 1, 'lexical-tfidf', 'legacy_hash_2', '{}', now);
    db.prepare(
      'INSERT INTO document_chunks (id, document_id, user_id, chunk_index, content, token_estimate, embedding_json, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)'
    ).run(unrecChunkId, unrecDocId, userId, 0, 'WikipediaThe Free Encyclopedia\nJump to content\nSearch', 10, '{}', now);

    const summary = recoverBoilerplateDocumentMetadata(userId);
    assert.equal(summary.inspected, 2);
    assert.equal(summary.recovered, 1);
    assert.equal(summary.markedUnavailable, 1);

    const recoveredRow = db.prepare('SELECT id, title, metadata_json FROM documents WHERE id = ?').get(docId) as Record<string, string>;
    assert.equal(recoveredRow.id, docId);
    assert.equal(recoveredRow.title, 'Preload (cardiology)');
    const recoveredMeta = JSON.parse(recoveredRow.metadata_json);
    assert.equal(recoveredMeta.metadataStatus, 'recovered');
    assert.equal(recoveredMeta.sourceUrl, 'https://en.wikipedia.org/wiki/Preload_(cardiology)');

    const chkRow = db.prepare('SELECT id FROM document_chunks WHERE id = ?').get(chunkId) as Record<string, string>;
    assert.equal(chkRow.id, chunkId);

    const unrecRow = db.prepare('SELECT title, metadata_json FROM documents WHERE id = ?').get(unrecDocId) as Record<string, string>;
    assert.equal(unrecRow.title, 'Metadata unavailable');
    assert.equal(JSON.parse(unrecRow.metadata_json).metadataStatus, 'unavailable');
  } finally {
    cleanup();
  }
});

test('duplicate document ingestion returns existing doc without inserting duplicate row', async () => {
  const { userId, cleanup } = createTempUser('rag_dedup');
  try {
    const first = await ingestDocumentWithDuplicateCheck({
      userId,
      title: 'Nitroglycerin and Preload',
      mimeType: 'text/markdown',
      sourceUrl: 'https://en.wikipedia.org/wiki/Nitroglycerin',
      rawContent: '# Nitroglycerin\nNitrates cause venodilation, reducing venous return and ventricular preload.',
    });
    assert.equal(first.duplicate, false);

    const secondByHash = await ingestDocumentWithDuplicateCheck({
      userId,
      title: 'Nitroglycerin duplicate paste',
      mimeType: 'text/plain',
      rawContent: '# Nitroglycerin\nNitrates cause venodilation, reducing venous return and ventricular preload.',
    });
    assert.equal(secondByHash.duplicate, true);
    assert.equal(secondByHash.document.id, first.document.id);

    const secondByUrl = await ingestDocumentWithDuplicateCheck({
      userId,
      title: 'Nitroglycerin updated copy',
      mimeType: 'text/plain',
      sourceUrl: 'https://en.wikipedia.org/wiki/Nitroglycerin#Cardiac_effects',
      rawContent: 'Slightly different phrasing about nitrate venodilation and myocardial oxygen demand.',
    });
    assert.equal(secondByUrl.duplicate, true);
    assert.equal(secondByUrl.document.id, first.document.id);

    const count = Number(
      getDb().prepare('SELECT COUNT(*) as n FROM documents WHERE user_id = ?').get(userId)?.n ?? 0
    );
    assert.equal(count, 1);
  } finally {
    cleanup();
  }
});

test('structure-aware chunker keeps headings attached, tracks subsections, and preserves tables', () => {
  const doc = [
    '# Right Ventricular Infarction',
    '## ECG Findings',
    'ST elevation in right-sided precordial lead V4R is sensitive and specific for right ventricular myocardial infarction.',
    '| Lead | Finding | Sensitivity |',
    '| --- | --- | --- |',
    '| V4R | ST elevation >= 1 mm | High |',
    '| II, III, aVF | Inferior ST elevation | Present |',
    '## Management',
    'Maintain adequate preload with intravenous fluids and avoid nitrates which reduce venous return.',
  ].join('\n');

  const chunks = chunkText(doc, 260, 40);
  assert.ok(chunks.length >= 2);
  assert.equal(chunks[0].sectionTitle, 'Right Ventricular Infarction');
  const tableChunk = chunks.find((c) => c.content.includes('| V4R |'));
  assert.ok(tableChunk, 'Table should remain inside a chunk');
  assert.ok(tableChunk!.content.includes('| II, III, aVF |'), 'Table rows should stay together');
  assert.equal(tableChunk!.subsectionTitle, 'ECG Findings');
});

test('clinical query expansion expands cardiology abbreviations bidirectionally', () => {
  const exp = expandClinicalQuery('right ventricular MI and V4R', true);
  assert.ok(exp.expandedTerms.length > 0);
  assert.ok(
    exp.expandedTerms.some((t) => t.includes('myocardial infarction') || t.includes('rvmi') || t.includes('right-sided ecg')),
    `Expected clinical expansion terms, got: ${exp.expandedTerms.join(', ')}`
  );
});

test('full-index search scans beyond 500 chunks and retrieves chunk index 550', async () => {
  const { userId, cleanup } = createTempUser('rag_fullscan');
  try {
    const db = getDb();
    const docId = newId('doc');
    const now = new Date().toISOString();
    const totalChunks = 560;

    db.prepare(
      'INSERT INTO documents (id, user_id, title, mime_type, file_size, chunk_count, embedding_method, content_hash, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(docId, userId, 'Large Cardiology Compendium', 'text/markdown', 120000, totalChunks, 'lexical-tfidf', 'hash_large', '{}', now);

    const insertChunk = db.prepare(
      'INSERT INTO document_chunks (id, document_id, user_id, chunk_index, content, token_estimate, embedding_json, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)'
    );

    let targetChunkId = '';
    for (let i = 0; i < totalChunks; i++) {
      const cid = newId('chk');
      const isTarget = i === 550;
      if (isTarget) targetChunkId = cid;
      const body = isTarget
        ? 'Right-sided precordial lead V4R ST elevation confirms acute right ventricular myocardial infarction with nitrate sensitivity.'
        : `General background anatomy entry ${i} covering atrium, ventricle, myocardium, valve, and coronary artery physiology.`;
      insertChunk.run(cid, docId, userId, i, body, 20, '{}', now);
    }

    const legacyResults = legacySearchUserDocuments(userId, 'V4R right ventricular infarction', 8);
    assert.equal(
      legacyResults.some((r) => r.chunkId === targetChunkId),
      false,
      'Legacy LIMIT 500 baseline should miss chunk 550'
    );

    const fullRes = await searchUserDocumentsDetailed(userId, 'V4R right ventricular infarction', {
      topK: 8,
      includeVectors: false,
    });
    assert.equal(fullRes.totalChunksScanned, totalChunks);
    assert.equal(fullRes.completeScan, true);
    assert.equal(fullRes.results[0]?.chunkId, targetChunkId);
    assert.equal(fullRes.results[0]?.chunkIndex, 550);

    const coverage = await verifyIndexCoverage(userId, 'V4R right ventricular infarction', 8);
    assert.equal(coverage.status, 'FOUND');
    assert.equal(coverage.chunksScanned, totalChunks);
    assert.equal(coverage.completeScan, true);

    const absentCov = await verifyIndexCoverage(userId, 'subspace hyperdrive plasma manifold', 8);
    assert.equal(absentCov.status, 'ABSENT');
    assert.equal(absentCov.completeScan, true);
  } finally {
    cleanup();
  }
});

test('document_search tool supports all 6 actions and paginates beyond 50 docs', async () => {
  const { userId, cleanup } = createTempUser('rag_tool');
  try {
    const db = getDb();
    const now = new Date().toISOString();
    let sampleDocId = '';
    const insertDoc = db.prepare(
      'INSERT INTO documents (id, user_id, title, mime_type, file_size, chunk_count, embedding_method, content_hash, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertChunk = db.prepare(
      'INSERT INTO document_chunks (id, document_id, user_id, chunk_index, content, token_estimate, embedding_json, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)'
    );

    for (let i = 0; i < 61; i++) {
      const did = newId('doc');
      if (i === 10) sampleDocId = did;
      insertDoc.run(did, userId, `Cardiology Note ${i}`, 'text/markdown', 100, 3, 'lexical-tfidf', `h_${i}`, '{}', now);
      for (let c = 0; c < 3; c++) {
        const text =
          i === 10 && c === 1
            ? 'Primary percutaneous coronary intervention (PCI) restores reperfusion within 90 minutes in acute STEMI.'
            : `Cardiology note ${i} chunk ${c} describing cardiac physiology.`;
        insertChunk.run(newId('chk'), did, userId, c, text, 15, '{}', now);
      }
    }

    const listRes = (await documentTool.execute({ action: 'list', limit: 60, offset: 0 }, { userId })) as {
      totalDocuments: number;
      returnedCount: number;
      hasMore: boolean;
    };
    assert.equal(listRes.totalDocuments, 61);
    assert.equal(listRes.returnedCount, 60);
    assert.equal(listRes.hasMore, true);

    const searchDoc = (await documentTool.execute(
      { action: 'search_document', documentId: sampleDocId, query: 'primary PCI reperfusion', topK: 5 },
      { userId }
    )) as { results: Array<{ chunkIndex: number; documentId: string }> };
    assert.equal(searchDoc.results[0]?.documentId, sampleDocId);
    assert.equal(searchDoc.results[0]?.chunkIndex, 1);

    const getDoc = (await documentTool.execute(
      { action: 'get_document', documentId: sampleDocId },
      { userId }
    )) as { chunks: Array<{ chunkIndex: number }> };
    assert.equal(getDoc.chunks.length, 3);
    assert.equal(getDoc.chunks[0].chunkIndex, 0);

    const getChunk = (await documentTool.execute(
      { action: 'get_chunk', documentId: sampleDocId, chunkIndex: 1, contextRadius: 1 },
      { userId }
    )) as { chunk: { chunkIndex: number }; surroundingChunks: Array<{ chunkIndex: number }> };
    assert.equal(getChunk.chunk.chunkIndex, 1);
    assert.deepEqual(
      getChunk.surroundingChunks.map((c) => c.chunkIndex),
      [0, 2]
    );

    const fullIdx = (await documentTool.execute(
      { action: 'search_full_index', query: 'primary PCI reperfusion', topK: 5 },
      { userId }
    )) as { coverage: { status: string; chunksScanned: number } };
    assert.equal(fullIdx.coverage.status, 'FOUND');
    assert.equal(fullIdx.coverage.chunksScanned, 183);
  } finally {
    cleanup();
  }
});

test('EvidenceRegistry and citation validator reject invalid IDs and off-by-one chunk indexes', () => {
  const registry = new EvidenceRegistry();
  registry.add([
    {
      chunkId: 'chk_11111111111111111111',
      documentId: 'doc_aaaaaaaaaaaaaaaaaaaa',
      documentTitle: 'Primary PCI',
      chunkIndex: 23,
      content: 'Primary angioplasty restores coronary flow in acute myocardial infarction.',
      score: 0.91,
      method: 'hybrid',
    },
    {
      chunkId: 'chk_22222222222222222222',
      documentId: 'doc_bbbbbbbbbbbbbbbbbbbb',
      documentTitle: 'Right-sided ECG',
      chunkIndex: 4,
      content: 'Lead V4R detects right ventricular infarction.',
      score: 0.85,
      method: 'hybrid',
    },
  ]);

  const good = validateCitationsInText(
    'Reperfusion is achieved via PCI [doc_aaaaaaaaaaaaaaaaaaaa | chk_11111111111111111111 | chunk 23].',
    registry
  );
  assert.equal(good.validCount, 1);
  assert.equal(good.invalidCount, 0);

  const badOffByOne = validateCitationsInText(
    'Wrong index [doc_aaaaaaaaaaaaaaaaaaaa | chk_11111111111111111111 | chunk 24] and fake [doc_cccccccccccccccccccc | chk_99999999999999999999 | chunk 0] and mismatch [doc_aaaaaaaaaaaaaaaaaaaa | chk_22222222222222222222 | chunk 4].',
    registry
  );
  assert.equal(badOffByOne.invalidCount, 3);
  const reasons = new Set(badOffByOne.invalidReferences.map((r) => r.reason));
  assert.ok(reasons.has('chunk_index_mismatch'));
  assert.ok(reasons.has('unknown_document'));
  assert.ok(reasons.has('document_chunk_mismatch'));

  const fallback = buildFallbackEvidenceReport({
    query: 'primary PCI',
    chunks: registry.getAll(),
    reason: 'upstream empty output',
    strictEvidenceMode: true,
  });
  assert.ok(fallback.includes('[doc_aaaaaaaaaaaaaaaaaaaa | chk_11111111111111111111 | chunk 23]'));
  assert.ok(fallback.includes('Strict indexed-only mode is active'));
});

test('strictEvidenceMode suppresses user memory and enforces 0-based citations in context prompt', () => {
  const ctx = buildContextWindow({
    userSystemPrompt: '',
    history: [{ role: 'user', content: 'Explain V4R findings' }],
    memories: [
      {
        id: 'mem_1',
        userId: 'usr_1',
        conversationId: null,
        category: 'preference',
        content: 'SHOULD_NOT_APPEAR_IN_STRICT_MODE',
        tags: [],
        relevanceScore: 1,
        expiresAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    retrievedChunks: [
      {
        chunkId: 'chk_1234567890abcdef1234',
        documentId: 'doc_1234567890abcdef1234',
        documentTitle: 'ECG Interpretation',
        sectionTitle: 'Right-sided Leads',
        chunkIndex: 7,
        content: 'ST elevation in V4R strongly predicts RV infarction.',
        score: 0.9,
        method: 'hybrid',
      },
    ],
    contextWindow: 32000,
    reserveOutputTokens: 4096,
    strictEvidenceMode: true,
  });

  assert.equal(ctx.systemInstruction.includes('SHOULD_NOT_APPEAR_IN_STRICT_MODE'), false);
  assert.ok(ctx.systemInstruction.includes('STRICT INDEXED-ONLY EVIDENCE MODE'));
  assert.ok(ctx.systemInstruction.includes('[NOT FOUND IN INDEX]'));
  assert.ok(ctx.systemInstruction.includes('doc_1234567890abcdef1234 | chk_1234567890abcdef1234 | chunk 7'));
});

test('12-topic cardiology retrieval benchmark improves over legacy LIMIT 500 baseline', async () => {
  const report = await runCardiologyRetrievalBenchmark({ k: 5 });
  const mrrDiffs = report.queryResults.filter(
    (q) => (q.hybridTopRank ?? 99) > (q.baselineTopRank ?? 99)
  );
  console.log(
    'BENCHMARK_REPORT_JSON=' +
      JSON.stringify({
        mode: report.mode,
        corpusDocuments: report.corpusDocuments,
        corpusChunks: report.corpusChunks,
        k: report.k,
        baseline: report.baseline,
        hybrid: report.hybrid,
        mrrDiffs,
      })
  );
  assert.equal(report.mode, 'synthetic_fixture');
  assert.ok(report.queryResults.length >= 12);
  assert.ok(report.hybrid.ndcgAtK <= 1 && report.baseline.ndcgAtK <= 1, 'NDCG@K must be <= 1');
  assert.ok(
    report.hybrid.recallAtK >= report.baseline.recallAtK,
    `Hybrid recall (${report.hybrid.recallAtK}) should be >= baseline (${report.baseline.recallAtK})`
  );
  assert.ok(
    report.hybrid.precisionAtK >= report.baseline.precisionAtK,
    `Hybrid precision (${report.hybrid.precisionAtK}) should be >= baseline (${report.baseline.precisionAtK})`
  );
  assert.equal(report.hybrid.citationAccuracy, 1);
  assert.equal(report.hybrid.duplicateRate, 0);
});
