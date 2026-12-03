import { BRANCH_COLORS } from './data.js';
import {
  SRS_INTERVALS,
  formatDueBadge,
  getIntervalMeta,
  getPreviewIntervalLabel,
  isSrsDue,
} from './srs.js';
import { buildMindMapTreeFromBlocks, extractStudyBlocks, parseUploadedDocument } from './importer.js';
import { playSoftChime } from './study.js';

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function playTimeoutAlert() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [440, 349.23, 293.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.1, ctx.currentTime + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.14);
      osc.stop(ctx.currentTime + i * 0.14 + 0.3);
    });
  } catch {
    // Ignore
  }
}

export class AnkiPageView {
  constructor({
    containerEl,
    store,
    aiClient,
    onJumpToMapNode,
    onLaunchQuizFromDeck,
    onToast,
  }) {
    this.containerEl = containerEl;
    this.store = store;
    this.aiClient = aiClient;
    this.onJumpToMapNode = onJumpToMapNode;
    this.onLaunchQuizFromDeck = onLaunchQuizFromDeck;
    this.onToast = onToast;

    this.sourceType = 'map'; // 'map' | 'custom'
    this.sourceId = null;
    this.labelFilter = 'all';
    this.dueOnly = false;
    this.subTab = 'study'; // 'study' | 'import' | 'browse'

    // Study session state
    this.queue = [];
    this.currentIndex = 0;
    this.flipped = false;
    this.sessionStats = { reviewed: 0, good: 0, missed: [], startedAt: 0 };
    this.sessionFinished = false;
    this.lockedOut = false;

    // Pressure Timer state
    this.timerMinutes = 0; // 0 = off
    this.timerRemainingSec = 0;
    this.timerTotalSec = 0;
    this.timerInterval = null;
    this.timerRunning = false;

    // Document upload & labeler draft state
    this.draftDoc = null; // { fileName, deckName, pageCount, blocks: [...] }
    this.importBusy = false;
    this.aiEnhanceImport = false;
  }

  selectMapSource(mapId, { startStudy = true } = {}) {
    this.sourceType = 'map';
    this.sourceId = mapId;
    this.labelFilter = 'all';
    if (startStudy) this.subTab = 'study';
    this.stopTimer();
    this.buildQueue();
    this.render();
  }

  selectCustomDeck(deckId, { startStudy = true } = {}) {
    this.sourceType = 'custom';
    this.sourceId = deckId;
    this.labelFilter = 'all';
    if (startStudy) this.subTab = 'study';
    this.stopTimer();
    this.buildQueue();
    this.render();
  }

  openImporterTab() {
    this.subTab = 'import';
    this.stopTimer();
    this.render();
  }

  ensureValidSource() {
    if (this.sourceType === 'custom' && this.sourceId && this.store.state.customDecks[this.sourceId]) {
      return;
    }
    if (this.sourceType === 'map' && this.sourceId && this.store.state.maps[this.sourceId]) {
      return;
    }
    this.sourceType = 'map';
    this.sourceId = this.store.state.activeMapId || Object.keys(this.store.state.maps)[0] || null;
  }

  getCardsForCurrentSource() {
    this.ensureValidSource();
    if (this.sourceType === 'custom') {
      const deck = this.store.state.customDecks[this.sourceId];
      if (!deck) return { title: 'Deck', labels: [], cards: [] };
      const cards = (deck.cards || []).map((c) => ({
        id: c.id,
        front: c.front,
        back: c.back,
        label: c.label || 'General',
        example: c.example || '',
        mnemonic: '',
        notes: '',
        srs: c.srs,
        colorKey: 'sky',
        isMapNode: false,
      }));
      return {
        title: deck.name,
        sourceFile: deck.sourceFile,
        labels: [...new Set(cards.map((c) => c.label))],
        cards,
      };
    }

    const map = this.store.state.maps[this.sourceId];
    if (!map) return { title: 'Mind Map', labels: [], cards: [] };
    const cards = Object.values(map.nodes || {}).map((n) => {
      const parent = n.parentId ? map.nodes[n.parentId] : null;
      const colorKey = this.store.getNodeBranchColor(map, n.id);
      return {
        id: n.id,
        front: n.question || n.title,
        termTitle: n.title,
        back: n.answer || n.definition || 'Add a definition in the Mind Map Concept Inspector.',
        label: parent ? parent.title : 'Core Topic',
        example: n.example || '',
        mnemonic: n.mnemonic || '',
        notes: n.notes || '',
        partOfSpeech: n.partOfSpeech || '',
        phonetic: n.phonetic || '',
        srs: n.srs,
        colorKey,
        isMapNode: true,
      };
    });
    return {
      title: map.title,
      map,
      labels: [...new Set(cards.map((c) => c.label))],
      cards,
    };
  }

  buildQueue({ onlyIds = null } = {}) {
    const info = this.getCardsForCurrentSource();
    let list = info.cards;
    if (onlyIds) {
      const set = new Set(onlyIds);
      list = list.filter((c) => set.has(c.id));
    } else {
      if (this.labelFilter !== 'all') {
        list = list.filter((c) => c.label === this.labelFilter);
      }
      if (this.dueOnly) {
        list = list.filter((c) => isSrsDue(c.srs));
      }
    }
    this.queue = list.map((c) => c.id);
    this.currentIndex = 0;
    this.flipped = false;
    this.sessionStats = { reviewed: 0, good: 0, missed: [], startedAt: Date.now() };
    this.sessionFinished = false;
    this.lockedOut = false;
  }

