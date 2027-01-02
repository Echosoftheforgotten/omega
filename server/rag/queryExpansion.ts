/**
 * Query normalization, light morphological stemming, and clinical/cardiology
 * synonym expansion strictly for retrieval coverage.
 *
 * IMPORTANT: Expanded terms improve candidate recall only; they are NEVER
 * treated as factual claims or injected as evidence into generated answers.
 */

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'what', 'how', 'can', 'you', 'your', 'about', 'into', 'does', 'did', 'has',
  'have', 'had', 'not', 'but', 'all', 'any', 'its', 'may', 'will', 'would',
  'could', 'should', 'when', 'where', 'which', 'who', 'why', 'been', 'being',
  'there', 'their', 'these', 'those', 'also', 'more', 'most', 'some', 'such',
  'than', 'then', 'they', 'them', 'only', 'very', 'explain', 'describe',
  'tell', 'give', 'list', 'find', 'show', 'search', 'check', 'does', 'between',
]);

export interface ExpandedQuery {
  originalQuery: string;
  normalizedQuery: string;
  originalTerms: string[];
  originalStems: string[];
  phrases: string[];
  expandedTerms: string[];
  expandedPhrases: string[];
}

interface SynonymGroup {
  triggers: string[];
  expansions: string[];
}

const CLINICAL_SYNONYM_GROUPS: SynonymGroup[] = [
  {
    triggers: ['right ventricular myocardial infarction', 'right ventricular infarction', 'rv infarction', 'rv mi', 'rvmi', 'right ventricular mi'],
    expansions: [
      'right ventricular infarction',
      'rv infarction',
      'rvmi',
      'rv involvement',
      'right ventricular involvement',
      'right ventricular ischemia',
      'right ventricular failure',
      'inferior myocardial infarction with right ventricular',
      'right coronary artery occlusion',
    ],
  },
  {
    triggers: ['v4r', 'right-sided ecg', 'right sided ecg', 'right precordial', 'right-sided leads', 'right sided lead'],
    expansions: [
      'v4r',
      'v3r',
      'v5r',
      'v6r',
      'right-sided',
      'right sided',
      'right precordial',
      'precordial lead',
      'st elevation',
      'electrocardiogram',
      'ecg',
    ],
  },
  {
    triggers: ['inferior-wall myocardial infarction', 'inferior wall myocardial infarction', 'inferior myocardial infarction', 'inferior mi', 'inferior stemi', 'iwmi'],
    expansions: [
      'inferior myocardial infarction',
      'inferior mi',
      'inferior stemi',
      'inferior wall',
      'leads ii iii avf',
      'ii iii avf',
      'right coronary artery',
      'rca',
    ],
  },
  {
    triggers: ['preload', 'preload dependence', 'preload-dependent', 'preload dependent', 'venous return'],
    expansions: [
      'preload',
      'venous return',
      'end-diastolic volume',
      'end diastolic volume',
      'filling pressure',
      'frank-starling',
      'starling',
      'right atrial pressure',
      'volume status',
    ],
  },
  {
    triggers: ['nitrate', 'nitrates', 'nitroglycerin', 'gtn', 'isosorbide', 'venodilation'],
    expansions: [
      'nitrate',
      'nitrates',
      'nitroglycerin',
      'glyceryl trinitrate',
      'isosorbide',
      'venodilation',
      'venodilator',
      'venous pooling',
      'vasodilator',
      'preload reduction',
      'hypotension',
    ],
  },
  {
    triggers: ['primary pci', 'percutaneous coronary intervention', 'primary angioplasty', 'angioplasty', 'pci'],
    expansions: [
      'percutaneous coronary intervention',
      'primary pci',
      'primary angioplasty',
      'coronary angioplasty',
      'angioplasty',
      'stent',
      'reperfusion',
      'thrombolysis',
      'fibrinolysis',
      'acute myocardial infarction',
    ],
  },
  {
    triggers: ['stemi', 'st-elevation myocardial infarction', 'st elevation myocardial infarction', 'acute myocardial infarction', 'heart attack'],
    expansions: [
      'stemi',
      'st-elevation',
      'st elevation',
      'myocardial infarction',
      'acute coronary syndrome',
      'coronary occlusion',
      'troponin',
      'reperfusion',
    ],
  },
  {
    triggers: ['frank-starling', 'frank starling', 'starling mechanism', 'starling law'],
    expansions: [
      'frank-starling',
      'starling',
      'preload',
      'stroke volume',
      'end-diastolic volume',
      'cardiac output',
      'sarcomere',
    ],
  },
  {
    triggers: ['jvp', 'jugular venous pressure', 'jugular venous distension', 'jvd', 'kussmaul'],
    expansions: [
      'jugular venous pressure',
      'jvp',
      'jugular venous distension',
      'jvd',
      'kussmaul sign',
      'central venous pressure',
      'cvp',
      'right atrial pressure',
      'neck veins',
    ],
  },
  {
    triggers: ['bradycardia', 'av block', 'heart block', 'conduction block', 'bezold-jarisch'],
    expansions: [
      'bradycardia',
      'atrioventricular block',
      'av block',
      'heart block',
      'sinus node',
      'vagal',
      'parasympathetic',
      'bezold-jarisch',
    ],
  },
  {
    triggers: ['cardiogenic shock', 'low cardiac output', 'hypoperfusion'],
    expansions: [
      'cardiogenic shock',
      'shock',
      'hypotension',
      'hypoperfusion',
      'cardiac output',
      'vasopressor',
      'inotropic',
      'hemodynamic',
    ],
  },
  {
    triggers: ['coronary artery', 'coronary arteries', 'coronary anatomy', 'rca', 'lad', 'lcx'],
    expansions: [
      'coronary artery',
      'right coronary artery',
      'rca',
      'left anterior descending',
      'lad',
      'circumflex',
      'lcx',
      'posterior descending',
      'pda',
    ],
  },
  {
    triggers: ['ecg', 'ekg', 'electrocardiogram', 'electrocardiography'],
    expansions: ['ecg', 'ekg', 'electrocardiogram', 'electrocardiography', 'lead', 'leads', 'st segment'],
  },
  {
    triggers: ['mi', 'myocardial infarction', 'infarction'],
    expansions: ['myocardial infarction', 'infarction', 'infarct', 'ischemia', 'necrosis'],
  },
  {
    triggers: ['rv', 'right ventricle', 'right ventricular'],
    expansions: ['right ventricle', 'right ventricular', 'rv'],
  },
];

