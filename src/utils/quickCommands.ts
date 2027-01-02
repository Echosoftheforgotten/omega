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
    label: 'World & tech news',
    description: 'BBC World, NPR, Guardian RSS, Wikinews & HN',
    template: 'Use public_research with source="news" to check recent stories about ',
  },
  {
    command: '/papers',
    label: 'Research papers',
    description: 'Search Europe PMC, arXiv, Crossref & OpenAlex',
    template: 'Use public_research with source="papers" to find peer-reviewed or preprint papers on ',
  },
  {
    command: '/weather',
    label: 'Live weather & AQI',
    description: 'Forecast, US AQI, PM2.5 & UV from Open-Meteo',
    template: 'Use public_research with source="weather" to check the current weather, air quality, and 3-day forecast in ',
  },
  {
    command: '/fx',
    label: 'Currency rate',
    description: 'ECB reference exchange rates via Frankfurter',
    template: 'Use public_research with source="finance" to convert ',
  },
  {
    command: '/crypto',
    label: 'Crypto prices',
    description: 'Live spot prices from CoinGecko',
    template: 'Use public_research with source="finance" to check the live price of ',
  },
  {
    command: '/quakes',
    label: 'Earthquakes',
    description: 'Recent M4.5+ events from USGS',
    template: 'Use public_research with source="earthquakes" to summarize the latest significant earthquakes worldwide.',
  },
  {
    command: '/code',
    label: 'Docs, packages & repos',
    description: 'GitHub, Stack Overflow, MDN, npm, PyPI & Crates.io',
    template: 'Use public_research with source="code" to look up ',
  },
  {
    command: '/books',
    label: 'Books & authors',
    description: 'Search Open Library catalog & editions',
    template: 'Use public_research with source="books" to look up books about ',
  },
  {
    command: '/space',
    label: 'Space & launches',
    description: 'Spaceflight News, NASA Library & upcoming launches',
    template: 'Use public_research with source="space" to look up ',
  },
  {
    command: '/places',
    label: 'Places & population',
    description: 'OpenStreetMap Nominatim & World Bank data',
    template: 'Use public_research with source="geography" to look up ',
  },
  {
    command: '/drugs',
    label: 'Trials & drug labels',
    description: 'PubMed, ClinicalTrials.gov & openFDA',
    template: 'Use public_research with source="biomed" to look up clinical trials or FDA label info for ',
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

export interface EffortLevelOption {
  value: GenerationSettings['thinkingLevel'];
  label: string;
  shortLabel: string;
  description: string;
}

export const EFFORT_LEVEL_OPTIONS: EffortLevelOption[] = [
  {
    value: 'minimal',
    label: 'Minimal (Fastest)',
    shortLabel: 'Minimal',
    description: 'Fastest replies with minimal internal reasoning.',
  },
  {
    value: 'low',
    label: 'Low (Light)',
    shortLabel: 'Low',
    description: 'Quick light reasoning for straightforward tasks.',
  },
  {
    value: 'medium',
    label: 'Medium (Balanced)',
    shortLabel: 'Medium',
    description: 'Balanced speed and analytical depth.',
  },
  {
    value: 'high',
    label: 'High (Deep)',
    shortLabel: 'High',
    description: 'Deep step-by-step reasoning for hard math, code, and audits.',
  },
];

const VALID_THINKING_LEVELS = new Set<GenerationSettings['thinkingLevel']>(['minimal', 'low', 'medium', 'high']);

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
  const strictEvidenceMode =
    typeof src.strictEvidenceMode === 'boolean' ? src.strictEvidenceMode : Boolean(defaults.strictEvidenceMode);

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
    strictEvidenceMode,
    enabledTools,
  };
}
