// Official user-supplied API key client (Claude / Anthropic, OpenAI, Google Gemini, Local Ollama)
// Keys stay in session memory by default; opt-in localStorage persistence only when user explicitly toggles it.

import { getStrictnessPreset, normalizeGradeResult } from './grader.js';

const AI_META_KEY = 'grove_ai_config_meta_v2';
const AI_KEY_STORAGE = 'grove_ai_saved_keys_v2';

export const AI_PROVIDERS = {
  anthropic: {
    id: 'anthropic',
    name: 'Claude (Anthropic)',
    short: 'Claude',
    badge: 'Anthropic Console API',
    defaultModel: 'claude-sonnet-4-20250514',
    models: [
      'claude-sonnet-4-20250514',
      'claude-haiku-4-5-20251001',
      'claude-3-7-sonnet-latest',
      'claude-3-5-haiku-latest',
    ],
    placeholder: 'sk-ant-api03-...',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    helpText: 'Paste an official API key from console.anthropic.com (pay-as-you-go Console key, not consumer OAuth).',
    requiresKey: true,
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    short: 'OpenAI',
    badge: 'OpenAI Platform API',
    defaultModel: 'gpt-4.1-mini',
    models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini', 'o4-mini'],
    placeholder: 'sk-proj-...',
    consoleUrl: 'https://platform.openai.com/api-keys',
    helpText: 'Paste an official pay-as-you-go API key from platform.openai.com.',
    requiresKey: true,
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    short: 'Gemini',
    badge: 'Google AI Studio',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    placeholder: 'AIza...',
    consoleUrl: 'https://aistudio.google.com/apikey',
    helpText: 'Paste an official API key from Google AI Studio (aistudio.google.com).',
    requiresKey: true,
  },
  local: {
    id: 'local',
    name: 'Local / OpenAI-Compatible',
    short: 'Local / Ollama',
    badge: 'Ollama · LM Studio · OpenRouter',
    defaultModel: 'llama3.2',
    models: ['llama3.2', 'qwen2.5:7b', 'gemma3:4b', 'mistral'],
    defaultBaseUrl: 'http://localhost:11434/v1',
    consoleUrl: 'https://ollama.com',
    helpText: 'Run free local models via Ollama (http://localhost:11434/v1) or connect OpenRouter.',
    requiresKey: false,
  },
};

function isOpenAiReasoningModel(modelName) {
  return /^(o[134](-|$)|gpt-5)/i.test(String(modelName || '').trim());
}

function tryParseJsonRelaxed(slice) {
  try {
    return JSON.parse(slice);
  } catch {
    // Strip trailing commas before } or ] and retry
    const cleaned = slice.replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(cleaned);
  }
}

function scanBalancedJson(text, startIdx) {
  const open = text[startIdx];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIdx, i + 1);
      }
    }
  }
  return null;
}

export class GroveAiClient {
  constructor() {
    this.memoryKeys = {};
    this.relayAvailable = false;
    this.config = this.loadConfig();
    this.detectLocalRelay();
  }

