/**
 * Exact BigInt DP solver, recurrence engine, and independent property verifier
 * for Project Omega's 20-digit combinatorial counting challenge:
 *
 * Constraints:
 *  - N = 20 digits, first digit nonzero (1..9)
 *  - Exactly 8 even digits (0,2,4,6,8)
 *  - No adjacent identical digits (d[i] !== d[i-1])
 *  - Digit sum divisible by 9
 *  - Integer divisible by 11 (alternating digit sum === 0 mod 11)
 *  - Substring "2026" occurs exactly once
 */

export interface Combo20Params {
  length: number;
  targetEven: number;
  substring: string;
}

export interface Combo20Result {
  params: Combo20Params;
  exactCount: string;
  smallestValid: string | null;
  largestValid: string | null;
  smallestVerified: boolean;
  largestVerified: boolean;
  computeDurationMs: number;
  stateSpaceSize: number;
  recurrenceDescription: string;
}

const DEFAULT_PARAMS: Combo20Params = {
  length: 20,
  targetEven: 8,
  substring: '2026',
};

function buildKmpAutomaton(pattern: string): { nextState: number[][]; m: number } {
  const m = pattern.length;
  // Prefix function pi
  const pi = new Array<number>(m).fill(0);
  for (let i = 1; i < m; i++) {
    let j = pi[i - 1];
    while (j > 0 && pattern[i] !== pattern[j]) j = pi[j - 1];
    if (pattern[i] === pattern[j]) j++;
    pi[i] = j;
  }

  // Transition table: nextState[state][digit] = newState (equals m on full match!)
  const nextState: number[][] = [];
  for (let s = 0; s < m; s++) {
    const row = new Array<number>(10).fill(0);
    for (let d = 0; d <= 9; d++) {
      const ch = String(d);
      let j = s;
      while (j > 0 && ch !== pattern[j]) j = pi[j - 1];
      if (ch === pattern[j]) j++;
      row[d] = j;
    }
    nextState.push(row);
  }
  return { nextState, m };
}

export function verifyCandidate(numStr: string, params: Combo20Params = DEFAULT_PARAMS): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!/^\d+$/.test(numStr)) errors.push('Not strictly numeric digits.');
  if (numStr.length !== params.length) errors.push(`Expected length ${params.length}, got ${numStr.length}.`);
  if (numStr[0] === '0') errors.push('Leading digit must be nonzero.');

  let evenCount = 0;
  let digitSum = 0;
  let altSum = 0;
  for (let i = 0; i < numStr.length; i++) {
    const d = Number(numStr[i]);
    if (d % 2 === 0) evenCount++;
    digitSum += d;
    altSum += i % 2 === 0 ? d : -d;
    if (i > 0 && numStr[i] === numStr[i - 1]) {
      errors.push(`Adjacent identical digits at indices ${i - 1},${i} (${d}).`);
    }
  }
  if (evenCount !== params.targetEven) errors.push(`Expected ${params.targetEven} even digits, got ${evenCount}.`);
  if (digitSum % 9 !== 0) errors.push(`Digit sum ${digitSum} is not divisible by 9.`);
  if (((altSum % 11) + 11) % 11 !== 0) errors.push(`Alternating sum ${altSum} is not divisible by 11.`);

  // Non-overlapping and overlapping occurrence scan for exact match count
  let occ = 0;
  for (let i = 0; i <= numStr.length - params.substring.length; i++) {
    if (numStr.slice(i, i + params.substring.length) === params.substring) occ++;
  }
  if (occ !== 1) errors.push(`Expected substring "${params.substring}" exactly once, found ${occ}.`);

  // Also independently verify divisibility via BigInt arithmetic
  try {
    const val = BigInt(numStr);
    if (val % 9n !== 0n) errors.push('BigInt mod 9 check failed.');
    if (val % 11n !== 0n) errors.push('BigInt mod 11 check failed.');
  } catch {
    errors.push('BigInt conversion failed.');
  }

  return { valid: errors.length === 0, errors };
}

