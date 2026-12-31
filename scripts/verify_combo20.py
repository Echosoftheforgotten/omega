"""
Independent Python 3.11 solver and verifier for the 20-digit combinatorial challenge.
Uses dictionary-based forward DP with exact Python arbitrary-precision integers
and tracks exact lexicographical min & max independently from the TypeScript engine.
"""
import json
import sys
import time

N = 20
TARGET_EVEN = 8
PATTERN = "2026"


def kmp_next(state: int, digit: int) -> tuple[int, bool]:
    s = PATTERN[:state] + str(digit)
    if s == PATTERN:
        # "2026" has no non-empty proper prefix that is a suffix
        return 0, True
    for k in range(min(len(s), len(PATTERN) - 1), 0, -1):
        if PATTERN.startswith(s[-k:]):
            return k, False
    return 0, False


def verify(num_str: str) -> bool:
    if len(num_str) != N or not num_str.isdigit() or num_str[0] == "0":
        return False
    if sum(1 for ch in num_str if int(ch) % 2 == 0) != TARGET_EVEN:
        return False
    if any(num_str[i] == num_str[i - 1] for i in range(1, N)):
        return False
    val = int(num_str)
    if val % 9 != 0 or val % 11 != 0:
        return False
    occ = sum(1 for i in range(N - len(PATTERN) + 1) if num_str[i : i + len(PATTERN)] == PATTERN)
    return occ == 1


def solve():
    t0 = time.perf_counter()
    # State tuple: (even, last, sum9, alt11, ms, seen) -> [count, min_val, max_val]
    dp = {}
    for d in range(1, 10):
        e = 1 if d % 2 == 0 else 0
        ms, hit = kmp_next(0, d)
        seen = 1 if hit else 0
        key = (e, d, d % 9, d % 11, ms, seen)
        dp[key] = [1, d, d]

    for pos in range(1, N):
        sign = 1 if pos % 2 == 0 else -1
        nxt = {}
        for (e, last, s9, a11, ms, seen), (cnt, mn, mx) in dp.items():
            rem_positions = N - pos
            # Feasibility pruning on even count
            if e > TARGET_EVEN or e + rem_positions < TARGET_EVEN:
                continue
            for d in range(10):
                if d == last:
                    continue
                ne = e + (1 if d % 2 == 0 else 0)
                if ne > TARGET_EVEN:
                    continue
                nms, hit = kmp_next(ms, d)
                if hit and seen == 1:
                    continue
                nseen = 1 if (hit or seen) else 0
                ns9 = (s9 + d) % 9
                na11 = (a11 + sign * d) % 11
                nkey = (ne, d, ns9, na11, nms, nseen)
                nmn = mn * 10 + d
                nmx = mx * 10 + d
                prev = nxt.get(nkey)
                if prev is None:
                    nxt[nkey] = [cnt, nmn, nmx]
                else:
                    prev[0] += cnt
                    if nmn < prev[1]:
                        prev[1] = nmn
                    if nmx > prev[2]:
                        prev[2] = nmx
        dp = nxt

    total = 0
    best_min = None
    best_max = None
    for (e, last, s9, a11, ms, seen), (cnt, mn, mx) in dp.items():
        if e == TARGET_EVEN and s9 == 0 and a11 == 0 and seen == 1:
            total += cnt
            if best_min is None or mn < best_min:
                best_min = mn
            if best_max is None or mx > best_max:
                best_max = mx

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    min_str = str(best_min) if best_min is not None else None
    max_str = str(best_max) if best_max is not None else None

    result = {
        "engine": f"Python {sys.version.split()[0]} (independent dict DP)",
        "exactCount": str(total),
        "smallestValid": min_str,
        "largestValid": max_str,
        "smallestVerified": verify(min_str) if min_str else False,
        "largestVerified": verify(max_str) if max_str else False,
        "durationMs": elapsed_ms,
    }
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    solve()
