// Official user-supplied API key client (Claude / Anthropic, OpenAI, Google Gemini, Local Ollama)
// Keys stay in session memory by default; opt-in localStorage persistence only when user explicitly toggles it.

const AI_META_KEY = 'grove_ai_config_meta_v2';
const AI_KEY_STORAGE = 'grove_ai_saved_keys_v2';

export const AI_PROVIDERS = {
  anthropic: {
    id: 'anthropic',
    name: 'Claude (Anthropic)',
    short: 'Claude',
    badge: 'Anthropic Console API',
    defaultModel: 'claude-3-5-haiku-latest',
    models: ['claude-3-5-haiku-latest', 'claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest'],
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
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'o4-mini'],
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
      model: 'claude-3-5-haiku-latest',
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

  async complete({ systemPrompt, userPrompt, temperature = 0.45 }) {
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
          max_tokens: 2048,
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
      const data = await this.dispatchFetch(url, {
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature },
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

    const data = await this.dispatchFetch(url, {
      headers,
      body: {
        model,
        temperature,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      },
    });
    const out = data?.choices?.[0]?.message?.content || '';
    if (!out) throw new Error('Model returned an empty response.');
    return out.trim();
  }

  extractJson(text) {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced ? fenced[1] : text).trim();
    const firstBrace = candidate.search(/[\[{]/);
    if (firstBrace === -1) throw new Error('AI response did not contain JSON.');
    const openChar = candidate[firstBrace];
    const closeChar = openChar === '[' ? ']' : '}';
    const lastBrace = candidate.lastIndexOf(closeChar);
    const slice = lastBrace > firstBrace ? candidate.slice(firstBrace, lastBrace + 1) : candidate;
    return JSON.parse(slice);
  }

  async testConnection() {
    return this.complete({
      systemPrompt: 'You are a concise health-check assistant.',
      userPrompt: 'Reply with exactly: Grove connected',
      temperature: 0,
    });
  }

  async explainConcept({ mapTitle, folderName, nodeTitle, parentTitle }) {
    const raw = await this.complete({
      systemPrompt:
        'You are an expert study tutor. Return ONLY valid JSON with keys: "definition", "partOfSpeech", "example", "mnemonic", "notes", "question", "answer".',
      userPrompt: `Subject: ${folderName || 'General'}\nMind map: ${mapTitle}\nParent: ${parentTitle || mapTitle}\nConcept: "${nodeTitle}"`,
      temperature: 0.35,
    });
    return this.extractJson(raw);
  }

  async expandConcept({ mapTitle, folderName, nodeTitle, existingChildren = [] }) {
    const raw = await this.complete({
      systemPrompt:
        'Return ONLY a valid JSON array of 3 to 4 concise child sub-concepts with keys: "title" (2-4 words), "definition", "example", "mnemonic". Do not repeat existing children.',
      userPrompt: `Subject: ${folderName || 'General'}\nMap: ${mapTitle}\nConcept: "${nodeTitle}"\nExisting: ${existingChildren.join(', ') || 'None'}`,
      temperature: 0.45,
    });
    const arr = this.extractJson(raw);
    if (!Array.isArray(arr)) throw new Error('Expected a list of concepts.');
    return arr.slice(0, 5);
  }

  async generateFullMap({ topic, notes = '', folderName = '' }) {
    const raw = await this.complete({
      systemPrompt:
        'Return ONLY valid JSON with schema: {"title":"2-4 words","definition":"1-2 sentences","branches":[{"title":"1-3 words","definition":"short","children":[{"title":"1-4 words","definition":"clear","example":"short","mnemonic":"short"}]}]}. Provide 4 balanced branches with 2-3 sub-concepts each.',
      userPrompt: `Folder: ${folderName || 'General'}\nTopic: ${topic}\n${notes ? `Study notes:\n${notes.slice(0, 6000)}` : ''}`,
      temperature: 0.45,
    });
    return this.extractJson(raw);
  }

  async generateExamQuiz({ title, concepts, mode = 'mixed', count = 6 }) {
    const summary = concepts
      .slice(0, 18)
      .map((c) => `- ${c.title}: ${c.definition || c.back || c.notes || 'Key concept'}`)
      .join('\n');
    const modeRule =
      mode === 'mcq'
        ? 'Every question must have "type":"mcq".'
        : mode === 'free'
          ? 'Every question must have "type":"free".'
          : 'Mix roughly half "type":"mcq" and half "type":"free".';

    const raw = await this.complete({
      systemPrompt:
        `You are an exam writer. Generate ${count} high-quality study questions. ${modeRule} Return ONLY a valid JSON array. ` +
        'For "mcq": {"type":"mcq","conceptTitle":"...","question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"..."}. ' +
        'For "free": {"type":"free","conceptTitle":"...","question":"...","modelAnswer":"Clear ideal answer","keyPoints":["point 1","point 2","point 3"],"explanation":"..."}.',
      userPrompt: `Topic: ${title}\nStudy material:\n${summary}`,
      temperature: 0.45,
    });
    const arr = this.extractJson(raw);
    if (!Array.isArray(arr)) throw new Error('Expected quiz array.');
    return arr;
  }

  async gradeFreeResponse({ question, modelAnswer, userAnswer, keyPoints = [] }) {
    const raw = await this.complete({
      systemPrompt:
        'You are a strict but encouraging study grader. Grade the student answer against the model answer. Return ONLY valid JSON: ' +
        '{"passed":true/false,"scorePct":0-100,"whatWasRight":"1 sentence","whatWentWrong":"Specific gap or misconception to drill (or None if perfect)","missingPoints":["missing concept"],"drillTip":"1 short concrete takeaway"}',
      userPrompt: `Question: ${question}\nModel Answer: ${modelAnswer}\nKey Points: ${keyPoints.join('; ') || 'Derived from model answer'}\nStudent Answer: ${userAnswer}`,
      temperature: 0.2,
    });
    return this.extractJson(raw);
  }

  async tutorChat({ mapTitle, selectedNode, mapConcepts, userMessage }) {
    const contextList = mapConcepts
      .slice(0, 16)
      .map((c) => `- ${c.title}${c.definition ? `: ${c.definition}` : ''}`)
      .join('\n');
    return this.complete({
      systemPrompt:
        'You are Grove Study Tutor — warm, crisp, encouraging, and deeply accurate. Keep answers concise and tailored to active recall.',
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
