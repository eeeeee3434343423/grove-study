import { getIntervalMeta } from './srs.js';
import { playSoftChime } from './study.js';
import {
  GRADING_STRICTNESS,
  extractConceptClauses,
  getStrictnessPreset,
  gradeFreeResponseLocally,
} from './grader.js';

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
    this.subtreeNodeIds = null; // Optional branch/sub-branch scope from Mind Map focus mode
    this.branchTitle = '';
    this.includeBranchHeaders = false; // Skip root & grouping branch names by default
    this.format = 'mixed'; // 'mixed' | 'mcq' | 'free'
    this.questionCount = 6;
    this.timerMinutes = 0; // 0 = off

    // Active quiz session state
    this.stage = 'setup'; // 'setup' | 'running' | 'results'
    this.questions = [];
    this.currentIdx = 0;
    this.results = []; // [{ questionObj, userAnswer, passed, scorePct, verdict, feedback, timedOut }]
    this.currentFeedback = null;
    this.isRevising = false;
    this.draftText = '';
    this.clarifyOpen = false;
    this.clarifyBusy = false;
    this.clarifyReply = '';
    this.clarifyRevised = false;
    this.aiGenerated = false;
    this.busy = false;
    this.busyText = '';
    this.lockedOut = false;
    this.srsUpdateSummary = null;

    // Timer internals
    this.timerRemainingSec = 0;
    this.timerTotalSec = 0;
    this.timerInterval = null;
    this.startedAt = 0;
  }

  getStrictness() {
    return this.store.state.settings.gradingStrictness || 'balanced';
  }

  setStrictness(level) {
    if (!GRADING_STRICTNESS[level]) return;
    this.store.updateSettings({ gradingStrictness: level });
  }

  configureAndLaunch({
    sourceType = 'map',
    sourceId = null,
    labelFilter = 'all',
    subtreeNodeIds = null,
    branchTitle = '',
    autoStart = false,
  } = {}) {
    this.stopTimer();
    this.sourceType = sourceType;
    this.sourceId = sourceId || this.store.state.activeMapId;
    this.labelFilter = labelFilter;
    this.subtreeNodeIds = Array.isArray(subtreeNodeIds) && subtreeNodeIds.length ? [...subtreeNodeIds] : null;
    this.branchTitle = branchTitle || '';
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
    this.subtreeNodeIds = null;
    this.branchTitle = '';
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
          example: m.example || m.explanation || '',
          notes: m.notes || '',
          keyPoints: Array.isArray(m.keyPoints) ? m.keyPoints : [],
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
        notes: '',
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
    if (!map) return { title: 'Mind Map', key: 'none', labels: [], items: [], excludedBranchesCount: 0 };

    const isStructuralBranch = (n) => {
      const hasChildren = (n.children || []).some((cid) => Boolean(map.nodes[cid]));
      const isRoot = n.id === map.rootId;
      const hasExplicitQa = Boolean((n.question || '').trim() && (n.answer || '').trim());
      return (isRoot || hasChildren) && !hasExplicitQa;
    };

    const all = Object.values(map.nodes || {}).map((n) => {
      const hasChildren = (n.children || []).some((cid) => Boolean(map.nodes[cid]));
      const cleanDef = (n.answer || n.definition || n.notes || '').replace(/\s+/g, ' ').trim();
      return {
        id: n.id,
        nodeId: n.id,
        mapId: map.id,
        title: (n.title || '').trim(),
        definition: cleanDef,
        question: (n.question || '').trim(),
        example: (n.example || '').trim(),
        notes: (n.notes || '').trim(),
        mnemonic: (n.mnemonic || '').trim(),
        isRoot: n.id === map.rootId,
        hasChildren,
        isBranchHeader: isStructuralBranch(n),
        label: n.parentId && map.nodes[n.parentId] ? map.nodes[n.parentId].title : 'Core',
      };
    });

    let scoped = all;
    if (this.subtreeNodeIds?.length) {
      const allowed = new Set(this.subtreeNodeIds);
      const branchItems = all.filter((x) => allowed.has(x.id));
      if (branchItems.length) scoped = branchItems;
    }

    // By default, exclude root & grouping/category branch names (e.g. "Acts") so quizzes test actual concepts!
    // Gracefully keep everything only if the selected scope has zero leaf concepts.
    const leafOnly = scoped.filter((x) => !x.isBranchHeader);
    const quizCandidates =
      !this.includeBranchHeaders && leafOnly.length > 0 ? leafOnly : scoped;
    const excludedBranchesCount = scoped.length - quizCandidates.length;

    const filtered =
      this.labelFilter === 'all'
        ? quizCandidates
        : quizCandidates.filter((x) => x.label === this.labelFilter);
    return {
      title: this.branchTitle ? `${map.title} › ${this.branchTitle}` : map.title,
      key: `map:${map.id}`,
      map,
      labels: [...new Set(quizCandidates.map((x) => x.label))],
      items: filtered,
      excludedBranchesCount,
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
          const modelAnswer = item.definition || `${item.title} (${item.label})`;
          const keyPoints = extractConceptClauses(modelAnswer, {
            example: item.example,
            notes: item.notes,
            keyPoints: item.keyPoints,
          });
          return {
            type: 'free',
            nodeId: item.nodeId || null,
            mapId: item.mapId || null,
            sourceKey: pool.key,
            subjectTitle: pool.title,
            parentLabel: item.label || '',
            conceptTitle: item.title,
            question:
              item.question ||
              `Explain "${item.title}" in your own words (what it is, how it works, or why it matters).`,
            modelAnswer,
            example: item.example || '',
            notes: item.notes || '',
            keyPoints,
            explanation: item.example ? `${modelAnswer} Example: ${item.example}` : modelAnswer,
          };
        }

        // Build MCQ with distractors (pull from other leaf study concepts on map, NEVER branch headers or root!)
        let distractorPool = sourceItems.filter((o) => o.id !== item.id);
        if (distractorPool.length < 3 && pool.map) {
          const allMapNodes = Object.values(pool.map.nodes || {});
          const leafExtras = allMapNodes
            .filter((n) => {
              if (n.id === item.id || n.id === pool.map.rootId) return false;
              if (distractorPool.some((d) => d.id === n.id)) return false;
              const hasKids = (n.children || []).some((cid) => Boolean(pool.map.nodes[cid]));
              return !hasKids || this.includeBranchHeaders;
            })
            .map((n) => ({
              id: n.id,
              title: (n.title || '').trim(),
              definition: (n.answer || n.definition || n.notes || '').replace(/\s+/g, ' ').trim(),
            }));
          distractorPool = [...distractorPool, ...leafExtras];
        }
        const distractors = shuffle(distractorPool).slice(0, 3);
        while (distractors.length < 3) {
          distractors.push({
            id: `fill-${distractors.length}`,
            title: ['Alternative Concept', 'Unrelated Factor', 'Secondary Process'][distractors.length],
            definition: 'Not the matching concept.',
          });
        }
        const opts = shuffle([item, ...distractors]);
        const correctIndex = opts.findIndex((o) => o.id === item.id);
        const cleanPromptDef = (item.definition || item.title || '').replace(/\s+/g, ' ').trim();

        return {
          type: 'mcq',
          nodeId: item.nodeId || null,
          mapId: item.mapId || null,
          sourceKey: pool.key,
          subjectTitle: pool.title,
          conceptTitle: item.title,
          question: item.question
            ? item.question
            : `Which concept best matches this description?\n“${cleanPromptDef}”`,
          options: opts.map((o) => (item.question ? o.definition || o.title : o.title)),
          optionMeta: opts.map((o) => ({ title: o.title, def: o.definition })),
          correctIndex,
          correctAnswerText: item.question ? item.definition || item.title : item.title,
          explanation: item.example
            ? `${item.title}: ${cleanPromptDef} (Example: ${item.example})`
            : `${item.title}: ${cleanPromptDef}`,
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
    this.busyText = 'Building AI Exam Quiz…';
    this.render();
    try {
      const count = this.questionCount === 999 ? Math.min(10, pool.items.length) : this.questionCount;
      const aiQs = await this.aiClient.generateExamQuiz({
        title: pool.title,
        concepts: pool.items,
        mode: this.format,
        count,
      });
      const byTitle = new Map(pool.items.map((it) => [String(it.title || '').toLowerCase(), it]));
      this.questions = aiQs.map((q) => {
        const matched = byTitle.get(String(q.conceptTitle || '').toLowerCase());
        const isFree = q.type === 'free';
        return {
          ...q,
          type: isFree ? 'free' : 'mcq',
          sourceKey: pool.key,
          subjectTitle: pool.title,
          parentLabel: matched?.label || '',
          nodeId: matched?.nodeId || null,
          mapId: this.sourceType === 'map' ? this.sourceId : null,
          example: matched?.example || '',
          notes: matched?.notes || '',
          keyPoints: isFree
            ? extractConceptClauses(q.modelAnswer || '', {
                example: matched?.example || '',
                notes: matched?.notes || '',
                keyPoints: q.keyPoints,
              })
            : [],
          correctAnswerText: isFree ? q.modelAnswer : q.options?.[q.correctIndex] || '',
        };
      });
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
    this.isRevising = false;
    this.draftText = '';
    this.clarifyOpen = false;
    this.clarifyBusy = false;
    this.clarifyReply = '';
    this.clarifyRevised = false;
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
    const startAt = this.currentFeedback && !this.isRevising ? this.currentIdx + 1 : this.currentIdx;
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
      verdict: passed ? 'correct' : 'incorrect',
      passed,
      whatWasRight: passed ? `Correct! "${correctText}" matches the prompt.` : '',
      whatWentWrong,
      explanation: q.explanation || '',
    };

    this.recordSingleOutcome(q, chosenText, passed, whatWentWrong);
    this.render();
  }

  async submitFreeResponse(userText, { isUpdate = false } = {}) {
    if (this.lockedOut) return;
    if (this.currentFeedback && !this.isRevising && !isUpdate) return;
    const q = this.questions[this.currentIdx];
    const clean = (userText || '').trim();
    const strictness = this.getStrictness();
    const prevAttempt = this.currentFeedback?.attemptCount || 0;
    let grade;

    if (this.aiClient.isConfigured()) {
      this.busy = true;
      this.busyText = `Grading with ${this.aiClient.getActiveProviderName()} (${this.aiClient.getActiveModelName()})…`;
      this.draftText = clean;
      this.render();
      try {
        grade = await this.aiClient.gradeFreeResponse({
          subjectTitle: q.subjectTitle || '',
          conceptTitle: q.conceptTitle || '',
          parentBranch: q.parentLabel || '',
          question: q.question,
          modelAnswer: q.modelAnswer,
          example: q.example || '',
          notes: q.notes || '',
          userAnswer: clean,
          keyPoints: q.keyPoints || [],
          strictness,
        });
      } catch (err) {
        const reason = err?.message || 'AI grader request failed';
        grade = gradeFreeResponseLocally({
          question: q.question,
          conceptTitle: q.conceptTitle,
          modelAnswer: q.modelAnswer,
          userAnswer: clean,
          keyPoints: q.keyPoints || [],
          example: q.example || '',
          notes: q.notes || '',
          strictness,
          fallbackReason: reason,
        });
        this.onToast?.(`AI grader failed — used local rubric fallback (${reason.slice(0, 90)})`, { type: 'warn' });
      } finally {
        this.busy = false;
      }
    } else {
      grade = gradeFreeResponseLocally({
        question: q.question,
        conceptTitle: q.conceptTitle,
        modelAnswer: q.modelAnswer,
        userAnswer: clean,
        keyPoints: q.keyPoints || [],
        example: q.example || '',
        notes: q.notes || '',
        strictness,
      });
    }

    const updatingExisting = this.isRevising || isUpdate;
    this.isRevising = false;
    this.clarifyOpen = false;
    this.clarifyReply = '';
    this.clarifyRevised = false;
    this.draftText = clean;

    this.currentFeedback = {
      type: 'free',
      userText: clean,
      attemptCount: updatingExisting ? prevAttempt + (isUpdate ? 0 : 1) : 1,
      ...grade,
      modelAnswer: q.modelAnswer,
      explanation: q.explanation && q.explanation !== q.modelAnswer ? q.explanation : '',
    };

    const failSummary = grade.misconception || grade.whatWentWrong || '';
    this.recordSingleOutcome(q, clean, Boolean(grade.passed), failSummary, {
      replaceExisting: updatingExisting,
      scorePct: grade.scorePct,
      verdict: grade.verdict,
    });
    this.render();
  }

  async submitGradeClarification(followUpText) {
    const clean = (followUpText || '').trim();
    if (!clean || !this.currentFeedback || !this.aiClient.isConfigured()) return;
    const q = this.questions[this.currentIdx];
    this.clarifyBusy = true;
    this.render();
    try {
      const res = await this.aiClient.clarifyFreeResponseGrade({
        conceptTitle: q.conceptTitle || '',
        question: q.question,
        modelAnswer: q.modelAnswer,
        userAnswer: this.currentFeedback.userText,
        currentGrade: this.currentFeedback,
        studentFollowUp: clean,
        strictness: this.getStrictness(),
      });
      this.clarifyReply = res.reply;
      this.clarifyRevised = Boolean(res.shouldRevise && res.revisedGrade);
      if (this.clarifyRevised && res.revisedGrade) {
        const rev = res.revisedGrade;
        this.currentFeedback = {
          ...this.currentFeedback,
          ...rev,
          userText: this.currentFeedback.userText,
          modelAnswer: q.modelAnswer,
          explanation: this.currentFeedback.explanation,
        };
        this.recordSingleOutcome(
          q,
          this.currentFeedback.userText,
          Boolean(rev.passed),
          rev.misconception || rev.whatWentWrong || '',
          { replaceExisting: true, scorePct: rev.scorePct, verdict: rev.verdict },
        );
        this.onToast?.(`AI revised your grade to ${rev.scorePct}%`);
      }
    } catch (err) {
      this.clarifyReply = `Could not reach AI grader: ${err.message || 'Request failed'}`;
      this.clarifyRevised = false;
    } finally {
      this.clarifyBusy = false;
      this.render();
    }
  }

  startRevision() {
    if (!this.currentFeedback || this.currentFeedback.type !== 'free') return;
    this.isRevising = true;
    this.draftText = this.currentFeedback.userText || '';
    this.render();
    requestAnimationFrame(() => {
      const ta = this.containerEl.querySelector('#freeRespInput');
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });
  }

  overrideFreeResponsePassed() {
    if (!this.currentFeedback || this.currentFeedback.passed) return;
    const last = this.results[this.results.length - 1];
    if (last && last.questionObj === this.questions[this.currentIdx]) {
      last.passed = true;
      last.verdict = 'correct';
      last.whatWentWrong = '';
      this.store.resolveMissedQuestion(last.questionObj.question);
      if (last.questionObj.mapId && last.questionObj.nodeId) {
        this.store.advanceNodeFromQuiz(last.questionObj.mapId, last.questionObj.nodeId, true);
      }
    }
    this.currentFeedback.passed = true;
    this.currentFeedback.verdict = 'correct';
    this.currentFeedback.whatWentWrong = 'Marked correct via self-review.';
    this.render();
  }

  recordSingleOutcome(q, userAnswer, passed, whatWentWrong, { replaceExisting = false, scorePct = null, verdict = null } = {}) {
    const rec = {
      questionObj: q,
      userAnswer,
      passed,
      scorePct,
      verdict: verdict || (passed ? 'correct' : 'incorrect'),
      timedOut: false,
      whatWentWrong,
    };

    if (replaceExisting && this.results.length && this.results[this.results.length - 1].questionObj === q) {
      this.results[this.results.length - 1] = rec;
    } else {
      this.results.push(rec);
    }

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
      this.isRevising = false;
      this.draftText = '';
      this.clarifyOpen = false;
      this.clarifyBusy = false;
      this.clarifyReply = '';
      this.clarifyRevised = false;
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
    if (this.sourceType === 'map' && this.sourceId && !this.subtreeNodeIds) {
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
          <h2>${escHtml(this.busyText || (this.stage === 'running' ? 'Evaluating Your Response…' : 'Building AI Exam Quiz…'))}</h2>
          <p>Checking conceptual understanding, paraphrases, and exact rubric criteria with ${escHtml(this.aiClient.getActiveProviderName())}.</p>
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
              <p class="page-subtitle">Multiple Choice &amp; Free Response with conceptual rubric grading, revision loops, pressure timers, and targeted drilling.</p>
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
    const strictness = this.getStrictness();
    const strictPreset = getStrictnessPreset(strictness);
    const aiReady = this.aiClient.isConfigured();

    return `
      <div class="quiz-setup-card">
        ${
          this.subtreeNodeIds?.length
            ? `
              <div class="branch-scope-banner">
                <span>🌿 <strong>Focused Branch Scope:</strong> ${escHtml(this.branchTitle || 'Selected branch')} (${pool.items.length} concept${pool.items.length === 1 ? '' : 's'})</span>
                <button type="button" class="banner-link-btn" data-qz="clear-branch-scope">Quiz whole map instead</button>
              </div>
            `
            : ''
        }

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
            <label class="ins-label">Free-Response Grading Rubric</label>
            <div class="seg-row">
              ${Object.values(GRADING_STRICTNESS)
                .map(
                  (p) => `
                  <button type="button" class="pill-tab ${strictness === p.id ? 'is-active' : ''}" data-qz-strict="${p.id}" title="${escHtml(p.shortDesc)}">
                    ${escHtml(p.label)} (${p.passPct}%+)
                  </button>
                `,
                )
                .join('')}
            </div>
            <div class="grader-status-row">
              <span class="grader-engine-pill ${aiReady ? 'is-ai' : ''}">
                ${
                  aiReady
                    ? `✨ AI Rubric Grader Active: ${escHtml(this.aiClient.getActiveProviderName())} · ${escHtml(this.aiClient.getActiveModelName())}`
                    : '📏 Smart Local Conceptual Rubric (paraphrases, synonyms & misconception checks)'
                }
              </span>
              <button type="button" class="banner-link-btn" data-qz="open-ai-settings">
                ${aiReady ? 'Change model / provider' : 'Connect AI for deeper grading ↗'}
              </button>
            </div>
            <span class="form-help">${escHtml(strictPreset.shortDesc)}</span>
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

          ${
            this.sourceType === 'map'
              ? `
                <label class="checkbox-row">
                  <input type="checkbox" id="quizIncludeBranchesChk" ${this.includeBranchHeaders ? 'checked' : ''} />
                  <span>Include category branch &amp; root headers ${pool.excludedBranchesCount ? `(${pool.excludedBranchesCount} skipped by default so you’re only quizzed on actual concepts)` : '(off by default)'}</span>
                </label>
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
            ✨ Generate AI Exam Quiz ${aiReady ? `(${this.aiClient.getActiveProviderName()})` : '(Connect Claude / OpenAI)'}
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
    const strictPreset = getStrictnessPreset(this.getStrictness());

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
      const showFormControls = !fb || this.isRevising;
      const textareaValue = this.isRevising ? this.draftText : fb?.userText || this.draftText || '';
      interactionHtml = `
        <form id="freeRespForm" class="free-resp-form">
          <textarea id="freeRespInput" class="form-control" rows="4" placeholder="Explain in your own words — accurate paraphrasing and examples earn full credit (Ctrl/Cmd+Enter to submit)..." ${!showFormControls || this.lockedOut ? 'disabled' : ''}>${escHtml(textareaValue)}</textarea>
          ${
            showFormControls
              ? `<div class="free-resp-actions-row">
                   <span class="form-help">
                     ${
                       this.aiClient.isConfigured()
                         ? `✨ Graded by ${escHtml(this.aiClient.getActiveProviderName())} (${escHtml(strictPreset.label)} · ${strictPreset.passPct}%+ passes)`
                         : `📏 Graded by Smart Local Conceptual Rubric (${escHtml(strictPreset.label)} · ${strictPreset.passPct}%+ passes)`
                     }
                   </span>
                   <div class="free-resp-btns">
                     ${this.isRevising ? `<button type="button" class="btn-soft btn-xs" data-qz="cancel-revise">Cancel</button>` : ''}
                     <button type="submit" class="btn-primary">${this.isRevising ? 'Re-grade Revised Answer' : 'Submit & Grade Answer'}</button>
                   </div>
                 </div>`
              : ''
          }
        </form>
      `;
    }

    let feedbackHtml = '';
    if (fb && !this.isRevising) {
      const verdictClass =
        fb.passed ? 'is-correct' : fb.verdict === 'partial' ? 'is-partial' : 'is-wrong';
      const verdictTitle =
        fb.type === 'mcq'
          ? fb.passed
            ? '✓ Correct!'
            : '✕ Not Quite — Review Gap'
          : fb.passed
            ? fb.scorePct >= 90
              ? '✓ Strong Conceptual Mastery!'
              : '✓ Solid Recall (Passed)'
            : fb.verdict === 'partial'
              ? '◐ Partially Correct — Close!'
              : '✕ Needs Drilling — Review Rubric';

      const graderBadge =
        fb.type === 'free'
          ? fb.source === 'ai'
            ? `<span class="qf-grader-badge is-ai">✨ ${escHtml(fb.providerName || 'AI')} · ${escHtml(fb.modelName || '')}</span>`
            : fb.source === 'local-fallback'
              ? `<span class="qf-grader-badge is-warn">⚠️ Local Fallback</span>`
              : `<span class="qf-grader-badge">📏 Smart Local Rubric</span>`
          : '';

      const fallbackNotice =
        fb.type === 'free' && fb.source === 'local-fallback'
          ? `
            <div class="qf-fallback-alert">
              <div>
                <strong>AI Grader could not be reached:</strong> ${escHtml(fb.fallbackReason || 'Request failed')}. Graded with local rubric instead.
              </div>
              <div class="qf-fallback-btns">
                <button type="button" class="btn-soft btn-xs" data-qz="retry-ai">↻ Retry AI Grade</button>
                <button type="button" class="btn-soft btn-xs" data-qz="open-ai-settings">AI Settings</button>
              </div>
            </div>
          `
          : '';

      const rubricHtml =
        fb.type === 'free' && Array.isArray(fb.rubric) && fb.rubric.length
          ? `
            <div class="qf-rubric-box">
              <div class="qf-rubric-title">Rubric Breakdown (${escHtml(fb.strictnessLabel || strictPreset.label)} · ${fb.passThreshold || strictPreset.passPct}%+ to pass)</div>
              <ul class="qf-rubric-list">
                ${fb.rubric
                  .map((r) => {
                    const icon = r.status === 'met' ? '✓' : r.status === 'partial' ? '◐' : '✕';
                    return `
                      <li class="qf-rubric-item is-${r.status}">
                        <span class="qf-rubric-icon" aria-hidden="true">${icon}</span>
                        <div class="qf-rubric-copy">
                          <strong>${escHtml(r.criterion)}</strong>
                          ${r.note ? `<span>${escHtml(r.note)}</span>` : ''}
                        </div>
                      </li>
                    `;
                  })
                  .join('')}
              </ul>
            </div>
          `
          : '';

      const clarifyBoxHtml =
        fb.type === 'free' && this.aiClient.isConfigured() && (this.clarifyOpen || this.clarifyReply)
          ? `
            <div class="qf-clarify-box">
              ${
                this.clarifyReply
                  ? `<div class="qf-clarify-reply ${this.clarifyRevised ? 'is-revised' : ''}">
                       <strong>${this.clarifyRevised ? '✓ Grade Revised by AI:' : '💬 AI Grader Explanation:'}</strong>
                       <p>${escHtml(this.clarifyReply)}</p>
                     </div>`
                  : ''
              }
              <form id="clarifyGradeForm" class="qf-clarify-form">
                <input id="clarifyGradeInput" type="text" class="form-control" placeholder="Ask why a point was missed or clarify what you meant..." ${this.clarifyBusy ? 'disabled' : ''} required />
                <button type="submit" class="btn-soft btn-xs" ${this.clarifyBusy ? 'disabled' : ''}>
                  ${this.clarifyBusy ? 'Checking…' : 'Ask AI'}
                </button>
              </form>
            </div>
          `
          : '';

      feedbackHtml = `
        <div class="quiz-feedback ${verdictClass}">
          <div class="qf-head">
            <div class="qf-head-left">
              <strong>${verdictTitle}</strong>
              ${fb.attemptCount > 1 ? `<span class="qf-attempt-pill">Attempt ${fb.attemptCount}</span>` : ''}
            </div>
            <div class="qf-head-right">
              ${graderBadge}
              ${fb.type === 'free' ? `<span class="qf-score-pill">${fb.scorePct}%</span>` : ''}
            </div>
          </div>

          ${fallbackNotice}
          ${fb.whatWasRight ? `<p class="qf-right-line">${escHtml(fb.whatWasRight)}</p>` : ''}
          ${
            fb.misconception
              ? `<div class="qf-misconception-box"><strong>⚠️ Misconception Detected:</strong> ${escHtml(fb.misconception)}</div>`
              : ''
          }
          ${
            fb.whatWentWrong
              ? `<p class="qf-wrong-detail"><strong>${fb.passed ? 'Polish to 100%:' : 'Gap identified:'}</strong> ${escHtml(fb.whatWentWrong)}</p>`
              : ''
          }

          ${rubricHtml}

          ${
            fb.missingPoints?.length && !fb.rubric?.length && !fb.passed
              ? `<div class="qf-missing-chips"><span>Missing concepts:</span> ${fb.missingPoints.map((p) => `<span class="missing-chip">${escHtml(p)}</span>`).join('')}</div>`
              : ''
          }

          ${
            fb.improvedExample
              ? `<div class="qf-upgrade-box"><strong>✨ Upgraded Version of Your Answer:</strong> ${escHtml(fb.improvedExample)}</div>`
              : ''
          }

          ${fb.modelAnswer ? `<div class="qf-model-box"><strong>Model Answer:</strong> ${escHtml(fb.modelAnswer)}</div>` : ''}
          ${fb.drillTip ? `<p class="qf-drill-tip"><strong>💡 Study Tip:</strong> ${escHtml(fb.drillTip)}</p>` : ''}
          ${fb.explanation ? `<p class="qf-explain">${escHtml(fb.explanation)}</p>` : ''}

          ${clarifyBoxHtml}

          <div class="qf-actions">
            ${
              fb.type === 'free'
                ? `<button type="button" class="btn-soft btn-xs" data-qz="revise">✏️ Revise &amp; Re-grade</button>`
                : ''
            }
            ${
              fb.type === 'free' && this.aiClient.isConfigured()
                ? `<button type="button" class="btn-soft btn-xs" data-qz="toggle-clarify">💬 ${this.clarifyOpen ? 'Hide AI Ask' : 'Ask AI / Clarify'}</button>`
                : ''
            }
            ${
              fb.type === 'free' && !fb.passed
                ? `<button type="button" class="btn-soft btn-xs" data-qz="override-pass">✓ Mark Correct (Self-Review)</button>`
                : ''
            }
            <button type="button" class="btn-primary qf-next-btn" data-qz="next">
              ${this.currentIdx + 1 >= this.questions.length ? 'Finish & View Diagnosis →' : 'Next Question →'}
            </button>
          </div>
        </div>
      `;
    }

    return `
      ${timerHud}
      <div class="study-topbar">
        <div class="study-top-left">
          <span class="quiz-badge ${this.aiGenerated ? 'is-ai' : ''}">${q.type === 'free' ? '✍️ Free Response' : '☑️ Multiple Choice'}</span>
          <span class="study-counter">Question ${this.currentIdx + 1} of ${this.questions.length} · Score ${scoreSoFar}</span>
        </div>
        ${
          q.type === 'free'
            ? `<span class="study-counter">Rubric: ${escHtml(strictPreset.label)} (${strictPreset.passPct}%+)</span>`
            : ''
        }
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
                          <span class="md-type">${m.timedOut ? '⏱ Timed Out' : m.questionObj.type === 'free' ? `Free Response${Number.isFinite(m.scorePct) ? ` · ${m.scorePct}%` : ''}` : 'MCQ'}</span>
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
        this.subtreeNodeIds = null;
        this.branchTitle = '';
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
        this.subtreeNodeIds = null;
        this.branchTitle = '';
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
        this.subtreeNodeIds = null;
        this.branchTitle = '';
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
    this.containerEl.querySelectorAll('[data-qz-strict]').forEach((b) => {
      b.addEventListener('click', () => {
        this.setStrictness(b.dataset.qzStrict);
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
    this.containerEl.querySelector('#quizIncludeBranchesChk')?.addEventListener('change', (e) => {
      this.includeBranchHeaders = Boolean(e.target.checked);
      this.labelFilter = 'all';
      this.render();
    });

    this.containerEl.querySelectorAll('[data-qz-opt]').forEach((b) => {
      b.addEventListener('click', () => this.answerMcq(Number(b.dataset.qzOpt)));
    });

    const freeForm = this.containerEl.querySelector('#freeRespForm');
    const freeInput = this.containerEl.querySelector('#freeRespInput');
    freeInput?.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        freeForm?.requestSubmit();
      }
    });
    freeForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = freeInput?.value || '';
      this.submitFreeResponse(val);
    });

    this.containerEl.querySelector('#clarifyGradeForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = this.containerEl.querySelector('#clarifyGradeInput');
      if (input?.value.trim()) {
        this.submitGradeClarification(input.value);
      }
    });

    this.containerEl.querySelectorAll('[data-qz]').forEach((b) => {
      b.addEventListener('click', () => {
        const act = b.dataset.qz;
        if (act === 'start-local') this.startLocalQuiz();
        else if (act === 'start-ai') this.startAiQuiz();
        else if (act === 'next') this.nextQuestion();
        else if (act === 'override-pass') this.overrideFreeResponsePassed();
        else if (act === 'revise') this.startRevision();
        else if (act === 'cancel-revise') {
          this.isRevising = false;
          this.render();
        } else if (act === 'retry-ai' && this.currentFeedback) {
          this.submitFreeResponse(this.currentFeedback.userText, { isUpdate: true });
        } else if (act === 'toggle-clarify') {
          this.clarifyOpen = !this.clarifyOpen;
          this.render();
          if (this.clarifyOpen) {
            requestAnimationFrame(() => this.containerEl.querySelector('#clarifyGradeInput')?.focus());
          }
        } else if (act === 'open-ai-settings') {
          this.onOpenSettings?.('ai');
        } else if (act === 'clear-branch-scope') {
          this.subtreeNodeIds = null;
          this.branchTitle = '';
          this.labelFilter = 'all';
          this.render();
        } else if (act === 'drill-missed') this.drillMissedFromResults();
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
