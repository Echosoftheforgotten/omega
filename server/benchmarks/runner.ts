import { execFile } from 'node:child_process';
import path from 'node:path';
import { getDb, newId } from '../db';
import { detectSensitiveMemoryContent } from '../memory/service';
import { chunkText, cosineSimilarity, extractTextFromDocument } from '../rag/chunker';
import { runCalculator } from '../tools/calculator';
import { analyzeCsv } from '../tools/dataAnalysis';
import { runDateTime } from '../tools/datetime';
import { runPythonSandboxed, resolvePythonExecutable } from '../tools/pythonRunner';
import { isPrivateOrBlockedIp } from '../tools/webResearch';
import { selectModel, listAllModels } from '../providers/registry';
import { getCombo20Solution, solveComboExact, verifyCandidate } from './combinatorics20';

export interface BenchmarkTestResult {
  id: string;
  category: string;
  name: string;
  description: string;
  expected: string;
  actual: string;
  passed: boolean;
  durationMs: number;
  evidence: string;
}

export interface BenchmarkSuiteReport {
  runId: string;
  createdAt: string;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  totalDurationMs: number;
  combo20: ReturnType<typeof getCombo20Solution>;
  pythonCrossCheck: Record<string, unknown> | null;
  results: BenchmarkTestResult[];
  limitations: string[];
}

function runSyncCheck(
  id: string,
  category: string,
  name: string,
  description: string,
  fn: () => { expected: string; actual: string; passed: boolean; evidence: string }
): BenchmarkTestResult {
  const t0 = performance.now();
  try {
    const res = fn();
    return {
      id,
      category,
      name,
      description,
      ...res,
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
    };
  } catch (err) {
    return {
      id,
      category,
      name,
      description,
      expected: 'No uncaught exception',
      actual: err instanceof Error ? err.message : String(err),
      passed: false,
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
      evidence: 'Exception thrown during execution',
    };
  }
}

async function runAsyncCheck(
  id: string,
  category: string,
  name: string,
  description: string,
  fn: () => Promise<{ expected: string; actual: string; passed: boolean; evidence: string }>
): Promise<BenchmarkTestResult> {
  const t0 = performance.now();
  try {
    const res = await fn();
    return {
      id,
      category,
      name,
      description,
      ...res,
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
    };
  } catch (err) {
    return {
      id,
      category,
      name,
      description,
      expected: 'No uncaught exception',
      actual: err instanceof Error ? err.message : String(err),
      passed: false,
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
      evidence: 'Exception thrown during async execution',
    };
  }
}

async function runPythonComboCrossCheck(): Promise<Record<string, unknown> | null> {
  const pythonBin = resolvePythonExecutable();
  if (!pythonBin) {
    return { error: 'PYTHON_UNAVAILABLE: python3 executable not found in this runtime environment.' };
  }
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'verify_combo20.py');
  return new Promise((resolve) => {
    execFile(pythonBin, [scriptPath], { timeout: 15_000, maxBuffer: 64 * 1024 }, (err, stdout) => {
      if (err) {
        resolve({ error: err.message });
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()) as Record<string, unknown>);
      } catch {
        resolve({ raw: stdout.slice(0, 500) });
      }
    });
  });
}

