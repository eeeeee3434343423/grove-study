import { BRANCH_COLORS, MASTERY_LEVELS } from './data.js';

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

export function playSoftChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + i * 0.12 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.45);
    });
  } catch {
    // Ignore audio errors
  }
}

export function launchConfetti() {
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti-canvas';
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const colors = ['#DE5B10', '#D49E46', '#7E9963', '#6A94BE', '#8F76A8', '#2E8555'];
  const pieces = Array.from({ length: 84 }, () => ({
    x: window.innerWidth * (0.2 + Math.random() * 0.6),
    y: window.innerHeight * 0.35 + (Math.random() - 0.5) * 60,
    vx: (Math.random() - 0.5) * 11,
    vy: -Math.random() * 10 - 4,
    size: 6 + Math.random() * 6,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.25,
    color: colors[Math.floor(Math.random() * colors.length)],
    life: 1,
  }));

  let frame = 0;
  function tick() {
    frame += 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = false;
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.26;
      p.vx *= 0.99;
      p.rot += p.vrot;
      p.life -= 0.011;
      if (p.life > 0 && p.y < canvas.height + 20) {
        alive = true;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
        ctx.restore();
      }
    }
    if (alive && frame < 140) {
      requestAnimationFrame(tick);
    } else {
      canvas.remove();
    }
  }
  requestAnimationFrame(tick);
}

// ---------- Pomodoro Focus Timer ----------
export class PomodoroTimer {
  constructor({ buttonEl, labelEl, onFinish }) {
    this.buttonEl = buttonEl;
    this.labelEl = labelEl;
    this.onFinish = onFinish;
    this.modes = [
      { id: 'focus', label: 'Focus', minutes: 25 },
      { id: 'sprint', label: 'Sprint', minutes: 15 },
      { id: 'break', label: 'Break', minutes: 5 },
    ];
    this.modeIdx = 0;
    this.remainingSec = 25 * 60;
    this.running = false;
    this.interval = null;
    this.render();
  }

