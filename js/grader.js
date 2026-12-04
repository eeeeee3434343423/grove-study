// Conceptual rubric extraction, smart local semantic grader, and AI grade normalization

export const GRADING_STRICTNESS = {
  lenient: {
    id: 'lenient',
    label: 'Lenient',
    passPct: 60,
    partialPct: 40,
    shortDesc: 'Concept check (60%+ passes, forgives brief wording)',
    aiGuidance:
      'LENIENT mode: Pass (>= 60%) whenever the student captures the core gist accurately, even if brief, informal, or missing minor secondary details. Still fail (< 60%) if factually wrong, reversed, or blank.',
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    passPct: 70,
    partialPct: 45,
    shortDesc: 'Recommended (70%+ passes, rewards accurate paraphrasing)',
    aiGuidance:
      'BALANCED mode: Pass (>= 70%) when the student accurately explains the core concept and primary mechanism/significance in their own words with no major factual errors. Minor omitted details still pass (70–89%) with a brief polish tip.',
  },
  strict: {
    id: 'strict',
    label: 'Strict (Exam)',
    passPct: 80,
    partialPct: 55,
    shortDesc: 'AP / Exam rubric (80%+ passes, requires mechanism & precision)',
    aiGuidance:
      'STRICT EXAM mode: Pass (>= 80%) only when the student clearly and accurately covers the core definition, causal mechanism/key details, and avoids vagueness or factual imprecision.',
  },
};

export function getStrictnessPreset(id) {
  return GRADING_STRICTNESS[id] || GRADING_STRICTNESS.balanced;
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'for', 'of', 'in', 'on', 'at', 'to',
  'by', 'up', 'as', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'has', 'have', 'had',
  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
  'that', 'this', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'theirs', 'we', 'our',
  'you', 'your', 'he', 'she', 'his', 'her', 'who', 'whom', 'whose', 'which', 'what', 'when',
  'where', 'why', 'how', 'with', 'from', 'into', 'onto', 'over', 'under', 'about', 'after',
  'before', 'during', 'through', 'between', 'within', 'without', 'against', 'among', 'across',
  'than', 'then', 'only', 'also', 'very', 'just', 'more', 'most', 'some', 'many', 'much', 'such',
  'each', 'both', 'few', 'other', 'another', 'often', 'usually', 'generally', 'typically', 'well',
  'make', 'made', 'makes', 'making', 'used', 'using', 'use', 'uses', 'become', 'became', 'known',
  'called', 'refers', 'refer', 'means', 'meaning', 'include', 'includes', 'including', 'defined',
  'concept', 'term', 'idea', 'thing', 'things', 'way', 'ways', 'part', 'parts', 'type', 'types',
  'example', 'explain', 'describe', 'words', 'own', 'significance', 'definition', 'characterized',
  'emerging', 'large', 'small', 'major', 'main', 'key', 'important', 'based', 'linked', 'related',
]);

