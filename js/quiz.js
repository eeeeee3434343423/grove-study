import { getIntervalMeta } from './srs.js';
import { playSoftChime } from './study.js';

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'into', 'over', 'such', 'have', 'been',
  'were', 'when', 'what', 'which', 'where', 'while', 'about', 'their', 'there', 'they', 'them',
  'than', 'then', 'only', 'also', 'more', 'most', 'some', 'many', 'much', 'each', 'both', 'make',
  'made', 'used', 'using', 'through', 'between', 'under', 'after', 'before', 'during', 'because',
  'other', 'often', 'being', 'does', 'very', 'just', 'like', 'well', 'within', 'without', 'term',
]);

function extractKeyTerms(text) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return [...new Set(words)].slice(0, 10);
}

function gradeFreeResponseLocally(userAnswer, modelAnswer, keyPoints = []) {
  const cleanUser = String(userAnswer || '').trim().toLowerCase();
  if (cleanUser.length < 3) {
    return {
      passed: false,
      scorePct: 0,
      whatWasRight: 'No substantive answer entered.',
      whatWentWrong: 'Your answer was empty or too brief to demonstrate recall.',
      missingPoints: keyPoints.length ? keyPoints : extractKeyTerms(modelAnswer).slice(0, 5),
      drillTip: 'Try writing at least 1–2 clear sentences covering the core mechanism and why it matters.',
    };
  }

  const targetTerms = keyPoints.length
    ? keyPoints.flatMap((kp) => extractKeyTerms(kp))
    : extractKeyTerms(modelAnswer);
  const uniqueTargets = [...new Set(targetTerms)].slice(0, 8);

  const matched = [];
  const missing = [];
  for (const term of uniqueTargets) {
    const stem = term.length > 5 ? term.slice(0, -1) : term;
    if (cleanUser.includes(term) || cleanUser.includes(stem)) {
      matched.push(term);
    } else {
      missing.push(term);
    }
  }

  const ratio = uniqueTargets.length ? matched.length / uniqueTargets.length : 0.6;
  const scorePct = Math.min(100, Math.round(ratio * 100));
  const passed = scorePct >= 55;

  return {
    passed,
    scorePct,
    whatWasRight: matched.length
      ? `You captured key concepts: ${matched.slice(0, 5).join(', ')}.`
      : 'Your answer did not match the core vocabulary in the model definition.',
    whatWentWrong: passed
      ? missing.length
        ? `Strong answer! To make it 100% exam-ready, also mention: ${missing.slice(0, 3).join(', ')}.`
        : 'Spot-on recall covering all essential points.'
      : `You missed key concepts required for a complete definition: ${missing.slice(0, 5).join(', ') || 'core mechanism & definition'}.`,
    missingPoints: missing.slice(0, 5),
    drillTip: passed
      ? 'Great job — compare with the model answer to lock in phrasing.'
      : 'Re-read the highlighted missing keywords, say the definition aloud, then drill this question again.',
  };
}

function playTimeoutTone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [420, 330, 260].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.07, ctx.currentTime + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.14);
      osc.stop(ctx.currentTime + i * 0.14 + 0.28);
    });
  } catch {
    // Ignore
  }
}

export class QuizPageView {
  constructor({
    containerEl,
    store,
    aiClient,
    onOpenSettings,
    onOpenMapStatus,
    onToast,
  }) {
    this.containerEl = containerEl;
    this.store = store;
    this.aiClient = aiClient;
    this.onOpenSettings = onOpenSettings;
    this.onOpenMapStatus = onOpenMapStatus;
    this.onToast = onToast;

    // Configurator state
    this.sourceType = 'map'; // 'map' | 'custom' | 'missed'
    this.sourceId = null;
    this.labelFilter = 'all';
    this.format = 'mixed'; // 'mixed' | 'mcq' | 'free'
    this.questionCount = 6;
    this.timerMinutes = 0; // 0 = off

    // Active quiz session state
    this.stage = 'setup'; // 'setup' | 'running' | 'results'
    this.questions = [];
    this.currentIdx = 0;
    this.results = []; // [{ questionObj, userAnswer, passed, feedback, timedOut }]
    this.currentFeedback = null;
    this.aiGenerated = false;
    this.busy = false;
    this.lockedOut = false;
    this.srsUpdateSummary = null;

    // Timer internals
    this.timerRemainingSec = 0;
    this.timerTotalSec = 0;
    this.timerInterval = null;
    this.startedAt = 0;
  }

  configureAndLaunch({ sourceType = 'map', sourceId = null, labelFilter = 'all', autoStart = false } = {}) {
    this.stopTimer();
    this.sourceType = sourceType;
    this.sourceId = sourceId || this.store.state.activeMapId;
    this.labelFilter = labelFilter;
    this.stage = 'setup';
    if (autoStart) {
      this.startLocalQuiz();
    } else {
      this.render();
    }
  }

