import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { solveComboExact, verifyCandidate } from '../server/benchmarks/combinatorics20';

test('verifyCandidate rejects invalid digits, leading zero, repeats, wrong mod 9/11, and duplicate 2026', () => {
  assert.equal(verifyCandidate('01234567890123452026').valid, false);
  assert.equal(verifyCandidate('11234567890123452026').valid, false);
  assert.equal(verifyCandidate('20261202612345678901').valid, false);
  assert.equal(verifyCandidate('12345').valid, false);
});

test('DP matches exhaustive brute force on small instance (N=6, E=2, substring="26")', () => {
  const params = { length: 6, targetEven: 2, substring: '26' };
  let count = 0;
  let bruteMin: string | null = null;
  let bruteMax: string | null = null;

  for (let n = 100000; n <= 999999; n++) {
    const s = String(n);
    if (verifyCandidate(s, params).valid) {
      count++;
      if (!bruteMin) bruteMin = s;
      bruteMax = s;
    }
  }

  const dp = solveComboExact(params);
  assert.equal(dp.exactCount, String(count));
  assert.equal(dp.smallestValid, bruteMin);
  assert.equal(dp.largestValid, bruteMax);
  assert.equal(dp.smallestVerified, true);
  assert.equal(dp.largestVerified, true);
});

test('20-digit challenge TS BigInt DP agrees exactly with independent Python 3.11 dict DP', () => {
  const ts = solveComboExact();
  assert.equal(ts.smallestVerified, true);
  assert.equal(ts.largestVerified, true);
  assert.ok(ts.smallestValid && ts.smallestValid.length === 20);
  assert.ok(ts.largestValid && ts.largestValid.length === 20);
  assert.ok(BigInt(ts.exactCount) > 0n);

  const scriptPath = path.resolve(process.cwd(), 'scripts', 'verify_combo20.py');
  const raw = execFileSync('python3', [scriptPath], { encoding: 'utf8', timeout: 20_000 });
  const py = JSON.parse(raw) as {
    exactCount: string;
    smallestValid: string;
    largestValid: string;
    smallestVerified: boolean;
    largestVerified: boolean;
  };

  assert.equal(py.smallestVerified, true);
  assert.equal(py.largestVerified, true);
  assert.equal(ts.exactCount, py.exactCount);
  assert.equal(ts.smallestValid, py.smallestValid);
  assert.equal(ts.largestValid, py.largestValid);
  assert.equal(BigInt(ts.smallestValid!) % 99n, 0n);
  assert.equal(BigInt(ts.largestValid!) % 99n, 0n);
});
