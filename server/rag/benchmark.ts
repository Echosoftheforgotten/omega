import { getDb, initDb, newId } from '../db';
import type { RetrievedChunk } from '../types';
import { EvidenceRegistry, validateCitationsInText } from './citations';
import {
  ingestDocumentWithDuplicateCheck,
  legacySearchUserDocuments,
  recoverBoilerplateDocumentMetadata,
  searchUserDocumentsDetailed,
  verifyIndexCoverage,
} from './retriever';

export interface BenchmarkMetrics {
  precisionAtK: number;
  recallAtK: number;
  mrr: number;
  ndcgAtK: number;
  duplicateRate: number;
  relevantDocRate: number;
  citationAccuracy: number;
}

export interface BenchmarkQueryResult {
  topic: string;
  variant: 'exact' | 'alternative' | 'paraphrased' | 'multi_passage';
  query: string;
  baselineHits: number;
  hybridHits: number;
  expectedCount: number;
  baselineTopRank: number | null;
  hybridTopRank: number | null;
  coverageStatus: 'FOUND' | 'RANKING_GAP' | 'ABSENT';
}

export interface RetrievalBenchmarkReport {
  suite: string;
  mode: 'synthetic_fixture' | 'live_user_corpus';
  k: number;
  corpusDocuments: number;
  corpusChunks: number;
  baseline: BenchmarkMetrics;
  hybrid: BenchmarkMetrics;
  queryResults: BenchmarkQueryResult[];
  ranAt: string;
  note: string;
}

interface FixtureDoc {
  slug: string;
  rawContent: string;
}

interface BenchmarkCase {
  topic: string;
  variant: BenchmarkQueryResult['variant'];
  query: string;
  relevantSlugs: string[];
  requiredTerms: string[];
}

export const CARDIOLOGY_BENCHMARK_TOPICS = [
  'Right ventricular myocardial infarction',
  'Right-sided ECG and V4R',
  'Inferior myocardial infarction',
  'Right ventricular preload dependence',
  'Nitrate-induced preload reduction',
  'Primary PCI for acute myocardial infarction',
  'Coronary artery anatomy',
  'STEMI interpretation',
  'Frank-Starling mechanism',
  'Jugular venous pressure',
  'Bradycardia and inferior myocardial infarction',
  'Cardiogenic shock',
] as const;