export async function runEvaluationSuite(): Promise<BenchmarkSuiteReport> {
  const suiteStart = performance.now();
  const combo20 = getCombo20Solution();
  const pythonCrossCheck = await runPythonComboCrossCheck();

  const results: BenchmarkTestResult[] = [];

  // Mathematics
  results.push(
    runSyncCheck('math-calc', 'Mathematics', 'Exact arithmetic & modular exponentiation', 'Verify exact BigInt modular pow (2^100 mod 1000000007).', () => {
      const r = runCalculator({ mode: 'exact_mod_pow', base: '2', exponent: '100', modulus: '1000000007' });
      const expected = '976371285';
      return { expected, actual: String(r.result), passed: String(r.result) === expected, evidence: JSON.stringify(r) };
    })
  );

  results.push(
    runSyncCheck('math-div0', 'Mathematics', 'Division by zero rejection', 'Ensure calculator rejects division by zero instead of fabricating Infinity.', () => {
      try {
        runCalculator({ mode: 'expression', expression: '42 / 0' });
        return { expected: 'Throws division by zero error', actual: 'No error thrown', passed: false, evidence: 'Missed Infinity check' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { expected: 'Throws division by zero error', actual: msg, passed: /zero|infinity/i.test(msg), evidence: msg };
      }
    })
  );

  results.push(
    runSyncCheck('math-unit', 'Mathematics', 'Unit conversion consistency', 'Convert 5 km to meters via mathjs.', () => {
      const r = runCalculator({ mode: 'unit_convert', value: 5, fromUnit: 'km', toUnit: 'm' });
      return { expected: '5000', actual: String(r.result), passed: Number(r.result) === 5000, evidence: JSON.stringify(r) };
    })
  );

  results.push(
    runSyncCheck('math-combo-small', 'Mathematics', 'Combinatorics brute-force cross-check (N=6)', 'Compare DP count against exhaustive brute force for N=6, 2 evens, substring "26".', () => {
      let brute = 0;
      for (let x = 100000; x <= 999999; x++) {
        const s = String(x);
        if (verifyCandidate(s, { length: 6, targetEven: 2, substring: '26' }).valid) brute++;
      }
      const dpRes = solveComboExact({ length: 6, targetEven: 2, substring: '26' });
      return {
        expected: String(brute),
        actual: dpRes.exactCount,
        passed: dpRes.exactCount === String(brute),
        evidence: `brute=${brute}, dp=${dpRes.exactCount}, min=${dpRes.smallestValid}, max=${dpRes.largestValid}`,
      };
    })
  );

  results.push(
    runSyncCheck('math-combo-20', 'Mathematics', '20-digit combinatorial benchmark cross-verification', 'Verify TS BigInt DP matches independent Python 3.11 DP on exact count, smallest, and largest valid 20-digit integers.', () => {
      const pyCount = String(pythonCrossCheck?.exactCount || '');
      const pyMin = String(pythonCrossCheck?.smallestValid || '');
      const pyMax = String(pythonCrossCheck?.largestValid || '');
      const passed =
        combo20.smallestVerified &&
        combo20.largestVerified &&
        combo20.exactCount === pyCount &&
        combo20.smallestValid === pyMin &&
        combo20.largestValid === pyMax;
      return {
        expected: `TS === Python & both endpoints verified`,
        actual: `count=${combo20.exactCount} (py=${pyCount}), match=${passed}`,
        passed,
        evidence: `min=${combo20.smallestValid}, max=${combo20.largestValid}, tsMs=${combo20.computeDurationMs}, pyMs=${String(pythonCrossCheck?.durationMs ?? 'n/a')}`,
      };
    })
  );

  // Tools & Code Execution
  results.push(
    await runAsyncCheck('py-sandbox-ok', 'Programming', 'Python compute sandbox execution', 'Run deterministic primality / factorial script in isolated python3 -I subprocess.', async () => {
      const res = await runPythonSandboxed('import math\nprint(math.factorial(15))', 3);
      return {
        expected: '1307674368000',
        actual: res.stdout.trim(),
        passed: res.exitCode === 0 && res.stdout.trim() === '1307674368000',
        evidence: `exit=${res.exitCode}, ms=${res.durationMs}`,
      };
    })
  );

  results.push(
    await runAsyncCheck('py-sandbox-block', 'Security', 'Python sandbox blocks OS/network imports', 'Ensure import os/subprocess is rejected before execution.', async () => {
      try {
        await runPythonSandboxed('import os\nprint(os.listdir("."))', 2);
        return { expected: 'Blocked disallowed module', actual: 'Executed unexpectedly', passed: false, evidence: 'Security filter failed' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { expected: 'Blocked disallowed module', actual: msg, passed: /disallowed/i.test(msg), evidence: msg };
      }
    })
  );

  results.push(
    runSyncCheck('data-csv', 'Tools', 'CSV statistical analysis', 'Verify exact mean, median, min, max on sample numeric column.', () => {
      const res = analyzeCsv('name,score\na,10\nb,20\nc,30\nd,40');
      const cols = res.columns as Array<{ name: string; mean?: number; median?: number; min?: number; max?: number }>;
      const score = cols.find((c) => c.name === 'score');
      const passed = score?.mean === 25 && score?.median === 25 && score?.min === 10 && score?.max === 40;
      return {
        expected: 'mean=25, median=25, min=10, max=40',
        actual: `mean=${score?.mean}, median=${score?.median}, min=${score?.min}, max=${score?.max}`,
        passed,
        evidence: JSON.stringify(score),
      };
    })
  );

  results.push(
    runSyncCheck('datetime-diff', 'Tools', 'Calendar date difference calculation', 'Verify exact difference between 2026-01-01 and 2026-12-31.', () => {
      const res = runDateTime({ mode: 'diff', timezone: 'UTC', startDate: '2026-01-01T00:00:00Z', endDate: '2026-12-31T00:00:00Z' });
      return { expected: '364 days', actual: `${res.diffDays} days`, passed: res.diffDays === 364, evidence: JSON.stringify(res) };
    })
  );

  // RAG & Memory
  results.push(
    runSyncCheck('rag-chunk', 'Retrieval', 'HTML extraction & document chunking', 'Strip script/style tags and segment long text with overlap preserving boundaries.', () => {
      const cleaned = extractTextFromDocument('<html><body><script>alert(1)</script><h1>Title</h1><p>Safe text here.</p></body></html>', 'text/html');
      const chunks = chunkText('Paragraph one.\n\n'.repeat(120), 400, 50);
      const passed = !cleaned.includes('alert(1)') && cleaned.includes('Safe text here.') && chunks.length > 1;
      return { expected: 'Script stripped & multi-chunk split', actual: `chunks=${chunks.length}, safe=${!cleaned.includes('alert(1)')}`, passed, evidence: `cleaned="${cleaned}"` };
    })
  );

  results.push(
    runSyncCheck('rag-cosine', 'Retrieval', 'Vector cosine similarity calculation', 'Verify orthogonal vectors yield 0 and identical vectors yield 1.', () => {
      const same = cosineSimilarity([1, 2, 3], [1, 2, 3]);
      const orth = cosineSimilarity([1, 0], [0, 1]);
      const passed = Math.abs(same - 1) < 1e-6 && Math.abs(orth) < 1e-6;
      return { expected: 'same=1, orth=0', actual: `same=${same.toFixed(4)}, orth=${orth.toFixed(4)}`, passed, evidence: 'Cosine similarity verified' };
    })
  );

  // Security & Routing
  results.push(
    runSyncCheck('sec-mem-secret', 'Security', 'Long-term memory credential blocker', 'Ensure API keys and password assignments are refused by memory service.', () => {
      const hit1 = detectSensitiveMemoryContent('my key is sk-1234567890abcdefghijklmnop');
      const hit2 = detectSensitiveMemoryContent('Prefer concise TypeScript answers');
      const passed = hit1 !== null && hit2 === null;
      return { expected: 'Secret blocked, preference allowed', actual: `secretBlocked=${hit1 !== null}, prefAllowed=${hit2 === null}`, passed, evidence: hit1 || 'ok' };
    })
  );

  results.push(
    runSyncCheck('sec-ssrf', 'Security', 'SSRF private/metadata IP blocking', 'Block loopback, RFC1918, and cloud metadata IPs while allowing public IP.', () => {
      const passed =
        isPrivateOrBlockedIp('127.0.0.1') &&
        isPrivateOrBlockedIp('169.254.169.254') &&
        isPrivateOrBlockedIp('10.0.0.5') &&
        isPrivateOrBlockedIp('192.168.1.1') &&
        isPrivateOrBlockedIp('::1') &&
        !isPrivateOrBlockedIp('93.184.216.34');
      return { expected: 'Private blocked, public allowed', actual: `passed=${passed}`, passed, evidence: 'Checked 6 IP ranges' };
    })
  );

  results.push(
    runSyncCheck('route-explicit', 'Reliability', 'Explicit model selection cannot silently override', 'Verify selecting an unavailable provider model throws instead of silently switching.', () => {
      try {
        const models = listAllModels().map((m) => (m.id === 'gpt-4o-mini' ? { ...m, available: false } : m));
        selectModel(
          {
            explicitModelId: 'gpt-4o-mini',
            requiresVision: false,
            requiresTools: false,
            prefersReasoning: false,
            prefersCoding: false,
            estimatedContextTokens: 100,
            allowFallback: false,
          },
          models
        );
        return { expected: 'Throws MODEL_UNAVAILABLE', actual: 'Silently switched', passed: false, evidence: 'Router overrode explicit model' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { expected: 'Throws MODEL_UNAVAILABLE', actual: msg, passed: /unavailable/i.test(msg), evidence: msg };
      }
    })
  );

  const passedTests = results.filter((r) => r.passed).length;
  const report: BenchmarkSuiteReport = {
    runId: newId('bnk'),
    createdAt: new Date().toISOString(),
    totalTests: results.length,
    passedTests,
    failedTests: results.length - passedTests,
    totalDurationMs: Math.round((performance.now() - suiteStart) * 100) / 100,
    combo20,
    pythonCrossCheck,
    results,
    limitations: [
      'OpenAI, Anthropic, OpenRouter, and Ollama adapters are implemented and honestly marked unavailable until their server environment keys/URLs are configured.',
      'Paid Gemini models (gemini-4-neon, gemini-4-carbon) are never auto-selected and require a billing-enabled API key.',
      'Fine-tuning / foundation model training is not executed on this container (no GPU cluster or training dataset pipeline); prompt engineering, memory, and RAG are kept explicitly distinct from model training.',
      'Multi-modal PDF binary extraction uses Gemini multimodal attachment input; local offline PDF text extraction is not installed.',
      'Live upstream LLM accuracy scores vary by provider latency and availability; this automated report tests deterministic subsystems, security boundaries, and exact mathematical proofs.',
    ],
  };

  try {
    getDb()
      .prepare('INSERT INTO benchmark_runs (id, suite_name, summary_json, results_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(
        report.runId,
        'project-omega-core-v1',
        JSON.stringify({
          totalTests: report.totalTests,
          passedTests: report.passedTests,
          failedTests: report.failedTests,
          totalDurationMs: report.totalDurationMs,
        }),
        JSON.stringify(report),
        report.createdAt
      );
  } catch {
    // Do not fail report return if DB unavailable during isolated test
  }

  return report;
}

export function getLatestBenchmarkRun(): BenchmarkSuiteReport | null {
  const row = getDb().prepare('SELECT results_json FROM benchmark_runs ORDER BY created_at DESC LIMIT 1').get();
  if (!row) return null;
  try {
    return JSON.parse(String(row.results_json)) as BenchmarkSuiteReport;
  } catch {
    return null;
  }
}
