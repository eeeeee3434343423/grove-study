import { BRANCH_COLORS, BRANCH_COLOR_ORDER, MASTERY_LEVELS } from './data.js';
import { lookupDictionaryWord } from './ai.js';

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class ConceptInspector {
  constructor({
    panelEl,
    store,
    aiClient,
    onClose,
    onDeleteNode,
    onRequestAiSettings,
    onToast,
    onAddChild,
    onFocusBranch,
    onZoomBranch,
  }) {
    this.panelEl = panelEl;
    this.store = store;
    this.aiClient = aiClient;
    this.onClose = onClose;
    this.onDeleteNode = onDeleteNode;
    this.onRequestAiSettings = onRequestAiSettings;
    this.onToast = onToast;
    this.onAddChild = onAddChild;
    this.onFocusBranch = onFocusBranch;
    this.onZoomBranch = onZoomBranch;

    this.dictResult = null;
    this.dictNodeId = null;
    this.busyAction = null;
    this.lastRenderedNodeId = null;
  }

  render() {
    const isOpen = Boolean(this.store.state.settings.inspectorOpen);
    this.panelEl.classList.toggle('is-open', isOpen);
    this.panelEl.setAttribute('aria-hidden', String(!isOpen));
    if (!isOpen) return;

    const map = this.store.getActiveMap();
    const node = map?.nodes?.[map.selectedNodeId];
    if (!map || !node) {
      this.panelEl.innerHTML = `
        <div class="inspector-empty">
          <p>Select any concept on the mind map to inspect or edit its definition, study notes, examples, and mastery status.</p>
        </div>
      `;
      return;
    }

    // Clear stale dictionary preview when switching nodes
    if (this.dictNodeId && this.dictNodeId !== node.id) {
      this.dictResult = null;
      this.dictNodeId = null;
    }

    const isRoot = node.id === map.rootId;
    const isLevel1 = node.parentId === map.rootId;
    const branchColorKey = this.store.getNodeBranchColor(map, node.id);
    const trail = this.store.getNodePath(map, node.id);
    const breadcrumb = trail.slice(0, -1).map((n) => n.title).join(' › ');
    const hasChildren = (node.children || []).length > 0;

    // Preserve focus if user is actively typing in an input inside this same node
    const activeEl = document.activeElement;
    if (
      this.lastRenderedNodeId === node.id &&
      activeEl &&
      this.panelEl.contains(activeEl) &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
      !this.busyAction
    ) {
      // Only update lightweight badges (mastery pills, collapse button) without clobbering cursor
      this.syncLightweightState(node);
      return;
    }

    this.lastRenderedNodeId = node.id;

    const masteryButtons = Object.values(MASTERY_LEVELS)
      .map(
        (m) => `
        <button type="button"
          class="mastery-chip ${node.mastery === m.id ? 'is-active' : ''}"
          data-mastery="${m.id}"
          style="--chip-color:${m.color};--chip-bg:${m.bg}">
          ${m.id === 'mastered' ? '✓ ' : ''}${m.short}
        </button>`,
      )
      .join('');

    const colorSwatches = isLevel1
      ? `
        <div class="inspector-row-inline">
          <div class="swatch-group" role="radiogroup" aria-label="Branch color">
            ${BRANCH_COLOR_ORDER.map((cKey) => {
              const pal = BRANCH_COLORS[cKey];
              return `<button type="button" class="color-swatch ${branchColorKey === cKey ? 'is-active' : ''}" data-color="${cKey}" style="background:${pal.branchBg};border-color:${pal.line}" title="${pal.label}"></button>`;
            }).join('')}
          </div>
          <div class="side-toggle" role="group" aria-label="Branch side">
            <button type="button" class="side-btn ${node.side === 'left' ? 'is-active' : ''}" data-side="left">Left</button>
            <button type="button" class="side-btn ${node.side === 'right' ? 'is-active' : ''}" data-side="right">Right</button>
          </div>
        </div>
      `
      : '';

    const dictCard = this.dictResult ? this.renderDictionaryCard(this.dictResult) : '';

    this.panelEl.innerHTML = `
      <div class="inspector-header">
        <div class="inspector-head-meta">
          <span class="inspector-crumb">${escHtml(breadcrumb || (isRoot ? 'Central Subject' : map.title))}</span>
          <button type="button" class="icon-btn-sm" data-ins="close" title="Close details (Esc)" aria-label="Close details">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          </button>
        </div>
        <input type="text" class="inspector-title-input" data-field="title" value="${escHtml(node.title)}" placeholder="Concept title..." />
        <div class="mastery-strip">${masteryButtons}</div>
        ${colorSwatches}
      </div>

      <div class="inspector-scroll">
        <section class="inspector-card is-highlight">
          <div class="ins-card-head">
            <label class="ins-label" for="ins-def">Definition & Word Meaning</label>
            <div class="ins-inline-actions">
              <button type="button" class="mini-pill-btn" data-ins="dict" ${this.busyAction ? 'disabled' : ''}>
                ${this.busyAction === 'dict' ? 'Looking up…' : 'Dictionary'}
              </button>
              <button type="button" class="mini-pill-btn is-ai" data-ins="ai-explain" ${this.busyAction ? 'disabled' : ''}>
                ${this.busyAction === 'ai-explain' ? 'Thinking…' : '✨ AI Explain'}
              </button>
            </div>
          </div>

          <div class="ins-meta-row">
            <input type="text" class="ins-mini-input" data-field="partOfSpeech" value="${escHtml(node.partOfSpeech)}" placeholder="Part of speech / category (e.g. noun, physics law)" />
            <input type="text" class="ins-mini-input is-phonetic" data-field="phonetic" value="${escHtml(node.phonetic)}" placeholder="/phonetic/" />
          </div>

          <textarea id="ins-def" class="ins-textarea" rows="4" data-field="definition" placeholder="Write a clear definition in your own words, or click Dictionary / AI Explain above...">${escHtml(node.definition)}</textarea>
          ${dictCard}
        </section>

        <section class="inspector-card">
          <label class="ins-label" for="ins-example">Example / Formula</label>
          <textarea id="ins-example" class="ins-textarea" rows="3" data-field="example" placeholder="Add a concrete example, historical event, or equation...">${escHtml(node.example)}</textarea>

          <label class="ins-label mt-10" for="ins-mnemonic">Memory Hook / Analogy</label>
          <textarea id="ins-mnemonic" class="ins-textarea is-compact" rows="2" data-field="mnemonic" placeholder="Short mnemonic or trick to remember this fast...">${escHtml(node.mnemonic)}</textarea>

          <label class="ins-label mt-10" for="ins-notes">Study Notes & Key Takeaways</label>
          <textarea id="ins-notes" class="ins-textarea" rows="3" data-field="notes" placeholder="Bullet points, lecture details, connections to other topics...">${escHtml(node.notes)}</textarea>

          <label class="ins-label mt-10" for="ins-source">Source / Textbook Page</label>
          <input id="ins-source" type="text" class="ins-input" data-field="source" value="${escHtml(node.source)}" placeholder="e.g. Ch. 16 p. 512 or URL" />
        </section>

        <section class="inspector-card">
          <div class="ins-card-head">
            <span class="ins-label">Flashcard / Self-Test Q&amp;A</span>
            <span class="ins-hint">Auto-used in Flashcards</span>
          </div>
          <input type="text" class="ins-input" data-field="question" value="${escHtml(node.question)}" placeholder="Custom study question (defaults to Define ${escHtml(node.title)})" />
          <textarea class="ins-textarea mt-8" rows="2" data-field="answer" placeholder="Ideal answer (defaults to your definition above)...">${escHtml(node.answer)}</textarea>
        </section>

        <section class="inspector-card is-ai-tools">
          <div class="ins-card-head">
            <span class="ins-label">AI Study Helpers</span>
            <span class="ins-ai-badge ${this.aiClient.isConfigured() ? 'is-ready' : ''}">
              ${this.aiClient.isConfigured() ? 'API Connected' : 'Setup API'}
            </span>
          </div>
          <div class="ins-ai-grid">
            <button type="button" class="ins-action-btn" data-ins="ai-expand" ${this.busyAction ? 'disabled' : ''}>
              ${this.busyAction === 'ai-expand' ? 'Expanding…' : '✨ Expand sub-branches'}
            </button>
            <button type="button" class="ins-action-btn" data-ins="ai-eli5" ${this.busyAction ? 'disabled' : ''}>
              ${this.busyAction === 'ai-eli5' ? 'Simplifying…' : '💡 Simple analogy (ELI5)'}
            </button>
          </div>
        </section>
      </div>

      <div class="inspector-footer">
        <button type="button" class="btn-soft" data-ins="add-child">+ Sub-branch</button>
        <button type="button" class="btn-soft" data-ins="focus-branch" title="Full-screen focus this branch (F)">⛶ Full Screen</button>
        ${
          hasChildren
            ? `<button type="button" class="btn-soft" data-ins="toggle-collapse">${node.collapsed ? 'Show' : 'Hide'}</button>`
            : ''
        }
        ${
          !isRoot
            ? `<button type="button" class="btn-danger-ghost" data-ins="delete-node">Delete</button>`
            : ''
        }
      </div>
    `;

    this.bindEvents(node.id);
  }

  renderDictionaryCard(res) {
    const items = (res.meanings || [])
      .map((m, mIdx) => {
        const defs = (m.definitions || [])
          .map(
            (d, dIdx) => `
            <div class="dict-def-item">
              <p class="dict-def-text">${escHtml(d.definition)}</p>
              ${d.example ? `<p class="dict-def-ex">“${escHtml(d.example)}”</p>` : ''}
              <button type="button" class="dict-use-btn" data-dict-use="${mIdx}:${dIdx}">Use this definition</button>
            </div>
          `,
          )
          .join('');
        const syns = m.synonyms?.length
          ? `<div class="dict-syns"><strong>Synonyms:</strong> ${escHtml(m.synonyms.join(', '))}</div>`
          : '';
        return `
          <div class="dict-meaning">
            <span class="dict-pos">${escHtml(m.partOfSpeech)}</span>
            ${defs}
            ${syns}
          </div>
        `;
      })
      .join('');

    return `
      <div class="dict-result-box">
        <div class="dict-result-head">
          <div>
            <strong>${escHtml(res.word)}</strong>
            ${res.phonetic ? `<span class="dict-phonetic">${escHtml(res.phonetic)}</span>` : ''}
          </div>
          <div class="dict-head-btns">
            ${res.audioUrl ? `<button type="button" class="dict-audio-btn" data-ins="play-audio" title="Listen to pronunciation">🔊</button>` : ''}
            <button type="button" class="dict-close-btn" data-ins="clear-dict" title="Dismiss">✕</button>
          </div>
        </div>
        ${items}
      </div>
    `;
  }

  syncLightweightState(node) {
    this.panelEl.querySelectorAll('.mastery-chip').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mastery === node.mastery);
    });
  }

  bindEvents(nodeId) {
    // Field inputs auto-save into store
    this.panelEl.querySelectorAll('[data-field]').forEach((el) => {
      el.addEventListener('input', () => {
        const field = el.dataset.field;
        this.store.updateNode(nodeId, { [field]: el.value });
      });
    });

    // Mastery pills
    this.panelEl.querySelectorAll('[data-mastery]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateNode(nodeId, { mastery: btn.dataset.mastery }, { recordHistory: true });
      });
    });

    // Branch color swatches
    this.panelEl.querySelectorAll('[data-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateNode(nodeId, { color: btn.dataset.color }, { recordHistory: true });
      });
    });

    // Branch side toggle
    this.panelEl.querySelectorAll('[data-side]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.updateNode(nodeId, { side: btn.dataset.side, dx: 0, dy: 0 }, { recordHistory: true });
      });
    });

    // Dictionary quick-insert buttons
    this.panelEl.querySelectorAll('[data-dict-use]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.dictResult) return;
        const [mIdx, dIdx] = btn.dataset.dictUse.split(':').map(Number);
        const meaning = this.dictResult.meanings?.[mIdx];
        const def = meaning?.definitions?.[dIdx];
        if (!def) return;
        const patch = {
          definition: def.definition,
          partOfSpeech: meaning.partOfSpeech || '',
          phonetic: this.dictResult.phonetic || '',
        };
        if (def.example) patch.example = def.example;
        this.store.updateNode(nodeId, patch, { recordHistory: true });
        this.dictResult = null;
        this.lastRenderedNodeId = null;
        this.render();
        this.onToast?.('Inserted dictionary definition');
      });
    });

    // Inspector action buttons
    this.panelEl.querySelectorAll('[data-ins]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.ins;
        if (act === 'close') {
          this.onClose?.();
        } else if (act === 'add-child') {
          this.onAddChild?.(nodeId);
        } else if (act === 'focus-branch') {
          this.onFocusBranch?.(nodeId);
        } else if (act === 'zoom-branch') {
          this.onZoomBranch?.(nodeId);
        } else if (act === 'toggle-collapse') {
          this.store.toggleNodeCollapse(nodeId);
        } else if (act === 'delete-node') {
          this.onDeleteNode?.(nodeId);
        } else if (act === 'clear-dict') {
          this.dictResult = null;
          this.lastRenderedNodeId = null;
          this.render();
        } else if (act === 'play-audio' && this.dictResult?.audioUrl) {
          new Audio(this.dictResult.audioUrl).play().catch(() => {
            this.onToast?.('Audio playback unavailable in this browser');
          });
        } else if (act === 'dict') {
          await this.runDictionaryLookup(nodeId);
        } else if (act === 'ai-explain') {
          await this.runAiExplain(nodeId);
        } else if (act === 'ai-expand') {
          await this.runAiExpand(nodeId);
        } else if (act === 'ai-eli5') {
          await this.runAiEli5(nodeId);
        }
      });
    });
  }

  async runDictionaryLookup(nodeId) {
    const map = this.store.getActiveMap();
    const node = map?.nodes?.[nodeId];
    if (!node) return;
    this.busyAction = 'dict';
    this.lastRenderedNodeId = null;
    this.render();
    try {
      const res = await lookupDictionaryWord(node.title);
      this.dictResult = res;
      this.dictNodeId = nodeId;
      this.onToast?.(`Found dictionary entry for "${res.word}"`);
    } catch (err) {
      this.onToast?.(err.message || 'Word lookup failed', { type: 'warn' });
    } finally {
      this.busyAction = null;
      this.lastRenderedNodeId = null;
      this.render();
    }
  }

  async runAiExplain(nodeId) {
    if (!this.aiClient.isConfigured()) {
      this.onRequestAiSettings?.('Connect an official AI API key (Gemini, OpenAI, Anthropic, or local Ollama) to auto-generate subject-tailored definitions.');
      return;
    }
    const map = this.store.getActiveMap();
    const node = map?.nodes?.[nodeId];
    if (!node) return;
    const folder = this.store.getFolder(map.folderId);
    const parent = node.parentId ? map.nodes[node.parentId] : null;

    this.busyAction = 'ai-explain';
    this.lastRenderedNodeId = null;
    this.render();
    try {
      const res = await this.aiClient.explainConcept({
        mapTitle: map.title,
        folderName: folder?.name,
        nodeTitle: node.title,
        parentTitle: parent?.title,
      });
      this.store.updateNode(
        nodeId,
        {
          definition: res.definition || node.definition,
          partOfSpeech: res.partOfSpeech || node.partOfSpeech,
          example: res.example || node.example,
          mnemonic: res.mnemonic || node.mnemonic,
          notes: res.notes || node.notes,
          question: res.question || node.question,
          answer: res.answer || node.answer,
        },
        { recordHistory: true },
      );
      this.onToast?.(`AI explained "${node.title}"`, { undo: true });
    } catch (err) {
      this.onToast?.(err.message || 'AI explanation failed', { type: 'error' });
    } finally {
      this.busyAction = null;
      this.lastRenderedNodeId = null;
      this.render();
    }
  }

  async runAiExpand(nodeId) {
    if (!this.aiClient.isConfigured()) {
      this.onRequestAiSettings?.('Connect an official AI API key or local Ollama server to auto-expand concepts into sub-branches.');
      return;
    }
    const map = this.store.getActiveMap();
    const node = map?.nodes?.[nodeId];
    if (!node) return;
    const folder = this.store.getFolder(map.folderId);
    const existingChildren = (node.children || []).map((id) => map.nodes[id]?.title).filter(Boolean);

    this.busyAction = 'ai-expand';
    this.lastRenderedNodeId = null;
    this.render();
    try {
      const items = await this.aiClient.expandConcept({
        mapTitle: map.title,
        folderName: folder?.name,
        nodeTitle: node.title,
        existingChildren,
      });
      const added = this.store.addMultipleChildren(nodeId, items);
      this.onToast?.(`Added ${added.length} AI sub-branches under "${node.title}"`, { undo: true });
    } catch (err) {
      this.onToast?.(err.message || 'AI expand failed', { type: 'error' });
    } finally {
      this.busyAction = null;
      this.lastRenderedNodeId = null;
      this.render();
    }
  }

  async runAiEli5(nodeId) {
    if (!this.aiClient.isConfigured()) {
      this.onRequestAiSettings?.('Connect an official AI API key to generate simple ELI5 analogies.');
      return;
    }
    const map = this.store.getActiveMap();
    const node = map?.nodes?.[nodeId];
    if (!node) return;

    this.busyAction = 'ai-eli5';
    this.lastRenderedNodeId = null;
    this.render();
    try {
      const analogy = await this.aiClient.complete({
        systemPrompt: 'Explain the study concept with one crisp, memorable everyday analogy in 1–2 sentences max. Plain text only.',
        userPrompt: `Subject: ${map.title}\nConcept: ${node.title}\nCurrent definition: ${node.definition || 'N/A'}`,
        temperature: 0.6,
      });
      this.store.updateNode(nodeId, { mnemonic: analogy }, { recordHistory: true });
      this.onToast?.('Added ELI5 analogy to Memory Hook', { undo: true });
    } catch (err) {
      this.onToast?.(err.message || 'AI analogy failed', { type: 'error' });
    } finally {
      this.busyAction = null;
      this.lastRenderedNodeId = null;
      this.render();
    }
  }
}
