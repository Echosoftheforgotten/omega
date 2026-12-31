export interface IntegrityFinding {
  token: string;
  script: string;
  context: string;
}

const NON_LATIN_SCRIPT_TESTS: Array<{ name: string; re: RegExp }> = [
  { name: 'Devanagari', re: /\p{Script=Devanagari}+/gu },
  { name: 'Bengali', re: /\p{Script=Bengali}+/gu },
  { name: 'Cyrillic', re: /\p{Script=Cyrillic}+/gu },
  { name: 'Arabic', re: /\p{Script=Arabic}+/gu },
  { name: 'Hebrew', re: /\p{Script=Hebrew}+/gu },
  { name: 'Thai', re: /\p{Script=Thai}+/gu },
  { name: 'Hangul', re: /\p{Script=Hangul}+/gu },
  { name: 'Han', re: /\p{Script=Han}+/gu },
  { name: 'Hiragana', re: /\p{Script=Hiragana}+/gu },
  { name: 'Katakana', re: /\p{Script=Katakana}+/gu },
  { name: 'Tamil', re: /\p{Script=Tamil}+/gu },
];

function collectMathLikeSpans(text: string): string[] {
  const spans: string[] = [];
  // Display and inline LaTeX spans
  for (const m of text.matchAll(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g)) {
    spans.push(m[0]);
  }
  // Probability/math functional notation like P(B ...), E(...), Var(...), f(...)
  for (const m of text.matchAll(/\b(?:P|Pr|E|Var|Cov|f|g|h)\s*\([^)\n]{1,80}\)/g)) {
    spans.push(m[0]);
  }
  return spans;
}

/**
 * Non-destructive detector for rare multilingual token glitches embedded inside
 * mathematical expressions when the user's prompt does not use that script.
 * Never flags Greek math symbols or languages already present in the user prompt.
 */
export function detectUnexpectedScriptInMath(assistantText: string, userPrompt: string): IntegrityFinding[] {
  if (!assistantText || !userPrompt) return [];
  const findings: IntegrityFinding[] = [];
  const seen = new Set<string>();

  const mathSpans = collectMathLikeSpans(assistantText);
  if (mathSpans.length === 0) return [];

  for (const { name, re } of NON_LATIN_SCRIPT_TESTS) {
    // Respect multilingual user prompts — never flag a script the user themselves used
    re.lastIndex = 0;
    if (re.test(userPrompt)) continue;

    for (const span of mathSpans) {
      re.lastIndex = 0;
      const matches = span.match(re);
      if (!matches) continue;
      for (const token of matches) {
        const key = `${name}:${token}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({
          token,
          script: name,
          context: span.length > 96 ? `${span.slice(0, 95)}…` : span,
        });
      }
    }
  }

  return findings;
}