  ensureValidSource() {
    if (this.sourceType === 'missed') return;
    if (this.sourceType === 'custom' && this.sourceId && this.store.state.customDecks[this.sourceId]) return;
    if (this.sourceType === 'map' && this.sourceId && this.store.state.maps[this.sourceId]) return;
    this.sourceType = 'map';
    this.sourceId = this.store.state.activeMapId || Object.keys(this.store.state.maps)[0] || null;
  }

  getSourcePool() {
    this.ensureValidSource();
    if (this.sourceType === 'missed') {
      return {
        title: 'Missed Questions Drill Bank',
        key: 'missed',
        labels: [],
        items: (this.store.state.missedBank || []).map((m) => ({
          id: m.id,
          nodeId: m.nodeId || null,
          mapId: m.mapId || null,
          title: m.conceptTitle || 'Missed Concept',
          definition: m.modelAnswer || m.correctAnswerText || '',
          question: m.question,
          example: m.explanation || '',
          label: 'Missed Drill',
          savedMcq: m.type === 'mcq' ? m : null,
        })),
      };
    }

    if (this.sourceType === 'custom') {
      const deck = this.store.state.customDecks[this.sourceId];
      if (!deck) return { title: 'Deck', key: 'none', labels: [], items: [] };
      const all = (deck.cards || []).map((c) => ({
        id: c.id,
        title: c.front,
        definition: c.back,
        question: '',
        example: c.example || '',
        label: c.label || 'General',
      }));
      const filtered = this.labelFilter === 'all' ? all : all.filter((x) => x.label === this.labelFilter);
      return {
        title: deck.name,
        key: `deck:${deck.id}`,
        labels: [...new Set(all.map((x) => x.label))],
        items: filtered,
      };
    }

    const map = this.store.state.maps[this.sourceId];
    if (!map) return { title: 'Mind Map', key: 'none', labels: [], items: [] };
    const all = Object.values(map.nodes || {}).map((n) => ({
      id: n.id,
      nodeId: n.id,
      mapId: map.id,
      title: n.title,
      definition: n.answer || n.definition || n.notes || '',
      question: n.question || '',
      example: n.example || '',
      mnemonic: n.mnemonic || '',
      label: n.parentId && map.nodes[n.parentId] ? map.nodes[n.parentId].title : 'Core',
    }));
    const filtered = this.labelFilter === 'all' ? all : all.filter((x) => x.label === this.labelFilter);
    return {
      title: map.title,
      key: `map:${map.id}`,
      map,
      labels: [...new Set(all.map((x) => x.label))],
      items: filtered,
    };
  }

  startLocalQuiz(customQuestions = null) {
    this.stopTimer();
    const pool = this.getSourcePool();

    if (customQuestions) {
      this.questions = customQuestions;
    } else {
      const usable = pool.items.filter((i) => (i.definition || '').trim().length > 5 || i.savedMcq);
      const sourceItems = usable.length >= 2 ? usable : pool.items;
      if (!sourceItems.length) {
        this.onToast?.('No concepts available for this filter.', { type: 'warn' });
        return;
      }

      const limit = this.questionCount === 999 ? sourceItems.length : Math.min(this.questionCount, sourceItems.length);
      const chosen = shuffle(sourceItems).slice(0, limit);

      this.questions = chosen.map((item, idx) => {
        if (item.savedMcq && this.format !== 'free') {
          return { ...item.savedMcq, sourceKey: pool.key };
        }
        const qType =
          this.format === 'mcq'
            ? 'mcq'
            : this.format === 'free'
              ? 'free'
              : idx % 2 === 0
                ? 'mcq'
                : 'free';

        if (qType === 'free') {
          return {
            type: 'free',
            nodeId: item.nodeId || null,
            mapId: item.mapId || null,
            sourceKey: pool.key,
            conceptTitle: item.title,
            question: item.question || `Explain "${item.title}" in your own words (include its definition & significance).`,
            modelAnswer: item.definition || `${item.title} (${item.label})`,
            keyPoints: extractKeyTerms(item.definition),
            explanation: item.example
              ? `${item.definition} Example: ${item.example}`
              : item.definition,
          };
        }

        // Build MCQ with distractors
        const distractors = shuffle(sourceItems.filter((o) => o.id !== item.id)).slice(0, 3);
        while (distractors.length < 3) {
          distractors.push({
            id: `fill-${distractors.length}`,
            title: ['Alternative Concept', 'Unrelated Factor', 'Secondary Process'][distractors.length],
            definition: 'Not the matching concept.',
          });
        }
        const opts = shuffle([item, ...distractors]);
        const correctIndex = opts.findIndex((o) => o.id === item.id);

        return {
          type: 'mcq',
          nodeId: item.nodeId || null,
          mapId: item.mapId || null,
          sourceKey: pool.key,
          conceptTitle: item.title,
          question: item.question
            ? item.question
            : `Which concept best matches this description?\n“${item.definition || item.title}”`,
          options: opts.map((o) => (item.question ? o.definition || o.title : o.title)),
          optionMeta: opts.map((o) => ({ title: o.title, def: o.definition })),
          correctIndex,
          correctAnswerText: item.question ? item.definition || item.title : item.title,
          explanation: item.example
            ? `${item.title}: ${item.definition} (Example: ${item.example})`
            : `${item.title}: ${item.definition}`,
        };
      });
    }

    this.aiGenerated = false;
    this.beginQuizSession();
  }