  // ---------- Pressure Timer with Hard Lockout ----------
  startPressureTimer(minutes) {
    this.stopTimer();
    const mins = Number(minutes) || 0;
    this.timerMinutes = mins;
    if (mins <= 0) return;

    this.timerTotalSec = Math.round(mins * 60);
    this.timerRemainingSec = this.timerTotalSec;
    this.timerRunning = true;
    this.lockedOut = false;
    this.sessionFinished = false;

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
    this.render();
  }

  stopTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    this.timerRunning = false;
  }

  triggerLockout() {
    this.lockedOut = true;
    this.sessionFinished = true;
    playTimeoutAlert();
    // Record any remaining unreviewed cards as missed so user can drill them
    const remaining = this.queue.slice(this.currentIndex);
    for (const id of remaining) {
      if (!this.sessionStats.missed.includes(id)) {
        this.sessionStats.missed.push(id);
      }
    }
    this.finalizeMapSrsIfApplicable();
    this.onToast?.('⏱️ Time is up! Flashcard session locked — review your results below.', { type: 'warn' });
    this.render();
  }

  updateTimerHud() {
    const hudTime = this.containerEl.querySelector('#ankiTimerClock');
    const hudFill = this.containerEl.querySelector('#ankiTimerBarFill');
    const hudWrap = this.containerEl.querySelector('#ankiTimerHud');
    if (hudTime) hudTime.textContent = this.formatClock(this.timerRemainingSec);
    if (hudFill && this.timerTotalSec > 0) {
      hudFill.style.width = `${Math.max(0, (this.timerRemainingSec / this.timerTotalSec) * 100)}%`;
    }
    if (hudWrap) {
      hudWrap.classList.toggle('is-warn', this.timerRemainingSec <= 30 && this.timerRemainingSec > 10);
      hudWrap.classList.toggle('is-danger', this.timerRemainingSec <= 10);
    }
  }

  formatClock(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  flip() {
    if (this.lockedOut || this.sessionFinished || this.subTab !== 'study') return;
    this.flipped = !this.flipped;
    this.render();
  }

  rateCurrent(rating) {
    if (this.lockedOut || this.sessionFinished || !this.queue.length) return;
    const cardId = this.queue[this.currentIndex];
    if (!cardId) return;

    if (this.sourceType === 'map') {
      this.store.rateNodeCard(this.sourceId, cardId, rating);
    } else {
      this.store.rateCustomCard(this.sourceId, cardId, rating);
    }

    this.sessionStats.reviewed += 1;
    if (rating === 'good' || rating === 'easy') {
      this.sessionStats.good += 1;
    } else {
      if (!this.sessionStats.missed.includes(cardId)) {
        this.sessionStats.missed.push(cardId);
      }
      if (rating === 'again') {
        // Re-queue missed card 2 positions later (classic Anki learning step!)
        const insertAt = Math.min(this.queue.length, this.currentIndex + 3);
        this.queue.splice(insertAt, 0, cardId);
      }
    }

    if (this.currentIndex + 1 >= this.queue.length) {
      this.stopTimer();
      this.sessionFinished = true;
      playSoftChime();
      this.finalizeMapSrsIfApplicable();
    } else {
      this.currentIndex += 1;
      this.flipped = false;
    }
    this.render();
  }

  finalizeMapSrsIfApplicable() {
    if (this.sourceType !== 'map') return;
    const map = this.store.state.maps[this.sourceId];
    if (!map || !map.srs?.enabled) return;
    const total = Math.max(1, this.sessionStats.reviewed + (this.lockedOut ? this.queue.length - this.currentIndex : 0));
    const scorePct = Math.round((this.sessionStats.good / total) * 100);
    this.store.recordMapSpacedReview(map.id, {
      mode: 'flashcards',
      scorePct,
      correct: this.sessionStats.good,
      total,
    });
  }

  render() {
    this.ensureValidSource();
    const info = this.getCardsForCurrentSource();
    if (!this.queue.length && !this.sessionFinished && this.subTab === 'study' && info.cards.length) {
      this.buildQueue();
    }

    const allMaps = Object.values(this.store.state.maps).filter((m) => m.status !== 'retired');
    const customDecks = Object.values(this.store.state.customDecks || {});

    const deckListHtml = `
      <aside class="page-rail">
        <div class="rail-head">
          <h4>Study Decks</h4>
          <button type="button" class="btn-primary btn-xs" data-ak="open-import">+ PDF / TXT</button>
        </div>

        <div class="rail-section-label">Mind Map Decks</div>
        <div class="rail-list">
          ${allMaps
            .map((m) => {
              const dueCount = Object.values(m.nodes || {}).filter((n) => isSrsDue(n.srs)).length;
              const dueMeta = formatDueBadge(m.srs);
              const active = this.sourceType === 'map' && this.sourceId === m.id && this.subTab !== 'import';
              return `
                <button type="button" class="rail-item ${active ? 'is-active' : ''}" data-ak-map="${m.id}">
                  <div class="rail-item-top">
                    <span class="rail-item-name">${escHtml(m.title)}</span>
                    <span class="rail-badge ${dueMeta.state === 'due' ? 'is-due' : ''}">${dueCount} due</span>
                  </div>
                  <div class="rail-item-sub">${Object.keys(m.nodes).length} cards · ${escHtml(dueMeta.text)}</div>
                </button>
              `;
            })
            .join('')}
        </div>

        <div class="rail-section-label mt-10">Imported Document Decks</div>
        <div class="rail-list">
          ${
            customDecks.length
              ? customDecks
                  .map((d) => {
                    const dueCount = (d.cards || []).filter((c) => isSrsDue(c.srs)).length;
                    const active = this.sourceType === 'custom' && this.sourceId === d.id && this.subTab !== 'import';
                    return `
                      <div class="rail-item-wrap">
                        <button type="button" class="rail-item ${active ? 'is-active' : ''}" data-ak-deck="${d.id}">
                          <div class="rail-item-top">
                            <span class="rail-item-name">📄 ${escHtml(d.name)}</span>
                            <span class="rail-badge ${dueCount ? 'is-due' : ''}">${dueCount} due</span>
                          </div>
                          <div class="rail-item-sub">${d.cards.length} cards · ${(d.labels || []).length} label${d.labels?.length === 1 ? '' : 's'}</div>
                        </button>
                        <button type="button" class="rail-del-btn" data-ak-del-deck="${d.id}" title="Delete deck">✕</button>
                      </div>
                    `;
                  })
                  .join('')
              : `<div class="rail-empty">Upload a PDF or TXT to build a labeled flashcard deck.</div>`
          }
        </div>
      </aside>
    `;

    let mainBody = '';
    if (this.subTab === 'import') {
      mainBody = this.renderImportLabeler();
    } else if (this.subTab === 'browse') {
      mainBody = this.renderDeckBrowser(info);
    } else {
      mainBody = this.renderStudyStage(info);
    }

    this.containerEl.innerHTML = `
      <div class="dedicated-page-layout">
        ${deckListHtml}
        <div class="page-main-pane">
          <div class="page-subnav">
            <div>
              <h2 class="page-title">${this.subTab === 'import' ? 'Import PDF / TXT & Label Study Sections' : escHtml(info.title)}</h2>
              <p class="page-subtitle">
                ${
                  this.subTab === 'import'
                    ? 'Upload any PDF or TXT document, label the exact concepts you want to be quizzed on, then convert into Flashcards, a Mind Map, or a Quiz.'
                    : `Spaced Retention Ladder: 1h → 3h → 1d → 3d → 7d → 30d → 2mo`
                }
              </p>
            </div>
            <div class="subnav-tabs">
              <button type="button" class="pill-tab ${this.subTab === 'study' ? 'is-active' : ''}" data-ak-tab="study">Study Deck</button>
              <button type="button" class="pill-tab ${this.subTab === 'browse' ? 'is-active' : ''}" data-ak-tab="browse">Cards &amp; Labels (${info.cards.length})</button>
              <button type="button" class="pill-tab ${this.subTab === 'import' ? 'is-active' : ''}" data-ak-tab="import">Upload PDF / TXT</button>
            </div>
          </div>
          ${mainBody}
        </div>
      </div>
    `;

    this.bindEvents();
  }

  renderStudyStage(info) {
    const cardMap = new Map(info.cards.map((c) => [c.id, c]));
    const totalCards = info.cards.length;
    const dueCards = info.cards.filter((c) => isSrsDue(c.srs)).length;
    const masteredCards = info.cards.filter((c) => (c.srs?.stageIndex || 0) >= 3).length;

    const timerPresets = [0, 1, 2, 3, 5];

    const controlsBar = `
      <div class="study-control-strip">
        <div class="strip-group">
          <span class="strip-label">Label Filter:</span>
          <button type="button" class="chip-btn ${this.labelFilter === 'all' ? 'is-active' : ''}" data-ak-label="all">All</button>
          ${info.labels
            .slice(0, 6)
            .map(
              (lbl) =>
                `<button type="button" class="chip-btn ${this.labelFilter === lbl ? 'is-active' : ''}" data-ak-label="${escHtml(lbl)}">${escHtml(lbl)}</button>`,
            )
            .join('')}
          <label class="inline-toggle-chk">
            <input type="checkbox" id="ankiDueOnlyChk" ${this.dueOnly ? 'checked' : ''} />
            <span>Due only (${dueCards})</span>
          </label>
        </div>

        <div class="strip-group">
          <span class="strip-label">⏱ Pressure Timer:</span>
          ${timerPresets
            .map(
              (m) =>
                `<button type="button" class="chip-btn ${this.timerMinutes === m && (m === 0 || this.timerRunning) ? 'is-active' : ''}" data-ak-timer="${m}">${m === 0 ? 'Off' : `${m}m`}</button>`,
            )
            .join('')}
          <input type="number" id="ankiCustomMinInput" class="mini-num-input" min="1" max="60" placeholder="min" title="Custom minutes" />
          <button type="button" class="btn-soft btn-xs" data-ak="start-custom-timer">Set</button>
        </div>
      </div>
    `;

    const timerHud = this.timerRunning
      ? `
        <div id="ankiTimerHud" class="pressure-timer-hud ${this.timerRemainingSec <= 10 ? 'is-danger' : this.timerRemainingSec <= 30 ? 'is-warn' : ''}">
          <div class="pt-row">
            <span>🔥 <strong>Pressure Sprint Active</strong> — Lockout at 00:00</span>
            <span id="ankiTimerClock" class="pt-clock">${this.formatClock(this.timerRemainingSec)}</span>
          </div>
          <div class="pt-bar"><div id="ankiTimerBarFill" class="pt-bar-fill" style="width:${Math.max(0, (this.timerRemainingSec / Math.max(1, this.timerTotalSec)) * 100)}%"></div></div>
        </div>
      `
      : '';

    const kpiRow = `
      <div class="kpi-strip">
        <div class="kpi-card"><span>Total Cards</span><strong>${totalCards}</strong></div>
        <div class="kpi-card"><span>Due for Review</span><strong class="is-accent">${dueCards}</strong></div>
        <div class="kpi-card"><span>Long-Term (3d+)</span><strong class="is-emerald">${masteredCards}</strong></div>
        <div class="kpi-card"><span>Session Reviewed</span><strong>${this.sessionStats.reviewed}</strong></div>
      </div>
    `;

    // Locked-out or Completed Results Screen
    if (this.sessionFinished) {
      const elapsedSec = Math.max(1, Math.round((Date.now() - (this.sessionStats.startedAt || Date.now())) / 1000));
      const totalAttempted = Math.max(1, this.sessionStats.reviewed);
      const accuracy = Math.round((this.sessionStats.good / totalAttempted) * 100);
      const pace = ((this.sessionStats.reviewed / elapsedSec) * 60).toFixed(1);
      const missedCards = this.sessionStats.missed.map((id) => cardMap.get(id)).filter(Boolean);

      return `
        ${kpiRow}
        ${controlsBar}
        <div class="results-panel ${this.lockedOut ? 'is-locked' : ''}">
          <div class="results-head">
            <div class="study-trophy">${this.lockedOut ? '🔒' : '🎯'}</div>
            <div>
              <h3>${this.lockedOut ? 'Time’s Up — Session Locked Out!' : 'Spaced Review Session Complete!'}</h3>
              <p>
                Reviewed <strong>${this.sessionStats.reviewed}</strong> card${this.sessionStats.reviewed === 1 ? '' : 's'} ·
                <strong>${accuracy}%</strong> solid recall ·
                <strong>${pace}</strong> cards/min.
                ${
                  this.sourceType === 'map'
                    ? ' Your Spaced Retention schedule advanced 1 step (true mastery comes from repeating reviews over time).'
                    : ''
                }
              </p>
            </div>
          </div>

          ${
            missedCards.length
              ? `
                <div class="missed-review-list">
                  <h4>Cards to Drill (${missedCards.length})</h4>
                  ${missedCards
                    .map(
                      (c) => `
                        <div class="missed-card-row">
                          <strong>${escHtml(c.front)}</strong>
                          <span>${escHtml(c.back)}</span>
                        </div>
                      `,
                    )
                    .join('')}
                </div>
              `
              : `<p class="all-clear-note">✓ Zero missed cards this sprint!</p>`
          }

          <div class="results-actions">
            ${
              missedCards.length
                ? `<button type="button" class="btn-primary" data-ak="drill-missed">🔥 Drill Missed Cards (${missedCards.length})</button>`
                : ''
            }
            <button type="button" class="btn-soft" data-ak="restart-deck">Study Full Deck Again</button>
            <button type="button" class="btn-soft" data-ak="quiz-this-deck">Switch to Quiz Mode →</button>
          </div>
        </div>
      `;
    }

    if (!this.queue.length) {
      return `
        ${kpiRow}
        ${controlsBar}
        <div class="study-empty-card">
          <div class="study-trophy">✨</div>
          <h2>No cards due with current filter</h2>
          <p>Turn off "Due only" or choose "All" labels to practice ahead of schedule.</p>
          <div class="study-empty-actions">
            <button type="button" class="btn-primary" data-ak="reset-filters">Show All Cards</button>
          </div>
        </div>
      `;
    }

    const card = cardMap.get(this.queue[this.currentIndex]);
    if (!card) {
      this.buildQueue();
      return this.renderStudyStage(info);
    }

    const pal = BRANCH_COLORS[card.colorKey] || BRANCH_COLORS.sky;
    const stageMeta = getIntervalMeta(card.srs?.stageIndex || 0);

    return `
      ${kpiRow}
      ${controlsBar}
      ${timerHud}

      <div class="study-progress-track">
        <div class="study-progress-fill" style="width:${Math.round(((this.currentIndex + 1) / this.queue.length) * 100)}%"></div>
      </div>

      <div class="flashcard-stage">
        <div class="flashcard ${this.flipped ? 'is-flipped' : ''}" data-ak="flip" tabindex="0" role="button" aria-label="Flip flashcard">
          <div class="flashcard-face flashcard-front">
            <div class="fc-face-top">
              <span class="fc-branch-pill" style="background:${pal.branchBg};border-color:${pal.branchBorder};color:#1E1C1A">
                🏷 ${escHtml(card.label)}
              </span>
              <span class="fc-mastery-pill">
                SRS Stage ${(card.srs?.stageIndex || 0) + 1}/7 · ${stageMeta.label} · Card ${this.currentIndex + 1}/${this.queue.length}
              </span>
            </div>
            <div class="fc-front-center">
              <h2 class="fc-term">${escHtml(card.front)}</h2>
              ${card.partOfSpeech || card.phonetic ? `<p class="fc-submeta">${escHtml([card.partOfSpeech, card.phonetic].filter(Boolean).join(' · '))}</p>` : ''}
              <p class="fc-prompt">Recall the full definition &amp; key details before flipping.</p>
            </div>
            <div class="fc-face-foot">Click card or press <kbd>Space</kbd> to flip</div>
          </div>

          <div class="flashcard-face flashcard-back">
            <div class="fc-face-top">
              <span class="fc-branch-pill" style="background:${pal.leafBg};border-color:${pal.leafBorder};color:#1E1C1A">
                ${escHtml(card.termTitle || card.front)}
              </span>
              ${
                card.isMapNode
                  ? `<button type="button" class="btn-soft btn-xs" data-ak="jump-node" data-node-id="${card.id}">View on Mind Map</button>`
                  : `<span class="fc-back-label">🏷 ${escHtml(card.label)}</span>`
              }
            </div>
            <div class="fc-back-body">
              <p class="fc-answer">${escHtml(card.back)}</p>
              ${card.example ? `<div class="fc-extra-box"><strong>Example:</strong> ${escHtml(card.example)}</div>` : ''}
              ${card.mnemonic ? `<div class="fc-extra-box is-hook"><strong>Memory Hook:</strong> ${escHtml(card.mnemonic)}</div>` : ''}
              ${card.notes ? `<p class="fc-notes-line"><strong>Notes:</strong> ${escHtml(card.notes)}</p>` : ''}
            </div>
            <div class="fc-face-foot">Rate how cleanly you recalled this (keys 1–4)</div>
          </div>
        </div>
      </div>

      <div class="anki-rating-bar">
        <button type="button" class="anki-rate-btn is-again" data-ak-rate="again">
          <strong>Again (1)</strong>
          <span>${getPreviewIntervalLabel(card.srs, 'again')} · re-queue</span>
        </button>
        <button type="button" class="anki-rate-btn is-hard" data-ak-rate="hard">
          <strong>Hard (2)</strong>
          <span>${getPreviewIntervalLabel(card.srs, 'hard')}</span>
        </button>
        <button type="button" class="anki-rate-btn is-good" data-ak-rate="good">
          <strong>Good (3)</strong>
          <span>${getPreviewIntervalLabel(card.srs, 'good')}</span>
        </button>
        <button type="button" class="anki-rate-btn is-easy" data-ak-rate="easy">
          <strong>Easy (4)</strong>
          <span>${getPreviewIntervalLabel(card.srs, 'easy')}</span>
        </button>
      </div>
    `;
  }

  renderDeckBrowser(info) {
    return `
      <div class="browser-toolbar">
        <div class="strip-group">
          <button type="button" class="btn-soft btn-xs" data-ak="quiz-this-deck">Take Quiz on This Deck →</button>
          ${
            this.sourceType === 'custom'
              ? `<button type="button" class="btn-primary btn-xs" data-ak="add-custom-card">+ Add Flashcard</button>`
              : ''
          }
        </div>
        <span class="study-counter">${info.cards.length} total cards</span>
      </div>
      <div class="card-browser-grid">
        ${info.cards
          .map((c) => {
            const meta = getIntervalMeta(c.srs?.stageIndex || 0);
            const due = isSrsDue(c.srs);
            return `
              <div class="browser-card">
                <div class="browser-card-top">
                  <span class="label-chip">🏷 ${escHtml(c.label)}</span>
                  <span class="due-mini ${due ? 'is-due' : ''}">${due ? 'Due now' : `Next ${meta.label}`}</span>
                </div>
                <h4>${escHtml(c.front)}</h4>
                <p>${escHtml(c.back)}</p>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  renderImportLabeler() {
    if (!this.draftDoc) {
      return `
        <div class="import-hero-card">
          <div class="drop-zone" id="docDropZone">
            <div class="drop-icon">📄</div>
            <h3>Upload a PDF or TXT Study Document</h3>
            <p>Parsed <strong>100% locally via built-in script</strong> (no API key required!). After upload, label the exact sections you want to be quizzed on and convert them into Flashcards, a Mind Map, or a Quiz.</p>
            <div class="drop-actions">
              <button type="button" class="btn-primary" id="chooseDocFileBtn">Choose PDF or TXT File</button>
              <input type="file" id="docFileInput" accept=".pdf,.txt,.md,application/pdf,text/plain" class="hidden" />
            </div>
            ${this.importBusy ? `<p class="import-status-line">Extracting text from document…</p>` : ''}
          </div>

          <div class="paste-divider"><span>OR PASTE STUDY NOTES DIRECTLY</span></div>

          <form id="pasteNotesForm" class="paste-box">
            <input type="text" id="pasteDocTitle" class="form-control" placeholder="Document / Chapter Title (e.g. Biology Ch. 8 Photosynthesis)" />
            <textarea id="pasteDocText" class="form-control" rows="6" placeholder="Paste headings, bullet points, or Term: Definition pairs here...&#10;&#10;Example:&#10;## Light Reactions&#10;Chlorophyll: Green pigment inside thylakoid membranes that absorbs sunlight energy.&#10;ATP Synthase: Enzyme powered by hydrogen ion flow to generate ATP."></textarea>
            <div style="display:flex;justify-content:flex-end">
              <button type="submit" class="btn-primary">Extract &amp; Label Sections →</button>
            </div>
          </form>
        </div>
      `;
    }

    const selectedCount = this.draftDoc.blocks.filter((b) => b.selected).length;
    const uniqueLabels = [...new Set(this.draftDoc.blocks.map((b) => b.label).filter(Boolean))];
    const folders = this.store.state.folders;

    return `
      <div class="labeler-workspace">
        <div class="labeler-header-card">
          <div class="labeler-meta">
            <input type="text" id="draftDeckNameInput" class="form-control" value="${escHtml(this.draftDoc.deckName)}" placeholder="Study Deck / Map Title" />
            <span class="labeler-file-pill">📄 ${escHtml(this.draftDoc.fileName)} · ${this.draftDoc.pageCount} page${this.draftDoc.pageCount > 1 ? 's' : ''} · <strong>${selectedCount}/${this.draftDoc.blocks.length} selected</strong></span>
          </div>

          <div class="labeler-quick-bar">
            <span class="strip-label">Quick Label Selected:</span>
            ${['Exam Core', 'Key Terms', 'Formulas', 'Dates & People', 'Weak Spots']
              .map((l) => `<button type="button" class="chip-btn" data-ak-bulk-label="${l}">${l}</button>`)
              .join('')}
            <button type="button" class="btn-soft btn-xs" data-ak="select-all-blocks">Select All</button>
            <button type="button" class="btn-soft btn-xs" data-ak="deselect-all-blocks">Clear</button>
            <button type="button" class="btn-soft btn-xs" data-ak="reset-import">Upload Different File</button>
          </div>

          <div class="labeler-convert-bar">
            <div class="convert-folder-wrap">
              <label for="importTargetFolder">Mind Map Folder:</label>
              <select id="importTargetFolder" class="form-control form-control-sm">
                ${folders.map((f) => `<option value="${f.id}">${escHtml(f.name)}</option>`).join('')}
              </select>
            </div>

            <label class="inline-toggle-chk" title="When Claude/OpenAI/Gemini API is connected, polish the structure with AI">
              <input type="checkbox" id="aiEnhanceImportChk" ${this.aiEnhanceImport ? 'checked' : ''} />
              <span>✨ Enhance Map with AI ${this.aiClient.isConfigured() ? `(${this.aiClient.getActiveProviderName()})` : '(optional)'}</span>
            </label>

            <div class="convert-btns">
              <button type="button" class="btn-soft" data-ak="convert-map" ${selectedCount ? '' : 'disabled'}>🌿 Turn into Mind Map</button>
              <button type="button" class="btn-soft" data-ak="convert-quiz" ${selectedCount ? '' : 'disabled'}>⚡ Quiz Labeled Items</button>
              <button type="button" class="btn-primary" data-ak="convert-deck" ${selectedCount ? '' : 'disabled'}>🃏 Save as Flashcard Deck</button>
            </div>
          </div>
        </div>

        <div class="labeler-tag-summary">
          <strong>Detected Labels:</strong>
          ${uniqueLabels.map((l) => `<span class="label-chip">🏷 ${escHtml(l)}</span>`).join('')}
        </div>

        <div class="labeler-blocks-list">
          ${this.draftDoc.blocks
            .map(
              (blk, idx) => `
              <div class="label-block-card ${blk.selected ? 'is-selected' : ''}" data-blk-idx="${idx}">
                <div class="blk-top">
                  <label class="blk-check">
                    <input type="checkbox" data-blk-toggle="${idx}" ${blk.selected ? 'checked' : ''} />
                    <span>Quiz on this</span>
                  </label>
                  <div class="blk-label-edit">
                    <span>🏷 Label:</span>
                    <input type="text" class="blk-label-input" data-blk-label="${idx}" value="${escHtml(blk.label)}" placeholder="Topic label..." />
                  </div>
                </div>
                <input type="text" class="blk-front-input" data-blk-front="${idx}" value="${escHtml(blk.front)}" placeholder="Term / Question Front" />
                <textarea class="blk-back-input" rows="2" data-blk-back="${idx}" placeholder="Definition / Answer Back">${escHtml(blk.back)}</textarea>
              </div>
            `,
            )
            .join('')}
        </div>
      </div>
    `;
  }

  bindEvents() {
    // Deck switcher rail
    this.containerEl.querySelectorAll('[data-ak-map]').forEach((btn) => {
      btn.addEventListener('click', () => this.selectMapSource(btn.dataset.akMap));
    });
    this.containerEl.querySelectorAll('[data-ak-deck]').forEach((btn) => {
      btn.addEventListener('click', () => this.selectCustomDeck(btn.dataset.akDeck));
    });
    this.containerEl.querySelectorAll('[data-ak-del-deck]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.akDelDeck;
        this.store.deleteCustomDeck(id);
        this.sourceType = 'map';
        this.sourceId = this.store.state.activeMapId;
        this.buildQueue();
        this.render();
        this.onToast?.('Deleted flashcard deck', { undo: true });
      });
    });

    // Sub-tabs
    this.containerEl.querySelectorAll('[data-ak-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.subTab = btn.dataset.akTab;
        this.stopTimer();
        if (this.subTab === 'study') this.buildQueue();
        this.render();
      });
    });

    // Label filters & Due only
    this.containerEl.querySelectorAll('[data-ak-label]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.labelFilter = btn.dataset.akLabel;
        this.stopTimer();
        this.buildQueue();
        this.render();
      });
    });
    this.containerEl.querySelector('#ankiDueOnlyChk')?.addEventListener('change', (e) => {
      this.dueOnly = e.target.checked;
      this.stopTimer();
      this.buildQueue();
      this.render();
    });

    // Pressure timer presets
    this.containerEl.querySelectorAll('[data-ak-timer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mins = Number(btn.dataset.akTimer);
        if (mins === 0) {
          this.stopTimer();
          this.timerMinutes = 0;
          this.render();
        } else {
          this.buildQueue();
          this.startPressureTimer(mins);
        }
      });
    });

    // Rating buttons
    this.containerEl.querySelectorAll('[data-ak-rate]').forEach((btn) => {
      btn.addEventListener('click', () => this.rateCurrent(btn.dataset.akRate));
    });

    // General actions
    this.containerEl.querySelectorAll('[data-ak]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const act = el.dataset.ak;
        if (act === 'flip') {
          if (e.target.closest('button')) return;
          this.flip();
        } else if (act === 'open-import') {
          this.openImporterTab();
        } else if (act === 'start-custom-timer') {
          const val = Number(this.containerEl.querySelector('#ankiCustomMinInput')?.value);
          if (val > 0) {
            this.buildQueue();
            this.startPressureTimer(val);
          }
        } else if (act === 'drill-missed') {
          const missedIds = [...this.sessionStats.missed];
          this.stopTimer();
          this.buildQueue({ onlyIds: missedIds });
          this.render();
        } else if (act === 'restart-deck') {
          this.stopTimer();
          this.buildQueue();
          this.render();
        } else if (act === 'reset-filters') {
          this.labelFilter = 'all';
          this.dueOnly = false;
          this.buildQueue();
          this.render();
        } else if (act === 'jump-node') {
          e.stopPropagation();
          this.onJumpToMapNode?.(this.sourceId, el.dataset.nodeId);
        } else if (act === 'quiz-this-deck') {
          this.onLaunchQuizFromDeck?.(this.sourceType, this.sourceId, this.labelFilter);
        } else if (act === 'add-custom-card') {
          const front = window.prompt('Flashcard Front (Term / Question):');
          if (!front) return;
          const back = window.prompt('Flashcard Back (Definition / Answer):') || '';
          const label = window.prompt('Label / Topic Tag:', 'Key Terms') || 'Key Terms';
          this.store.addCardToCustomDeck(this.sourceId, { front, back, label });
          this.buildQueue();
          this.render();
        } else if (act === 'select-all-blocks' && this.draftDoc) {
          this.draftDoc.blocks.forEach((b) => { b.selected = true; });
          this.render();
        } else if (act === 'deselect-all-blocks' && this.draftDoc) {
          this.draftDoc.blocks.forEach((b) => { b.selected = false; });
          this.render();
        } else if (act === 'reset-import') {
          this.draftDoc = null;
          this.render();
        } else if (act === 'convert-deck') {
          this.convertDraftToDeck();
        } else if (act === 'convert-map') {
          this.convertDraftToMap();
        } else if (act === 'convert-quiz') {
          this.convertDraftToQuiz();
        }
      });
    });

    // Document Upload & Paste handlers
    const fileBtn = this.containerEl.querySelector('#chooseDocFileBtn');
    const fileInput = this.containerEl.querySelector('#docFileInput');
    const dropZone = this.containerEl.querySelector('#docDropZone');

    const handleFile = async (file) => {
      if (!file) return;
      this.importBusy = true;
      this.render();
      try {
        const parsed = await parseUploadedDocument(file);
        const cleanTitle = file.name.replace(/\.(pdf|txt|md)$/i, '').replace(/[_-]+/g, ' ').trim();
        this.draftDoc = {
          fileName: parsed.fileName,
          deckName: cleanTitle || 'Imported Study Deck',
          pageCount: parsed.pageCount,
          rawText: parsed.rawText,
          blocks: parsed.blocks,
        };
        this.onToast?.(`Extracted ${parsed.blocks.length} labelable sections from ${parsed.fileName}!`);
      } catch (err) {
        this.onToast?.(err.message || 'Could not parse document', { type: 'error' });
      } finally {
        this.importBusy = false;
        this.render();
      }
    };

    fileBtn?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', () => handleFile(fileInput.files?.[0]));
    dropZone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('is-dragover');
    });
    dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('is-dragover'));
    dropZone?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('is-dragover');
      handleFile(e.dataTransfer?.files?.[0]);
    });

    this.containerEl.querySelector('#pasteNotesForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = this.containerEl.querySelector('#pasteDocTitle')?.value.trim() || 'Pasted Study Notes';
      const rawText = this.containerEl.querySelector('#pasteDocText')?.value.trim();
      if (!rawText) {
        this.onToast?.('Paste some study notes first.', { type: 'warn' });
        return;
      }
      const blocks = extractStudyBlocks(rawText, title);
      if (!blocks.length) {
        this.onToast?.('Add a bit more text (at least 1–2 sentences) to extract study cards.', { type: 'warn' });
        return;
      }
      this.draftDoc = {
        fileName: 'pasted-notes.txt',
        deckName: title,
        pageCount: 1,
        rawText,
        blocks,
      };
      this.render();
    });

    // Labeler inline edits
    if (this.draftDoc) {
      this.containerEl.querySelector('#draftDeckNameInput')?.addEventListener('input', (e) => {
        this.draftDoc.deckName = e.target.value;
      });
      this.containerEl.querySelector('#aiEnhanceImportChk')?.addEventListener('change', (e) => {
        this.aiEnhanceImport = e.target.checked;
      });
      this.containerEl.querySelectorAll('[data-ak-bulk-label]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const lbl = btn.dataset.akBulkLabel;
          this.draftDoc.blocks.forEach((b) => {
            if (b.selected) b.label = lbl;
          });
          this.render();
        });
      });
      this.containerEl.querySelectorAll('[data-blk-toggle]').forEach((chk) => {
        chk.addEventListener('change', () => {
          const idx = Number(chk.dataset.blkToggle);
          this.draftDoc.blocks[idx].selected = chk.checked;
          this.render();
        });
      });
      this.containerEl.querySelectorAll('[data-blk-label]').forEach((inp) => {
        inp.addEventListener('input', () => {
          this.draftDoc.blocks[Number(inp.dataset.blkLabel)].label = inp.value;
        });
      });
      this.containerEl.querySelectorAll('[data-blk-front]').forEach((inp) => {
        inp.addEventListener('input', () => {
          this.draftDoc.blocks[Number(inp.dataset.blkFront)].front = inp.value;
        });
      });
      this.containerEl.querySelectorAll('[data-blk-back]').forEach((inp) => {
        inp.addEventListener('input', () => {
          this.draftDoc.blocks[Number(inp.dataset.blkBack)].back = inp.value;
        });
      });
    }
  }

  convertDraftToDeck() {
    if (!this.draftDoc) return;
    const selected = this.draftDoc.blocks.filter((b) => b.selected);
    if (!selected.length) return;
    const deck = this.store.createCustomDeck({
      name: this.draftDoc.deckName || 'Imported Deck',
      sourceFile: this.draftDoc.fileName,
      cards: selected.map((b) => ({ front: b.front, back: b.back, label: b.label || 'General' })),
    });
    this.draftDoc = null;
    this.selectCustomDeck(deck.id, { startStudy: true });
    this.onToast?.(`Created "${deck.name}" with ${deck.cards.length} labeled flashcards!`);
  }

  async convertDraftToMap() {
    if (!this.draftDoc) return;
    const selected = this.draftDoc.blocks.filter((b) => b.selected);
    if (!selected.length) return;
    const folderId =
      this.containerEl.querySelector('#importTargetFolder')?.value ||
      this.store.state.folders[0]?.id;
    const title = this.draftDoc.deckName || 'Imported Study Map';

    let tree = buildMindMapTreeFromBlocks(title, selected);

    if (this.aiEnhanceImport && this.aiClient.isConfigured()) {
      try {
        this.onToast?.('✨ Polishing mind map structure with AI…');
        const notesSummary = selected
          .map((b) => `[${b.label}] ${b.front}: ${b.back}`)
          .join('\n');
        const data = await this.aiClient.generateFullMap({
          topic: title,
          notes: notesSummary,
          folderName: this.store.getFolder(folderId)?.name || 'General',
        });
        const aiTree = buildAiTree(data, title);
        if (aiTree) tree = aiTree;
      } catch (err) {
        this.onToast?.(`AI enhancement skipped (${err.message}); created local mind map instead.`, { type: 'warn' });
      }
    }

    const created = this.store.createMap({ folderId, title, customTree: tree });
    this.draftDoc = null;
    this.onJumpToMapNode?.(created.id, created.rootId);
    this.onToast?.(`Created mind map "${created.title}" from ${selected.length} labeled sections!`);
  }

  convertDraftToQuiz() {
    if (!this.draftDoc) return;
    const selected = this.draftDoc.blocks.filter((b) => b.selected);
    if (!selected.length) return;
    const deck = this.store.createCustomDeck({
      name: this.draftDoc.deckName || 'Imported Quiz Deck',
      sourceFile: this.draftDoc.fileName,
      cards: selected.map((b) => ({ front: b.front, back: b.back, label: b.label || 'General' })),
    });
    this.draftDoc = null;
    this.onLaunchQuizFromDeck?.('custom', deck.id, 'all');
    this.onToast?.(`Saved "${deck.name}" and launched Quiz Mode!`);
  }
}