export function solveComboExact(params: Combo20Params = DEFAULT_PARAMS): Combo20Result {
  const start = performance.now();
  const { length: N, targetEven: E, substring } = params;
  const { nextState, m } = buildKmpAutomaton(substring);

  // State encoding: (((even * 10 + last) * 9 + sum9) * 11 + alt11) * (m * 2) + (ms * 2 + seen)
  const strideEven = E + 1;
  const strideLast = 10;
  const strideS9 = 9;
  const strideA11 = 11;
  const strideMs = m;
  const strideSeen = 2;
  const totalStates = strideEven * strideLast * strideS9 * strideA11 * strideMs * strideSeen;

  const encode = (e: number, l: number, s9: number, a11: number, ms: number, seen: number) =>
    ((((e * strideLast + l) * strideS9 + s9) * strideA11 + a11) * strideMs + ms) * strideSeen + seen;

  // Backward reachability table for exact lexicographical min & max construction: canReach[pos] is Uint8Array
  // Forward BigInt DP count table: countCur -> countNext
  const canReach: Uint8Array[] = new Array(N + 1);
  for (let i = 0; i <= N; i++) canReach[i] = new Uint8Array(totalStates);

  // Terminal states at pos = N
  for (let l = 0; l < 10; l++) {
    for (let ms = 0; ms < m; ms++) {
      canReach[N][encode(E, l, 0, 0, ms, 1)] = 1;
    }
  }

  // Backward fill (pos = N-1 down to 1)
  for (let pos = N - 1; pos >= 1; pos--) {
    const sign = pos % 2 === 0 ? 1 : -1;
    const dst = canReach[pos];
    const nxt = canReach[pos + 1];

    for (let e = 0; e <= E; e++) {
      for (let l = 0; l < 10; l++) {
        for (let d = 0; d < 10; d++) {
          if (d === l) continue;
          const ne = e + (d % 2 === 0 ? 1 : 0);
          if (ne > E) continue;
          const deltaA = (sign * d + 11) % 11;

          for (let ms = 0; ms < m; ms++) {
            const rawNs = nextState[ms][d];
            const hit = rawNs === m;
            // After a full match of "2026", reset KMP state using proper suffix overlap (for "2026", suffix=0)
            const ns = hit ? 0 : rawNs;

            for (let seen = 0; seen <= 1; seen++) {
              if (hit && seen === 1) continue;
              const nSeen = hit ? 1 : seen;

              for (let s9 = 0; s9 < 9; s9++) {
                const ns9 = (s9 + d) % 9;
                for (let a11 = 0; a11 < 11; a11++) {
                  const na11 = (a11 + deltaA) % 11;
                  if (nxt[encode(ne, d, ns9, na11, ns, nSeen)]) {
                    dst[encode(e, l, s9, a11, ms, seen)] = 1;
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // Forward exact BigInt count DP (restricted to reachable states for maximum speed)
  let dpCur = new Array<bigint>(totalStates).fill(0n);
  for (let d = 1; d <= 9; d++) {
    const e = d % 2 === 0 ? 1 : 0;
    if (e > E) continue;
    const s9 = d % 9;
    const a11 = d % 11;
    const rawNs = nextState[0][d];
    const hit = rawNs === m;
    const ns = hit ? 0 : rawNs;
    const nSeen = hit ? 1 : 0;
    const idx = encode(e, d, s9, a11, ns, nSeen);
    dpCur[idx] += 1n;
  }

  for (let pos = 1; pos < N; pos++) {
    const dpNext = new Array<bigint>(totalStates).fill(0n);
    const sign = pos % 2 === 0 ? 1 : -1;
    const reachCur = canReach[pos];
    const reachNext = canReach[pos + 1];

    for (let e = 0; e <= E; e++) {
      for (let l = 0; l < 10; l++) {
        for (let s9 = 0; s9 < 9; s9++) {
          for (let a11 = 0; a11 < 11; a11++) {
            for (let ms = 0; ms < m; ms++) {
              for (let seen = 0; seen <= 1; seen++) {
                const idx = encode(e, l, s9, a11, ms, seen);
                const val = dpCur[idx];
                if (val === 0n || !reachCur[idx]) continue;

                for (let d = 0; d < 10; d++) {
                  if (d === l) continue;
                  const ne = e + (d % 2 === 0 ? 1 : 0);
                  if (ne > E) continue;
                  const rawNs = nextState[ms][d];
                  const hit = rawNs === m;
                  if (hit && seen === 1) continue;
                  const ns = hit ? 0 : rawNs;
                  const nSeen = hit ? 1 : seen;
                  const ns9 = (s9 + d) % 9;
                  const na11 = (a11 + sign * d + 11) % 11;
                  const nIdx = encode(ne, d, ns9, na11, ns, nSeen);
                  if (reachNext[nIdx]) {
                    dpNext[nIdx] += val;
                  }
                }
              }
            }
          }
        }
      }
    }
    dpCur = dpNext;
  }

  let exactCount = 0n;
  for (let l = 0; l < 10; l++) {
    for (let ms = 0; ms < m; ms++) {
      exactCount += dpCur[encode(E, l, 0, 0, ms, 1)];
    }
  }

  // Greedy exact smallest & largest reconstruction from backward reachability table
  const reconstruct = (direction: 'min' | 'max'): string | null => {
    const digitsOrder = direction === 'min' ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] : [9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
    let firstDigit = -1;
    let e = 0;
    let l = 0;
    let s9 = 0;
    let a11 = 0;
    let ms = 0;
    let seen = 0;

    for (const d of digitsOrder) {
      if (d === 0) continue;
      const ne = d % 2 === 0 ? 1 : 0;
      if (ne > E) continue;
      const rawNs = nextState[0][d];
      const hit = rawNs === m;
      const ns = hit ? 0 : rawNs;
      const nSeen = hit ? 1 : 0;
      const ns9 = d % 9;
      const na11 = d % 11;
      if (canReach[1][encode(ne, d, ns9, na11, ns, nSeen)]) {
        firstDigit = d;
        e = ne;
        l = d;
        s9 = ns9;
        a11 = na11;
        ms = ns;
        seen = nSeen;
        break;
      }
    }
    if (firstDigit === -1) return null;

    let out = String(firstDigit);
    for (let pos = 1; pos < N; pos++) {
      const sign = pos % 2 === 0 ? 1 : -1;
      let picked = false;
      for (const d of digitsOrder) {
        if (d === l) continue;
        const ne = e + (d % 2 === 0 ? 1 : 0);
        if (ne > E) continue;
        const rawNs = nextState[ms][d];
        const hit = rawNs === m;
        if (hit && seen === 1) continue;
        const ns = hit ? 0 : rawNs;
        const nSeen = hit ? 1 : seen;
        const ns9 = (s9 + d) % 9;
        const na11 = (a11 + sign * d + 11) % 11;
        if (canReach[pos + 1][encode(ne, d, ns9, na11, ns, nSeen)]) {
          out += String(d);
          e = ne;
          l = d;
          s9 = ns9;
          a11 = na11;
          ms = ns;
          seen = nSeen;
          picked = true;
          break;
        }
      }
      if (!picked) return null;
    }
    return out;
  };

  const smallestValid = reconstruct('min');
  const largestValid = reconstruct('max');
  const computeDurationMs = Math.round((performance.now() - start) * 100) / 100;

  return {
    params,
    exactCount: exactCount.toString(),
    smallestValid,
    largestValid,
    smallestVerified: smallestValid ? verifyCandidate(smallestValid, params).valid : false,
    largestVerified: largestValid ? verifyCandidate(largestValid, params).valid : false,
    computeDurationMs,
    stateSpaceSize: totalStates,
    recurrenceDescription:
      'dp[i, e, l, s9, a11, ms, seen] = sum_{d != l} dp[i-1, e - [d even], l, (s9 - d) mod 9, (a11 - (-1)^(i-1)*d) mod 11, prev_ms, prev_seen], transitioning via the KMP automaton for "2026" and pruning seen>1 or e>8.',
  };
}

let cachedCombo20: Combo20Result | null = null;
export function getCombo20Solution(): Combo20Result {
  if (!cachedCombo20) {
    cachedCombo20 = solveComboExact(DEFAULT_PARAMS);
  }
  return cachedCombo20;
}