// Curated academic & study synonym groups for conceptual paraphrase matching
const SYNONYM_GROUPS = [
  ['increase', 'rise', 'grow', 'growth', 'expand', 'expansion', 'boost', 'higher', 'raise', 'accelerate', 'surge', 'gain'],
  ['decrease', 'drop', 'reduce', 'reduction', 'decline', 'shrink', 'lower', 'fall', 'lessen', 'cut', 'diminish', 'slow'],
  ['cause', 'trigger', 'lead', 'produce', 'create', 'drive', 'spark', 'generate', 'induce', 'result'],
  ['prevent', 'stop', 'block', 'inhibit', 'halt', 'restrict', 'limit', 'prohibit', 'ban', 'forbid', 'curb'],
  ['control', 'dominate', 'monopolize', 'monopoly', 'own', 'ownership', 'govern', 'command', 'capture'],
  ['combine', 'merge', 'merger', 'consolidate', 'consolidation', 'unite', 'integrate', 'integration', 'absorb', 'acquire', 'buy'],
  ['company', 'firm', 'corporation', 'corporate', 'business', 'enterprise', 'industry', 'manufacturer', 'trust'],
  ['competitor', 'rival', 'competition', 'competing', 'peer'],
  ['supplier', 'supply', 'raw', 'material', 'resource', 'input', 'distribution', 'stage', 'chain'],
  ['worker', 'labor', 'laborer', 'employee', 'workforce', 'union', 'wage', 'staff'],
  ['money', 'capital', 'wealth', 'profit', 'revenue', 'income', 'finance', 'financial', 'economic', 'economy'],
  ['law', 'act', 'statute', 'legislation', 'regulation', 'policy', 'rule', 'legal', 'government', 'federal', 'state'],
  ['fast', 'rapid', 'quick', 'speed', 'velocity', 'rate', 'efficient', 'efficiency', 'mass'],
  ['machine', 'mechanized', 'factory', 'industrial', 'manufacturing', 'production', 'assembly'],
  ['energy', 'power', 'atp', 'fuel', 'electricity', 'force', 'work'],
  ['cell', 'cellular', 'membrane', 'organelle', 'cytoplasm', 'nucleus'],
  ['convert', 'transform', 'turn', 'change', 'shift', 'translate'],
  ['store', 'storage', 'retain', 'hold', 'save', 'memory', 'encode'],
  ['recall', 'retrieve', 'retrieval', 'remember', 'test', 'practice'],
  ['equal', 'same', 'identical', 'equivalent', 'match', 'balance', 'equilibrium'],
  ['different', 'distinct', 'opposite', 'contrast', 'vary', 'diverse', 'separate'],
  ['protect', 'defend', 'shield', 'safeguard', 'preserve', 'immune'],
  ['transport', 'move', 'carry', 'deliver', 'ship', 'transfer', 'flow', 'railroad'],
  ['communicate', 'communication', 'signal', 'transmit', 'message', 'information', 'telegraph'],
  ['price', 'cost', 'expense', 'fee', 'tariff', 'rate'],
  ['market', 'trade', 'commerce', 'consumer', 'customer', 'buyer', 'demand'],
  ['freedom', 'liberty', 'autonomy', 'independent', 'laissez', 'unregulated', 'free'],
  ['gap', 'inequality', 'disparity', 'divide', 'unequal', 'unfair'],
];

const SYNONYM_TO_CANONICAL = new Map();
SYNONYM_GROUPS.forEach((group, idx) => {
  const canonical = `syn_${idx}`;
  for (const word of group) {
    SYNONYM_TO_CANONICAL.set(stemWord(word), canonical);
    SYNONYM_TO_CANONICAL.set(word, canonical);
  }
});

// High-signal directional / conceptual opposites for misconception detection
const ANTONYM_PAIRS = [
  ['increase', 'decrease'],
  ['rise', 'fall'],
  ['higher', 'lower'],
  ['expand', 'shrink'],
  ['grow', 'decline'],
  ['horizontal', 'vertical'],
  ['competitor', 'supplier'],
  ['supply', 'demand'],
  ['buyer', 'seller'],
  ['producer', 'consumer'],
  ['input', 'output'],
  ['import', 'export'],
  ['dominant', 'recessive'],
  ['endothermic', 'exothermic'],
  ['anabolic', 'catabolic'],
  ['mitosis', 'meiosis'],
  ['acid', 'base'],
  ['cathode', 'anode'],
  ['oxidation', 'reduction'],
  ['inflation', 'deflation'],
  ['monopoly', 'competition'],
  ['private', 'public'],
  ['centralized', 'decentralized'],
  ['allow', 'prohibit'],
  ['encourage', 'prevent'],
];

const NEGATION_WORDS = new Set([
  'not', 'no', 'never', 'none', 'neither', 'nor', 'without', 'lack', 'lacks', 'lacking',
  'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wasnt', 'werent', 'wont', 'cant', 'cannot',
  'never', 'hardly', 'barely', 'opposite', 'instead', 'rather', 'false', 'untrue',
]);