  async startAiQuiz() {
    if (!this.aiClient.isConfigured()) {
      this.onOpenSettings?.('ai');
      this.onToast?.('Connect Claude, OpenAI, or Gemini in Settings to generate AI exam questions.', { type: 'warn' });
      return;
    }
    const pool = this.getSourcePool();
    if (!pool.items.length) return;

    this.busy = true;
    this.render();
    try {
      const count = this.questionCount === 999 ? Math.min(10, pool.items.length) : this.questionCount;
      const aiQs = await this.aiClient.generateExamQuiz({
        title: pool.title,
        concepts: pool.items,
        mode: this.format,
        count,
      });
      this.questions = aiQs.map((q) => ({
        ...q,
        type: q.type === 'free' ? 'free' : 'mcq',
        sourceKey: pool.key,
        mapId: this.sourceType === 'map' ? this.sourceId : null,
        correctAnswerText: q.type === 'free' ? q.modelAnswer : q.options?.[q.correctIndex] || '',
      }));
      this.aiGenerated = true;
      this.busy = false;
      this.beginQuizSession();
    } catch (err) {
      this.busy = false;
      this.onToast?.(err.message || 'AI quiz failed', { type: 'error' });
      this.render();
    }
  }

  beginQuizSession() {
    this.stage = 'running';
    this.currentIdx = 0;
    this.results = [];
    this.currentFeedback = null;
    this.lockedOut = false;
    this.srsUpdateSummary = null;
    this.startedAt = Date.now();

    if (this.timerMinutes > 0) {
      this.timerTotalSec = Math.round(this.timerMinutes * 60);
      this.timerRemainingSec = this.timerTotalSec;
      this.timerInterval = setInterval(() => {
        this.timerRemainingSec -= 1;
        if (this.timerRemainingSec <= 0) {
          this.timerRemainingSec = 0;
          this.stopTimer();
          this.triggerLockout();
        } else {
          this.updateTimerHud();
        }
      }, 1000);
    }
    this.render();
  }

  stopTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  triggerLockout() {
    this.lockedOut = true;
    playTimeoutTone();
    // Mark current & remaining unanswered questions as timed-out / missed!
    const startAt = this.currentFeedback ? this.currentIdx + 1 : this.currentIdx;
    for (let i = startAt; i < this.questions.length; i += 1) {
      const q = this.questions[i];
      const rec = {
        questionObj: q,
        userAnswer: '(No answer — locked out by timer)',
        passed: false,
        timedOut: true,
        whatWentWrong: 'Ran out of time before answering. Practice speed recall on this concept.',
      };
      this.results.push(rec);
      this.store.recordMissedQuestion({
        ...q,
        userAnswer: rec.userAnswer,
        whatWentWrong: rec.whatWentWrong,
      });
    }
    this.finishQuiz();
  }

  updateTimerHud() {
    const clock = this.containerEl.querySelector('#quizTimerClock');
    const bar = this.containerEl.querySelector('#quizTimerBarFill');
    const wrap = this.containerEl.querySelector('#quizTimerHud');
    if (clock) clock.textContent = this.formatClock(this.timerRemainingSec);
    if (bar && this.timerTotalSec > 0) {
      bar.style.width = `${Math.max(0, (this.timerRemainingSec / this.timerTotalSec) * 100)}%`;
    }
    if (wrap) {
      wrap.classList.toggle('is-warn', this.timerRemainingSec <= 30 && this.timerRemainingSec > 10);
      wrap.classList.toggle('is-danger', this.timerRemainingSec <= 10);
    }
  }