  toggle() {
    if (this.running) {
      this.pause();
    } else {
      this.start();
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.interval = setInterval(() => {
      this.remainingSec -= 1;
      if (this.remainingSec <= 0) {
        this.pause();
        const finishedMode = this.modes[this.modeIdx];
        playSoftChime();
        this.onFinish?.(finishedMode);
        this.cycleMode();
      } else {
        this.render();
      }
    }, 1000);
    this.render();
  }

  pause() {
    this.running = false;
    clearInterval(this.interval);
    this.interval = null;
    this.render();
  }

  reset() {
    this.pause();
    this.remainingSec = this.modes[this.modeIdx].minutes * 60;
    this.render();
  }

  cycleMode() {
    this.pause();
    this.modeIdx = (this.modeIdx + 1) % this.modes.length;
    this.remainingSec = this.modes[this.modeIdx].minutes * 60;
    this.render();
  }

  format() {
    const m = Math.floor(this.remainingSec / 60);
    const s = this.remainingSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  render() {
    if (!this.buttonEl || !this.labelEl) return;
    const mode = this.modes[this.modeIdx];
    this.buttonEl.classList.toggle('is-running', this.running);
    this.labelEl.textContent = `${this.format()}`;
    this.buttonEl.title = `${mode.label} Timer (${mode.minutes}m) — Click to ${this.running ? 'pause' : 'start'}, right-click or Shift+click to switch mode`;
  }
}

// ---------- Flashcards View ----------
export class FlashcardDeckView {
  constructor({ containerEl, store, onOpenCompleteModal, onJumpToNode }) {
    this.containerEl = containerEl;
    this.store = store;
    this.onOpenCompleteModal = onOpenCompleteModal;
    this.onJumpToNode = onJumpToNode;

    this.filter = 'all'; // all | unmastered | mastered
    this.deckIds = [];
    this.index = 0;
    this.flipped = false;
    this.sessionReviewed = 0;
    this.mapId = null;
  }

  buildDeck(preserveOrder = false) {
    const map = this.store.getActiveMap();
    if (!map) return;
    const allNodes = Object.values(map.nodes);
    const filtered = allNodes.filter((n) => {
      if (this.filter === 'unmastered') return n.mastery !== 'mastered';
      if (this.filter === 'mastered') return n.mastery === 'mastered';
      return true;
    });

    if (preserveOrder && this.mapId === map.id) {
      const validSet = new Set(filtered.map((n) => n.id));
      const kept = this.deckIds.filter((id) => validSet.has(id));
      const missing = filtered.map((n) => n.id).filter((id) => !kept.includes(id));
      this.deckIds = [...kept, ...missing];
    } else {
      this.deckIds = filtered.map((n) => n.id);
      this.index = 0;
      this.flipped = false;
      this.sessionReviewed = 0;
    }
    this.mapId = map.id;
    if (this.index >= this.deckIds.length) {
      this.index = Math.max(0, this.deckIds.length - 1);
    }
  }

  shuffleDeck() {
    this.deckIds = shuffle(this.deckIds);
    this.index = 0;
    this.flipped = false;
    this.render();
  }

  flip() {
    this.flipped = !this.flipped;
    this.render();
  }

  next() {
    if (!this.deckIds.length) return;
    this.index = (this.index + 1) % this.deckIds.length;
    this.flipped = false;
    this.render();
  }

  prev() {
    if (!this.deckIds.length) return;
    this.index = (this.index - 1 + this.deckIds.length) % this.deckIds.length;
    this.flipped = false;
    this.render();
  }

  rateCurrent(mastery) {
    const nodeId = this.deckIds[this.index];
    if (!nodeId) return;
    this.store.updateNode(nodeId, { mastery }, { recordHistory: true });
    this.sessionReviewed += 1;
    if (this.filter === 'unmastered' && mastery === 'mastered') {
      this.deckIds = this.deckIds.filter((id) => id !== nodeId);
      if (this.index >= this.deckIds.length) this.index = 0;
    } else if (this.index < this.deckIds.length - 1) {
      this.index += 1;
    } else {
      this.index = 0;
    }
    this.flipped = false;
    this.render();
  }

  render() {
    const map = this.store.getActiveMap();
    if (!map) return;
    if (this.mapId !== map.id || !this.deckIds.length) {
      this.buildDeck(this.mapId === map.id);
    }

    const stats = this.store.getMapStats(map);

    if (!this.deckIds.length) {
      this.containerEl.innerHTML = `
        <div class="study-shell">
          <div class="study-topbar">
            <div class="study-filter-pills">
              <button type="button" class="pill-tab ${this.filter === 'all' ? 'is-active' : ''}" data-fc-filter="all">All (${stats.total})</button>
              <button type="button" class="pill-tab ${this.filter === 'unmastered' ? 'is-active' : ''}" data-fc-filter="unmastered">Needs Review (${stats.total - stats.mastered})</button>
              <button type="button" class="pill-tab ${this.filter === 'mastered' ? 'is-active' : ''}" data-fc-filter="mastered">Mastered (${stats.mastered})</button>
            </div>
          </div>
          <div class="study-empty-card">
            <div class="study-trophy">🎉</div>
            <h2>${this.filter === 'unmastered' ? 'All concepts mastered!' : 'No cards match this filter'}</h2>
            <p>${
              this.filter === 'unmastered'
                ? `You've mastered all ${stats.total} concepts in "${escHtml(map.title)}". Ready to mark this subject complete?`
                : 'Switch filter to All to review every concept in this study map.'
            }</p>
            <div class="study-empty-actions">
              <button type="button" class="btn-soft" data-fc-filter="all">Review All Cards</button>
              ${
                !map.completed
                  ? `<button type="button" class="btn-primary" data-fc="complete-subject">✓ Mark Subject Complete</button>`
                  : ''
              }
            </div>
          </div>
        </div>
      `;
      this.bindEvents();
      return;
    }

    const node = map.nodes[this.deckIds[this.index]];
    if (!node) {
      this.buildDeck(false);
      return this.render();
    }

    const colorKey = this.store.getNodeBranchColor(map, node.id);
    const palette = BRANCH_COLORS[colorKey] || BRANCH_COLORS.sage;
    const parent = node.parentId ? map.nodes[node.parentId] : null;
    const masteryMeta = MASTERY_LEVELS[node.mastery] || MASTERY_LEVELS.new;
    const promptText = node.question || `What is "${node.title}" and why does it matter?`;
    const answerText =
      node.answer ||
      node.definition ||
      'No definition added yet — click "Edit on Map" to add a definition or run Dictionary / AI Explain.';

    this.containerEl.innerHTML = `
      <div class="study-shell">
        <div class="study-topbar">
          <div class="study-filter-pills">
            <button type="button" class="pill-tab ${this.filter === 'all' ? 'is-active' : ''}" data-fc-filter="all">All (${stats.total})</button>
            <button type="button" class="pill-tab ${this.filter === 'unmastered' ? 'is-active' : ''}" data-fc-filter="unmastered">Needs Review (${stats.total - stats.mastered})</button>
            <button type="button" class="pill-tab ${this.filter === 'mastered' ? 'is-active' : ''}" data-fc-filter="mastered">Mastered (${stats.mastered})</button>
          </div>
          <div class="study-top-right">
            <span class="study-counter">Card ${this.index + 1} of ${this.deckIds.length}</span>
            <button type="button" class="btn-soft btn-xs" data-fc="shuffle">Shuffle</button>
            <button type="button" class="btn-soft btn-xs" data-fc="jump" data-node-id="${node.id}">Edit on Map</button>
          </div>
        </div>

        <div class="study-progress-track">
          <div class="study-progress-fill" style="width:${Math.round(((this.index + 1) / this.deckIds.length) * 100)}%"></div>
        </div>

        <div class="flashcard-stage">
          <div class="flashcard ${this.flipped ? 'is-flipped' : ''}" data-fc="flip" tabindex="0" role="button" aria-label="Flip flashcard">
            <div class="flashcard-face flashcard-front">
              <div class="fc-face-top">
                <span class="fc-branch-pill" style="background:${palette.branchBg};border-color:${palette.branchBorder}">
                  ${escHtml(parent ? parent.title : map.title)}
                </span>
                <span class="fc-mastery-pill" style="color:${masteryMeta.color};background:${masteryMeta.bg}">
                  ${masteryMeta.label}
                </span>
              </div>
              <div class="fc-front-center">
                <h2 class="fc-term">${escHtml(node.title)}</h2>
                ${node.partOfSpeech || node.phonetic ? `<p class="fc-submeta">${escHtml([node.partOfSpeech, node.phonetic].filter(Boolean).join(' · '))}</p>` : ''}
                <p class="fc-prompt">${escHtml(promptText)}</p>
              </div>
              <div class="fc-face-foot">Click card or press <kbd>Space</kbd> to flip</div>
            </div>

            <div class="flashcard-face flashcard-back">
              <div class="fc-face-top">
                <span class="fc-branch-pill" style="background:${palette.leafBg};border-color:${palette.leafBorder}">
                  ${escHtml(node.title)}
                </span>
                <span class="fc-back-label">Definition &amp; Answer</span>
              </div>
              <div class="fc-back-body">
                <p class="fc-answer">${escHtml(answerText)}</p>
                ${
                  node.example
                    ? `<div class="fc-extra-box"><strong>Example:</strong> ${escHtml(node.example)}</div>`
                    : ''
                }
                ${
                  node.mnemonic
                    ? `<div class="fc-extra-box is-hook"><strong>Memory Hook:</strong> ${escHtml(node.mnemonic)}</div>`
                    : ''
                }
                ${
                  node.notes
                    ? `<p class="fc-notes-line"><strong>Notes:</strong> ${escHtml(node.notes)}</p>`
                    : ''
                }
              </div>
              <div class="fc-face-foot">Rate your recall below to update mastery on your map</div>
            </div>
          </div>
        </div>

        <div class="fc-controls">
          <button type="button" class="btn-soft" data-fc="prev">← Previous</button>
          <div class="fc-rate-group">
            <button type="button" class="btn-rate is-learning" data-fc="rate-learning">Still Learning (1)</button>
            <button type="button" class="btn-rate is-mastered" data-fc="rate-mastered">✓ Got It / Mastered (2)</button>
          </div>
          <button type="button" class="btn-soft" data-fc="next">Next →</button>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  bindEvents() {
    this.containerEl.querySelectorAll('[data-fc-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filter = btn.dataset.fcFilter;
        this.buildDeck(false);
        this.render();
      });
    });

    this.containerEl.querySelectorAll('[data-fc]').forEach((el) => {
      el.addEventListener('click', () => {
        const act = el.dataset.fc;
        if (act === 'flip') this.flip();
        else if (act === 'next') this.next();
        else if (act === 'prev') this.prev();
        else if (act === 'shuffle') this.shuffleDeck();
        else if (act === 'rate-learning') this.rateCurrent('learning');
        else if (act === 'rate-mastered') this.rateCurrent('mastered');
        else if (act === 'complete-subject') this.onOpenCompleteModal?.();
        else if (act === 'jump') this.onJumpToNode?.(el.dataset.nodeId);
      });
    });
  }
}