export function stemWord(raw) {
  let w = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (w.length <= 3) return w;

  // Common irregular/suffix normalizations
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ves') && w.length > 4) return `${w.slice(0, -3)}f`;
  if (w.endsWith('ation') && w.length > 7) return w.slice(0, -5);
  if (w.endsWith('ition') && w.length > 7) return w.slice(0, -5);
  if (w.endsWith('ment') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('ness') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('able') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('ible') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('izing') && w.length > 7) return w.slice(0, -5);
  if (w.endsWith('ising') && w.length > 7) return w.slice(0, -5);
  if (w.endsWith('ized') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('ised') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('ing') && w.length > 5) {
    w = w.slice(0, -3);
    if (w.length > 3 && w[w.length - 1] === w[w.length - 2]) w = w.slice(0, -1);
    return w;
  }
  if (w.endsWith('ied') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ed') && w.length > 4) {
    w = w.slice(0, -2);
    if (w.length > 3 && w[w.length - 1] === w[w.length - 2]) w = w.slice(0, -1);
    return w;
  }
  if (w.endsWith('ly') && w.length > 5) return w.slice(0, -2);
  if (w.endsWith('ity') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('al') && w.length > 5) return w.slice(0, -2);
  if (w.endsWith('es') && w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is') && w.length > 3) {
    return w.slice(0, -1);
  }
  return w;
}

function damerauLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function tokenizeAll(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean);
}

function extractContentTokens(text) {
  const raw = tokenizeAll(text);
  const tokens = [];
  for (const w of raw) {
    if (w.length < 3 && !/^\d+$/.test(w)) continue;
    if (STOP_WORDS.has(w)) continue;
    const stemmed = stemWord(w);
    if (!stemmed || STOP_WORDS.has(stemmed)) continue;
    tokens.push({
      raw: w,
      stem: stemmed,
      syn: SYNONYM_TO_CANONICAL.get(stemmed) || SYNONYM_TO_CANONICAL.get(w) || null,
      isNumber: /^\d+$/.test(w),
    });
  }
  return tokens;
}

function tokensMatch(targetTok, userTok) {
  if (targetTok.raw === userTok.raw || targetTok.stem === userTok.stem) return 1.0;
  if (targetTok.isNumber || userTok.isNumber) return targetTok.raw === userTok.raw ? 1.0 : 0;
  if (targetTok.syn && userTok.syn && targetTok.syn === userTok.syn) return 0.92;
  // Shared prefix for closely related forms (e.g. "monopol" in monopoly/monopolize)
  if (targetTok.stem.length >= 5 && userTok.stem.length >= 5) {
    const minLen = Math.min(targetTok.stem.length, userTok.stem.length);
    const maxLen = Math.max(targetTok.stem.length, userTok.stem.length);
    if (
      (targetTok.stem.startsWith(userTok.stem) || userTok.stem.startsWith(targetTok.stem)) &&
      minLen / maxLen >= 0.72
    ) {
      return 0.9;
    }
  }
  // Typo tolerance via Damerau-Levenshtein
  const maxDist = targetTok.raw.length >= 8 ? 2 : targetTok.raw.length >= 5 ? 1 : 0;
  if (maxDist > 0) {
    const dist = Math.min(
      damerauLevenshtein(targetTok.raw, userTok.raw),
      damerauLevenshtein(targetTok.stem, userTok.stem),
    );
    if (dist <= maxDist) return 0.88;
  }
  return 0;
}

function cleanClauseText(s) {
  return String(s || '')
    .replace(/^[-•*\d.)\s]+/, '')
    .replace(/\s+/g, ' ')
    .replace(/[,;:\s]+$/, '')
    .trim();
}

/**
 * Extracts 2–5 human-readable conceptual rubric points from a model answer (never single stop words).
 */