  formatClock(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  answerMcq(optIdx) {
    if (this.lockedOut || this.currentFeedback) return;
    const q = this.questions[this.currentIdx];
    const passed = optIdx === q.correctIndex;
    const chosenText = q.options[optIdx] || '';
    const chosenMeta = q.optionMeta?.[optIdx];
    const correctText = q.options[q.correctIndex] || q.correctAnswerText || '';

    let whatWentWrong = '';
    if (!passed) {
      whatWentWrong = chosenMeta?.def
        ? `You picked "${chosenText}" (which actually means: ${chosenMeta.def.slice(0, 120)}). The correct answer is "${correctText}".`
        : `You picked "${chosenText}", but the correct concept is "${correctText}".`;
    }

    this.currentFeedback = {
      type: 'mcq',
      selectedIdx: optIdx,
      passed,
      whatWasRight: passed ? `Correct! "${correctText}" matches the prompt.` : '',
      whatWentWrong,
      explanation: q.explanation || '',
    };

    this.recordSingleOutcome(q, chosenText, passed, whatWentWrong);
    this.render();
  }

  async submitFreeResponse(userText) {
    if (this.lockedOut || this.currentFeedback) return;
    const q = this.questions[this.currentIdx];
    const clean = (userText || '').trim();
    let grade;

    if (this.aiClient.isConfigured()) {
      this.busy = true;
      this.render();
      try {
        grade = await this.aiClient.gradeFreeResponse({
          question: q.question,
          modelAnswer: q.modelAnswer,
          userAnswer: clean,
          keyPoints: q.keyPoints || [],
        });
      } catch {
        grade = gradeFreeResponseLocally(clean, q.modelAnswer, q.keyPoints);
      } finally {
        this.busy = false;
      }
    } else {
      grade = gradeFreeResponseLocally(clean, q.modelAnswer, q.keyPoints);
    }

    this.currentFeedback = {
      type: 'free',
      userText: clean,
      passed: Boolean(grade.passed),
      scorePct: grade.scorePct ?? (grade.passed ? 100 : 30),
      whatWasRight: grade.whatWasRight || '',
      whatWentWrong: grade.whatWentWrong || '',
      missingPoints: grade.missingPoints || [],
      drillTip: grade.drillTip || '',
      modelAnswer: q.modelAnswer,
    };

    this.recordSingleOutcome(q, clean, Boolean(grade.passed), grade.whatWentWrong || '');
    this.render();
  }

  overrideFreeResponsePassed() {
    if (!this.currentFeedback || this.currentFeedback.passed) return;
    const last = this.results[this.results.length - 1];
    if (last) {
      last.passed = true;
      last.whatWentWrong = '';
      this.store.resolveMissedQuestion(last.questionObj.question);
      if (last.questionObj.mapId && last.questionObj.nodeId) {
        this.store.advanceNodeFromQuiz(last.questionObj.mapId, last.questionObj.nodeId, true);
      }
    }
    this.currentFeedback.passed = true;
    this.currentFeedback.whatWentWrong = 'Marked correct via self-review.';
    this.render();
  }

  recordSingleOutcome(q, userAnswer, passed, whatWentWrong) {
    this.results.push({
      questionObj: q,
      userAnswer,
      passed,
      timedOut: false,
      whatWentWrong,
    });

    if (q.mapId && q.nodeId) {
      this.store.advanceNodeFromQuiz(q.mapId, q.nodeId, passed);
    }
    if (passed) {
      this.store.resolveMissedQuestion(q.question);
    } else {
      this.store.recordMissedQuestion({
        ...q,
        userAnswer,
        whatWentWrong,
      });
    }
  }

  nextQuestion() {
    if (this.currentIdx + 1 >= this.questions.length) {
      this.stopTimer();
      this.finishQuiz();
    } else {
      this.currentIdx += 1;
      this.currentFeedback = null;
      this.render();
    }
  }

  finishQuiz() {
    this.stage = 'results';
    const total = Math.max(1, this.results.length);
    const correct = this.results.filter((r) => r.passed).length;
    const scorePct = Math.round((correct / total) * 100);
    if (!this.lockedOut && scorePct >= 75) playSoftChime();

    // Advance Mind Map Spaced Retention (1 step only — NEVER auto-master from 1 quiz!)
    if (this.sourceType === 'map' && this.sourceId) {
      const map = this.store.state.maps[this.sourceId];
      if (map && map.srs?.enabled) {
        const updatedSrs = this.store.recordMapSpacedReview(map.id, {
          mode: 'quiz',
          scorePct,
          correct,
          total,
        });
        const meta = getIntervalMeta(updatedSrs.stageIndex);
        this.srsUpdateSummary = {
          passed: scorePct >= 75,
          nextStageLabel: meta.longLabel,
          passedSessions: updatedSrs.passedSessions,
        };
      }
    }
    this.render();
  }

  drillMissedFromResults() {
    const missedQs = this.results.filter((r) => !r.passed).map((r) => r.questionObj);
    if (!missedQs.length) return;
    this.startLocalQuiz(missedQs);
  }

  render() {
    this.ensureValidSource();
    const pool = this.getSourcePool();
    const allMaps = Object.values(this.store.state.maps).filter((m) => m.status !== 'retired');
    const customDecks = Object.values(this.store.state.customDecks || {});
    const missedCount = (this.store.state.missedBank || []).length;

    const railHtml = `
      <aside class="page-rail">
        <div class="rail-head">
          <h4>Quiz Sources</h4>
        </div>

        <button type="button" class="rail-drill-banner ${this.sourceType === 'missed' ? 'is-active' : ''}" data-qz-src="missed">
          <div>
            <strong>🔥 Missed Questions Drill</strong>
            <span>Practice concepts that went wrong</span>
          </div>
          <span class="rail-badge ${missedCount ? 'is-due' : ''}">${missedCount}</span>
        </button>

        <div class="rail-section-label mt-10">Mind Maps</div>
        <div class="rail-list">
          ${allMaps
            .map(
              (m) => `
              <button type="button" class="rail-item ${this.sourceType === 'map' && this.sourceId === m.id ? 'is-active' : ''}" data-qz-map="${m.id}">
                <div class="rail-item-top">
                  <span class="rail-item-name">${escHtml(m.title)}</span>
                  <span class="rail-badge">${Object.keys(m.nodes).length}</span>
                </div>
                <div class="rail-item-sub">${m.srs?.enabled ? `SRS Stage ${(m.srs.stageIndex || 0) + 1}/7` : 'SRS Off'}</div>
              </button>
            `,
            )
            .join('')}
        </div>

        <div class="rail-section-label mt-10">Imported Document Decks</div>
        <div class="rail-list">
          ${
            customDecks.length
              ? customDecks
                  .map(
                    (d) => `
                    <button type="button" class="rail-item ${this.sourceType === 'custom' && this.sourceId === d.id ? 'is-active' : ''}" data-qz-deck="${d.id}">
                      <div class="rail-item-top">
                        <span class="rail-item-name">📄 ${escHtml(d.name)}</span>
                        <span class="rail-badge">${d.cards.length}</span>
                      </div>
                      <div class="rail-item-sub">${(d.labels || []).join(', ') || 'Labeled deck'}</div>
                    </button>
                  `,
                  )
                  .join('')
              : `<div class="rail-empty">Upload a PDF/TXT on the Flashcards page to quiz labeled documents here.</div>`
          }
        </div>
      </aside>
    `;

    let bodyHtml = '';
    if (this.busy) {
      bodyHtml = `
        <div class="study-empty-card">
          <div class="spinner-ring"></div>
          <h2>${this.stage === 'running' ? 'Grading Your Free Response…' : 'Building AI Exam Quiz…'}</h2>
          <p>Using ${escHtml(this.aiClient.getActiveProviderName())} to evaluate concepts &amp; pinpoint exact gaps.</p>
        </div>
      `;
    } else if (this.stage === 'running') {
      bodyHtml = this.renderRunningQuiz();
    } else if (this.stage === 'results') {
      bodyHtml = this.renderResultsScreen(pool);
    } else {
      bodyHtml = this.renderSetupScreen(pool);
    }

    this.containerEl.innerHTML = `
      <div class="dedicated-page-layout">
        ${railHtml}
        <div class="page-main-pane">
          <div class="page-subnav">
            <div>
              <h2 class="page-title">Quiz Studio — ${escHtml(pool.title)}</h2>
              <p class="page-subtitle">Multiple Choice &amp; Free Response with wrong-answer diagnostics, pressure lockout timer, and targeted drilling.</p>
            </div>
            ${
              this.stage !== 'setup'
                ? `<button type="button" class="btn-soft btn-xs" data-qz="back-setup">← Quiz Settings</button>`
                : ''
            }
          </div>
          ${bodyHtml}
        </div>
      </div>
    `;

    this.bindEvents();
  }

  renderSetupScreen(pool) {
    return `
      <div class="quiz-setup-card">
        <div class="setup-grid">
          <div class="setup-block">
            <label class="ins-label">Question Format</label>
            <div class="seg-row">
              <button type="button" class="pill-tab ${this.format === 'mixed' ? 'is-active' : ''}" data-qz-fmt="mixed">Mixed (MCQ + Free)</button>
              <button type="button" class="pill-tab ${this.format === 'mcq' ? 'is-active' : ''}" data-qz-fmt="mcq">Multiple Choice</button>
              <button type="button" class="pill-tab ${this.format === 'free' ? 'is-active' : ''}" data-qz-fmt="free">Free Response</button>
            </div>
          </div>

          <div class="setup-block">
            <label class="ins-label">Question Count</label>
            <div class="seg-row">
              ${[5, 6, 10, 999]
                .map(
                  (n) =>
                    `<button type="button" class="pill-tab ${this.questionCount === n ? 'is-active' : ''}" data-qz-cnt="${n}">${n === 999 ? `All (${pool.items.length})` : n}</button>`,
                )
                .join('')}
            </div>
          </div>

          <div class="setup-block">
            <label class="ins-label">⏱ Pressure Timer (Hard Lockout at 00:00)</label>
            <div class="seg-row">
              ${[0, 1, 2, 5, 10]
                .map(
                  (m) =>
                    `<button type="button" class="pill-tab ${this.timerMinutes === m ? 'is-active' : ''}" data-qz-tmr="${m}">${m === 0 ? 'No Timer' : `${m} min`}</button>`,
                )
                .join('')}
              <input type="number" id="quizCustomTimerMin" class="mini-num-input" min="1" max="90" placeholder="Custom" value="${[0, 1, 2, 5, 10].includes(this.timerMinutes) ? '' : this.timerMinutes}" />
            </div>
          </div>

          ${
            pool.labels.length > 1
              ? `
                <div class="setup-block">
                  <label class="ins-label">Filter by Label / Branch</label>
                  <div class="seg-row">
                    <button type="button" class="chip-btn ${this.labelFilter === 'all' ? 'is-active' : ''}" data-qz-lbl="all">All Labels</button>
                    ${pool.labels
                      .map(
                        (l) =>
                          `<button type="button" class="chip-btn ${this.labelFilter === l ? 'is-active' : ''}" data-qz-lbl="${escHtml(l)}">${escHtml(l)}</button>`,
                      )
                      .join('')}
                  </div>
                </div>
              `
              : ''
          }
        </div>

        <div class="policy-notice mt-10">
          <strong>True Mastery Rule:</strong> Passing a quiz once advances your Spaced Retention ladder (<code>1h → 3h → 1d → 3d → 7d → 30d → 2mo</code>) instead of instantly marking the subject mastered. Missed questions are saved to your <strong>Missed Drill Bank</strong> so you can drill weak spots.
        </div>

        <div class="setup-launch-row">
          <button type="button" class="btn-primary" data-qz="start-local" ${pool.items.length ? '' : 'disabled'}>
            Start Quiz (${Math.min(this.questionCount === 999 ? pool.items.length : this.questionCount, pool.items.length)} Questions)
          </button>
          <button type="button" class="btn-soft is-ai" data-qz="start-ai" ${pool.items.length ? '' : 'disabled'}>
            ✨ Generate AI Exam Quiz ${this.aiClient.isConfigured() ? `(${this.aiClient.getActiveProviderName()})` : '(Connect Claude / OpenAI)'}
          </button>
        </div>
      </div>
    `;
  }

  renderRunningQuiz() {
    const q = this.questions[this.currentIdx];
    const fb = this.currentFeedback;
    const letters = ['A', 'B', 'C', 'D'];
    const scoreSoFar = this.results.filter((r) => r.passed).length;

    const timerHud =
      this.timerMinutes > 0
        ? `
          <div id="quizTimerHud" class="pressure-timer-hud ${this.timerRemainingSec <= 10 ? 'is-danger' : this.timerRemainingSec <= 30 ? 'is-warn' : ''}">
            <div class="pt-row">
              <span>⏱ <strong>Exam Pressure Timer</strong> — Locks out automatically at 00:00</span>
              <span id="quizTimerClock" class="pt-clock">${this.formatClock(this.timerRemainingSec)}</span>
            </div>
            <div class="pt-bar"><div id="quizTimerBarFill" class="pt-bar-fill" style="width:${Math.max(0, (this.timerRemainingSec / Math.max(1, this.timerTotalSec)) * 100)}%"></div></div>
          </div>
        `
        : '';

    let interactionHtml = '';
    if (q.type === 'mcq') {
      interactionHtml = `
        <div class="quiz-options">
          ${q.options
            .map((opt, idx) => {
              let cls = '';
              if (fb) {
                if (idx === q.correctIndex) cls = 'is-correct';
                else if (idx === fb.selectedIdx) cls = 'is-wrong';
              }
              return `
                <button type="button" class="quiz-option ${cls}" data-qz-opt="${idx}" ${fb || this.lockedOut ? 'disabled' : ''}>
                  <span class="quiz-letter">${letters[idx] || idx + 1}</span>
                  <span class="quiz-opt-text">${escHtml(opt)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      `;
    } else {
      interactionHtml = `
        <form id="freeRespForm" class="free-resp-form">
          <textarea id="freeRespInput" class="form-control" rows="4" placeholder="Type your full explanation from memory..." ${fb || this.lockedOut ? 'disabled' : ''}>${escHtml(fb?.userText || '')}</textarea>
          ${
            !fb
              ? `<div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
                   <span class="form-help">${this.aiClient.isConfigured() ? `✨ Graded by ${this.aiClient.getActiveProviderName()} rubric` : 'Graded locally via key-concept rubric'}</span>
                   <button type="submit" class="btn-primary">Submit &amp; Grade Answer</button>
                 </div>`
              : ''
          }
        </form>
      `;
    }

    const feedbackHtml = fb
      ? `
        <div class="quiz-feedback ${fb.passed ? 'is-correct' : 'is-wrong'}">
          <div class="qf-head">
            <strong>${fb.passed ? '✓ Solid Recall!' : '✕ Needs Drilling — What Went Wrong:'}</strong>
            ${fb.type === 'free' ? `<span class="qf-score-pill">${fb.scorePct}% concept match</span>` : ''}
          </div>
          ${fb.whatWasRight ? `<p>${escHtml(fb.whatWasRight)}</p>` : ''}
          ${!fb.passed && fb.whatWentWrong ? `<p class="qf-wrong-detail"><strong>Gap identified:</strong> ${escHtml(fb.whatWentWrong)}</p>` : ''}
          ${
            fb.missingPoints?.length && !fb.passed
              ? `<div class="qf-missing-chips"><span>Missing key terms:</span> ${fb.missingPoints.map((p) => `<span class="missing-chip">${escHtml(p)}</span>`).join('')}</div>`
              : ''
          }
          ${fb.modelAnswer ? `<div class="qf-model-box"><strong>Model Answer:</strong> ${escHtml(fb.modelAnswer)}</div>` : ''}
          ${fb.explanation ? `<p class="qf-explain">${escHtml(fb.explanation)}</p>` : ''}
          <div class="qf-actions">
            ${
              fb.type === 'free' && !fb.passed
                ? `<button type="button" class="btn-soft btn-xs" data-qz="override-pass">I captured the right idea — mark correct</button>`
                : ''
            }
            <button type="button" class="btn-primary" data-qz="next">
              ${this.currentIdx + 1 >= this.questions.length ? 'Finish & View Diagnosis →' : 'Next Question →'}
            </button>
          </div>
        </div>
      `
      : '';

    return `
      ${timerHud}
      <div class="study-topbar">
        <div class="study-top-left">
          <span class="quiz-badge ${this.aiGenerated ? 'is-ai' : ''}">${q.type === 'free' ? '✍️ Free Response' : '☑️ Multiple Choice'}</span>
          <span class="study-counter">Question ${this.currentIdx + 1} of ${this.questions.length} · Score ${scoreSoFar}</span>
        </div>
      </div>
      <div class="study-progress-track">
        <div class="study-progress-fill" style="width:${Math.round(((this.currentIdx + 1) / this.questions.length) * 100)}%"></div>
      </div>
      <div class="quiz-card">
        <p class="quiz-question">${escHtml(q.question).replace(/\n/g, '<br>')}</p>
        ${interactionHtml}
        ${feedbackHtml}
      </div>
    `;
  }

  renderResultsScreen(pool) {
    const total = Math.max(1, this.results.length);
    const correct = this.results.filter((r) => r.passed).length;
    const pct = Math.round((correct / total) * 100);
    const elapsedSec = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
    const missed = this.results.filter((r) => !r.passed);

    return `
      <div class="results-panel ${this.lockedOut ? 'is-locked' : ''}">
        <div class="results-head">
          <div class="study-trophy">${this.lockedOut ? '🔒' : pct >= 80 ? '🎯' : '📘'}</div>
          <div>
            <h3>${this.lockedOut ? 'Time Expired — Quiz Locked Out' : `Quiz Diagnosis — ${correct}/${total} (${pct}%)`}</h3>
            <p>
              Completed in <strong>${this.formatClock(elapsedSec)}</strong>.
              ${
                this.srsUpdateSummary
                  ? this.srsUpdateSummary.passed
                    ? `Spaced Retention advanced — next scheduled review in <strong>${this.srsUpdateSummary.nextStageLabel}</strong> (${this.srsUpdateSummary.passedSessions} passed spaced session${this.srsUpdateSummary.passedSessions === 1 ? '' : 's'} so far; true mastery builds across spaced reviews).`
                    : `Score under 75% — Spaced Retention scheduled a quick <strong>1h</strong> refresh so you can lock this down.`
                  : 'Every missed question has been added to your Missed Questions Drill Bank.'
              }
            </p>
          </div>
        </div>

        ${
          missed.length
            ? `
              <div class="missed-review-list">
                <h4>What Went Wrong — Drill Breakdown (${missed.length})</h4>
                ${missed
                  .map(
                    (m) => `
                      <div class="missed-diag-card">
                        <div class="md-head">
                          <strong>${escHtml(m.questionObj.conceptTitle || 'Concept')}</strong>
                          <span class="md-type">${m.timedOut ? '⏱ Timed Out' : m.questionObj.type === 'free' ? 'Free Response' : 'MCQ'}</span>
                        </div>
                        <p class="md-q">${escHtml(m.questionObj.question)}</p>
                        <p class="md-yours"><strong>Your answer:</strong> ${escHtml(m.userAnswer)}</p>
                        <p class="md-right"><strong>Expected:</strong> ${escHtml(m.questionObj.modelAnswer || m.questionObj.correctAnswerText || m.questionObj.explanation)}</p>
                        ${m.whatWentWrong ? `<p class="md-why"><strong>Why it went wrong:</strong> ${escHtml(m.whatWentWrong)}</p>` : ''}
                      </div>
                    `,
                  )
                  .join('')}
              </div>
            `
            : `<p class="all-clear-note">✓ Clean sweep! Zero missed questions in this quiz.</p>`
        }

        <div class="results-actions">
          ${
            missed.length
              ? `<button type="button" class="btn-primary" data-qz="drill-missed">🔥 Drill Missed Questions (${missed.length})</button>`
              : ''
          }
          <button type="button" class="btn-soft" data-qz="retake">Retake Quiz</button>
          <button type="button" class="btn-soft" data-qz="back-setup">Change Format / Timer</button>
          ${
            this.sourceType === 'map' && pool.map
              ? `<button type="button" class="btn-soft" data-qz="map-status">Manage Archive / Mastery</button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  bindEvents() {
    this.containerEl.querySelectorAll('[data-qz-src="missed"]').forEach((b) => {
      b.addEventListener('click', () => {
        this.stopTimer();
        this.sourceType = 'missed';
        this.stage = 'setup';
        this.render();
      });
    });
    this.containerEl.querySelectorAll('[data-qz-map]').forEach((b) => {
      b.addEventListener('click', () => {
        this.stopTimer();
        this.sourceType = 'map';
        this.sourceId = b.dataset.qzMap;
        this.labelFilter = 'all';
        this.stage = 'setup';
        this.render();
      });
    });
    this.containerEl.querySelectorAll('[data-qz-deck]').forEach((b) => {
      b.addEventListener('click', () => {
        this.stopTimer();
        this.sourceType = 'custom';
        this.sourceId = b.dataset.qzDeck;
        this.labelFilter = 'all';
        this.stage = 'setup';
        this.render();
      });
    });

    this.containerEl.querySelectorAll('[data-qz-fmt]').forEach((b) => {
      b.addEventListener('click', () => {
        this.format = b.dataset.qzFmt;
        this.render();
      });
    });
    this.containerEl.querySelectorAll('[data-qz-cnt]').forEach((b) => {
      b.addEventListener('click', () => {
        this.questionCount = Number(b.dataset.qzCnt);
        this.render();
      });
    });
    this.containerEl.querySelectorAll('[data-qz-tmr]').forEach((b) => {
      b.addEventListener('click', () => {
        this.timerMinutes = Number(b.dataset.qzTmr);
        this.render();
      });
    });
    this.containerEl.querySelector('#quizCustomTimerMin')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      if (val > 0) this.timerMinutes = val;
    });
    this.containerEl.querySelectorAll('[data-qz-lbl]').forEach((b) => {
      b.addEventListener('click', () => {
        this.labelFilter = b.dataset.qzLbl;
        this.render();
      });
    });

    this.containerEl.querySelectorAll('[data-qz-opt]').forEach((b) => {
      b.addEventListener('click', () => this.answerMcq(Number(b.dataset.qzOpt)));
    });

    this.containerEl.querySelector('#freeRespForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = this.containerEl.querySelector('#freeRespInput')?.value || '';
      this.submitFreeResponse(val);
    });

    this.containerEl.querySelectorAll('[data-qz]').forEach((b) => {
      b.addEventListener('click', () => {
        const act = b.dataset.qz;
        if (act === 'start-local') this.startLocalQuiz();
        else if (act === 'start-ai') this.startAiQuiz();
        else if (act === 'next') this.nextQuestion();
        else if (act === 'override-pass') this.overrideFreeResponsePassed();
        else if (act === 'drill-missed') this.drillMissedFromResults();
        else if (act === 'retake') this.startLocalQuiz();
        else if (act === 'back-setup') {
          this.stopTimer();
          this.stage = 'setup';
          this.render();
        } else if (act === 'map-status') {
          this.onOpenMapStatus?.(this.sourceId);
        }
      });
    });
  }
}
