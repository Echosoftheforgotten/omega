import type { ConversationSummary, ResearchResultItem } from '../types';

export interface ConversationGroup {
  label: 'Pinned' | 'Today' | 'Yesterday' | 'Previous 7 days' | 'Older';
  items: ConversationSummary[];
}

export function groupConversationsByDate(
  conversations: ConversationSummary[],
  nowMs = Date.now()
): ConversationGroup[] {
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const oneDayMs = 24 * 60 * 60 * 1000;
  const startOfYesterday = startOfToday - oneDayMs;
  const startOfWeek = startOfToday - 6 * oneDayMs;

  const buckets: Record<ConversationGroup['label'], ConversationSummary[]> = {
    Pinned: [],
    Today: [],
    Yesterday: [],
    'Previous 7 days': [],
    Older: [],
  };

  for (const conv of conversations) {
    if (conv.pinned) {
      buckets.Pinned.push(conv);
      continue;
    }
    const ts = Date.parse(conv.updatedAt);
    if (!Number.isFinite(ts) || ts < startOfWeek) {
      buckets.Older.push(conv);
    } else if (ts >= startOfToday) {
      buckets.Today.push(conv);
    } else if (ts >= startOfYesterday) {
      buckets.Yesterday.push(conv);
    } else {
      buckets['Previous 7 days'].push(conv);
    }
  }

  const order: ConversationGroup['label'][] = ['Pinned', 'Today', 'Yesterday', 'Previous 7 days', 'Older'];
  return order
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({ label, items: buckets[label] }));
}

export interface FollowUpSuggestion {
  label: string;
  prompt: string;
}

export function suggestFollowUps(params: {
  content: string;
  hasCitations: boolean;
  hasTools: boolean;
}): FollowUpSuggestion[] {
  const text = params.content.trim();
  if (!text) return [];
  const lower = text.toLowerCase();
  const suggestions: FollowUpSuggestion[] = [];

  if (/```(html|svg|css|js|javascript)\b/i.test(text)) {
    suggestions.push({
      label: 'Make it responsive',
      prompt: 'Update the code above to look polished on mobile screens and support dark mode cleanly.',
    });
  } else if (/```(python|ts|typescript|js|javascript|sql|rust|go)\b/i.test(text)) {
    suggestions.push({
      label: 'Add edge-case tests',
      prompt: 'Write concise unit tests covering the edge cases of the code above.',
    });
  }

  if (params.hasCitations) {
    suggestions.push({
      label: 'Compare key sources',
      prompt: 'Compare what the cited sources agree on versus where there are gaps or uncertainties.',
    });
  } else if (/\b(news|recent|latest|today|2026|2027|weather|price|paper|study|trial|launch)\b/.test(lower)) {
    suggestions.push({
      label: 'Check live sources',
      prompt: 'Use public_research to cross-check the key facts above and cite exact URLs.',
    });
  }

  if (!params.hasTools && /\$|\\frac|\\sum|\d+\.\d+\s*[\+\-\*\/]\s*\d+\.\d+/.test(text)) {
    suggestions.push({
      label: 'Verify math with calculator',
      prompt: 'Double-check every numerical calculation above using the calculator tool in batch mode.',
    });
  }

  if (text.length > 500) {
    suggestions.push({
      label: 'Summarize in 3 bullets',
      prompt: 'Distill the answer above into 3 crisp bullet takeaways.',
    });
  }

  suggestions.push({
    label: 'Go deeper on edge cases',
    prompt: 'What subtle edge cases, assumptions, or counterexamples should I watch out for in your answer above?',
  });

  // Deduplicate by label and keep at most 3 calm follow-ups
  const seen = new Set<string>();
  const out: FollowUpSuggestion[] = [];
  for (const s of suggestions) {
    if (seen.has(s.label)) continue;
    seen.add(s.label);
    out.push(s);
    if (out.length >= 3) break;
  }
  return out;
}

export function extractMemorySuggestion(content: string): string {
  const plain = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_>`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= 220) return plain;
  const sentenceEnd = plain.slice(0, 220).search(/[.!?](?:\s|$)/);
  if (sentenceEnd >= 60) return plain.slice(0, sentenceEnd + 1).trim();
  return `${plain.slice(0, 217).trimEnd()}…`;
}

export function buildAskFromResearchPrompt(item: ResearchResultItem): string {
  const lines = [
    `Analyze and explain this source in context:`,
    `Title: ${item.title}`,
    `Source: ${item.source}${item.publishedAt ? ` (${item.publishedAt})` : ''}`,
    `URL: ${item.url}`,
  ];
  if (item.snippet) {
    lines.push(`Excerpt: ${item.snippet}`);
  }
  lines.push('', 'If useful, call fetch_url on that exact link and summarize the key facts with citations.');
  return lines.join('\n');
}
