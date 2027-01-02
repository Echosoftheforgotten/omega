/**
 * Document metadata extraction, boilerplate detection, and non-destructive
 * title/URL/section recovery for existing knowledge base records.
 */

const BOILERPLATE_PATTERNS: RegExp[] = [
  /^wikipedia\s*the\s*free\s*encyclopedia$/i,
  /^wikipedia$/i,
  /^from\s+wikipedia,?\s+the\s+free\s+encyclopedia\.?$/i,
  /^the\s+free\s+encyclopedia$/i,
  /^jump\s+to\s+(content|navigation|search)$/i,
  /^main\s+menu$/i,
  /^move\s+to\s+sidebar$/i,
  /^hide$/i,
  /^toggle\s+.*subsection$/i,
  /^contents$/i,
  /^appearance$/i,
  /^tools$/i,
  /^actions$/i,
  /^general$/i,
  /^in\s+other\s+projects$/i,
  /^print\/export$/i,
  /^languages$/i,
  /^coordinates:?\s*/i,
  /^donate$/i,
  /^create\s+account$/i,
  /^log\s+in$/i,
  /^personal\s+tools$/i,
  /^search$/i,
  /^article$/i,
  /^talk$/i,
  /^read$/i,
  /^edit$/i,
  /^view\s+history$/i,
  /^untitled\s+document$/i,
  /^save\s+page\s+as/i,
  /^\[edit\]$/i,
  /^add\s+topic$/i,
  /^\d+\s+languages?$/i,
  /^download\s+as\s+pdf$/i,
  /^printable\s+version$/i,
  /^wikimedia\s+commons$/i,
  /^wikidata\s+item$/i,
  /^what\s+links\s+here$/i,
  /^related\s+changes$/i,
  /^upload\s+file$/i,
  /^special\s+pages$/i,
  /^permanent\s+link$/i,
  /^page\s+information$/i,
  /^cite\s+this\s+page$/i,
  /^get\s+shortened\s+url$/i,
  /^download\s+qr\s+code$/i,
];

const WIKI_SKIP_SECTION_HEADINGS = new Set([
  'contents',
  'main menu',
  'personal tools',
  'navigation',
  'tools',
  'appearance',
  'languages',
  'references',
  'external links',
  'see also',
  'further reading',
  'notes',
  'bibliography',
]);