export function extractConceptClauses(modelAnswer, { example = '', notes = '', keyPoints = [] } = {}) {
  // If we already have meaningful multi-word rubric points (e.g., from AI quiz generator), preserve them
  const existingMeaningful = (Array.isArray(keyPoints) ? keyPoints : [])
    .map(cleanClauseText)
    .filter((p) => p.split(/\s+/).length >= 2 && p.length >= 10);
  if (existingMeaningful.length >= 2) {
    return existingMeaningful.slice(0, 5);
  }

  const text = cleanClauseText(modelAnswer);
  if (!text) return [];

  // Split by sentence boundaries, semicolons, and em-dashes first
  let pieces = text
    .split(/(?<=[.!?])\s+|\s*;\s*|\s+[—–]\s+/)
    .map(cleanClauseText)
    .filter((p) => p.length >= 12);

  // If still 1 long sentence, split along strong conceptual clauses
  if (pieces.length === 1 && pieces[0].length > 75) {
    const subPieces = pieces[0]
      .split(/,\s+(?:and|while|whereas|which|allowing|enabling|resulting|causing|leading|reducing|increasing|combining)\s+|,\s+(?=[a-z0-9-]+\s+[a-z0-9-]+\s+[a-z0-9-]+)/i)
      .map(cleanClauseText)
      .filter((p) => extractContentTokens(p).length >= 2);
    if (subPieces.length >= 2) {
      pieces = subPieces;
    }
  }

  // Deduplicate and keep 2-4 crisp conceptual clauses
  const clauses = [];
  for (const p of pieces) {
    if (extractContentTokens(p).length === 0) continue;
    const clipped = p.length > 115 ? `${p.slice(0, 112).trim()}…` : p;
    if (!clauses.some((c) => c.toLowerCase() === clipped.toLowerCase())) {
      clauses.push(clipped);
    }
    if (clauses.length >= 4) break;
  }

  // Add concrete example/note hint only if model answer produced just 1 short clause
  if (clauses.length < 2 && example && cleanClauseText(example).length >= 12) {
    const ex = cleanClauseText(example);
    clauses.push(`Example / application: ${ex.length > 90 ? `${ex.slice(0, 87)}…` : ex}`);
  } else if (clauses.length < 2 && notes && cleanClauseText(notes).length >= 15) {
    const nt = cleanClauseText(notes).split(/(?<=[.!?])\s+/)[0];
    if (nt && extractContentTokens(nt).length >= 2) {
      clauses.push(nt.length > 100 ? `${nt.slice(0, 97)}…` : nt);
    }
  }

  return clauses.length ? clauses : [text.slice(0, 120)];
}

function detectMisconception(userAnswer, modelAnswer) {
  const userWords = tokenizeAll(userAnswer);
  const modelWords = tokenizeAll(modelAnswer);
  const userStems = new Set(userWords.map(stemWord));
  const modelStems = new Set(modelWords.map(stemWord));

  // 1. Check for directional/conceptual antonym flips
  for (const [a, b] of ANTONYM_PAIRS) {
    const sa = stemWord(a);
    const sb = stemWord(b);
    const modelHasA = modelStems.has(sa) && !modelStems.has(sb);
    const modelHasB = modelStems.has(sb) && !modelStems.has(sa);
    const userHasA = userStems.has(sa) && !userStems.has(sb);
    const userHasB = userStems.has(sb) && !userStems.has(sa);

    if (modelHasA && userHasB) {
      return `Possible reversal: your answer mentions "${b}", whereas the model concept centers on "${a}".`;
    }
    if (modelHasB && userHasA) {
      return `Possible reversal: your answer mentions "${a}", whereas the model concept centers on "${b}".`;
    }
  }

  // 2. Check if user negates a core affirmative term from the model answer
  const modelHasNeg = modelWords.some((w) => NEGATION_WORDS.has(w));
  if (!modelHasNeg) {
    const coreModelStems = new Set(extractContentTokens(modelAnswer).map((t) => t.stem));
    for (let i = 0; i < userWords.length; i += 1) {
      if (NEGATION_WORDS.has(userWords[i])) {
        const windowWords = userWords.slice(i + 1, i + 5);
        const negatedCore = windowWords.find((w) => coreModelStems.has(stemWord(w)));
        if (negatedCore) {
          return `Negation warning: you wrote "${userWords[i]} ... ${negatedCore}", which may contradict the model definition.`;
        }
      }
    }
  }

  return '';
}

