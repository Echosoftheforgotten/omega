import { parseHeadingLine, stripLeadingWikipediaChrome } from './metadata';

export interface TextChunk {
  index: number;
  content: string;
  tokenEstimate: number;
  sectionTitle?: string | null;
  subsectionTitle?: string | null;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  // Standard heuristic (~3.8 characters per token for English/code mix)
  return Math.ceil(text.length / 3.8);
}

/**
 * Converts HTML/JSON/text documents into clean structured text while
 * preserving headings (as Markdown #), list items, and table row relationships.
 */
export function extractTextFromDocument(content: string, mimeType: string, filename = ''): string {
  const lowerMime = mimeType.toLowerCase();
  const lowerName = filename.toLowerCase();

  if (lowerMime.includes('html') || lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
    const cleaned = content
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
      // Preserve headings as Markdown so section tracking works downstream
      .replace(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lvl, inner) => {
        const text = String(inner).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return text ? `\n\n${'#'.repeat(Number(lvl))} ${text}\n\n` : '\n';
      })
      // Preserve table cell relationships on the same line
      .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_m, inner) => {
        const cells = Array.from(String(inner).matchAll(/<(?:td|th)[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)).map((c) =>
          c[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        );
        return cells.length ? `\n| ${cells.join(' | ')} |\n` : '\n';
      })
      .replace(/<\/(p|div|li|br|section|article|blockquote)>/gi, '\n\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'")
      .replace(/[ \t]+/g, ' ')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return stripLeadingWikipediaChrome(cleaned);
  }

  if (lowerMime.includes('json') || lowerName.endsWith('.json')) {
    try {
      const parsed = JSON.parse(content);
      return JSON.stringify(parsed, null, 2);
    } catch {
      return content.trim();
    }
  }

  return stripLeadingWikipediaChrome(content.replace(/\r\n/g, '\n').trim());
}

function getWordBoundaryOverlap(text: string, targetChars: number): string {
  if (!text || targetChars <= 0) return '';
  if (text.length <= targetChars) return text.trim();
  const rawTail = text.slice(-targetChars);
  // Prefer starting overlap at a sentence boundary
  const sentBreak = rawTail.search(/[.!?]\s+/);
  if (sentBreak >= 0 && sentBreak < rawTail.length - 40) {
    return rawTail.slice(sentBreak + 2).trim();
  }
  // Fall back to a clean word boundary
  const wordBreak = rawTail.indexOf(' ');
  if (wordBreak > 0 && wordBreak < rawTail.length - 20) {
    return rawTail.slice(wordBreak + 1).trim();
  }
  return rawTail.trim();
}

function isTableBlock(block: string): boolean {
  const lines = block.split('\n').filter((l) => l.trim().length > 0);
  return lines.length >= 2 && lines.every((l) => l.trim().startsWith('|') || l.includes('\t'));
}