// ---------- Active Recall Quiz View ----------
export class QuizModeView {
  constructor({ containerEl, store, aiClient, onOpenCompleteModal, onRequestAiSettings, onToast }) {
    this.containerEl = containerEl;
    this.store = store;
    this.aiClient = aiClient;
    this.onOpenCompleteModal = onOpenCompleteModal;
    this.onRequestAiSettings = onRequestAiSettings;
    this.onToast = onToast;

    this.questions = [];
    this.currentIdx = 0;
    this.selectedOption = null;
    this.score = 0;
    this.finished = false;
    this.source = 'local'; // 'local' | 'ai'
    this.loadingAi = false;
    this.mapId = null;
  }

  generateLocalQuiz() {
    const map = this.store.getActiveMap();
    if (!map) return;
    this.mapId = map.id;
    this.source = 'local';
    const nodes = Object.values(map.nodes);
    const withDefs = nodes.filter((n) => (n.definition || n.answer || n.notes).trim().length > 10);
    const pool = withDefs.length >= 3 ? withDefs : nodes;

    const picked = shuffle(pool).slice(0, Math.min(8, pool.length));
    this.questions = picked.map((target) => {
      const distractors = shuffle(pool.filter((n) => n.id !== target.id)).slice(0, 3);
      // Fallback filler if a tiny map has fewer than 4 nodes
      while (distractors.length < 3) {
        distractors.push({
          id: `filler-${distractors.length}`,
          title: ['Unrelated Concept', 'Secondary Factor', 'Counterexample'][distractors.length],
          definition: 'Not defined in this mind map.',
        });
      }

      const useDefinitionPrompt = Boolean((target.definition || target.answer).trim());
      const optionsNodes = shuffle([target, ...distractors]);
      const correctIndex = optionsNodes.findIndex((o) => o.id === target.id);

      if (useDefinitionPrompt) {
        return {
          nodeId: target.id,
          conceptTitle: target.title,
          question: target.question
            ? `${target.question}`
            : `Which concept matches this definition?\n“${target.definition}”`,
          options: optionsNodes.map((o) =>
            target.question ? o.answer || o.definition || o.title : o.title,
          ),
          correctIndex,
          explanation:
            target.example
              ? `${target.title}: ${target.definition} (Example: ${target.example})`
              : `${target.title}: ${target.definition || target.notes}`,
        };
      }

      return {
        nodeId: target.id,
        conceptTitle: target.title,
        question: `Which branch does "${target.title}" belong to in ${map.title}?`,
        options: optionsNodes.map((o) => map.nodes[o.parentId]?.title || map.title),
        correctIndex,
        explanation: `"${target.title}" is part of ${map.nodes[target.parentId]?.title || map.title}.`,
      };
    });

    this.currentIdx = 0;
    this.selectedOption = null;
    this.score = 0;
    this.finished = false;
  }

