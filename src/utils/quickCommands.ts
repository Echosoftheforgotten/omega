import type { GenerationSettings } from '../types';

export interface SlashCommand {
  command: string;
  label: string;
  description: string;
  template: string;
}

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    command: '/research',
    label: 'Web research',
    description: 'Search DuckDuckGo, Wikipedia & Wikidata',
    template: 'Use public_research to look up ',
  },
  {
    command: '/news',
    label: 'Tech & world news',
    description: 'Check Hacker News (Algolia) + Wikipedia context',
    template: 'Use public_research with source="news" to check recent stories about ',
  },
  {
    command: '/papers',
    label: 'Research papers',
    description: 'Search Europe PMC, arXiv & Crossref',
    template: 'Use public_research with source="papers" to find peer-reviewed or preprint papers on ',
  },
  {
    command: '/weather',
    label: 'Live weather',
    description: 'Current forecast from Open-Meteo',
    template: 'Use public_research with source="weather" to check the current weather and 3-day forecast in ',
  },
  {
    command: '/fx',
    label: 'Currency rate',
    description: 'ECB reference exchange rates via Frankfurter',
    template: 'Use public_research with source="finance" to convert ',
  },
  {
    command: '/quakes',
    label: 'Earthquakes',
    description: 'Recent M4.5+ events from USGS',
    template: 'Use public_research with source="earthquakes" to summarize the latest significant earthquakes worldwide.',
  },
  {
    command: '/code',
    label: 'Packages & repos',
    description: 'Search GitHub, Stack Overflow, npm & PyPI',
    template: 'Use public_research with source="code" to look up ',
  },
  {
    command: '/calc',
    label: 'Verified math',
    description: 'Exact calculation or unit conversion',
    template: 'Use the calculator tool to compute ',
  },
  {
    command: '/python',
    label: 'Python compute',
    description: 'Run sandboxed Python 3.11 verification',
    template: 'Use python_compute to verify: ',
  },
  {
    command: '/preview',
    label: 'Live HTML preview',
    description: 'Build an interactive single-file preview card',
    template: 'Build a clean single-file HTML/CSS/JS interactive preview of ',
  },
];

export function filterSlashCommands(draft: string): SlashCommand[] {
  if (!draft.startsWith('/') || draft.includes('\n')) return [];
  const token = draft.split(/\s+/)[0].toLowerCase();
  // Stop showing the palette once the user has typed a space after a command
  if (draft.includes(' ')) return [];
  if (token === '/') return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter(
    (item) => item.command.startsWith(token) || item.label.toLowerCase().includes(token.slice(1))
  );
}

const VALID_THINKING_LEVELS = new Set<GenerationSettings['thinkingLevel']>(['low', 'medium', 'high']);

export function sanitizeStoredSettings(raw: unknown, defaults: GenerationSettings): GenerationSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const src = raw as Record<string, unknown>;

  const modelId = typeof src.modelId === 'string' && src.modelId.trim() ? src.modelId.trim() : defaults.modelId;
  const thinkingLevel =
    typeof src.thinkingLevel === 'string' && VALID_THINKING_LEVELS.has(src.thinkingLevel as GenerationSettings['thinkingLevel'])
      ? (src.thinkingLevel as GenerationSettings['thinkingLevel'])
      : defaults.thinkingLevel;

  const tempNum = typeof src.temperature === 'number' && Number.isFinite(src.temperature) ? src.temperature : defaults.temperature;
  const temperature = Math.min(2, Math.max(0, tempNum));

  const topPNum = typeof src.topP === 'number' && Number.isFinite(src.topP) ? src.topP : defaults.topP;
  const topP = Math.min(1, Math.max(0, topPNum));

  const maxTokNum =
    typeof src.maxOutputTokens === 'number' && Number.isFinite(src.maxOutputTokens)
      ? Math.round(src.maxOutputTokens)
      : defaults.maxOutputTokens;
  const maxOutputTokens = Math.min(32768, Math.max(256, maxTokNum));

  const seed = typeof src.seed === 'string' ? src.seed.slice(0, 32) : defaults.seed;
  const systemPrompt = typeof src.systemPrompt === 'string' ? src.systemPrompt.slice(0, 2000) : defaults.systemPrompt;

  const enableRag = typeof src.enableRag === 'boolean' ? src.enableRag : defaults.enableRag;
  const enableMemory = typeof src.enableMemory === 'boolean' ? src.enableMemory : defaults.enableMemory;
  const enableSearchGrounding =
    typeof src.enableSearchGrounding === 'boolean' ? src.enableSearchGrounding : defaults.enableSearchGrounding;

  let enabledTools = defaults.enabledTools;
  if (Array.isArray(src.enabledTools)) {
    const allowed = new Set(defaults.enabledTools);
    const cleaned = src.enabledTools.filter((t): t is string => typeof t === 'string' && allowed.has(t));
    // Preserve uniqueness
    enabledTools = Array.from(new Set(cleaned));
  }

  return {
    modelId,
    thinkingLevel,
    temperature,
    topP,
    maxOutputTokens,
    seed,
    systemPrompt,
    enableRag,
    enableMemory,
    enableSearchGrounding,
    enabledTools,
  };
}
