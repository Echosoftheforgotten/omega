export interface TextChunk {
  index: number;
  content: string;
  tokenEstimate: number;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  // Standard heuristic (~4 characters per token for English/code mix)
  return Math.ceil(text.length / 3.8);
}

export function extractTextFromDocument(content: string, mimeType: string, filename = ''): string {
  const lowerMime = mimeType.toLowerCase();
  const lowerName = filename.toLowerCase();

  if (lowerMime.includes('html') || lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
    return content
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  if (lowerMime.includes('json') || lowerName.endsWith('.json')) {
    try {
      const parsed = JSON.parse(content);
      return JSON.stringify(parsed, null, 2);
    } catch {
      return content.trim();
    }
  }

  return content.replace(/\r\n/g, '\n').trim();
}

export function chunkText(text: string, maxChars = 900, overlapChars = 120): TextChunk[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized.split(/\n{2,}/);
  const chunks: TextChunk[] = [];
  let current = '';

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) {
      chunks.push({
        index: chunks.length,
        content: trimmed,
        tokenEstimate: estimateTokens(trimmed),
      });
    }
  };

  for (const para of paragraphs) {
    const p = para.trim();
    if (!p) continue;

    if (current.length + p.length + 2 <= maxChars) {
      current = current ? `${current}\n\n${p}` : p;
    } else if (p.length <= maxChars) {
      flush();
      const tail = current.slice(-overlapChars).trim();
      current = tail && tail.length + p.length + 2 <= maxChars ? `${tail}\n\n${p}` : p;
    } else {
      // Split oversized paragraph cleanly on sentence or char boundary
      if (current) {
        flush();
        current = '';
      }
      let offset = 0;
      while (offset < p.length) {
        const slice = p.slice(offset, offset + maxChars);
        chunks.push({
          index: chunks.length,
          content: slice.trim(),
          tokenEstimate: estimateTokens(slice),
        });
        if (offset + maxChars >= p.length) break;
        offset += Math.max(100, maxChars - overlapChars);
      }
    }
  }
  flush();

  return chunks;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export function lexicalScore(query: string, content: string): number {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'what', 'how', 'can', 'you', 'your', 'about', 'into']);
  const qTerms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !stop.has(t));
  if (qTerms.length === 0) return 0;

  const docTerms = content
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  if (docTerms.length === 0) return 0;

  const counts = new Map<string, number>();
  for (const t of docTerms) counts.set(t, (counts.get(t) || 0) + 1);

  let score = 0;
  let matched = 0;
  for (const q of new Set(qTerms)) {
    const c = counts.get(q) || 0;
    if (c > 0) {
      matched++;
      // Saturated TF weighting
      score += (c * 2.2) / (c + 1.2);
    }
  }
  const coverage = matched / new Set(qTerms).size;
  return score * 0.5 + coverage * 1.5;
}