  async generateAiQuiz() {
    if (!this.aiClient.isConfigured()) {
      this.onRequestAiSettings?.('Connect an official AI API key to generate custom exam-style conceptual quiz questions.');
      return;
    }
    const map = this.store.getActiveMap();
    if (!map) return;

    this.loadingAi = true;
    this.render();
    try {
      const concepts = Object.values(map.nodes);
      const aiQs = await this.aiClient.generateExamQuiz({ mapTitle: map.title, concepts });
      this.questions = aiQs.map((q) => ({
        conceptTitle: q.conceptTitle || map.title,
        question: q.question,
        options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
        correctIndex: Number(q.correctIndex) || 0,
        explanation: q.explanation || '',
      }));
      this.source = 'ai';
      this.mapId = map.id;
      this.currentIdx = 0;
      this.selectedOption = null;
      this.score = 0;
      this.finished = false;
      this.onToast?.(`Generated ${this.questions.length} AI exam questions!`);
    } catch (err) {
      this.onToast?.(err.message || 'AI quiz generation failed', { type: 'error' });
    } finally {
      this.loadingAi = false;
      this.render();
    }
  }

  selectAnswer(optIdx) {
    if (this.selectedOption !== null) return;
    const q = this.questions[this.currentIdx];
    if (!q) return;
    this.selectedOption = optIdx;
    const isRight = optIdx === q.correctIndex;
    if (isRight) {
      this.score += 1;
      if (q.nodeId) {
        this.store.updateNode(q.nodeId, { mastery: 'mastered' });
      }
    } else if (q.nodeId) {
      this.store.updateNode(q.nodeId, { mastery: 'learning' });
    }
    this.render();
  }

  nextQuestion() {
    if (this.currentIdx + 1 >= this.questions.length) {
      this.finished = true;
      const pct = this.questions.length ? Math.round((this.score / this.questions.length) * 100) : 0;
      if (pct >= 80) {
        playSoftChime();
      }
    } else {
      this.currentIdx += 1;
      this.selectedOption = null;
    }
    this.render();
  }