export function gradeFreeResponseLocally({
  question = '',
  conceptTitle = '',
  modelAnswer = '',
  userAnswer = '',
  keyPoints = [],
  example = '',
  notes = '',
  strictness = 'balanced',
  fallbackReason = '',
} = {}) {
  const preset = getStrictnessPreset(strictness);
  const cleanUser = String(userAnswer || '').trim();
  const clauses = extractConceptClauses(modelAnswer, { example, notes, keyPoints });

  if (cleanUser.length < 4 || tokenizeAll(cleanUser).length < 2) {
    return normalizeGradeResult(
      {
        verdict: 'incorrect',
        passed: false,
        scorePct: 0,
        rubric: clauses.map((c) => ({ criterion: c, status: 'missed', note: 'Not addressed yet' })),
        whatWasRight: '',
        misconception: '',
        whatWentWrong: 'Your answer was blank or too brief to demonstrate conceptual understanding.',
        missingPoints: clauses.slice(0, 4),
        improvedExample: '',
        drillTip: 'Write 1–2 complete sentences explaining what this concept is and how/why it works.',
      },
      { strictness: preset.id, source: fallbackReason ? 'local-fallback' : 'local', fallbackReason },
    );
  }

  const userTokens = extractContentTokens(cleanUser);
  const promptTokens = extractContentTokens(`${question} ${conceptTitle}`);
  const modelTokens = extractContentTokens(modelAnswer);

  // Guard against pure question parroting
  const uniqueUserStems = [...new Set(userTokens.map((t) => t.stem))];
  const novelUserTokens = userTokens.filter(
    (ut) => !promptTokens.some((pt) => tokensMatch(pt, ut) >= 0.9),
  );
  const modelOnlyTokens = modelTokens.filter(
    (mt) => !promptTokens.some((pt) => tokensMatch(pt, mt) >= 0.9),
  );
  const novelHitsOnModel = modelOnlyTokens.filter((mt) =>
    novelUserTokens.some((ut) => tokensMatch(mt, ut) >= 0.85),
  );

  if (
    uniqueUserStems.length >= 2 &&
    novelUserTokens.length === 0 &&
    modelOnlyTokens.length >= 2
  ) {
    return normalizeGradeResult(
      {
        verdict: 'incorrect',
        passed: false,
        scorePct: 10,
        rubric: clauses.map((c) => ({ criterion: c, status: 'missed', note: 'Only echoed prompt terms' })),
        whatWasRight: 'You referenced the topic from the prompt.',
        misconception: '',
        whatWentWrong: 'Your response mostly repeated words from the question without explaining the underlying concept.',
        missingPoints: clauses.slice(0, 4),
        improvedExample: '',
        drillTip: 'Explain the mechanism or meaning beyond the term itself — imagine teaching it to someone who has never heard the term.',
      },
      { strictness: preset.id, source: fallbackReason ? 'local-fallback' : 'local', fallbackReason },
    );
  }

  // Score each conceptual clause independently
  const rubric = [];
  let totalWeight = 0;
  let earnedWeight = 0;
  const matchedSummary = [];
  const missingClauses = [];

  for (let i = 0; i < clauses.length; i += 1) {
    const clause = clauses[i];
    const isExampleBonus = clause.startsWith('Example / application:');
    const weight = isExampleBonus ? 0.6 : i === 0 ? 1.25 : 1.0;
    const cTokens = extractContentTokens(clause);
    const dedup = [];
    const seen = new Set();
    for (const t of cTokens) {
      if (!seen.has(t.stem)) {
        seen.add(t.stem);
        dedup.push(t);
      }
    }

    if (!dedup.length) continue;

    let hitSum = 0;
    const matchedWords = [];
    for (const ct of dedup) {
      let best = 0;
      for (const ut of userTokens) {
        const s = tokensMatch(ct, ut);
        if (s > best) best = s;
      }
      if (best >= 0.85) {
        hitSum += best;
        matchedWords.push(ct.raw);
      }
    }

    // Coverage ratio with gentle curve so paraphrasing 65%+ of core clause terms counts as full credit
    const rawRatio = hitSum / dedup.length;
    const adjustedRatio = Math.min(1, rawRatio / 0.72);
    totalWeight += weight;
    earnedWeight += weight * adjustedRatio;

    let status = 'missed';
    let note = 'Not covered in your explanation';
    if (adjustedRatio >= 0.72) {
      status = 'met';
      note = matchedWords.length
        ? `Covered (${matchedWords.slice(0, 3).join(', ')})`
        : 'Covered clearly';
      matchedSummary.push(clause);
    } else if (adjustedRatio >= 0.35) {
      status = 'partial';
      note = matchedWords.length
        ? `Partially covered (${matchedWords.slice(0, 2).join(', ')}) — add more detail`
        : 'Partially addressed — needs clearer mechanism';
      missingClauses.push(clause);
    } else {
      missingClauses.push(clause);
    }

    rubric.push({ criterion: clause, status, note });
  }

  // Compute overall coverage blended with novel-concept recall
  const clauseScore = totalWeight > 0 ? (earnedWeight / totalWeight) * 100 : 50;
  const novelBonusRatio =
    modelOnlyTokens.length > 0 ? Math.min(1, novelHitsOnModel.length / Math.max(1, modelOnlyTokens.length * 0.6)) : 0.5;
  let scorePct = Math.round(clauseScore * 0.78 + novelBonusRatio * 22);

  // Check for negation / directional reversal
  const misconception = detectMisconception(cleanUser, modelAnswer);
  if (misconception) {
    scorePct = Math.min(scorePct, 42);
  }

  // Penalize super-short keyword dumps (< 5 words when model answer is detailed)
  if (tokenizeAll(cleanUser).length < 5 && tokenizeAll(modelAnswer).length >= 16) {
    scorePct = Math.min(scorePct, 58);
  }

  scorePct = Math.max(0, Math.min(100, scorePct));
  const passed = !misconception && scorePct >= preset.passPct;
  const verdict = passed ? 'correct' : scorePct >= preset.partialPct && !misconception ? 'partial' : 'incorrect';

  const metCount = rubric.filter((r) => r.status === 'met').length;
  const partialCount = rubric.filter((r) => r.status === 'partial').length;

  let whatWasRight = '';
  if (metCount > 0) {
    whatWasRight = `You captured ${metCount} of ${rubric.length} core rubric point${rubric.length === 1 ? '' : 's'}${partialCount ? ` (plus ${partialCount} partial)` : ''}.`;
  } else if (partialCount > 0) {
    whatWasRight = `You were on the right track on ${partialCount} rubric point${partialCount === 1 ? '' : 's'}, showing partial recall.`;
  } else {
    whatWasRight = 'Your response did not yet match the core concepts in the model definition.';
  }

  let whatWentWrong = '';
  if (misconception) {
    whatWentWrong = `${misconception} Double-check the direction/relationship in the model answer below.`;
  } else if (passed) {
    whatWentWrong =
      missingClauses.length && scorePct < 95
        ? `Solid answer! To push this to 100%, also weave in: ${missingClauses[0]}`
        : '';
  } else if (verdict === 'partial') {
    whatWentWrong = `Close! You have part of the concept, but missed key explanation details needed for full credit (${preset.label} threshold: ${preset.passPct}%).`;
  } else {
    whatWentWrong = `Missing core concept details required for a complete explanation. Compare each rubric row below with the model answer.`;
  }

  const drillTip = misconception
    ? 'Contrast the two opposite ideas side by side, then rewrite your explanation in 1 crisp sentence.'
    : passed
      ? scorePct >= 95
        ? 'Spot-on recall — you explained this clearly without relying on rote wording.'
        : 'Strong understanding! Skim the unchecked nuance above to lock in an exam-ready answer.'
      : 'Click "Revise & Re-grade" to rewrite your answer incorporating the missed rubric points from memory.';

  return normalizeGradeResult(
    {
      verdict,
      passed,
      scorePct,
      rubric,
      whatWasRight,
      misconception,
      whatWentWrong,
      missingPoints: missingClauses.slice(0, 4),
      improvedExample: '',
      drillTip,
    },
    {
      strictness: preset.id,
      source: fallbackReason ? 'local-fallback' : 'local',
      fallbackReason,
    },
  );
}