function splitOversizedParagraph(text: string, maxChars: number, overlapChars: number): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const out: string[] = [];
  let buf = '';

  for (const sent of sentences) {
    if (!sent.trim()) continue;
    if (buf.length + sent.length + 1 <= maxChars) {
      buf = buf ? `${buf} ${sent}` : sent;
    } else if (sent.length <= maxChars) {
      if (buf) out.push(buf.trim());
      const overlap = getWordBoundaryOverlap(buf, overlapChars);
      buf = overlap && overlap.length + sent.length + 1 <= maxChars ? `${overlap} ${sent}` : sent;
    } else {
      if (buf) {
        out.push(buf.trim());
        buf = '';
      }
      let offset = 0;
      while (offset < sent.length) {
        let end = Math.min(sent.length, offset + maxChars);
        if (end < sent.length) {
          const lastSpace = sent.lastIndexOf(' ', end);
          if (lastSpace > offset + Math.floor(maxChars * 0.6)) end = lastSpace;
        }
        const slice = sent.slice(offset, end).trim();
        if (slice) out.push(slice);
        if (end >= sent.length) break;
        offset = Math.max(offset + 100, end - overlapChars);
      }
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

/**
 * Structure-aware chunker that:
 * - Preserves headings attached to their following paragraph.
 * - Tracks active sectionTitle and subsectionTitle on every chunk.
 * - Keeps tables intact when feasible.
 * - Overlaps cleanly on sentence/word boundaries.
 */
function splitIntoLogicalBlocks(normalized: string): string[] {
  const blocks: string[] = [];
  const lines = normalized.split('\n');
  let buffer: string[] = [];
  let inTable = false;

  const flushBuf = () => {
    if (buffer.length > 0) {
      const joined = buffer.join('\n').trim();
      if (joined) blocks.push(joined);
      buffer = [];
    }
    inTable = false;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushBuf();
      continue;
    }
    if (parseHeadingLine(line)) {
      flushBuf();
      blocks.push(line);
      continue;
    }
    const isTableLine = /^\|.*\|$/.test(line) || /^\|?[\s:|\-]{3,}\|?$/.test(line);
    if (isTableLine) {
      if (!inTable && buffer.length > 0) {
        flushBuf();
      }
      inTable = true;
      buffer.push(line);
      continue;
    }
    if (inTable) {
      flushBuf();
    }
    buffer.push(line);
  }
  flushBuf();
  return blocks;
}

export function chunkText(text: string, maxChars = 1100, overlapChars = 180): TextChunk[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks = splitIntoLogicalBlocks(normalized);
  const chunks: TextChunk[] = [];
  let current = '';
  let activeSection: string | null = null;
  let activeSubsection: string | null = null;
  let chunkSection: string | null = null;
  let chunkSubsection: string | null = null;

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) {
      chunks.push({
        index: chunks.length,
        content: trimmed,
        tokenEstimate: estimateTokens(trimmed),
        sectionTitle: chunkSection,
        subsectionTitle: chunkSubsection,
      });
    }
    current = '';
    chunkSection = activeSection;
    chunkSubsection = activeSubsection;
  };

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const heading = parseHeadingLine(block);

    if (heading) {
      // Flush prior content when starting a new heading so headings stay tied to their own section/table
      const currentHasBody = current.split('\n').some((l) => l.trim() && !parseHeadingLine(l.trim()));
      if (current.trim().length > 180 || (currentHasBody && current.trim().length > 40)) {
        flush();
      }
      if (heading.level === 1) {
        activeSection = heading.text;
        activeSubsection = null;
      } else if (heading.level === 2 && !activeSection) {
        activeSection = heading.text;
        activeSubsection = null;
      } else {
        activeSubsection = heading.text;
      }
      if (!current) {
        chunkSection = activeSection;
        chunkSubsection = activeSubsection;
      } else {
        chunkSection = chunkSection ?? activeSection;
        chunkSubsection = chunkSubsection ?? activeSubsection;
      }
      current = current ? `${current}\n\n${block}` : block;
      continue;
    }

    if (!current) {
      chunkSection = activeSection;
      chunkSubsection = activeSubsection;
    }

    // Keep moderately sized tables intact in a single chunk
    if (isTableBlock(block) && block.length <= maxChars * 1.45) {
      if (current && current.length + block.length + 2 > maxChars) {
        flush();
      }
      current = current ? `${current}\n\n${block}` : block;
      if (current.length >= maxChars) flush();
      continue;
    }

    if (current.length + block.length + 2 <= maxChars) {
      current = current ? `${current}\n\n${block}` : block;
    } else if (block.length <= maxChars) {
      const prevTail = getWordBoundaryOverlap(current, overlapChars);
      flush();
      // Keep active section header context on continuation chunks
      const headingPrefix =
        activeSubsection && !block.includes(activeSubsection)
          ? `${activeSection ? `${activeSection} > ` : ''}${activeSubsection}: `
          : activeSection && !block.includes(activeSection) && !prevTail.includes(activeSection)
            ? `[Section: ${activeSection}]\n`
            : '';
      const candidate = prevTail && prevTail.length + block.length + headingPrefix.length + 2 <= maxChars
        ? `${headingPrefix}${prevTail}\n\n${block}`
        : `${headingPrefix}${block}`;
      current = candidate;
    } else {
      if (current) flush();
      const pieces = splitOversizedParagraph(block, maxChars, overlapChars);
      for (const piece of pieces) {
        chunks.push({
          index: chunks.length,
          content: activeSection && !piece.includes(activeSection)
            ? `[Section: ${activeSection}]\n${piece}`
            : piece,
          tokenEstimate: estimateTokens(piece),
          sectionTitle: activeSection,
          subsectionTitle: activeSubsection,
        });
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

/**
 * Legacy saturated TF lexical scorer preserved for backwards compatibility
 * and baseline benchmark comparisons.
 */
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
      score += (c * 2.2) / (c + 1.2);
    }
  }
  const coverage = matched / new Set(qTerms).size;
  return score * 0.5 + coverage * 1.5;
}