  render() {
    const map = this.store.getActiveMap();
    if (!map) return;
    if (this.mapId !== map.id || !this.questions.length) {
      this.generateLocalQuiz();
    }

    if (this.loadingAi) {
      this.containerEl.innerHTML = `
        <div class="study-shell">
          <div class="study-empty-card">
            <div class="spinner-ring"></div>
            <h2>Crafting AI Exam Questions…</h2>
            <p>Reading your "${escHtml(map.title)}" concepts and definitions to write conceptual test questions.</p>
          </div>
        </div>
      `;
      return;
    }

    if (this.finished) {
      const pct = this.questions.length ? Math.round((this.score / this.questions.length) * 100) : 0;
      const great = pct >= 80;
      this.containerEl.innerHTML = `
        <div class="study-shell">
          <div class="study-empty-card">
            <div class="study-trophy">${great ? '🏆' : '📘'}</div>
            <h2>Quiz Complete — ${this.score} / ${this.questions.length} (${pct}%)</h2>
            <p>${
              great
                ? `Awesome mastery on "${escHtml(map.title)}"! Since this subject went well, you can mark it complete below.`
                : `Good practice! Missed concepts were flagged as "Learning" on your mind map so you know exactly what to review next.`
            }</p>
            <div class="study-empty-actions">
              <button type="button" class="btn-soft" data-qz="restart">Retake Quiz</button>
              <button type="button" class="btn-soft is-ai" data-qz="ai-quiz">✨ New AI Quiz</button>
              ${
                !map.completed
                  ? `<button type="button" class="btn-primary" data-qz="complete-subject">✓ Mark Subject Complete</button>`
                  : ''
              }
            </div>
          </div>
        </div>
      `;
      this.bindEvents();
      return;
    }

    const q = this.questions[this.currentIdx];
    const answered = this.selectedOption !== null;
    const letters = ['A', 'B', 'C', 'D'];

    this.containerEl.innerHTML = `
      <div class="study-shell">
        <div class="study-topbar">
          <div class="study-top-left">
            <span class="quiz-badge ${this.source === 'ai' ? 'is-ai' : ''}">
              ${this.source === 'ai' ? '✨ AI Exam Quiz' : 'Map Definition Quiz'}
            </span>
            <span class="study-counter">Question ${this.currentIdx + 1} of ${this.questions.length} · Score ${this.score}</span>
          </div>
          <div class="study-top-right">
            <button type="button" class="btn-soft btn-xs" data-qz="restart">New Local Quiz</button>
            <button type="button" class="btn-soft btn-xs is-ai" data-qz="ai-quiz">✨ Generate AI Exam Questions</button>
          </div>
        </div>

        <div class="study-progress-track">
          <div class="study-progress-fill" style="width:${Math.round(((this.currentIdx + 1) / this.questions.length) * 100)}%"></div>
        </div>

        <div class="quiz-card">
          <p class="quiz-question">${escHtml(q.question).replace(/\n/g, '<br>')}</p>
          <div class="quiz-options">
            ${q.options
              .map((opt, idx) => {
                let stateClass = '';
                if (answered) {
                  if (idx === q.correctIndex) stateClass = 'is-correct';
                  else if (idx === this.selectedOption) stateClass = 'is-wrong';
                }
                return `
                  <button type="button" class="quiz-option ${stateClass}" data-qz-opt="${idx}" ${answered ? 'disabled' : ''}>
                    <span class="quiz-letter">${letters[idx] || idx + 1}</span>
                    <span class="quiz-opt-text">${escHtml(opt)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>

          ${
            answered
              ? `
            <div class="quiz-feedback ${this.selectedOption === q.correctIndex ? 'is-correct' : 'is-wrong'}">
              <strong>${this.selectedOption === q.correctIndex ? '✓ Correct! Concept marked Mastered.' : 'Not quite — flagged for review.'}</strong>
              <p>${escHtml(q.explanation)}</p>
              <button type="button" class="btn-primary mt-10" data-qz="next">
                ${this.currentIdx + 1 >= this.questions.length ? 'See Final Score →' : 'Next Question →'}
              </button>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;

    this.bindEvents();
  }

  bindEvents() {
    this.containerEl.querySelectorAll('[data-qz-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectAnswer(Number(btn.dataset.qzOpt));
      });
    });

    this.containerEl.querySelectorAll('[data-qz]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.qz;
        if (act === 'next') this.nextQuestion();
        else if (act === 'restart') {
          this.generateLocalQuiz();
          this.render();
        } else if (act === 'ai-quiz') {
          this.generateAiQuiz();
        } else if (act === 'complete-subject') {
          this.onOpenCompleteModal?.();
        }
      });
    });
  }
}