  loadConfig() {
    let meta = {
      provider: 'anthropic',
      model: 'claude-sonnet-4-20250514',
      baseUrl: 'http://localhost:11434/v1',
      rememberKey: false,
    };
    try {
      const raw = localStorage.getItem(AI_META_KEY);
      if (raw) meta = { ...meta, ...JSON.parse(raw) };
      if (meta.rememberKey) {
        const saved = JSON.parse(localStorage.getItem(AI_KEY_STORAGE) || '{}');
        if (saved && typeof saved === 'object') this.memoryKeys = saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return meta;
  }

  async detectLocalRelay() {
    try {
      const res = await fetch('/api/health', { method: 'GET' });
      if (res.ok) {
        const json = await res.json();
        this.relayAvailable = Boolean(json?.relay);
      }
    } catch {
      this.relayAvailable = false;
    }
  }

  getApiKey(providerId = this.config.provider) {
    return this.memoryKeys[providerId] || '';
  }

  isConfigured(providerId = this.config.provider) {
    const prov = AI_PROVIDERS[providerId] || AI_PROVIDERS.anthropic;
    if (!prov.requiresKey) return Boolean((this.config.baseUrl || '').trim());
    return Boolean(this.getApiKey(providerId).trim());
  }

  getActiveProviderName() {
    return (AI_PROVIDERS[this.config.provider] || AI_PROVIDERS.anthropic).short;
  }

  getActiveModelName() {
    const prov = AI_PROVIDERS[this.config.provider] || AI_PROVIDERS.anthropic;
    return this.config.model || prov.defaultModel;
  }

  saveConfig({ provider, model, baseUrl, apiKey, rememberKey }) {
    const prov = AI_PROVIDERS[provider] || AI_PROVIDERS.anthropic;
    this.config = {
      provider: prov.id,
      model: (model || prov.defaultModel).trim(),
      baseUrl: (baseUrl || prov.defaultBaseUrl || '').trim(),
      rememberKey: Boolean(rememberKey),
    };
    if (typeof apiKey === 'string') {
      this.memoryKeys[prov.id] = apiKey.trim();
    }

    try {
      localStorage.setItem(AI_META_KEY, JSON.stringify(this.config));
      if (this.config.rememberKey) {
        localStorage.setItem(AI_KEY_STORAGE, JSON.stringify(this.memoryKeys));
      } else {
        localStorage.removeItem(AI_KEY_STORAGE);
      }
    } catch {
      // Ignore
    }
  }

  clearSavedKey(providerId = this.config.provider) {
    delete this.memoryKeys[providerId];
    try {
      if (this.config.rememberKey) {
        localStorage.setItem(AI_KEY_STORAGE, JSON.stringify(this.memoryKeys));
      } else {
        localStorage.removeItem(AI_KEY_STORAGE);
      }
    } catch {
      // Ignore
    }
  }

  async dispatchFetch(url, { headers, body }) {
    if (this.relayAvailable) {
      const res = await fetch('/api/ai-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, method: 'POST', headers, body }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(this.formatApiError(res.status, text));
      return JSON.parse(text);
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(this.formatApiError(res.status, text));
    return JSON.parse(text);
  }

  formatApiError(status, rawText) {
    try {
      const parsed = JSON.parse(rawText);
      const msg = parsed?.error?.message || parsed?.error || parsed?.message;
      if (msg) return `API Error (${status}): ${msg}`;
    } catch {
      // Fallback
    }
    return `API Error (${status}): ${rawText.slice(0, 180) || 'Request failed'}`;
  }

  async complete({ systemPrompt, userPrompt, temperature = 0.45, maxTokens = 2048, jsonMode = null }) {
    if (!this.isConfigured()) {
      throw new Error('Connect Claude, OpenAI, Gemini, or local Ollama in Settings -> AI API first.');
    }

    const { provider, model, baseUrl } = this.config;
    const key = this.getApiKey(provider);

    if (provider === 'anthropic') {
      const url = 'https://api.anthropic.com/v1/messages';
      const headers = {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      };
      if (!this.relayAvailable) {
        headers['anthropic-dangerous-direct-browser-access'] = 'true';
      }
      const data = await this.dispatchFetch(url, {
        headers,
        body: {
          model,
          max_tokens: maxTokens,
          temperature,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        },
      });
      const out = data?.content?.map((c) => c.text || '').join('') || '';
      if (!out) throw new Error('Claude returned an empty response.');
      return out.trim();
    }

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const generationConfig = {
        temperature,
        maxOutputTokens: maxTokens,
      };
      if (jsonMode === 'object' || jsonMode === 'array') {
        generationConfig.responseMimeType = 'application/json';
      }
      const data = await this.dispatchFetch(url, {
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig,
        },
      });
      const out = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      if (!out) throw new Error('Gemini returned an empty response.');
      return out.trim();
    }

    // OpenAI or Local OpenAI-Compatible
    const endpointBase =
      provider === 'openai'
        ? 'https://api.openai.com/v1'
        : (baseUrl || 'http://localhost:11434/v1').replace(/\/+$/, '');
    const url = `${endpointBase}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;

    const reasoning = provider === 'openai' && isOpenAiReasoningModel(model);
    const body = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    };
    if (!reasoning) {
      body.temperature = temperature;
      body.max_tokens = maxTokens;
    } else {
      body.max_completion_tokens = Math.max(maxTokens, 2048);
    }
    if (provider === 'openai' && jsonMode === 'object') {
      body.response_format = { type: 'json_object' };
    }

    const data = await this.dispatchFetch(url, { headers, body });
    const out = data?.choices?.[0]?.message?.content || '';
    if (!out) throw new Error('Model returned an empty response.');
    return out.trim();
  }

  extractJson(text, { expect = 'any' } = {}) {
    const raw = String(text || '').trim();
    if (!raw) throw new Error('AI response was empty.');

    const candidates = [];
    // Prefer fenced ```json ... ``` blocks first
    const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let m;
    while ((m = fenceRegex.exec(raw)) !== null) {
      if (m[1]?.trim()) candidates.push(m[1].trim());
    }
    candidates.push(raw);

    const openChars = expect === 'object' ? ['{'] : expect === 'array' ? ['['] : ['{', '['];

    for (const cand of candidates) {
      // Fast path: whole candidate parses cleanly
      try {
        const direct = tryParseJsonRelaxed(cand);
        if (expect === 'object' && direct && !Array.isArray(direct) && typeof direct === 'object') return direct;
        if (expect === 'array' && Array.isArray(direct)) return direct;
        if (expect === 'any' && direct && typeof direct === 'object') return direct;
      } catch {
        // Fall through to balanced scanner
      }

      for (let i = 0; i < cand.length; i += 1) {
        if (!openChars.includes(cand[i])) continue;
        const slice = scanBalancedJson(cand, i);
        if (!slice) continue;
        try {
          const parsed = tryParseJsonRelaxed(slice);
          if (expect === 'object' && parsed && !Array.isArray(parsed) && typeof parsed === 'object') return parsed;
          if (expect === 'array' && Array.isArray(parsed)) return parsed;
          if (expect === 'any' && parsed && typeof parsed === 'object') return parsed;
        } catch {
          // Keep scanning in case earlier bracket was prose like "[Note]"
        }
      }
    }

    throw new Error('AI response did not contain valid structured JSON.');
  }

  async testConnection() {
    return this.complete({
      systemPrompt: 'You are a concise health-check assistant.',
      userPrompt: 'Reply with exactly: Ultro Studium connected',
      temperature: 0,
      maxTokens: 64,
    });
  }

  async explainConcept({ mapTitle, folderName, nodeTitle, parentTitle }) {
    const raw = await this.complete({
      systemPrompt:
        'You are an expert study tutor. Return ONLY valid JSON with keys: "definition", "partOfSpeech", "example", "mnemonic", "notes", "question", "answer".',
      userPrompt: `Subject: ${folderName || 'General'}\nMind map: ${mapTitle}\nParent: ${parentTitle || mapTitle}\nConcept: "${nodeTitle}"`,
      temperature: 0.35,
      jsonMode: 'object',
    });
    return this.extractJson(raw, { expect: 'object' });
  }

  async expandConcept({ mapTitle, folderName, nodeTitle, existingChildren = [] }) {
    const raw = await this.complete({
      systemPrompt:
        'Return ONLY a valid JSON array of 3 to 4 concise child sub-concepts with keys: "title" (2-4 words), "definition", "example", "mnemonic". Do not repeat existing children.',
      userPrompt: `Subject: ${folderName || 'General'}\nMap: ${mapTitle}\nConcept: "${nodeTitle}"\nExisting: ${existingChildren.join(', ') || 'None'}`,
      temperature: 0.45,
      jsonMode: 'array',
    });
    const arr = this.extractJson(raw, { expect: 'array' });
    if (!Array.isArray(arr)) throw new Error('Expected a list of concepts.');
    return arr.slice(0, 5);
  }

  async generateFullMap({ topic, notes = '', folderName = '' }) {
    const raw = await this.complete({
      systemPrompt:
        'Return ONLY valid JSON with schema: {"title":"2-4 words","definition":"1-2 sentences","branches":[{"title":"1-3 words","definition":"short","children":[{"title":"1-4 words","definition":"clear","example":"short","mnemonic":"short"}]}]}. Provide 4 balanced branches with 2-3 sub-concepts each.',
      userPrompt: `Folder: ${folderName || 'General'}\nTopic: ${topic}\n${notes ? `Study notes:\n${notes.slice(0, 6000)}` : ''}`,
      temperature: 0.45,
      jsonMode: 'object',
    });
    return this.extractJson(raw, { expect: 'object' });
  }

  async generateExamQuiz({ title, concepts, mode = 'mixed', count = 6 }) {
    const summary = concepts
      .slice(0, 18)
      .map(
        (c) =>
          `- ${c.title}${c.label && c.label !== 'Core' ? ` [Category: ${c.label}]` : ''}: ${c.definition || c.back || c.notes || 'Key concept'}${c.example ? ` (Example: ${c.example})` : ''}`,
      )
      .join('\n');
    const modeRule =
      mode === 'mcq'
        ? 'Every question must have "type":"mcq".'
        : mode === 'free'
          ? 'Every question must have "type":"free".'
          : 'Mix roughly half "type":"mcq" and half "type":"free".';

    const raw = await this.complete({
      systemPrompt:
        `You are an expert exam writer designing conceptual active-recall questions. Generate ${count} high-quality study questions that test understanding of the concrete study concepts (NEVER quiz the student on folder/category/branch names themselves, and never make a category label an MCQ answer option). ${modeRule} Return ONLY a valid JSON array. ` +
        'For "mcq": {"type":"mcq","conceptTitle":"...","question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"..."}. ' +
        'For "free": {"type":"free","conceptTitle":"...","question":"Clear conceptual short-answer question","modelAnswer":"Clear 1-3 sentence ideal answer","keyPoints":["Complete conceptual rubric criterion 1 (6-14 words)","Complete conceptual rubric criterion 2","Complete conceptual rubric criterion 3"],"explanation":"Brief takeaway"}.',
      userPrompt: `Topic: ${title}\nStudy material:\n${summary}`,
      temperature: 0.45,
      jsonMode: 'array',
    });
    const arr = this.extractJson(raw, { expect: 'array' });
    if (!Array.isArray(arr)) throw new Error('Expected quiz array.');
    return arr;
  }

  async gradeFreeResponse({
    subjectTitle = '',
    conceptTitle = '',
    parentBranch = '',
    question = '',
    modelAnswer = '',
    example = '',
    notes = '',
    userAnswer = '',
    keyPoints = [],
    strictness = 'balanced',
  }) {
    const preset = getStrictnessPreset(strictness);
    const rubricCriteriaText = (Array.isArray(keyPoints) ? keyPoints : [])
      .filter((k) => String(k || '').trim().split(/\s+/).length >= 2)
      .map((k, idx) => `${idx + 1}. ${k}`)
      .join('\n');

    const systemPrompt = [
      'You are an expert, fair, deeply accurate study grader evaluating a student free-response answer.',
      'CORE GRADING PRINCIPLES:',
      '1. Grade CONCEPTUAL UNDERSTANDING, never verbatim keyword matching. Award full credit for accurate paraphrases, synonyms, plain-English explanations, or valid real-world examples that show the student genuinely understands the idea.',
      '2. Detect FACTUAL ERRORS & REVERSALS strictly: if the student reverses cause-and-effect, confuses two concepts (e.g., horizontal vs vertical integration), or states something factually false, identify the exact misconception clearly and do not pass the answer.',
      '3. Guard against empty, overly vague, or question-parroting responses (merely rephrasing the prompt earns 0–20%).',
      '4. Score on a calibrated 0–100 scale:',
      '   - 90–100: Accurate, complete conceptual mastery in the student’s own words; zero factual errors.',
      '   - 70–89: Solid understanding of the core concept/mechanism; minor nuance or secondary detail omitted.',
      '   - 45–69: Partial understanding — captures one piece or is overly vague, missing an essential mechanism/link.',
      '   - 20–44: Major gap, misconception, or confusion with another concept.',
      '   - 0–19: Blank, off-topic, factually wrong, or pure prompt repetition.',
      `5. ${preset.aiGuidance}`,
      '6. Build a transparent 2–4 item conceptual "rubric" array derived from the question & reference material, marking each criterion "met", "partial", or "missed" with a concise note quoting or referencing what the student wrote.',
      '7. Write "improvedExample" as a crisp 1–2 sentence ideal revision that builds naturally on the student’s own phrasing (empty string if score >= 95).',
      'Return ONLY a single valid JSON object with exact keys:',
      '{"verdict":"correct"|"partial"|"incorrect","passed":true|false,"scorePct":0-100,"rubric":[{"criterion":"short conceptual requirement","status":"met"|"partial"|"missed","note":"brief evidence or gap"}],"whatWasRight":"1-2 sentences citing what the student got right","misconception":"specific factual error/reversal or empty string","whatWentWrong":"specific constructive gap to address (or empty string if >=95%)","missingPoints":["concise conceptual gap"],"improvedExample":"1-2 sentence polished version of student answer","drillTip":"1 short concrete active-recall tip"}',
    ].join('\n');

    const userLines = [
      subjectTitle ? `Subject / Map: ${subjectTitle}` : '',
      parentBranch ? `Branch / Category: ${parentBranch}` : '',
      conceptTitle ? `Target Concept: ${conceptTitle}` : '',
      `Question: ${question}`,
      `Reference Model Answer: ${modelAnswer}`,
      example ? `Reference Example: ${example}` : '',
      notes ? `Additional Study Context: ${notes}` : '',
      rubricCriteriaText ? `Conceptual Rubric Hints (treat as ideas, NOT exact required words):\n${rubricCriteriaText}` : '',
      `Strictness: ${preset.label} (pass threshold: ${preset.passPct}%)`,
      `Student Answer:\n"""\n${userAnswer}\n"""`,
    ].filter(Boolean);

    const raw = await this.complete({
      systemPrompt,
      userPrompt: userLines.join('\n\n'),
      temperature: 0.15,
      maxTokens: 1400,
      jsonMode: 'object',
    });

    const parsed = this.extractJson(raw, { expect: 'object' });
    return normalizeGradeResult(parsed, {
      strictness: preset.id,
      source: 'ai',
      providerName: this.getActiveProviderName(),
      modelName: this.getActiveModelName(),
    });
  }

  async clarifyFreeResponseGrade({
    conceptTitle = '',
    question = '',
    modelAnswer = '',
    userAnswer = '',
    currentGrade = {},
    studentFollowUp = '',
    strictness = 'balanced',
  }) {
    const preset = getStrictnessPreset(strictness);
    const systemPrompt = [
      'You are a fair, transparent study grader responding to a student who is asking about or clarifying their graded free-response answer.',
      'If the student’s clarification demonstrates genuine conceptual understanding or points out a valid paraphrase that was judged too harshly, revise the grade fairly (set "shouldRevise": true and include "revisedGrade").',
      'If the student’s original answer truly had a gap or misconception, explain kindly and specifically why, without giving unearned credit (set "shouldRevise": false, "revisedGrade": null).',
      'Return ONLY a single valid JSON object:',
      '{"reply":"Clear, helpful 2-4 sentence explanation directly answering the student","shouldRevise":true|false,"revisedGrade":null|{"verdict":"correct"|"partial"|"incorrect","passed":true|false,"scorePct":0-100,"rubric":[{"criterion":"...","status":"met"|"partial"|"missed","note":"..."}],"whatWasRight":"...","misconception":"","whatWentWrong":"...","missingPoints":[],"improvedExample":"...","drillTip":"..."}}',
    ].join('\n');

    const userPrompt = [
      conceptTitle ? `Concept: ${conceptTitle}` : '',
      `Question: ${question}`,
      `Model Answer: ${modelAnswer}`,
      `Original Student Answer: ${userAnswer}`,
      `Current Grade: ${currentGrade.scorePct}% (${currentGrade.verdict}) — Right: ${currentGrade.whatWasRight || 'N/A'} | Gap: ${currentGrade.whatWentWrong || 'None'}`,
      `Strictness: ${preset.label} (pass threshold: ${preset.passPct}%)`,
      `Student Question / Clarification: ${studentFollowUp}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const raw = await this.complete({
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      maxTokens: 1200,
      jsonMode: 'object',
    });

    const parsed = this.extractJson(raw, { expect: 'object' });
    return {
      reply: String(parsed.reply || 'Reviewed your clarification.').trim(),
      shouldRevise: Boolean(parsed.shouldRevise && parsed.revisedGrade),
      revisedGrade:
        parsed.shouldRevise && parsed.revisedGrade
          ? normalizeGradeResult(parsed.revisedGrade, {
              strictness: preset.id,
              source: 'ai',
              providerName: this.getActiveProviderName(),
              modelName: this.getActiveModelName(),
            })
          : null,
    };
  }

  async tutorChat({ mapTitle, selectedNode, mapConcepts, userMessage }) {
    const contextList = mapConcepts
      .slice(0, 16)
      .map((c) => `- ${c.title}${c.definition ? `: ${c.definition}` : ''}`)
      .join('\n');
    return this.complete({
      systemPrompt:
        'You are Ultro Studium Tutor — warm, crisp, encouraging, and deeply accurate. Keep answers concise and tailored to active recall.',
      userPrompt: `Current Mind Map: ${mapTitle}\nSelected Concept: ${selectedNode ? `${selectedNode.title} (${selectedNode.definition || 'no definition'})` : 'None'}\nOutline:\n${contextList}\n\nQuestion: ${userMessage}`,
      temperature: 0.5,
    });
  }
}

export async function lookupDictionaryWord(rawTerm) {
  const clean = (rawTerm || '').trim();
  if (!clean) throw new Error('Enter a word or term to look up.');

  const tryWord = async (word) => {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) && data[0] ? data[0] : null;
  };

  let entry = await tryWord(clean.toLowerCase());
  if (!entry && clean.includes(' ')) {
    const tokens = clean
      .split(/\s+/)
      .map((t) => t.replace(/[^a-zA-Z-]/g, ''))
      .filter((t) => t.length > 3)
      .sort((a, b) => b.length - a.length);
    for (const tok of tokens.slice(0, 2)) {
      entry = await tryWord(tok.toLowerCase());
      if (entry) break;
    }
  }

  if (!entry) {
    throw new Error(`No standard dictionary entry found for "${clean}". Try a single word or click "AI Explain".`);
  }

  const phoneticObj = (entry.phonetics || []).find((p) => p.text || p.audio) || {};
  const audioObj = (entry.phonetics || []).find((p) => p.audio) || {};
  const meanings = (entry.meanings || []).slice(0, 3).map((m) => ({
    partOfSpeech: m.partOfSpeech || '',
    definitions: (m.definitions || []).slice(0, 2).map((d) => ({
      definition: d.definition || '',
      example: d.example || '',
    })),
    synonyms: (m.synonyms || []).slice(0, 5),
  }));

  return {
    word: entry.word || clean,
    phonetic: entry.phonetic || phoneticObj.text || '',
    audioUrl: audioObj.audio || '',
    meanings,
  };
}