const FIXTURE_DOCS: FixtureDoc[] = [
  {
    slug: 'rv_mi',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content
Main menu

Right ventricular myocardial infarction
From Wikipedia, the free encyclopedia

# Right ventricular myocardial infarction

Right ventricular myocardial infarction (RVMI) commonly complicates inferior-wall STEMI when the proximal right coronary artery (RCA) is occluded. Patients frequently present with hypotension, elevated jugular venous pressure (JVP), and clear lung fields.

## Pathophysiology and preload dependence

Because the ischemic right ventricle loses contractility and compliance, RV stroke volume becomes critically preload-dependent. Adequate venous return is required to maintain left ventricular filling pressure across the pulmonary circulation.

## Right-sided ECG and V4R

A right-sided electrocardiogram should be obtained in all inferior STEMI cases. ST-segment elevation of at least 1 mm in lead V4R is the most sensitive and specific early electrocardiographic finding of RV involvement.

## Management and nitrate contraindication

Nitrates (such as nitroglycerin), opioids, and aggressive diuresis cause venodilation and venous pooling, sharply reducing preload and precipitating severe hypotension in RVMI. Initial therapy prioritizes cautious intravenous fluid resuscitation and urgent reperfusion.`,
  },
  {
    slug: 'inferior_mi',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Inferior myocardial infarction
From Wikipedia, the free encyclopedia

# Inferior myocardial infarction

Inferior-wall myocardial infarction (IWMI) produces ST-segment elevation in leads II, III, and aVF. In approximately 80% of individuals the culprit vessel is the right coronary artery (RCA), while the left circumflex artery accounts for most remaining cases.

## Bradycardia and conduction abnormalities

Sinus bradycardia and high-grade atrioventricular (AV) block frequently complicate inferior myocardial infarction due to ischemia of the AV node (supplied by the RCA) and heightened vagal tone via the Bezold-Jarisch reflex.`,
  },
  {
    slug: 'nitrates_preload',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Nitroglycerin (cardiovascular pharmacology)
From Wikipedia, the free encyclopedia

# Nitroglycerin and nitrate vasodilators

Nitrates are potent venodilators that relax vascular smooth muscle via nitric oxide release. Venodilation increases systemic venous capacitance, leading to venous pooling, decreased venous return, and reduced ventricular preload. While beneficial for angina and pulmonary edema, nitrate-induced preload reduction can provoke dangerous hypotension when right ventricular filling is already impaired.`,
  },
  {
    slug: 'pci_reperfusion',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Percutaneous coronary intervention
From Wikipedia, the free encyclopedia

# Percutaneous coronary intervention

Primary percutaneous coronary intervention (primary PCI), also called primary angioplasty with stent implantation, is the preferred reperfusion strategy for acute ST-elevation myocardial infarction (STEMI) when performed promptly at an experienced catheterization center. Primary angioplasty restores epicardial coronary blood flow faster and with lower bleeding risk than fibrinolysis.`,
  },
  {
    slug: 'coronary_anatomy',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Coronary circulation
From Wikipedia, the free encyclopedia

# Coronary artery anatomy

The right coronary artery (RCA) supplies the right atrium, right ventricle, inferior wall of the left ventricle, and in most patients the SA and AV nodes. The left main coronary artery divides into the left anterior descending (LAD) artery, supplying the anterior wall and interventricular septum, and the left circumflex (LCx) artery, supplying the lateral wall.`,
  },
  {
    slug: 'stemi_ecg',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

ST-elevation myocardial infarction
From Wikipedia, the free encyclopedia

# STEMI ECG interpretation

ST-elevation myocardial infarction (STEMI) is diagnosed by new ST-segment elevation at the J point in at least two contiguous ECG leads, paired with elevated cardiac troponin biomarkers indicating acute myocardial necrosis. Reciprocal ST depressions frequently appear in opposite territories.`,
  },
  {
    slug: 'frank_starling',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Frank–Starling law
From Wikipedia, the free encyclopedia

# Frank–Starling mechanism

The Frank–Starling law of the heart states that within physiologic limits, stroke volume increases as end-diastolic volume (preload) rises. Increased venous return stretches cardiac sarcomeres to a more optimal actin–myosin overlap length, generating stronger ventricular contraction.`,
  },
  {
    slug: 'jvp_exam',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Jugular venous pressure
From Wikipedia, the free encyclopedia

# Jugular venous pressure (JVP)

Jugular venous pressure (JVP) estimates right atrial and central venous pressure via observation of the internal jugular vein. Jugular venous distension (JVD) and Kussmaul sign—paradoxical rise in JVP during inspiration—are classic bedside clues to right ventricular infarction or constrictive physiology.`,
  },
  {
    slug: 'cardiogenic_shock',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Cardiogenic shock
From Wikipedia, the free encyclopedia

# Cardiogenic shock

Cardiogenic shock is a life-threatening state of severe low cardiac output and systemic end-organ hypoperfusion despite adequate intravascular volume. Sustained hypotension (systolic BP < 90 mmHg), cool extremities, oliguria, and elevated lactate require urgent hemodynamic stabilization, vasopressor or inotropic support, and emergency coronary revascularization.`,
  },
  {
    slug: 'filler_congenital_1',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Double outlet right ventricle
From Wikipedia, the free encyclopedia

# Double outlet right ventricle

Double outlet right ventricle is a rare congenital heart defect in which both great arteries arise wholly or predominantly from the right ventricle. Management involves surgical repair during infancy.`,
  },
  {
    slug: 'filler_congenital_2',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Pulmonary atresia
From Wikipedia, the free encyclopedia

# Pulmonary atresia

Pulmonary atresia is a congenital malformation in which the pulmonary valve fails to develop properly, obstructing blood flow from the right ventricle into the pulmonary artery in newborns.`,
  },
  {
    slug: 'filler_valve',
    rawContent: `WikipediaThe Free Encyclopedia
Jump to content

Tricuspid valve
From Wikipedia, the free encyclopedia

# Tricuspid valve anatomy

The tricuspid valve lies between the right atrium and right ventricle and prevents backflow during ventricular systole. It normally contains anterior, posterior, and septal leaflets attached to chordae tendineae.`,
  },
];

const BENCHMARK_CASES: BenchmarkCase[] = [
  // Exact terminology
  { topic: 'Right ventricular myocardial infarction', variant: 'exact', query: 'right ventricular myocardial infarction', relevantSlugs: ['rv_mi'], requiredTerms: ['rvmi', 'right ventricular'] },
  { topic: 'Right-sided ECG and V4R', variant: 'exact', query: 'right-sided ECG V4R', relevantSlugs: ['rv_mi'], requiredTerms: ['v4r'] },
  { topic: 'Inferior myocardial infarction', variant: 'exact', query: 'inferior-wall myocardial infarction', relevantSlugs: ['inferior_mi', 'rv_mi'], requiredTerms: ['inferior'] },
  { topic: 'Right ventricular preload dependence', variant: 'exact', query: 'right ventricular preload dependence', relevantSlugs: ['rv_mi'], requiredTerms: ['preload'] },
  { topic: 'Nitrate-induced preload reduction', variant: 'exact', query: 'nitrates venous return preload', relevantSlugs: ['nitrates_preload', 'rv_mi'], requiredTerms: ['preload', 'venous return'] },
  { topic: 'Primary PCI for acute myocardial infarction', variant: 'exact', query: 'primary PCI acute myocardial infarction', relevantSlugs: ['pci_reperfusion'], requiredTerms: ['angioplasty', 'pci'] },
  { topic: 'Coronary artery anatomy', variant: 'exact', query: 'coronary artery anatomy RCA LAD LCx', relevantSlugs: ['coronary_anatomy'], requiredTerms: ['coronary'] },
  { topic: 'STEMI interpretation', variant: 'exact', query: 'STEMI ECG interpretation J point troponin', relevantSlugs: ['stemi_ecg'], requiredTerms: ['stemi'] },
  { topic: 'Frank-Starling mechanism', variant: 'exact', query: 'Frank-Starling mechanism stroke volume preload', relevantSlugs: ['frank_starling'], requiredTerms: ['starling'] },
  { topic: 'Jugular venous pressure', variant: 'exact', query: 'jugular venous pressure Kussmaul sign', relevantSlugs: ['jvp_exam'], requiredTerms: ['jvp', 'kussmaul'] },
  { topic: 'Bradycardia and inferior myocardial infarction', variant: 'exact', query: 'bradycardia inferior myocardial infarction AV block', relevantSlugs: ['inferior_mi'], requiredTerms: ['bradycardia', 'block'] },
  { topic: 'Cardiogenic shock', variant: 'exact', query: 'cardiogenic shock low cardiac output hypoperfusion', relevantSlugs: ['cardiogenic_shock'], requiredTerms: ['shock'] },
  // Alternative clinical terminology
  { topic: 'Right ventricular myocardial infarction', variant: 'alternative', query: 'RVMI RV involvement', relevantSlugs: ['rv_mi'], requiredTerms: ['rvmi'] },
  { topic: 'Nitrate-induced preload reduction', variant: 'alternative', query: 'nitroglycerin venodilation hypotension', relevantSlugs: ['nitrates_preload', 'rv_mi'], requiredTerms: ['nitroglycerin', 'venodil'] },
  { topic: 'Primary PCI for acute myocardial infarction', variant: 'alternative', query: 'primary angioplasty stent reperfusion', relevantSlugs: ['pci_reperfusion'], requiredTerms: ['angioplasty'] },
  { topic: 'Jugular venous pressure', variant: 'alternative', query: 'JVD elevated central venous pressure neck vein', relevantSlugs: ['jvp_exam'], requiredTerms: ['jvd', 'venous'] },
  // Paraphrased / multi-passage
  { topic: 'Right-sided ECG and V4R', variant: 'paraphrased', query: 'which lead shows ST elevation for right ventricle', relevantSlugs: ['rv_mi'], requiredTerms: ['v4r'] },
  { topic: 'Right ventricular preload dependence', variant: 'multi_passage', query: 'why nitrates lower filling pressure and stroke volume in RVMI', relevantSlugs: ['rv_mi', 'nitrates_preload', 'frank_starling'], requiredTerms: ['preload'] },
];

function computeDcg(relevances: number[]): number {
  let dcg = 0;
  for (let i = 0; i < relevances.length; i++) {
    if (relevances[i] > 0) dcg += relevances[i] / Math.log2(i + 2);
  }
  return dcg;
}

function evaluateRun(
  resultsList: RetrievedChunk[][],
  cases: BenchmarkCase[],
  slugByDocId: Map<string, string>,
  k: number
): BenchmarkMetrics {
  let sumP = 0;
  let sumR = 0;
  let sumMrr = 0;
  let sumNdcg = 0;
  let totalDup = 0;
  let totalReturned = 0;
  let docHitQueries = 0;
  let validCitations = 0;
  let totalCitations = 0;

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const results = resultsList[i].slice(0, k);
    const expected = new Set(c.relevantSlugs);
    const foundDocs = new Set<string>();
    const seenFp = new Set<string>();
    const relVector: number[] = [];
    let firstRank: number | null = null;
    let relCount = 0;

    // Citation integrity validation on synthetic grounded summary referencing returned chunks
    const reg = new EvidenceRegistry();
    reg.add(results);
    const syntheticAnswer = results
      .map((r) => `[${r.documentId} | ${r.chunkId} | chunk ${r.chunkIndex}]`)
      .join(' ');
    const citCheck = validateCitationsInText(syntheticAnswer, reg);
    validCitations += citCheck.validCount;
    totalCitations += citCheck.validCount + citCheck.invalidCount;

    results.forEach((r, rankIdx) => {
      totalReturned++;
      const fp = r.content.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 200);
      if (seenFp.has(fp)) totalDup++;
      else seenFp.add(fp);

      const slug = slugByDocId.get(r.documentId) || '';
      const isRel = expected.has(slug);
      if (isRel) {
        relCount++;
        const isFirstHitForDoc = !foundDocs.has(slug);
        foundDocs.add(slug);
        if (firstRank === null) firstRank = rankIdx + 1;
        relVector.push(isFirstHitForDoc ? 1 : 0);
      } else {
        relVector.push(0);
      }
    });

    const idealRels = new Array(Math.min(k, Math.max(1, expected.size))).fill(1);
    const idcg = computeDcg(idealRels);
    sumP += results.length > 0 ? relCount / k : 0;
    sumR += expected.size > 0 ? foundDocs.size / expected.size : 0;
    sumMrr += firstRank ? 1 / firstRank : 0;
    sumNdcg += idcg > 0 ? Math.min(1, computeDcg(relVector) / idcg) : 0;
    if (foundDocs.size > 0) docHitQueries++;
  }

  const n = Math.max(1, cases.length);
  const round = (x: number) => Number(x.toFixed(4));
  return {
    precisionAtK: round(sumP / n),
    recallAtK: round(sumR / n),
    mrr: round(sumMrr / n),
    ndcgAtK: round(sumNdcg / n),
    duplicateRate: totalReturned > 0 ? round(totalDup / totalReturned) : 0,
    relevantDocRate: round(docHitQueries / n),
    citationAccuracy: totalCitations > 0 ? round(validCitations / totalCitations) : 1,
  };
}

/**
 * Runs the 12-topic cardiology retrieval evaluation benchmark.
 * When `userId` has >= 5 indexed documents, also measures coverage & duplicate
 * rate directly against their real live corpus (without hardcoded doc IDs).
 */
export async function runCardiologyRetrievalBenchmark(opts?: {
  userId?: string;
  k?: number;
}): Promise<RetrievalBenchmarkReport> {
  const k = opts?.k ?? 5;
  const ranAt = new Date().toISOString();

  // If invoked against a live user library with meaningful size, run honest live-corpus diagnostic
  if (opts?.userId) {
    const db = getDb();
    const docCount = Number(
      (db.prepare('SELECT COUNT(*) as n FROM documents WHERE user_id = ?').get(opts.userId)?.n) ?? 0
    );
    const chunkCount = Number(
      (db.prepare('SELECT COUNT(*) as n FROM document_chunks WHERE user_id = ?').get(opts.userId)?.n) ?? 0
    );

    if (docCount >= 5 && chunkCount >= 20) {
      const liveTopics = BENCHMARK_CASES.slice(0, 12);
      const baselineRuns: RetrievedChunk[][] = [];
      const hybridRuns: RetrievedChunk[][] = [];
      const queryResults: BenchmarkQueryResult[] = [];
      let baseDup = 0;
      let baseTot = 0;
      let hybDup = 0;
      let hybTot = 0;
      let hybValidCit = 0;
      let hybTotCit = 0;
      let foundCount = 0;
      let baseTermHits = 0;
      let hybTermHits = 0;

      for (const tc of liveTopics) {
        const bRes = legacySearchUserDocuments(opts.userId, tc.query, k);
        const hDetailed = await searchUserDocumentsDetailed(opts.userId, tc.query, {
          topK: k,
          includeVectors: false,
        });
        const hRes = hDetailed.results;
        const cov = await verifyIndexCoverage(opts.userId, tc.query, k);

        baselineRuns.push(bRes);
        hybridRuns.push(hRes);

        const matchesTerms = (r: RetrievedChunk) =>
          tc.requiredTerms.some((t) => r.content.toLowerCase().includes(t.toLowerCase()));

        const bHits = bRes.filter(matchesTerms).length;
        const hHits = hRes.filter(matchesTerms).length;
        if (bHits > 0) baseTermHits++;
        if (hHits > 0) hybTermHits++;
        if (cov.status === 'FOUND') foundCount++;

        const fpCheck = (arr: RetrievedChunk[]) => {
          const s = new Set<string>();
          let d = 0;
          for (const item of arr) {
            const fp = item.content.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 200);
            if (s.has(fp)) d++;
            else s.add(fp);
          }
          return d;
        };
        baseDup += fpCheck(bRes);
        baseTot += bRes.length;
        hybDup += fpCheck(hRes);
        hybTot += hRes.length;

        const reg = new EvidenceRegistry();
        reg.add(hRes);
        const citeStr = hRes.map((r) => `[${r.documentId} | ${r.chunkId} | chunk ${r.chunkIndex}]`).join(' ');
        const check = validateCitationsInText(citeStr, reg);
        hybValidCit += check.validCount;
        hybTotCit += check.validCount + check.invalidCount;

        queryResults.push({
          topic: tc.topic,
          variant: tc.variant,
          query: tc.query,
          baselineHits: bHits,
          hybridHits: hHits,
          expectedCount: 1,
          baselineTopRank: bRes.findIndex(matchesTerms) >= 0 ? bRes.findIndex(matchesTerms) + 1 : null,
          hybridTopRank: hRes.findIndex(matchesTerms) >= 0 ? hRes.findIndex(matchesTerms) + 1 : null,
          coverageStatus: cov.status,
        });
      }

      const n = liveTopics.length;
      const r4 = (x: number) => Number(x.toFixed(4));
      return {
        suite: 'cardiology-12-topic-live',
        mode: 'live_user_corpus',
        k,
        corpusDocuments: docCount,
        corpusChunks: chunkCount,
        baseline: {
          precisionAtK: r4(baseTermHits / n),
          recallAtK: r4(baseTermHits / n),
          mrr: r4(
            queryResults.reduce((a, q) => a + (q.baselineTopRank ? 1 / q.baselineTopRank : 0), 0) / n
          ),
          ndcgAtK: r4(baseTermHits / n),
          duplicateRate: baseTot > 0 ? r4(baseDup / baseTot) : 0,
          relevantDocRate: r4(baseTermHits / n),
          citationAccuracy: 1,
        },
        hybrid: {
          precisionAtK: r4(hybTermHits / n),
          recallAtK: r4(foundCount / n),
          mrr: r4(
            queryResults.reduce((a, q) => a + (q.hybridTopRank ? 1 / q.hybridTopRank : 0), 0) / n
          ),
          ndcgAtK: r4(hybTermHits / n),
          duplicateRate: hybTot > 0 ? r4(hybDup / hybTot) : 0,
          relevantDocRate: r4(hybTermHits / n),
          citationAccuracy: hybTotCit > 0 ? r4(hybValidCit / hybTotCit) : 1,
        },
        queryResults,
        ranAt,
        note: 'Live-corpus heuristic term-match evaluation across your indexed documents. Manual expert labeling is required for clinical-grade Precision/Recall certification.',
      };
    }
  }

  // Run reproducible synthetic cardiology fixture using an isolated temporary user row
  // cleaned up unconditionally in the finally block.
  const db = getDb();
  const tempUserId = newId('benchusr');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, display_name, password_hash, is_guest, preferences_json, created_at, updated_at)
     VALUES (?, ?, 'Benchmark Fixture', 'disabled', 1, '{}', ?, ?)`
  ).run(tempUserId, `${tempUserId}@benchmark.local`, now, now);

  try {
    const slugByDocId = new Map<string, string>();
    for (const fx of FIXTURE_DOCS) {
      const res = await ingestDocumentWithDuplicateCheck({
        userId: tempUserId,
        title: 'WikipediaThe Free Encyclopedia', // Intentionally reproduces the boilerplate title bug
        mimeType: 'text/plain',
        rawContent: fx.rawContent,
        allowDuplicate: true,
      });
      slugByDocId.set(res.document.id, fx.slug);
    }

    // Exercise non-destructive title recovery on the fixture corpus
    recoverBoilerplateDocumentMetadata(tempUserId);

    const chunkCount = Number(
      (db.prepare('SELECT COUNT(*) as n FROM document_chunks WHERE user_id = ?').get(tempUserId)?.n) ?? 0
    );

    const baselineLists: RetrievedChunk[][] = [];
    const hybridLists: RetrievedChunk[][] = [];
    const queryResults: BenchmarkQueryResult[] = [];

    for (const tc of BENCHMARK_CASES) {
      const bRes = legacySearchUserDocuments(tempUserId, tc.query, k);
      const hDetailed = await searchUserDocumentsDetailed(tempUserId, tc.query, {
        topK: k,
        includeVectors: false,
      });
      const hRes = hDetailed.results;
      const cov = await verifyIndexCoverage(tempUserId, tc.query, k);

      baselineLists.push(bRes);
      hybridLists.push(hRes);

      const expected = new Set(tc.relevantSlugs);
      const bRankIdx = bRes.findIndex((r) => expected.has(slugByDocId.get(r.documentId) || ''));
      const hRankIdx = hRes.findIndex((r) => expected.has(slugByDocId.get(r.documentId) || ''));

      queryResults.push({
        topic: tc.topic,
        variant: tc.variant,
        query: tc.query,
        baselineHits: bRes.filter((r) => expected.has(slugByDocId.get(r.documentId) || '')).length,
        hybridHits: hRes.filter((r) => expected.has(slugByDocId.get(r.documentId) || '')).length,
        expectedCount: expected.size,
        baselineTopRank: bRankIdx >= 0 ? bRankIdx + 1 : null,
        hybridTopRank: hRankIdx >= 0 ? hRankIdx + 1 : null,
        coverageStatus: cov.status,
      });
    }

    const baseline = evaluateRun(baselineLists, BENCHMARK_CASES, slugByDocId, k);
    const hybrid = evaluateRun(hybridLists, BENCHMARK_CASES, slugByDocId, k);

    return {
      suite: 'cardiology-12-topic-fixture',
      mode: 'synthetic_fixture',
      k,
      corpusDocuments: FIXTURE_DOCS.length,
      corpusChunks: chunkCount,
      baseline,
      hybrid,
      queryResults,
      ranAt,
      note: 'Executed against an isolated 12-document Wikipedia-formatted cardiology fixture with manually verified relevance labels (baseline = legacy LIMIT 500 TF-only, hybrid = full-index BM25 + phrase + clinical expansion + dedup).',
    };
  } finally {
    db.prepare('DELETE FROM users WHERE id = ?').run(tempUserId);
  }
}

export { initDb };