function cleanOptionalText(val) {
  const s = String(val || '').trim();
  if (!s || /^(none|n\/a|null|nothing|no gap|no gaps|no misconceptions?)\.?$/i.test(s)) return '';
  return s;
}

/**
 * Normalizes AI or local grader results into a rock-solid, consistent structure.
 */
export function normalizeGradeResult(
  raw = {},
  {
    strictness = 'balanced',
    source = 'ai',
    providerName = '',
    modelName = '',
    fallbackReason = '',
  } = {},
) {
  const preset = getStrictnessPreset(strictness);

  // Parse scorePct robustly (handles numbers, "85%", "85/100", etc.)
  let scorePct = Number(raw.scorePct);
  if (!Number.isFinite(scorePct) && typeof raw.scorePct === 'string') {
    const m = raw.scorePct.match(/(\d+(?:\.\d+)?)/);
    scorePct = m ? Number(m[1]) : NaN;
  }
  if (!Number.isFinite(scorePct)) {
    scorePct = raw.passed ? Math.max(preset.passPct + 10, 80) : 35;
  }
  scorePct = Math.max(0, Math.min(100, Math.round(scorePct)));

  const misconception = cleanOptionalText(raw.misconception);
  const rubric = Array.isArray(raw.rubric)
    ? raw.rubric
        .filter((item) => item && (item.criterion || item.point))
        .slice(0, 6)
        .map((item) => {
          const st = String(item.status || '').toLowerCase();
          const status =
            st === 'met' || st === 'pass' || st === 'correct'
              ? 'met'
              : st === 'partial' || st === 'almost'
                ? 'partial'
                : 'missed';
          return {
            criterion: String(item.criterion || item.point || '').trim(),
            status,
            note: String(item.note || item.evidence || '').trim(),
          };
        })
    : [];

  // Reconcile scorePct & passed cleanly against strictness preset
  let passed = typeof raw.passed === 'boolean' ? raw.passed : scorePct >= preset.passPct;
  if (scorePct >= preset.passPct && !misconception) passed = true;
  if (scorePct < preset.passPct - 5) passed = false;

  const rawVerdict = String(raw.verdict || '').toLowerCase();
  let verdict;
  if (passed) {
    verdict = 'correct';
  } else if (rawVerdict === 'partial' || (!misconception && scorePct >= preset.partialPct)) {
    verdict = 'partial';
  } else {
    verdict = 'incorrect';
  }

  const missingPoints = Array.isArray(raw.missingPoints)
    ? raw.missingPoints.map(cleanOptionalText).filter(Boolean).slice(0, 5)
    : [];

  return {
    verdict,
    passed,
    scorePct,
    rubric,
    whatWasRight: cleanOptionalText(raw.whatWasRight),
    misconception,
    whatWentWrong: cleanOptionalText(raw.whatWentWrong),
    missingPoints,
    improvedExample: cleanOptionalText(raw.improvedExample),
    drillTip: cleanOptionalText(raw.drillTip),
    strictness: preset.id,
    strictnessLabel: preset.label,
    passThreshold: preset.passPct,
    source, // 'ai' | 'local' | 'local-fallback'
    providerName,
    modelName,
    fallbackReason: String(fallbackReason || '').trim(),
  };
}