export function isBoilerplateLine(line: string): boolean {
  const cleaned = line
    .replace(/^#+\s*/, '')
    .replace(/\s*\[edit\]\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return true;
  if (cleaned.length <= 2) return true;
  return BOILERPLATE_PATTERNS.some((re) => re.test(cleaned));
}

export function isBoilerplateTitle(title: string | null | undefined): boolean {
  if (!title) return true;
  const cleaned = title.replace(/\s+/g, ' ').trim();
  if (!cleaned) return true;
  if (/wikipedia\s*the\s*free\s*encyclopedia/i.test(cleaned)) return true;
  if (/^from\s+wikipedia/i.test(cleaned)) return true;
  if (/^untitled\s+document$/i.test(cleaned)) return true;
  return isBoilerplateLine(cleaned);
}

function cleanExtractedUrl(raw: string): string | null {
  let candidate = raw.trim().replace(/[.,;:"']+$/, '');
  while (candidate.endsWith(')')) {
    const opens = (candidate.match(/\(/g) ?? []).length;
    const closes = (candidate.match(/\)/g) ?? []).length;
    if (closes > opens) candidate = candidate.slice(0, -1);
    else break;
  }
  try {
    return new URL(candidate).toString();
  } catch {
    return null;
  }
}

export function extractSourceUrl(text: string): string | null {
  // Check explicit URL: header first
  const headerMatch = text.match(/^(?:URL|Source URL|Link)\s*:\s*(https?:\/\/[^\s<>\]"']+)/im);
  if (headerMatch?.[1]) {
    const cleaned = cleanExtractedUrl(headerMatch[1]);
    if (cleaned) return cleaned;
  }
  const wikiMatch = text.match(/https?:\/\/[a-z]{2,3}\.wikipedia\.org\/wiki\/[^\s<>\]"']+/i);
  if (wikiMatch?.[0]) {
    const cleaned = cleanExtractedUrl(wikiMatch[0]);
    if (cleaned) return cleaned;
  }
  return null;
}

export function deriveTitleFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const wikiIdx = parsed.pathname.indexOf('/wiki/');
    if (wikiIdx >= 0) {
      const slug = parsed.pathname.slice(wikiIdx + 6).split('/')[0];
      if (slug) {
        const decoded = decodeURIComponent(slug).replace(/_/g, ' ').trim();
        if (decoded && !isBoilerplateTitle(decoded)) return decoded.slice(0, 180);
      }
    }
  } catch {
    return null;
  }
  return null;
}

export interface ExtractedDocumentMetadata {
  title: string;
  sourceUrl: string | null;
  sourceVersion: string | null;
  metadataStatus: 'original' | 'recovered' | 'unavailable';
  metadataRecovered: boolean;
}

/**
 * Strips leading Wikipedia navigation chrome lines from pasted plain text
 * without touching real article body content.
 */
export function stripLeadingWikipediaChrome(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let start = 0;
  const maxScan = Math.min(lines.length, 45);
  let sawWikiMarker = false;

  for (let i = 0; i < maxScan; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (/wikipedia\s*the\s*free\s*encyclopedia|jump\s+to\s+content|from\s+wikipedia/i.test(trimmed)) {
      sawWikiMarker = true;
      start = i + 1;
      continue;
    }
    if (sawWikiMarker && isBoilerplateLine(trimmed)) {
      start = i + 1;
      continue;
    }
    if (sawWikiMarker) break;
    break;
  }

  return sawWikiMarker && start > 0 && start < lines.length
    ? lines.slice(start).join('\n').trim()
    : text.trim();
}

export function extractTitleFromContent(rawContent: string, sourceUrl?: string | null): string | null {
  const normalized = rawContent.replace(/\r\n/g, '\n');

  // 1. Explicit Title: metadata header (e.g. saved from Research Explorer)
  const titleHeader = normalized.match(/^Title\s*:\s*(.+)$/im);
  if (titleHeader?.[1]) {
    const candidate = titleHeader[1].trim();
    if (candidate && !isBoilerplateTitle(candidate)) return candidate.slice(0, 180);
  }

  // 2. HTML <title> tag or <h1> tag
  const h1Match = normalized.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match?.[1]) {
    const candidate = h1Match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (candidate && !isBoilerplateTitle(candidate)) return candidate.slice(0, 180);
  }
  const htmlTitleMatch = normalized.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (htmlTitleMatch?.[1]) {
    const candidate = htmlTitleMatch[1]
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s*[-–|]\s*Wikipedia\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (candidate && !isBoilerplateTitle(candidate)) return candidate.slice(0, 180);
  }

  // 3. Wikipedia "From Wikipedia, the free encyclopedia" anchor — the article title usually precedes it
  const lines = normalized.split('\n');
  for (let i = 0; i < Math.min(lines.length, 60); i++) {
    if (/^from\s+wikipedia,?\s+the\s+free\s+encyclopedia/i.test(lines[i].trim())) {
      for (let j = i - 1; j >= 0; j--) {
        const prev = lines[j].replace(/^#+\s*/, '').replace(/\s*\[edit\]\s*$/i, '').trim();
        if (!prev) continue;
        if (!isBoilerplateTitle(prev) && prev.length <= 120 && !/^source\s*:|^url\s*:/i.test(prev)) {
          return prev.slice(0, 180);
        }
      }
      break;
    }
  }

  // 4. First Markdown H1/H2 heading that isn't boilerplate
  for (const line of lines.slice(0, 80)) {
    const md = line.match(/^#{1,2}\s+(.+)$/);
    if (md?.[1]) {
      const candidate = md[1].replace(/\s*\[edit\]\s*$/i, '').trim();
      if (candidate && !isBoilerplateTitle(candidate) && !WIKI_SKIP_SECTION_HEADINGS.has(candidate.toLowerCase())) {
        return candidate.slice(0, 180);
      }
    }
  }

  // 5. Wikipedia article lead pattern: "X is a ..." or "X refers to ..." in first few non-boilerplate lines
  for (const line of lines.slice(0, 60)) {
    const t = line.replace(/\s*\[edit\]\s*$/i, '').trim();
    if (!t || isBoilerplateLine(t)) continue;
    if (/^(source|url|saved from|retrieved)\s*:/i.test(t)) continue;
    // If line looks like a standalone short title (<= 90 chars, no sentence-ending period)
    if (t.length >= 3 && t.length <= 90 && !/[.!?;]$/.test(t) && !/^\d+$/.test(t)) {
      if (!WIKI_SKIP_SECTION_HEADINGS.has(t.toLowerCase())) {
        return t.slice(0, 180);
      }
    }
    // Otherwise try extracting subject from opening Wikipedia sentence: "Right ventricular infarction is..."
    const leadMatch = t.match(/^([A-Z][A-Za-z0-9\s\-/()]{2,68}?)\s+(?:is|are|refers to|was)\s+(?:a|an|the|any)\b/);
    if (leadMatch?.[1]) {
      const subj = leadMatch[1].replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
      if (subj.length >= 3 && !isBoilerplateTitle(subj)) {
        return subj.slice(0, 180);
      }
    }
  }

  // 6. URL slug fallback
  const urlTitle = deriveTitleFromUrl(sourceUrl || extractSourceUrl(normalized));
  if (urlTitle) return urlTitle;

  return null;
}

export function extractDocumentMetadata(params: {
  rawContent: string;
  explicitTitle?: string | null;
  sourceUrl?: string | null;
  sourceVersion?: string | null;
}): ExtractedDocumentMetadata {
  const sourceUrl = params.sourceUrl?.trim() || extractSourceUrl(params.rawContent);
  const explicit = params.explicitTitle?.trim() || '';

  if (explicit && !isBoilerplateTitle(explicit)) {
    return {
      title: explicit.slice(0, 180),
      sourceUrl: sourceUrl || null,
      sourceVersion: params.sourceVersion?.trim() || null,
      metadataStatus: 'original',
      metadataRecovered: false,
    };
  }

  const recovered = extractTitleFromContent(params.rawContent, sourceUrl);
  if (recovered) {
    return {
      title: recovered,
      sourceUrl: sourceUrl || null,
      sourceVersion: params.sourceVersion?.trim() || null,
      metadataStatus: 'recovered',
      metadataRecovered: true,
    };
  }

  return {
    title: 'Metadata unavailable',
    sourceUrl: sourceUrl || null,
    sourceVersion: params.sourceVersion?.trim() || null,
    metadataStatus: 'unavailable',
    metadataRecovered: false,
  };
}

/**
 * Classifies whether a line represents a section/subsection heading inside
 * Markdown or Wikipedia-style plain-text documents.
 */
export function parseHeadingLine(line: string): { level: number; text: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const md = trimmed.match(/^(#{1,4})\s+(.+)$/);
  if (md?.[2]) {
    const clean = md[2].replace(/\s*\[edit\]\s*$/i, '').trim();
    if (clean && !isBoilerplateLine(clean)) {
      return { level: md[1].length, text: clean.slice(0, 120) };
    }
    return null;
  }

  // Wikipedia plain-text headings like "Signs and symptoms[edit]"
  if (/\[edit\]\s*$/i.test(trimmed)) {
    const clean = trimmed.replace(/\s*\[edit\]\s*$/i, '').trim();
    if (clean && clean.length <= 100 && !isBoilerplateLine(clean)) {
      return { level: 2, text: clean.slice(0, 120) };
    }
  }

  return null;
}

export function extractSectionFromChunkText(text: string): {
  sectionTitle: string | null;
  subsectionTitle: string | null;
} {
  let sectionTitle: string | null = null;
  let subsectionTitle: string | null = null;
  for (const line of text.split('\n').slice(0, 12)) {
    const h = parseHeadingLine(line);
    if (!h) continue;
    if (h.level <= 2 && !sectionTitle) sectionTitle = h.text;
    else if (h.level >= 3 && !subsectionTitle) subsectionTitle = h.text;
  }
  return { sectionTitle, subsectionTitle };
}

export function normalizeSourceUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}