export function normalizeQueryText(query: string): string {
  return query
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[^a-z0-9\-+\s/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stemTerm(term: string): string {
  const t = term.toLowerCase();
  if (t.length <= 3) return t;
  if (t.endsWith('ies') && t.length > 5) return `${t.slice(0, -3)}y`;
  if (t.endsWith('tions') && t.length > 7) return t.slice(0, -1);
  if (t.endsWith('ings') && t.length > 6) return t.slice(0, -4);
  if (t.endsWith('ing') && t.length > 6) return t.slice(0, -3);
  if (t.endsWith('ed') && t.length > 5) return t.slice(0, -2);
  if (t.endsWith('es') && t.length > 5 && /(ch|sh|s|x|z)es$/.test(t)) return t.slice(0, -2);
  if (t.endsWith('s') && !t.endsWith('ss') && t.length > 4) return t.slice(0, -1);
  if (t.endsWith('ventricular')) return 'ventric';
  if (t.endsWith('ventricle')) return 'ventric';
  if (t.endsWith('infarct')) return 'infarct';
  if (t.endsWith('infarction')) return 'infarct';
  return t;
}

export function tokenizeForSearch(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[^a-z0-9]+/g, ' ');
  return normalized
    .split(' ')
    .filter((t) => t.length >= 2);
}

export function expandClinicalQuery(query: string, enableExpansion = true): ExpandedQuery {
  const normalizedQuery = normalizeQueryText(query);
  const rawTokens = tokenizeForSearch(normalizedQuery);
  const originalTerms = Array.from(new Set(rawTokens.filter((t) => !STOP_WORDS.has(t))));
  const originalStems = Array.from(new Set(originalTerms.map(stemTerm)));

  // Build exact bigrams & key multi-word phrase from original terms
  const phrases: string[] = [];
  if (originalTerms.length >= 2 && originalTerms.length <= 6) {
    phrases.push(originalTerms.join(' '));
  }
  const cleanJoined = normalizedQuery.replace(/[-/]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleanJoined.includes(' ') && cleanJoined.length >= 5 && cleanJoined.length <= 60) {
    phrases.push(cleanJoined);
  }
  for (let i = 0; i < rawTokens.length - 1; i++) {
    const a = rawTokens[i];
    const b = rawTokens[i + 1];
    if (!STOP_WORDS.has(a) && !STOP_WORDS.has(b)) {
      phrases.push(`${a} ${b}`);
    }
  }

  const expandedTermSet = new Set<string>();
  const expandedPhraseSet = new Set<string>();

  if (enableExpansion) {
    const padded = ` ${cleanJoined} `;
    for (const group of CLINICAL_SYNONYM_GROUPS) {
      const matched = group.triggers.some((trig) => {
        const cleanTrig = trig.toLowerCase().replace(/[-/]+/g, ' ').replace(/\s+/g, ' ').trim();
        return padded.includes(` ${cleanTrig} `) || originalTerms.includes(cleanTrig);
      });
      if (!matched) continue;
      for (const exp of group.expansions) {
        const cleanExp = exp.toLowerCase().replace(/[-/]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (cleanExp.includes(' ')) {
          if (!phrases.includes(cleanExp)) expandedPhraseSet.add(cleanExp);
        }
        for (const tok of tokenizeForSearch(cleanExp)) {
          if (!STOP_WORDS.has(tok) && !originalTerms.includes(tok)) {
            expandedTermSet.add(tok);
          }
        }
      }
    }
  }

  return {
    originalQuery: query.trim(),
    normalizedQuery,
    originalTerms,
    originalStems,
    phrases: Array.from(new Set(phrases)),
    expandedTerms: Array.from(expandedTermSet),
    expandedPhrases: Array.from(expandedPhraseSet),
  };
}
