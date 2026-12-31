import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { getCombo20Solution, verifyCandidate } from '../benchmarks/combinatorics20';
import { getLatestBenchmarkRun, runEvaluationSuite } from '../benchmarks/runner';

export const benchmarkRouter = Router();
benchmarkRouter.use(requireAuth);

const verifySchema = z.object({
  candidate: z.string().min(1).max(40),
});

benchmarkRouter.get('/combo20', (_req, res) => {
  res.json({ combo20: getCombo20Solution() });
});

benchmarkRouter.post('/verify-candidate', (req, res) => {
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a numeric candidate string.' });
    return;
  }
  const result = verifyCandidate(parsed.data.candidate.trim());
  res.json({ candidate: parsed.data.candidate.trim(), ...result });
});

benchmarkRouter.get('/latest', async (_req, res) => {
  const latest = getLatestBenchmarkRun();
  if (latest) {
    res.json({ report: latest });
    return;
  }
  res.json({ report: null });
});

benchmarkRouter.post('/run', async (_req, res) => {
  try {
    const report = await runEvaluationSuite();
    res.json({ report });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Benchmark run failed.' });
  }
});