function buildAiTree(data, fallbackTitle) {
  if (!data || !Array.isArray(data.branches) || !data.branches.length) return null;
  const rootId = `root-${Date.now().toString(36)}`;
  const nodes = {};
  const branchIds = [];
  const colors = ['sage', 'sky', 'amber', 'lavender', 'coral', 'teal'];

  data.branches.slice(0, 6).forEach((br, idx) => {
    const bid = `br-${idx}-${Date.now().toString(36)}`;
    branchIds.push(bid);
    const childIds = [];
    (br.children || []).slice(0, 5).forEach((ch, ci) => {
      const cid = `lf-${idx}-${ci}-${Date.now().toString(36)}`;
      childIds.push(cid);
      nodes[cid] = {
        id: cid,
        parentId: bid,
        title: ch.title || 'Sub-concept',
        definition: ch.definition || '',
        partOfSpeech: '',
        phonetic: '',
        notes: '',
        example: ch.example || '',
        mnemonic: ch.mnemonic || '',
        question: '',
        answer: '',
        source: '',
        mastery: 'new',
        side: null,
        color: null,
        collapsed: false,
        dx: 0,
        dy: 0,
        children: [],
      };
    });
    nodes[bid] = {
      id: bid,
      parentId: rootId,
      title: br.title || `Branch ${idx + 1}`,
      definition: br.definition || '',
      partOfSpeech: '',
      phonetic: '',
      notes: '',
      example: '',
      mnemonic: '',
      question: '',
      answer: '',
      source: '',
      mastery: 'new',
      side: idx < Math.ceil(data.branches.length / 2) ? 'left' : 'right',
      color: colors[idx % colors.length],
      collapsed: false,
      dx: 0,
      dy: 0,
      children: childIds,
    };
  });

  nodes[rootId] = {
    id: rootId,
    parentId: null,
    title: data.title || fallbackTitle,
    definition: data.definition || '',
    partOfSpeech: '',
    phonetic: '',
    notes: '',
    example: '',
    mnemonic: '',
    question: '',
    answer: '',
    source: '',
    mastery: 'new',
    side: null,
    color: null,
    collapsed: false,
    dx: 0,
    dy: 0,
    children: branchIds,
  };
  return { rootId, nodes };
}
