import {
  BRANCH_COLOR_ORDER,
  FOLDER_COLORS,
  MAP_TEMPLATES,
  makeNode,
} from './data.js';
import { GroveStore, uid } from './store.js';
import {
  MASTERY_MIN_REVIEWS,
  MASTERY_MIN_STAGE,
  SRS_INTERVALS,
  formatDueBadge,
  isEligibleForTrueMastery,
} from './srs.js';
import { MindMapCanvas, getGroveMarkSvg } from './canvas.js';
import { getSubtreeNodeIds } from './layout.js';
import { ConceptInspector } from './inspector.js';
import { GroveAiClient } from './ai.js';
import { GroveSyncManager } from './sync.js';
import { AnkiPageView } from './anki.js';
import { QuizPageView } from './quiz.js';
import { SettingsPageView } from './settings.js';
import { PomodoroTimer, launchConfetti, playSoftChime } from './study.js';

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

class GroveApp {
  constructor() {
    this.store = new GroveStore();
    this.aiClient = new GroveAiClient();
    this.viewMode = 'map'; // 'map' | 'flashcards' | 'quiz' | 'settings'
    this.tutorHistory = [];
    this.aiModalTab = 'generate';
    this.modalOpen = false;
    this.remindersOpen = false;
    this.notifiedDueIds = new Set();
    this.focusedBranchId = null;
    this.isFullscreenFocus = false;

    this.el = {
      appShell: document.getElementById('appShell'),
      brandMark: document.getElementById('brandMark'),
      collapseSidebarBtn: document.getElementById('collapseSidebarBtn'),
      expandSidebarBtn: document.getElementById('expandSidebarBtn'),
      newMapBtn: document.getElementById('newMapBtn'),
      importPdfQuickBtn: document.getElementById('importPdfQuickBtn'),
      newFolderBtn: document.getElementById('newFolderBtn'),
      globalSearchInput: document.getElementById('globalSearchInput'),
      searchResultsPopover: document.getElementById('searchResultsPopover'),
      folderTree: document.getElementById('folderTree'),
      sidebarAccountRow: document.getElementById('sidebarAccountRow'),
      sidebarStats: document.getElementById('sidebarStats'),
      sidebarSettingsBtn: document.getElementById('sidebarSettingsBtn'),
      sidebarApiDot: document.getElementById('sidebarApiDot'),
      sidebarExportBtn: document.getElementById('sidebarExportBtn'),

      crumbFolder: document.getElementById('crumbFolder'),
      crumbMapBtn: document.getElementById('crumbMapBtn'),
      crumbMapInput: document.getElementById('crumbMapInput'),
      mapStatusBadge: document.getElementById('mapStatusBadge'),
      mapSrsStatusBtn: document.getElementById('mapSrsStatusBtn'),
      headerProgressRing: document.getElementById('headerProgressRing'),
      headerProgressText: document.getElementById('headerProgressText'),
      remindersBellBtn: document.getElementById('remindersBellBtn'),
      remindersCountBadge: document.getElementById('remindersCountBadge'),
      remindersPopover: document.getElementById('remindersPopover'),
      pomodoroBtn: document.getElementById('pomodoroBtn'),
      pomodoroLabel: document.getElementById('pomodoroLabel'),
      aiStudioBtn: document.getElementById('aiStudioBtn'),
      saveStatus: document.getElementById('saveStatus'),
      saveStatusText: document.getElementById('saveStatusText'),

      mapView: document.getElementById('mapView'),
      flashcardsView: document.getElementById('flashcardsView'),
      quizView: document.getElementById('quizView'),
      settingsView: document.getElementById('settingsView'),

      canvasViewport: document.getElementById('canvasViewport'),
      canvasWorld: document.getElementById('canvasWorld'),
      edgesSvg: document.getElementById('edgesSvg'),
      nodesLayer: document.getElementById('nodesLayer'),
      minimapSvg: document.getElementById('minimapSvg'),
      branchFocusBar: document.getElementById('branchFocusBar'),
      blindRecallBanner: document.getElementById('blindRecallBanner'),
      revealAllBtn: document.getElementById('revealAllBtn'),
      exitBlindBtn: document.getElementById('exitBlindBtn'),
      mapStatusBanner: document.getElementById('mapStatusBanner'),
      mapStatusBannerText: document.getElementById('mapStatusBannerText'),
      restoreMapBannerBtn: document.getElementById('restoreMapBannerBtn'),
      mapSrsChip: document.getElementById('mapSrsChip'),
      selectedNodeDock: document.getElementById('selectedNodeDock'),

      toolSelectBtn: document.getElementById('toolSelectBtn'),
      toolPanBtn: document.getElementById('toolPanBtn'),
      zoomOutBtn: document.getElementById('zoomOutBtn'),
      zoomResetBtn: document.getElementById('zoomResetBtn'),
      zoomInBtn: document.getElementById('zoomInBtn'),
      zoomBranchBtn: document.getElementById('zoomBranchBtn'),
      focusBranchBtn: document.getElementById('focusBranchBtn'),
      tidyLayoutBtn: document.getElementById('tidyLayoutBtn'),
      blindRecallBtn: document.getElementById('blindRecallBtn'),
      undoBtn: document.getElementById('undoBtn'),
      toggleInspectorBtn: document.getElementById('toggleInspectorBtn'),

      conceptInspector: document.getElementById('conceptInspector'),
      modalBackdrop: document.getElementById('modalBackdrop'),
      modalDialog: document.getElementById('modalDialog'),
      toastStack: document.getElementById('toastStack'),
    };

    this.el.brandMark.innerHTML = getGroveMarkSvg(26);
    this.applyTheme(this.store.state.settings.theme || 'cream-orange');

    this.syncManager = new GroveSyncManager({
      store: this.store,
      onStatusChange: () => {
        this.renderAccountFooter();
        if (this.viewMode === 'settings' && this.settingsPage.activeSection === 'sync') {
          const activeTag = document.activeElement?.tagName;
          if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
            this.settingsPage.render();
          }
        }
      },
      onToast: (msg, opts) => this.showToast(msg, opts),
    });
    this.store.onAfterPersist = (st) => this.syncManager.pushAfterLocalSave(st);

    this.canvas = new MindMapCanvas({
      viewportEl: this.el.canvasViewport,
      worldEl: this.el.canvasWorld,
      edgesSvg: this.el.edgesSvg,
      nodesLayer: this.el.nodesLayer,
      minimapSvg: this.el.minimapSvg,
      zoomLabelEl: this.el.zoomResetBtn,
      store: this.store,
      onOpenInspector: (nodeId) => this.openInspector(nodeId),
      onRequestAiExpand: (nodeId) => {
        this.openInspector(nodeId);
        this.inspector.runAiExpand(nodeId);
      },
      onDeleteNode: (nodeId) => this.handleDeleteNode(nodeId),
      onFocusInvalidated: () => this.exitBranchFocus({ silent: true }),
      onToast: (msg, opts) => this.showToast(msg, opts),
    });

    this.inspector = new ConceptInspector({
      panelEl: this.el.conceptInspector,
      store: this.store,
      aiClient: this.aiClient,
      onClose: () => this.store.updateSettings({ inspectorOpen: false }),
      onDeleteNode: (nodeId) => this.handleDeleteNode(nodeId),
      onRequestAiSettings: (hint) => {
        this.setViewMode('settings', { settingsSection: 'ai' });
        if (hint) this.showToast(hint, { type: 'warn' });
      },
      onToast: (msg, opts) => this.showToast(msg, opts),
      onAddChild: (nodeId) => {
        const created = this.store.addChildNode(nodeId, 'New concept');
        if (created) this.canvas.startInlineEdit(created.id);
      },
      onFocusBranch: (nodeId) => this.toggleBranchFocus(nodeId),
      onZoomBranch: (nodeId) => this.zoomToBranch(nodeId),
    });

    this.ankiPage = new AnkiPageView({
      containerEl: this.el.flashcardsView,
      store: this.store,
      aiClient: this.aiClient,
      onJumpToMapNode: (mapId, nodeId) => {
        this.store.selectMap(mapId, nodeId);
        this.setViewMode('map');
        this.openInspector(nodeId);
        requestAnimationFrame(() => this.canvas.focusNode(nodeId));
      },
      onLaunchQuizFromDeck: (sourceType, sourceId, labelFilter) => {
        this.setViewMode('quiz');
        this.quizPage.configureAndLaunch({ sourceType, sourceId, labelFilter, autoStart: false });
      },
      onToast: (msg, opts) => this.showToast(msg, opts),
    });

    this.quizPage = new QuizPageView({
      containerEl: this.el.quizView,
      store: this.store,
      aiClient: this.aiClient,
      onOpenSettings: (section) => this.setViewMode('settings', { settingsSection: section }),
      onOpenMapStatus: (mapId) => this.openMapLifecycleModal(mapId),
      onToast: (msg, opts) => this.showToast(msg, opts),
    });

    this.settingsPage = new SettingsPageView({
      containerEl: this.el.settingsView,
      store: this.store,
      aiClient: this.aiClient,
      syncManager: this.syncManager,
      onApplyTheme: (themeId) => {
        this.applyTheme(themeId);
        this.canvas.render();
      },
      onOpenMap: (mapId) => {
        this.store.selectMap(mapId);
        this.setViewMode('map');
      },
      onOpenExportModal: () => this.openExportModal(),
      onToast: (msg, opts) => this.showToast(msg, opts),
    });

    this.pomodoro = new PomodoroTimer({
      buttonEl: this.el.pomodoroBtn,
      labelEl: this.el.pomodoroLabel,
      onFinish: (mode) => this.showToast(`⏱️ ${mode.label} session finished!`),
    });

    this.bindStaticEvents();
    this.bindKeyboardShortcuts();

    this.store.subscribe((_state, reason) => this.renderAll(reason));
    this.store.subscribeSave((status) => this.renderSaveStatus(status));

    this.syncManager.init();
    this.startReminderHeartbeat();

    // Auto-collapse sidebar drawer on compact mobile screens so the workspace gets 100% width
    if (window.innerWidth <= 900 && !this.store.state.settings.sidebarCollapsed) {
      this.store.state.settings.sidebarCollapsed = true;
    }

    this.renderAll('init');
    requestAnimationFrame(() => this.canvas.fitToView(false));

    if (this.syncManager.justPairedViaLink) {
      this.setViewMode('settings', { settingsSection: 'sync' });
      this.showToast('Google Sign-In linked to this device — click "Sign in with Google" to load your maps!');
    }
  }

  applyTheme(themeId) {
    document.documentElement.setAttribute('data-theme', themeId || 'cream-orange');
  }

  // ---------- In-App Spaced Retention Reminders Heartbeat ----------
  startReminderHeartbeat() {
    const checkDue = (notifyNew = false) => {
      this.renderRemindersBell();
      if (!notifyNew || this.store.state.settings.remindersEnabled === false) return;
      const due = this.store.getDueReminders();
      for (const m of due) {
        if (!this.notifiedDueIds.has(m.id)) {
          this.notifiedDueIds.add(m.id);
          this.showToast(`🔔 Spaced Review Due: "${m.title}" — open the bell to study via Flashcards or Quiz!`);
          break;
        }
      }
    };
    setTimeout(() => checkDue(false), 500);
    setInterval(() => checkDue(true), 30000);
  }

  // ---------- Toast ----------
  showToast(message, { undo = false, type = 'default', duration = 3800 } = {}) {
    const item = document.createElement('div');
    item.className = `toast-item ${type === 'error' ? 'is-error' : type === 'warn' ? 'is-warn' : ''}`;
    const span = document.createElement('span');
    span.textContent = message;
    item.appendChild(span);

    if (undo && this.store.canUndo()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo-btn';
      btn.textContent = 'Undo';
      btn.addEventListener('click', () => {
        this.store.undo();
        item.remove();
      });
      item.appendChild(btn);
    }

    this.el.toastStack.appendChild(item);
    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transition = 'opacity 180ms ease';
      setTimeout(() => item.remove(), 200);
    }, duration);
  }

  // ---------- Dedicated Page Navigation ----------
  setViewMode(mode, opts = {}) {
    if (this.viewMode === 'flashcards' && mode !== 'flashcards') this.ankiPage.stopTimer();
    if (this.viewMode === 'quiz' && mode !== 'quiz') this.quizPage.stopTimer();
    if (mode !== 'map' && this.isFullscreenFocus) {
      this.exitBranchFocus({ silent: true, skipFit: true });
    }

    this.viewMode = mode;
    document.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.viewMode === mode);
    });
    this.el.mapView.classList.toggle('hidden', mode !== 'map');
    this.el.flashcardsView.classList.toggle('hidden', mode !== 'flashcards');
    this.el.quizView.classList.toggle('hidden', mode !== 'quiz');
    this.el.settingsView.classList.toggle('hidden', mode !== 'settings');

    if (mode !== 'map') {
      this.el.conceptInspector.classList.remove('is-open');
    } else {
      this.inspector.render();
      requestAnimationFrame(() => this.canvas.render());
    }

    if (mode === 'flashcards') {
      if (opts.openImport) this.ankiPage.openImporterTab();
      else if (opts.mapId) this.ankiPage.selectMapSource(opts.mapId);
      else this.ankiPage.render();
    } else if (mode === 'quiz') {
      if (opts.mapId || opts.subtreeNodeIds) {
        this.quizPage.configureAndLaunch({
          sourceType: 'map',
          sourceId: opts.mapId || this.store.state.activeMapId,
          subtreeNodeIds: opts.subtreeNodeIds || null,
          branchTitle: opts.branchTitle || '',
          autoStart: false,
        });
      } else {
        this.quizPage.render();
      }
    } else if (mode === 'settings') {
      this.settingsPage.openSection(opts.settingsSection || this.settingsPage.activeSection || 'themes');
    }
  }

  // ---------- Branch / Sub-Branch Zoom & Full-Screen Focus Mode ----------
  zoomToBranch(nodeId = null) {
    const map = this.store.getActiveMap();
    if (!map || this.viewMode !== 'map') return;
    const targetId = nodeId || map.selectedNodeId || map.rootId;
    if (!targetId || !map.nodes[targetId]) return;
    if (map.nodes[targetId].collapsed && (map.nodes[targetId].children || []).length) {
      map.nodes[targetId].collapsed = false;
      this.canvas.render();
    }
    this.store.selectNode(targetId);
    this.canvas.zoomToBranch(targetId, { animate: true });
    const count = getSubtreeNodeIds(map, targetId).length;
    this.showToast(
      `Zoomed to "${map.nodes[targetId].title}"${count > 1 ? ` (${count} concepts)` : ''}`,
      { duration: 2200 },
    );
  }

  enterBranchFocus(nodeId = null, { fullscreen = true } = {}) {
    const map = this.store.getActiveMap();
    if (!map) return;
    if (this.viewMode !== 'map') this.setViewMode('map');

    const targetId = nodeId || map.selectedNodeId || map.rootId;
    if (!targetId || !map.nodes[targetId]) return;

    // Auto-expand collapsed branch so sub-branches are immediately visible in focus view
    if (map.nodes[targetId].collapsed && (map.nodes[targetId].children || []).length) {
      map.nodes[targetId].collapsed = false;
    }

    this.focusedBranchId = targetId;
    this.isFullscreenFocus = Boolean(fullscreen);
    this.store.selectNode(targetId);
    this.canvas.setFocusRoot(targetId === map.rootId ? null : targetId);
    this.el.appShell.classList.toggle('is-branch-fullscreen', this.isFullscreenFocus);

    this.renderCanvasControls();
    this.canvas.render({ fit: false });
    // Fit after sidebar/header collapse reflows viewport dimensions
    requestAnimationFrame(() => {
      requestAnimationFrame(() => this.canvas.fitToView(true));
    });

    const title = map.nodes[targetId].title;
    const isSub = targetId !== map.rootId;
    this.showToast(
      isSub
        ? `Full-screen focus: "${title}" (press Esc to exit)`
        : `Full-screen map view (press Esc to exit)`,
      { duration: 2400 },
    );
  }

  toggleBranchFocus(nodeId = null) {
    const map = this.store.getActiveMap();
    if (!map) return;
    const targetId = nodeId || map.selectedNodeId || map.rootId;
    if (this.isFullscreenFocus && this.focusedBranchId === targetId) {
      this.exitBranchFocus();
    } else {
      this.enterBranchFocus(targetId, { fullscreen: true });
    }
  }

  exitBranchFocus({ silent = false, skipFit = false } = {}) {
    if (!this.focusedBranchId && !this.isFullscreenFocus) return;
    this.focusedBranchId = null;
    this.isFullscreenFocus = false;
    this.el.appShell.classList.remove('is-branch-fullscreen');
    this.canvas.setFocusRoot(null);

    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }

    this.renderCanvasControls();
    if (!skipFit && this.viewMode === 'map') {
      this.canvas.render({ fit: false });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => this.canvas.fitToView(true));
      });
    }
    if (!silent) {
      this.showToast('Returned to full mind map', { duration: 1800 });
    }
  }

  async toggleNativeFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      this.showToast('Browser monitor fullscreen is unavailable here — viewport full-screen is already active.', { type: 'warn' });
    }
  }

  openInspector(nodeId = null) {
    if (nodeId) this.store.selectNode(nodeId);
    this.inspector.lastRenderedNodeId = null;
    this.store.updateSettings({ inspectorOpen: true });
    const targetId = nodeId || this.store.getActiveMap()?.selectedNodeId;
    if (targetId && this.viewMode === 'map') {
      setTimeout(() => this.canvas.ensureNodeVisible(targetId, 80), 230);
    }
  }

  handleDeleteNode(nodeId) {
    const map = this.store.getActiveMap();
    if (!map || !map.nodes[nodeId]) return;
    if (nodeId === map.rootId) {
      this.showToast('Rename the central topic or delete/retire the map from the sidebar.', { type: 'warn' });
      return;
    }
    const title = map.nodes[nodeId].title;
    if (this.store.deleteNode(nodeId)) {
      this.showToast(`Deleted "${title}"`, { undo: true });
    }
  }

  // ---------- Rendering ----------
  renderSaveStatus(status) {
    this.el.saveStatus.classList.toggle('is-saving', status === 'saving');
    this.el.saveStatusText.textContent = status === 'saving' ? 'Saving…' : 'Saved';
  }

  renderAll(reason) {
    this.applyTheme(this.store.state.settings.theme || 'cream-orange');
    const collapsed = Boolean(this.store.state.settings.sidebarCollapsed);
    this.el.appShell.classList.toggle('is-sidebar-collapsed', collapsed);
    this.el.expandSidebarBtn.classList.toggle('hidden', !collapsed);

    this.renderSidebar();
    this.renderAccountFooter();
    this.renderHeader();
    this.renderRemindersBell();
    this.renderCanvasControls();

    const shouldFit = reason === 'map-select' || reason === 'map-create' || reason === 'layout-reset';
    if (this.viewMode === 'map') {
      this.canvas.render({ fit: shouldFit });
      this.inspector.render();
    } else if (this.viewMode === 'flashcards') {
      this.ankiPage.render();
    } else if (this.viewMode === 'quiz') {
      this.quizPage.render();
    } else if (this.viewMode === 'settings') {
      this.settingsPage.render();
    }
  }

  renderAccountFooter() {
    const cfg = this.syncManager.config;
    const user = cfg.googleUser;
    const googleSignedIn = this.syncManager.isGoogleSignedIn();

    let title = 'Sign in with Google';
    let sub = this.syncManager.diskAvailable ? 'Local disk auto-saved' : 'Configure cloud sync';
    let avatarHtml = `<span class="sb-avatar">G</span>`;

    if (googleSignedIn && user) {
      title = user.name || user.email;
      sub = 'Google Drive synced';
      avatarHtml = user.picture
        ? `<img src="${escHtml(user.picture)}" alt="" class="sb-avatar" />`
        : `<span class="sb-avatar">${escHtml((user.name || 'G')[0])}</span>`;
    } else if (user && this.syncManager.hasGoogleClientId()) {
      title = user.name || user.email;
      sub = 'Click to reconnect Google';
      avatarHtml = user.picture
        ? `<img src="${escHtml(user.picture)}" alt="" class="sb-avatar" />`
        : `<span class="sb-avatar">${escHtml((user.name || 'G')[0])}</span>`;
    } else if (this.syncManager.hasGoogleClientId()) {
      title = 'Sign in with Google';
      sub = '1-click Google Drive sync';
    } else if (cfg.provider === 'cloudflare' && cfg.cfWorkerUrl) {
      title = 'Cloudflare Sync';
      sub = 'KV sync configured';
      avatarHtml = `<span class="sb-avatar">☁</span>`;
    }

    this.el.sidebarAccountRow.innerHTML = `
      ${avatarHtml}
      <div class="sb-acc-info">
        <strong>${escHtml(title)}</strong>
        <span>${escHtml(sub)}</span>
      </div>
    `;
  }

  renderHeader() {
    const map = this.store.getActiveMap();
    if (!map) return;
    const folder = this.store.getFolder(map.folderId);
    const stats = this.store.getMapStats(map);

    this.el.crumbFolder.textContent = folder ? folder.name : 'General';
    this.el.crumbMapBtn.textContent = map.title;

    const statusBadge = this.el.mapStatusBadge;
    if (map.status === 'mastered') {
      statusBadge.textContent = '★ Mastered';
      statusBadge.className = 'completed-pill';
    } else if (map.status === 'retired') {
      statusBadge.textContent = '📦 Archived';
      statusBadge.className = 'completed-pill is-retired';
    } else {
      statusBadge.className = 'completed-pill hidden';
    }

    const r = 6.5;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - stats.percent / 100);
    const ringColor = map.status === 'mastered' ? 'var(--emerald)' : 'var(--accent)';
    this.el.headerProgressRing.innerHTML = `
      <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="${r}" fill="none" stroke="var(--border-mid)" stroke-width="2.2"/>
        <circle cx="9" cy="9" r="${r}" fill="none" stroke="${ringColor}" stroke-width="2.2"
          stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
          stroke-linecap="round" transform="rotate(-90 9 9)"/>
      </svg>
    `;
    this.el.headerProgressText.textContent =
      map.status === 'mastered'
        ? 'Mastered'
        : map.status === 'retired'
          ? 'Archived'
          : `${stats.mastered}/${stats.total}`;
    this.el.mapSrsStatusBtn.classList.toggle('is-done', map.status === 'mastered');

    // Status Banner inside canvas
    if (map.status === 'mastered' || map.status === 'retired') {
      const label = map.status === 'mastered' ? '★ Mastered Subject' : '📦 Retired / Archived Mind Map';
      const note = map.reflection ? ` · “${map.reflection}”` : '';
      this.el.mapStatusBannerText.textContent = `${label}${note}`;
      this.el.mapStatusBanner.classList.remove('hidden');
    } else {
      this.el.mapStatusBanner.classList.add('hidden');
    }

    // Per-Map Spaced Retention Floating Chip
    const due = formatDueBadge(map.srs);
    const srsOn = Boolean(map.srs?.enabled);
    this.el.mapSrsChip.className = `map-srs-chip ${due.state === 'due' ? 'is-due' : ''}`;
    this.el.mapSrsChip.innerHTML = `
      <span>🔁 ${escHtml(due.text)}</span>
      <button type="button" class="srs-chip-toggle ${srsOn ? 'is-on' : ''}" data-srs-chip="toggle">${srsOn ? 'ON' : 'OFF'}</button>
      ${srsOn ? `<button type="button" class="srs-chip-study-btn" data-srs-chip="flashcards">Flashcards</button><button type="button" class="srs-chip-study-btn" data-srs-chip="quiz">Quiz</button>` : ''}
    `;

    this.el.sidebarApiDot.classList.toggle('is-online', this.aiClient.isConfigured());
  }

  renderRemindersBell() {
    const enabled = this.store.state.settings.remindersEnabled !== false;
    const dueMaps = enabled ? this.store.getDueReminders() : [];
    const count = dueMaps.length;
    this.el.remindersCountBadge.textContent = String(count);
    this.el.remindersCountBadge.classList.toggle('hidden', count === 0);

    if (!this.remindersOpen) {
      this.el.remindersPopover.classList.add('hidden');
      return;
    }

    this.el.remindersPopover.classList.remove('hidden');
    if (!dueMaps.length) {
      this.el.remindersPopover.innerHTML = `
        <div class="rem-head"><strong>Spaced Review Reminders</strong><span>1h → 2mo</span></div>
        <p style="margin:6px 0;font-size:12.5px;color:var(--text-secondary)">All caught up! No mind maps are due right now.</p>
      `;
      return;
    }

    this.el.remindersPopover.innerHTML = `
      <div class="rem-head">
        <strong>Due for Spaced Review (${count})</strong>
        <span>1h → 3h → 1d → 3d → 7d → 30d → 2mo</span>
      </div>
      ${dueMaps
        .map((m) => {
          const badge = formatDueBadge(m.srs);
          return `
            <div class="rem-item">
              <div class="rem-item-top">
                <strong>${escHtml(m.title)}</strong>
                <span class="rem-due-tag">${escHtml(badge.text)}</span>
              </div>
              <div class="rem-actions">
                <button type="button" class="btn-primary btn-xs" data-rem-anki="${m.id}">🃏 Study Flashcards</button>
                <button type="button" class="btn-soft btn-xs" data-rem-quiz="${m.id}">⚡ Take Quiz</button>
              </div>
            </div>
          `;
        })
        .join('')}
    `;
  }

  renderCanvasControls() {
    const settings = this.store.state.settings;
    this.el.blindRecallBtn.classList.toggle('is-active', Boolean(settings.blindRecall));
    this.el.blindRecallBanner.classList.toggle('hidden', !settings.blindRecall);
    this.el.toggleInspectorBtn.classList.toggle('is-active', Boolean(settings.inspectorOpen));
    this.el.focusBranchBtn?.classList.toggle('is-active', Boolean(this.isFullscreenFocus));
    this.el.undoBtn.disabled = !this.store.canUndo();
    this.renderBranchFocusBar();
    this.renderSelectedNodeDock();
  }

  renderBranchFocusBar() {
    const bar = this.el.branchFocusBar;
    if (!bar) return;
    const map = this.store.getActiveMap();
    if (
      !map ||
      this.viewMode !== 'map' ||
      (!this.focusedBranchId && !this.isFullscreenFocus) ||
      (this.focusedBranchId && !map.nodes[this.focusedBranchId])
    ) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }

    const focusId = this.focusedBranchId || map.rootId;
    const trail = this.store.getNodePath(map, focusId);
    const subtreeIds = getSubtreeNodeIds(map, focusId);
    const isNativeFs = Boolean(document.fullscreenElement);

    const crumbsHtml = trail
      .map((n, idx) => {
        const isLast = idx === trail.length - 1;
        if (isLast) {
          return `<span class="focus-crumb-current">${escHtml(n.title)}</span>`;
        }
        return `<button type="button" class="focus-crumb-btn" data-focus-jump="${n.id}" title="Jump up to ${escHtml(n.title)}">${escHtml(n.title)}</button><span class="focus-crumb-sep">›</span>`;
      })
      .join('');

    bar.classList.remove('hidden');
    bar.innerHTML = `
      <button type="button" class="focus-bar-btn is-back" data-focus-act="exit" title="Return to full mind map (Esc)">
        ← Full Map
      </button>
      <div class="focus-crumbs" aria-label="Branch path">${crumbsHtml}</div>
      <span class="focus-count-pill">${subtreeIds.length} concept${subtreeIds.length === 1 ? '' : 's'}</span>
      <div class="focus-bar-actions">
        <button type="button" class="focus-bar-btn" data-focus-act="quiz-branch" title="Quiz only this focused branch">⚡ Quiz Branch</button>
        <button type="button" class="focus-bar-btn ${isNativeFs ? 'is-active' : ''}" data-focus-act="native-fs" title="${isNativeFs ? 'Exit monitor fullscreen' : 'Expand to monitor fullscreen'}">
          ${isNativeFs ? '↙ Windowed' : '⛶ Monitor FS'}
        </button>
      </div>
    `;
  }

  renderSelectedNodeDock() {
    const dock = this.el.selectedNodeDock;
    if (!dock) return;
    const map = this.store.getActiveMap();
    const node = map?.nodes?.[map.selectedNodeId];
    if (!map || !node || this.viewMode !== 'map') {
      dock.classList.add('hidden');
      return;
    }

    const isRoot = node.id === map.rootId;
    const masteredActive = node.mastery === 'mastered';
    const isCurrentlyFocused = this.isFullscreenFocus && this.focusedBranchId === node.id;
    const focusLabel = isCurrentlyFocused
      ? 'Exit Focus'
      : this.isFullscreenFocus
        ? 'Focus Sub'
        : 'Full Screen';

    dock.classList.remove('hidden');
    dock.innerHTML = `
      <span class="dock-node-name" title="${escHtml(node.title)}">${escHtml(node.title)}</span>
      <span class="ct-divider"></span>
      <button type="button" class="nq-btn" data-dock="zoom-branch" title="Zoom camera to this branch & sub-branches (Z)">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><circle cx="7.2" cy="7.2" r="4.4" stroke="currentColor" stroke-width="1.55"/><path d="M10.7 10.7L13.7 13.7" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/><path d="M7.2 5.3V9.1M5.3 7.2H9.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        <span class="dock-btn-label">Zoom</span>
      </button>
      <button type="button" class="nq-btn ${isCurrentlyFocused ? 'is-focus-active' : 'is-focus'}" data-dock="focus-branch" title="${isCurrentlyFocused ? 'Exit full-screen branch focus (Esc)' : 'Isolate & full-screen this branch or sub-branch (F)'}">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2.5 6V2.5H6M10 2.5H13.5V6M13.5 10V13.5H10M6 13.5H2.5V10" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span class="dock-btn-label">${focusLabel}</span>
      </button>
      <span class="ct-divider"></span>
      <button type="button" class="nq-btn" data-dock="details" title="Definition & Notes (Space)">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3 3.5h10M3 8h10M3 12.5h6.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        <span class="dock-btn-label">Details</span>
      </button>
      <button type="button" class="nq-btn ${masteredActive ? 'is-done' : ''}" data-dock="mastery" title="Toggle Mastered (C)">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span class="dock-btn-label">${masteredActive ? 'Mastered' : 'Got it'}</span>
      </button>
      <button type="button" class="nq-btn is-ai" data-dock="ai-expand" title="Expand sub-branches with AI">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M8 2l1.4 3.6L13 7l-3.6 1.4L8 12l-1.4-3.6L3 7l3.6-1.4L8 2z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
        <span class="dock-btn-label">AI Expand</span>
      </button>
      <button type="button" class="nq-btn" data-dock="rename" title="Rename concept (F2)" aria-label="Rename concept">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3 11.2V13H4.8L11.8 6L10 4.2L3 11.2Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
      </button>
      ${
        !isRoot
          ? `<button type="button" class="nq-btn is-danger" data-dock="delete" title="Delete branch (Del)" aria-label="Delete branch">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.5 4.5h9M6 4.5V3.2h4v1.3M5 4.5l.6 8.3h4.8l.6-8.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
             </button>`
          : ''
      }
    `;
  }

  renderSidebar() {
    const filter = this.store.state.settings.folderFilter || 'active';
    document.querySelectorAll('[data-sb-filter]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.sbFilter === filter);
    });

    const activeMapId = this.store.state.activeMapId;
    const htmlParts = [];

    for (const folder of this.store.state.folders) {
      let maps = this.store.getMapsInFolder(folder.id);
      if (filter === 'active') maps = maps.filter((m) => m.status === 'active');
      else if (filter === 'mastered') maps = maps.filter((m) => m.status === 'mastered');
      else if (filter === 'archive') maps = maps.filter((m) => m.status === 'retired' || m.status === 'mastered');

      const mapsMarkup = maps.length
        ? maps
            .map((m) => {
              const st = this.store.getMapStats(m);
              const due = formatDueBadge(m.srs);
              const isActive = m.id === activeMapId;
              const isMastered = m.status === 'mastered';
              const isRetired = m.status === 'retired';
              const docIcon = isMastered
                ? `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" fill="var(--emerald-soft)" stroke="var(--emerald)" stroke-width="1.4"/><path d="M5.2 8.2L7.1 10.1L10.8 6.1" stroke="var(--emerald)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
                : isRetired
                  ? `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="2.5" y="3" width="11" height="3" rx="1" stroke="currentColor" stroke-width="1.3"/><path d="M3.5 6V12.5C3.5 13 3.9 13.3 4.3 13.3H11.7C12.1 13.3 12.5 13 12.5 12.5V6" stroke="currentColor" stroke-width="1.3"/></svg>`
                  : `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4.2 2.2H9.6L12.5 5.1V13.2C12.5 13.6 12.2 13.9 11.8 13.9H4.2C3.8 13.9 3.5 13.6 3.5 13.2V2.9C3.5 2.5 3.8 2.2 4.2 2.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M9.4 2.3V5.2H12.4" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>`;

              const badgeText = isMastered
                ? '★'
                : isRetired
                  ? 'Arch'
                  : due.state === 'due'
                    ? 'Due'
                    : `${st.percent}%`;

              return `
                <div class="map-row ${isActive ? 'is-active' : ''} ${isMastered ? 'is-mastered' : ''}" data-map-id="${m.id}">
                  <span class="map-row-icon">${docIcon}</span>
                  <span class="map-row-title" title="${escHtml(m.title)}">${escHtml(m.title)}</span>
                  <span class="map-row-pct ${due.state === 'due' && m.status === 'active' ? 'is-due' : ''}">${badgeText}</span>
                  <div class="map-row-actions">
                    <button type="button" class="tree-act-btn is-complete" data-map-act="status" data-map-id="${m.id}" title="Mastery, Spaced Retention & Archive">
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                    <button type="button" class="tree-act-btn" data-map-act="move" data-map-id="${m.id}" title="Move to folder">
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2.5 4.5H6.4L7.7 6H13.5V12.5H2.5V4.5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>
                    </button>
                    <button type="button" class="tree-act-btn is-danger" data-map-act="delete" data-map-id="${m.id}" title="Delete map">
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.5 4.5h9M6 4.5V3.2h4v1.3M5 4.5l.6 8.3h4.8l.6-8.3" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                  </div>
                </div>
              `;
            })
            .join('')
        : `<div class="folder-empty-hint">${filter === 'active' ? 'No active maps' : 'Empty in this view'}</div>`;

      htmlParts.push(`
        <div class="folder-group ${folder.expanded ? '' : 'is-collapsed'}" data-folder-id="${folder.id}">
          <div class="folder-row" data-folder-toggle="${folder.id}">
            <span class="folder-chevron">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </span>
            <span class="folder-icon-wrap" style="color:${escHtml(folder.color || 'var(--text-primary)')}">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M2.2 4.2C2.2 3.6 2.6 3.2 3.2 3.2H6.3L7.7 4.7H12.8C13.4 4.7 13.8 5.1 13.8 5.7V11.8C13.8 12.4 13.4 12.8 12.8 12.8H3.2C2.6 12.8 2.2 12.4 2.2 11.8V4.2Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/></svg>
            </span>
            <span class="folder-name" title="${escHtml(folder.name)}">${escHtml(folder.name)}</span>
            <span class="folder-count">${maps.length}</span>
            <div class="folder-actions">
              <button type="button" class="tree-act-btn" data-folder-act="add-map" data-folder-id="${folder.id}" title="New map in ${escHtml(folder.name)}">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M8 3.2V12.8M3.2 8H12.8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
              </button>
              <button type="button" class="tree-act-btn" data-folder-act="rename" data-folder-id="${folder.id}" title="Rename folder">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 11.2V13H4.8L11.8 6L10 4.2L3 11.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>
              </button>
              <button type="button" class="tree-act-btn is-danger" data-folder-act="delete" data-folder-id="${folder.id}" title="Delete folder">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3.5 4.5h9M6 4.5V3.2h4v1.3M5 4.5l.6 8.3h4.8l.6-8.3" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
            </div>
          </div>
          <div class="folder-maps">${mapsMarkup}</div>
        </div>
      `);
    }

    this.el.folderTree.innerHTML = htmlParts.join('');

    const ws = this.store.getWorkspaceStats();
    this.el.sidebarStats.innerHTML = `
      <span><strong>${ws.dueMaps}</strong> due · <strong>${ws.masteredNodes}</strong>/${ws.totalNodes} cards</span>
      <span><strong>${ws.masteredMaps}</strong> ★</span>
    `;
  }

  // ---------- Static UI Events ----------
  bindStaticEvents() {
    this.el.collapseSidebarBtn.addEventListener('click', () =>
      this.store.updateSettings({ sidebarCollapsed: true }),
    );
    this.el.expandSidebarBtn.addEventListener('click', () =>
      this.store.updateSettings({ sidebarCollapsed: false }),
    );

    this.el.newMapBtn.addEventListener('click', () => this.openNewMapModal());
    this.el.importPdfQuickBtn.addEventListener('click', () =>
      this.setViewMode('flashcards', { openImport: true }),
    );
    this.el.newFolderBtn.addEventListener('click', () => this.openFolderModal());

    this.el.sidebarAccountRow.addEventListener('click', async () => {
      if (!this.syncManager.isGoogleSignedIn() && this.syncManager.hasGoogleClientId()) {
        try {
          const user = await this.syncManager.signInWithGoogle();
          this.showToast(`Signed in as ${user.email}!`);
        } catch (err) {
          this.setViewMode('settings', { settingsSection: 'sync' });
          this.showToast(err.message || 'Google Sign-In failed', { type: 'error' });
        }
        return;
      }
      this.setViewMode('settings', { settingsSection: 'sync' });
    });
    this.el.sidebarSettingsBtn.addEventListener('click', () => this.setViewMode('settings'));
    this.el.sidebarExportBtn.addEventListener('click', () => this.openExportModal());

    document.querySelectorAll('[data-sb-filter]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.store.updateSettings({ folderFilter: btn.dataset.sbFilter }),
      );
    });

    // Delegated sidebar folder & map clicks
    this.el.folderTree.addEventListener('click', (e) => {
      const folderAct = e.target.closest('[data-folder-act]');
      if (folderAct) {
        e.stopPropagation();
        const fid = folderAct.dataset.folderId;
        const act = folderAct.dataset.folderAct;
        if (act === 'add-map') this.openNewMapModal(fid);
        else if (act === 'rename') this.openFolderModal(fid);
        else if (act === 'delete') this.openDeleteFolderModal(fid);
        return;
      }

      const mapAct = e.target.closest('[data-map-act]');
      if (mapAct) {
        e.stopPropagation();
        const mid = mapAct.dataset.mapId;
        const act = mapAct.dataset.mapAct;
        if (act === 'status') this.openMapLifecycleModal(mid);
        else if (act === 'move') this.openMoveMapModal(mid);
        else if (act === 'delete') this.openDeleteMapModal(mid);
        return;
      }

      const mapRow = e.target.closest('.map-row[data-map-id]');
      if (mapRow) {
        this.store.selectMap(mapRow.dataset.mapId);
        if (window.innerWidth <= 900) {
          this.store.updateSettings({ sidebarCollapsed: true });
        }
        if (this.viewMode === 'settings') this.setViewMode('map');
        return;
      }

      const folderToggle = e.target.closest('[data-folder-toggle]');
      if (folderToggle) this.store.toggleFolder(folderToggle.dataset.folderToggle);
    });

    // Search
    this.el.globalSearchInput.addEventListener('input', () => {
      const q = this.el.globalSearchInput.value.trim();
      if (!q) {
        this.el.searchResultsPopover.classList.add('hidden');
        return;
      }
      const hits = this.store.search(q);
      this.el.searchResultsPopover.innerHTML = hits.length
        ? hits
            .map(
              (h) => `
              <button type="button" class="search-hit" data-hit-map="${h.mapId}" data-hit-node="${h.nodeId}">
                <span class="search-hit-title">${h.type === 'map' ? '📄' : '🔹'} ${escHtml(h.title)}</span>
                <span class="search-hit-sub">${escHtml(h.subtitle)}${h.snippet ? ` — ${escHtml(h.snippet)}` : ''}</span>
              </button>
            `,
            )
            .join('')
        : `<div class="search-empty">No matching maps or concepts</div>`;
      this.el.searchResultsPopover.classList.remove('hidden');
    });

    this.el.searchResultsPopover.addEventListener('click', (e) => {
      const hit = e.target.closest('.search-hit');
      if (!hit) return;
      this.store.selectMap(hit.dataset.hitMap, hit.dataset.hitNode);
      this.setViewMode('map');
      this.openInspector(hit.dataset.hitNode);
      this.el.globalSearchInput.value = '';
      this.el.searchResultsPopover.classList.add('hidden');
      requestAnimationFrame(() => this.canvas.focusNode(hit.dataset.hitNode));
    });

    // Reminders bell popover
    this.el.remindersBellBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.remindersOpen = !this.remindersOpen;
      this.renderRemindersBell();
    });

    this.el.remindersPopover.addEventListener('click', (e) => {
      const ankiBtn = e.target.closest('[data-rem-anki]');
      if (ankiBtn) {
        this.remindersOpen = false;
        this.renderRemindersBell();
        this.setViewMode('flashcards', { mapId: ankiBtn.dataset.remAnki });
        return;
      }
      const quizBtn = e.target.closest('[data-rem-quiz]');
      if (quizBtn) {
        this.remindersOpen = false;
        this.renderRemindersBell();
        this.setViewMode('quiz', { mapId: quizBtn.dataset.remQuiz });
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.sidebar-search-wrap')) {
        this.el.searchResultsPopover.classList.add('hidden');
      }
      if (!e.target.closest('.reminder-wrap') && this.remindersOpen) {
        this.remindersOpen = false;
        this.renderRemindersBell();
      }
    });

    // Header inline rename
    this.el.crumbMapBtn.addEventListener('click', () => {
      const map = this.store.getActiveMap();
      if (!map) return;
      this.el.crumbMapBtn.classList.add('hidden');
      this.el.crumbMapInput.value = map.title;
      this.el.crumbMapInput.classList.remove('hidden');
      this.el.crumbMapInput.focus();
      this.el.crumbMapInput.select();
    });

    const commitHeaderRename = () => {
      if (this.el.crumbMapInput.classList.contains('hidden')) return;
      const val = this.el.crumbMapInput.value.trim();
      this.el.crumbMapInput.classList.add('hidden');
      this.el.crumbMapBtn.classList.remove('hidden');
      if (val && this.store.state.activeMapId) {
        this.store.renameMap(this.store.state.activeMapId, val);
      }
    };
    this.el.crumbMapInput.addEventListener('blur', commitHeaderRename);
    this.el.crumbMapInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commitHeaderRename();
      if (e.key === 'Escape') {
        this.el.crumbMapInput.classList.add('hidden');
        this.el.crumbMapBtn.classList.remove('hidden');
      }
    });

    // Dedicated Page Tabs
    document.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.setViewMode(btn.dataset.viewMode));
    });

    // Map SRS & Lifecycle modal button + banner restore + canvas SRS chip
    this.el.mapSrsStatusBtn.addEventListener('click', () => this.openMapLifecycleModal());
    this.el.restoreMapBannerBtn.addEventListener('click', () => {
      const map = this.store.getActiveMap();
      if (!map) return;
      this.store.setMapStatus(map.id, 'active');
      this.showToast(`Restored "${map.title}" to Active`, { undo: true });
    });

    this.el.mapSrsChip.addEventListener('click', (e) => {
      const map = this.store.getActiveMap();
      if (!map) return;
      const btn = e.target.closest('[data-srs-chip]');
      if (!btn) {
        this.openMapLifecycleModal(map.id);
        return;
      }
      const act = btn.dataset.srsChip;
      if (act === 'toggle') {
        const next = !map.srs?.enabled;
        this.store.setMapSrsEnabled(map.id, next);
        this.showToast(`Spaced Retention turned ${next ? 'ON' : 'OFF'} for "${map.title}"`);
      } else if (act === 'flashcards') {
        this.setViewMode('flashcards', { mapId: map.id });
      } else if (act === 'quiz') {
        this.setViewMode('quiz', { mapId: map.id });
      }
    });

    // Pomodoro timer
    this.el.pomodoroBtn.addEventListener('click', (e) => {
      if (e.shiftKey) {
        this.pomodoro.cycleMode();
        this.showToast(`Timer: ${this.pomodoro.modes[this.pomodoro.modeIdx].label} (${this.pomodoro.modes[this.pomodoro.modeIdx].minutes}m)`);
      } else {
        this.pomodoro.toggle();
      }
    });
    this.el.pomodoroBtn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.pomodoro.cycleMode();
      this.showToast(`Timer: ${this.pomodoro.modes[this.pomodoro.modeIdx].label} (${this.pomodoro.modes[this.pomodoro.modeIdx].minutes}m)`);
    });

    // AI Studio Quick Modal
    this.el.aiStudioBtn.addEventListener('click', () => this.openAiStudioModal('generate'));

    // Bottom Canvas Toolbar
    this.el.toolSelectBtn.addEventListener('click', () => {
      this.canvas.setTool('select');
      this.el.toolSelectBtn.classList.add('is-active');
      this.el.toolPanBtn.classList.remove('is-active');
    });
    this.el.toolPanBtn.addEventListener('click', () => {
      this.canvas.setTool('pan');
      this.el.toolPanBtn.classList.add('is-active');
      this.el.toolSelectBtn.classList.remove('is-active');
    });
    this.el.zoomOutBtn.addEventListener('click', () => this.canvas.zoomOut());
    this.el.zoomInBtn.addEventListener('click', () => this.canvas.zoomIn());
    this.el.zoomResetBtn.addEventListener('click', () => this.canvas.fitToView(true));
    this.el.zoomBranchBtn?.addEventListener('click', () => this.zoomToBranch());
    this.el.focusBranchBtn?.addEventListener('click', () => this.toggleBranchFocus());
    this.el.tidyLayoutBtn.addEventListener('click', () => {
      this.store.resetNodeOffsets();
      this.canvas.fitToView(true);
      this.showToast('Tidied mind map layout');
    });
    this.el.blindRecallBtn.addEventListener('click', () => {
      const next = !this.store.state.settings.blindRecall;
      this.canvas.revealedIds.clear();
      this.store.updateSettings({ blindRecall: next });
      if (next) this.showToast('Blind Recall active — click hidden leaves to test yourself!');
    });
    this.el.revealAllBtn.addEventListener('click', () => {
      const map = this.store.getActiveMap();
      if (!map) return;
      for (const id of Object.keys(map.nodes)) this.canvas.revealedIds.add(id);
      this.canvas.render();
    });
    this.el.exitBlindBtn.addEventListener('click', () =>
      this.store.updateSettings({ blindRecall: false }),
    );
    this.el.undoBtn.addEventListener('click', () => {
      if (this.store.undo()) this.showToast('Undid last change');
    });
    this.el.toggleInspectorBtn.addEventListener('click', () => {
      const next = !this.store.state.settings.inspectorOpen;
      this.store.updateSettings({ inspectorOpen: next });
      if (next) {
        const selId = this.store.getActiveMap()?.selectedNodeId;
        if (selId) setTimeout(() => this.canvas.ensureNodeVisible(selId, 80), 230);
      }
    });

    // Branch focus bar actions
    this.el.branchFocusBar?.addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('[data-focus-jump]');
      if (jumpBtn) {
        const map = this.store.getActiveMap();
        const targetId = jumpBtn.dataset.focusJump;
        if (map && targetId === map.rootId) {
          this.exitBranchFocus();
        } else if (targetId) {
          this.enterBranchFocus(targetId, { fullscreen: true });
        }
        return;
      }

      const actBtn = e.target.closest('[data-focus-act]');
      if (!actBtn) return;
      const act = actBtn.dataset.focusAct;
      if (act === 'exit') {
        this.exitBranchFocus();
      } else if (act === 'native-fs') {
        this.toggleNativeFullscreen();
      } else if (act === 'quiz-branch') {
        const map = this.store.getActiveMap();
        const focusId = this.focusedBranchId || map?.rootId;
        if (!map || !focusId) return;
        const subtreeNodeIds = getSubtreeNodeIds(map, focusId);
        const branchTitle = map.nodes[focusId]?.title || '';
        this.setViewMode('quiz', {
          mapId: map.id,
          subtreeNodeIds: focusId === map.rootId ? null : subtreeNodeIds,
          branchTitle: focusId === map.rootId ? '' : branchTitle,
        });
      }
    });

    // Selected-node dock actions
    this.el.selectedNodeDock.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-dock]');
      if (!btn) return;
      const map = this.store.getActiveMap();
      const selId = map?.selectedNodeId;
      if (!selId) return;
      const act = btn.dataset.dock;
      if (act === 'zoom-branch') this.zoomToBranch(selId);
      else if (act === 'focus-branch') this.toggleBranchFocus(selId);
      else if (act === 'details') this.openInspector(selId);
      else if (act === 'mastery') this.store.toggleNodeMastery(selId);
      else if (act === 'ai-expand') {
        this.openInspector(selId);
        this.inspector.runAiExpand(selId);
      } else if (act === 'rename') this.canvas.startInlineEdit(selId);
      else if (act === 'delete') this.handleDeleteNode(selId);
    });

    this.el.modalBackdrop.addEventListener('click', (e) => {
      if (e.target === this.el.modalBackdrop) this.closeModal();
    });

    document.addEventListener('fullscreenchange', () => {
      this.renderBranchFocusBar();
      if (this.viewMode === 'map') {
        requestAnimationFrame(() => this.canvas.fitToView(true));
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth <= 900 && !this.store.state.settings.sidebarCollapsed) {
        this.store.state.settings.sidebarCollapsed = true;
        this.el.appShell.classList.add('is-sidebar-collapsed');
        this.el.expandSidebarBtn.classList.remove('hidden');
      }
      if (this.viewMode === 'map') this.canvas.renderMinimap();
    });
  }

  // ---------- Keyboard Shortcuts ----------
  bindKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (this.modalOpen) { this.closeModal(); return; }
        if (this.remindersOpen) { this.remindersOpen = false; this.renderRemindersBell(); return; }
        if (this.store.state.settings.inspectorOpen && !inInput) {
          this.store.updateSettings({ inspectorOpen: false });
          return;
        }
        if ((this.focusedBranchId || this.isFullscreenFocus) && !inInput) {
          this.exitBranchFocus();
        }
        return;
      }

      if (this.modalOpen || inInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          if (this.store.redo()) this.showToast('Redid change');
        } else if (this.store.undo()) {
          this.showToast('Undid last change');
        }
        return;
      }

      if (this.viewMode === 'flashcards') {
        if (e.code === 'Space') { e.preventDefault(); this.ankiPage.flip(); }
        else if (e.key === '1') this.ankiPage.rateCurrent('again');
        else if (e.key === '2') this.ankiPage.rateCurrent('hard');
        else if (e.key === '3') this.ankiPage.rateCurrent('good');
        else if (e.key === '4') this.ankiPage.rateCurrent('easy');
        return;
      }

      if (this.viewMode !== 'map') return;

      const map = this.store.getActiveMap();
      const selId = map?.selectedNodeId;
      if (e.key === 'Tab' && selId) {
        e.preventDefault();
        const created = this.store.addChildNode(selId, 'New concept');
        if (created) this.canvas.startInlineEdit(created.id);
      } else if (e.key === 'Enter' && selId) {
        e.preventDefault();
        const created = this.store.addSiblingNode(selId, 'New concept');
        if (created) this.canvas.startInlineEdit(created.id);
      } else if (e.key === 'F2' && selId) {
        e.preventDefault();
        this.canvas.startInlineEdit(selId);
      } else if (e.code === 'Space' && selId) {
        e.preventDefault();
        this.store.updateSettings({ inspectorOpen: !this.store.state.settings.inspectorOpen });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selId) {
        e.preventDefault();
        this.handleDeleteNode(selId);
      } else if (e.key.toLowerCase() === 'c' && selId) {
        this.store.toggleNodeMastery(selId);
      } else if (e.key.toLowerCase() === 'z' && !e.metaKey && !e.ctrlKey && selId) {
        e.preventDefault();
        this.zoomToBranch(selId);
      } else if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && selId) {
        e.preventDefault();
        this.toggleBranchFocus(selId);
      } else if (e.key.toLowerCase() === 'v') {
        this.el.toolSelectBtn.click();
      } else if (e.key.toLowerCase() === 'h') {
        this.el.toolPanBtn.click();
      } else if (e.key.toLowerCase() === 'b') {
        this.el.blindRecallBtn.click();
      } else if (e.key === '0') {
        this.canvas.fitToView(true);
      } else if (e.key === '=' || e.key === '+') {
        this.canvas.zoomIn();
      } else if (e.key === '-') {
        this.canvas.zoomOut();
      }
    });
  }

  // ---------- Modal Helpers ----------
  openModal(html, { wide = false } = {}) {
    this.el.modalDialog.className = `modal-dialog ${wide ? 'is-wide' : ''}`;
    this.el.modalDialog.innerHTML = html;
    this.el.modalBackdrop.classList.remove('hidden');
    this.modalOpen = true;
    this.el.modalDialog.querySelectorAll('[data-modal-close]').forEach((b) => {
      b.addEventListener('click', () => this.closeModal());
    });
  }

  closeModal() {
    this.el.modalBackdrop.classList.add('hidden');
    this.el.modalDialog.innerHTML = '';
    this.modalOpen = false;
  }

  // ---------- Map Lifecycle, Spaced Retention & Archive Modal ----------
  openMapLifecycleModal(mapId = null) {
    const map = mapId ? this.store.state.maps[mapId] : this.store.getActiveMap();
    if (!map) return;
    const stats = this.store.getMapStats(map);
    const srs = map.srs || { enabled: true, stageIndex: 0, passedSessions: 0 };
    const eligible = isEligibleForTrueMastery(map);
    let confidence = map.confidence || 4;

    this.openModal(
      `
      <div class="modal-head">
        <h3>Spaced Retention, Mastery &amp; Archive</h3>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <div class="srs-map-row">
          <div>
            <strong>${escHtml(map.title)}</strong>
            <span class="srs-map-meta">${stats.mastered}/${stats.total} concepts mastered · ${srs.passedSessions || 0} passed spaced review${srs.passedSessions === 1 ? '' : 's'}</span>
          </div>
          <label class="switch-pill">
            <input type="checkbox" id="modalMapSrsChk" ${srs.enabled ? 'checked' : ''} />
            <span>Spaced Retention ${srs.enabled ? 'ON' : 'OFF'}</span>
          </label>
        </div>

        <div class="srs-ladder-visual">
          ${SRS_INTERVALS.map((iv, idx) => {
            const cls = idx < (srs.stageIndex || 0) ? 'is-done' : idx === (srs.stageIndex || 0) ? 'is-current' : '';
            return `
              <div class="ladder-step ${cls}">
                <span class="ladder-num">${idx < (srs.stageIndex || 0) ? '✓' : idx + 1}</span>
                <strong>${iv.label}</strong>
                <span>${iv.longLabel}</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="policy-notice">
          <strong>True Mastery Rule:</strong> Doing a quiz once only advances one stage on the retention ladder.
          ${
            eligible
              ? '✅ You have passed multiple spaced reviews and reached Mastery eligibility!'
              : `Recommended before marking Mastered: pass at least <strong>${MASTERY_MIN_REVIEWS} spaced sessions</strong> (or reach Stage ${MASTERY_MIN_STAGE + 1} · 7d). You can still Retire/Archive this map anytime if you don’t need it right now.`
          }
        </div>

        <div class="form-field">
          <label>Confidence Rating</label>
          <div class="star-row" id="lcStars">
            ${[1, 2, 3, 4, 5]
              .map(
                (n) => `<button type="button" class="star-btn ${n <= confidence ? 'is-filled' : ''}" data-star="${n}">★</button>`,
              )
              .join('')}
          </div>
        </div>

        <div class="form-field">
          <label for="lcReflection">Study Reflection / Archive Note</label>
          <textarea id="lcReflection" class="form-control" rows="2" placeholder="Optional note before archiving or mastering...">${escHtml(map.reflection || '')}</textarea>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-soft btn-xs" id="lcLaunchFlashcards">🃏 Study Flashcards Now</button>
          <button type="button" class="btn-soft btn-xs" id="lcLaunchQuiz">⚡ Take Quiz Now</button>
        </div>
      </div>
      <div class="modal-foot">
        ${
          map.status !== 'active'
            ? `<button type="button" class="btn-soft" id="lcRestoreBtn" style="margin-right:auto">Restore to Active</button>`
            : `<button type="button" class="btn-soft" id="lcRetireBtn" style="margin-right:auto">📦 Retire / Archive</button>`
        }
        <button type="button" class="btn-soft" data-modal-close>Close</button>
        <button type="button" class="btn-primary" id="lcMasterBtn">
          ${map.status === 'mastered' ? 'Update Mastered Note' : eligible ? '★ Mark Mastered' : '★ Mark Mastered Anyway'}
        </button>
      </div>
    `,
      { wide: true },
    );

    document.getElementById('modalMapSrsChk').addEventListener('change', (e) => {
      this.store.setMapSrsEnabled(map.id, e.target.checked);
      this.showToast(`Spaced Retention ${e.target.checked ? 'enabled' : 'disabled'} for "${map.title}"`);
    });

    document.getElementById('lcStars').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-star]');
      if (!btn) return;
      confidence = Number(btn.dataset.star);
      document.querySelectorAll('#lcStars .star-btn').forEach((b) => {
        b.classList.toggle('is-filled', Number(b.dataset.star) <= confidence);
      });
    });

    document.getElementById('lcLaunchFlashcards').addEventListener('click', () => {
      this.closeModal();
      this.setViewMode('flashcards', { mapId: map.id });
    });

    document.getElementById('lcLaunchQuiz').addEventListener('click', () => {
      this.closeModal();
      this.setViewMode('quiz', { mapId: map.id });
    });

    document.getElementById('lcRetireBtn')?.addEventListener('click', () => {
      const reflection = document.getElementById('lcReflection').value;
      this.store.setMapStatus(map.id, 'retired', { confidence, reflection });
      this.closeModal();
      this.showToast(`Archived "${map.title}" (find it anytime under Archive or Settings)`, { undo: true });
    });

    document.getElementById('lcRestoreBtn')?.addEventListener('click', () => {
      this.store.setMapStatus(map.id, 'active');
      this.closeModal();
      this.showToast(`Restored "${map.title}" to Active folders`, { undo: true });
    });

    document.getElementById('lcMasterBtn').addEventListener('click', () => {
      const reflection = document.getElementById('lcReflection').value;
      const wasMastered = map.status === 'mastered';
      this.store.setMapStatus(map.id, 'mastered', { confidence, reflection, markAllMastered: true });
      this.closeModal();
      if (!wasMastered) {
        launchConfetti();
        playSoftChime();
        this.showToast(`★ "${map.title}" archived as Mastered!`);
      } else {
        this.showToast('Updated mastered reflection');
      }
    });
  }

  // ---------- Folder & Map CRUD Modals ----------
  openFolderModal(editFolderId = null) {
    const existing = editFolderId ? this.store.getFolder(editFolderId) : null;
    let selectedColor = existing?.color || FOLDER_COLORS[0].hex;

    this.openModal(`
      <div class="modal-head">
        <h3>${existing ? 'Rename Folder' : 'New Subject Folder'}</h3>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Close">✕</button>
      </div>
      <form id="folderForm" class="modal-body">
        <div class="form-field">
          <label for="folderNameInput">Folder Name</label>
          <input id="folderNameInput" type="text" class="form-control" value="${escHtml(existing?.name || '')}" placeholder="e.g. Organic Chemistry, Spanish, Economics" required />
        </div>
        <div class="form-field">
          <label>Folder Accent Color</label>
          <div class="swatch-group" id="folderColorGroup">
            ${FOLDER_COLORS.map(
              (c) => `<button type="button" class="color-swatch ${c.hex === selectedColor ? 'is-active' : ''}" data-fcolor="${c.hex}" style="background:${c.hex};border-color:${c.hex}" title="${c.label}"></button>`,
            ).join('')}
          </div>
        </div>
      </form>
      <div class="modal-foot">
        <button type="button" class="btn-soft" data-modal-close>Cancel</button>
        <button type="submit" form="folderForm" class="btn-primary">${existing ? 'Save Folder' : 'Create Folder'}</button>
      </div>
    `);

    const input = document.getElementById('folderNameInput');
    input.focus();
    input.select();

    document.getElementById('folderColorGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-fcolor]');
      if (!btn) return;
      selectedColor = btn.dataset.fcolor;
      document.querySelectorAll('#folderColorGroup .color-swatch').forEach((b) => {
        b.classList.toggle('is-active', b === btn);
      });
    });

    document.getElementById('folderForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      if (existing) {
        this.store.renameFolder(existing.id, name, selectedColor);
        this.showToast(`Renamed folder to "${name}"`);
      } else {
        this.store.addFolder(name, selectedColor);
        this.showToast(`Created folder "${name}"`);
      }
      this.closeModal();
    });
  }

  openDeleteFolderModal(folderId) {
    const folder = this.store.getFolder(folderId);
    if (!folder) return;
    const maps = this.store.getMapsInFolder(folderId);

    this.openModal(`
      <div class="modal-head">
        <h3>Delete Folder “${escHtml(folder.name)}”</h3>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <p style="margin:0;line-height:1.5;color:var(--text-secondary)">
          ${maps.length ? `This folder holds <strong>${maps.length} map${maps.length > 1 ? 's' : ''}</strong>. Keep maps by moving them, or delete everything inside.` : 'Delete this empty folder?'}
        </p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn-soft" data-modal-close>Cancel</button>
        ${maps.length ? `<button type="button" class="btn-soft" id="delFolderMoveBtn">Keep maps &amp; delete folder</button>` : ''}
        <button type="button" class="btn-danger" id="delFolderAllBtn">${maps.length ? 'Delete folder & maps' : 'Delete folder'}</button>
      </div>
    `);

    document.getElementById('delFolderMoveBtn')?.addEventListener('click', () => {
      this.store.deleteFolder(folderId, 'move');
      this.closeModal();
      this.showToast(`Deleted folder "${folder.name}" and kept maps`, { undo: true });
    });
    document.getElementById('delFolderAllBtn').addEventListener('click', () => {
      this.store.deleteFolder(folderId, 'delete-all');
      this.closeModal();
      this.showToast(`Deleted folder "${folder.name}"`, { undo: true });
    });
  }

  openNewMapModal(preselectedFolderId = null) {
    const activeMap = this.store.getActiveMap();
    const defaultFolderId = preselectedFolderId || activeMap?.folderId || this.store.state.folders[0]?.id;
    let selectedTemplate = 'blank';

    this.openModal(`
      <div class="modal-head">
        <h3>Create New Study Map</h3>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Close">✕</button>
      </div>
      <form id="newMapForm" class="modal-body">
        <div class="form-field">
          <label for="newMapTitle">Subject / Topic Title</label>
          <input id="newMapTitle" type="text" class="form-control" placeholder="e.g. Photosynthesis, French Revolution, Derivatives" required />
        </div>
        <div class="form-row-2">
          <div class="form-field">
            <label for="newMapFolder">Folder</label>
            <select id="newMapFolder" class="form-control">
              ${this.store.state.folders.map((f) => `<option value="${f.id}" ${f.id === defaultFolderId ? 'selected' : ''}>${escHtml(f.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label>Spaced Retention Reminders</label>
            <label class="checkbox-row" style="padding-top:8px">
              <input id="newMapSrsChk" type="checkbox" checked />
              <span>Enable 1h → 2mo schedule</span>
            </label>
          </div>
        </div>
        <div class="form-field">
          <label>Starting Structure</label>
          <div class="template-grid" id="templateGrid">
            ${MAP_TEMPLATES.map(
              (t) => `
              <button type="button" class="template-card ${t.id === selectedTemplate ? 'is-selected' : ''}" data-tmpl="${t.id}">
                <strong>${escHtml(t.name)}</strong>
                <span>${escHtml(t.desc)}</span>
              </button>
            `,
            ).join('')}
          </div>
        </div>
      </form>
      <div class="modal-foot">
        <button type="button" class="btn-soft" id="jumpPdfImportBtn" style="margin-right:auto">📄 Import PDF / TXT</button>
        <button type="button" class="btn-soft is-ai" id="jumpAiGenBtn">✨ AI Generate</button>
        <button type="submit" form="newMapForm" class="btn-primary">Create Map</button>
      </div>
    `);

    const titleInput = document.getElementById('newMapTitle');
    titleInput.focus();

    document.getElementById('templateGrid').addEventListener('click', (e) => {
      const card = e.target.closest('[data-tmpl]');
      if (!card) return;
      selectedTemplate = card.dataset.tmpl;
      document.querySelectorAll('#templateGrid .template-card').forEach((c) => {
        c.classList.toggle('is-selected', c === card);
      });
    });

    document.getElementById('jumpPdfImportBtn').addEventListener('click', () => {
      this.closeModal();
      this.setViewMode('flashcards', { openImport: true });
    });

    document.getElementById('jumpAiGenBtn').addEventListener('click', () => {
      const typedTopic = titleInput.value.trim();
      const folderId = document.getElementById('newMapFolder').value;
      this.openAiStudioModal('generate', { prefillTopic: typedTopic, prefillFolderId: folderId });
    });

    document.getElementById('newMapForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const title = titleInput.value.trim();
      const folderId = document.getElementById('newMapFolder').value;
      const srsEnabled = Boolean(document.getElementById('newMapSrsChk').checked);
      if (!title) return;
      this.store.createMap({ folderId, title, templateId: selectedTemplate, srsEnabled });
      this.setViewMode('map');
      this.closeModal();
      this.showToast(`Created study map "${title}"`);
    });
  }

  openMoveMapModal(mapId) {
    const map = this.store.state.maps[mapId];
    if (!map) return;

    this.openModal(`
      <div class="modal-head">
        <h3>Move “${escHtml(map.title)}”</h3>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Close">✕</button>
      </div>
      <form id="moveMapForm" class="modal-body">
        <div class="form-field">
          <label for="moveFolderSelect">Destination Folder</label>
          <select id="moveFolderSelect" class="form-control">
            ${this.store.state.folders.map((f) => `<option value="${f.id}" ${f.id === map.folderId ? 'selected' : ''}>${escHtml(f.name)}</option>`).join('')}
          </select>
        </div>
      </form>
      <div class="modal-foot">
        <button type="button" class="btn-soft" id="dupMapBtn" style="margin-right:auto">Duplicate copy</button>
        <button type="button" class="btn-soft" data-modal-close>Cancel</button>
        <button type="submit" form="moveMapForm" class="btn-primary">Move Map</button>
      </div>
    `);

    document.getElementById('dupMapBtn').addEventListener('click', () => {
      const copy = this.store.duplicateMap(mapId);
      this.closeModal();
      if (copy) this.showToast(`Duplicated as "${copy.title}"`);
    });

    document.getElementById('moveMapForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const targetId = document.getElementById('moveFolderSelect').value;
      this.store.moveMapToFolder(mapId, targetId);
      this.closeModal();
      this.showToast(`Moved "${map.title}"`);
    });
  }

  openDeleteMapModal(mapId) {
    const map = this.store.state.maps[mapId];
    if (!map) return;
    const count = Object.keys(map.nodes || {}).length;

    this.openModal(`
      <div class="modal-head">
        <h3>Delete or Retire “${escHtml(map.title)}”</h3>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <p style="margin:0;line-height:1.5;color:var(--text-secondary)">
          Want to save your ${count} concepts for later? You can <strong>Retire / Archive</strong> this map instead of deleting it permanently.
        </p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn-soft" id="retireInsteadBtn" style="margin-right:auto">📦 Retire / Archive Instead</button>
        <button type="button" class="btn-soft" data-modal-close>Cancel</button>
        <button type="button" class="btn-danger" id="confirmDelMapBtn">Delete Map</button>
      </div>
    `);

    document.getElementById('retireInsteadBtn').addEventListener('click', () => {
      this.store.setMapStatus(mapId, 'retired');
      this.closeModal();
      this.showToast(`Retired "${map.title}" to Archive`, { undo: true });
    });
    document.getElementById('confirmDelMapBtn').addEventListener('click', () => {
      this.store.deleteMap(mapId);
      this.closeModal();
      this.showToast(`Deleted "${map.title}"`, { undo: true });
    });
  }

  // ---------- AI Studio Quick Modal (Generate Map + Tutor Chat + Link to Settings) ----------
  openAiStudioModal(tab = 'generate', extra = {}) {
    this.aiModalTab = tab;
    const renderBody = () => {
      if (this.aiModalTab === 'tutor') return this.renderAiTutorTab();
      return this.renderAiGenerateTab(extra);
    };

    this.openModal(
      `
      <div class="modal-head">
        <h3>✨ AI Study Studio (${escHtml(this.aiClient.getActiveProviderName())})</h3>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Close">✕</button>
      </div>
      <div class="modal-tabs">
        <button type="button" class="modal-tab ${this.aiModalTab === 'generate' ? 'is-active' : ''}" data-ai-tab="generate">Generate Mind Map</button>
        <button type="button" class="modal-tab ${this.aiModalTab === 'tutor' ? 'is-active' : ''}" data-ai-tab="tutor">Study Tutor Chat</button>
        <button type="button" class="modal-tab" id="openAiSettingsPageBtn">⚙ Connect Claude / OpenAI ↗</button>
      </div>
      <div id="aiModalContent" class="modal-body">${renderBody()}</div>
    `,
      { wide: true },
    );

    document.getElementById('openAiSettingsPageBtn').addEventListener('click', () => {
      this.closeModal();
      this.setViewMode('settings', { settingsSection: 'ai' });
    });

    this.bindAiModalTabEvents(extra);
    this.el.modalDialog.querySelectorAll('[data-ai-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.aiModalTab = btn.dataset.aiTab;
        this.el.modalDialog.querySelectorAll('[data-ai-tab]').forEach((b) => {
          b.classList.toggle('is-active', b === btn);
        });
        document.getElementById('aiModalContent').innerHTML = renderBody();
        this.bindAiModalTabEvents(extra);
      });
    });
  }

  renderAiGenerateTab(extra = {}) {
    const activeMap = this.store.getActiveMap();
    const defaultFolder = extra.prefillFolderId || activeMap?.folderId || this.store.state.folders[0]?.id;
    const ready = this.aiClient.isConfigured();

    return `
      ${!ready ? `<div class="policy-notice">Connect <strong>Claude</strong>, <strong>OpenAI</strong>, or <strong>Gemini</strong> in Settings → AI API to generate study maps automatically (or use our free local PDF/TXT importer with zero API key!).</div>` : ''}
      <form id="aiGenMapForm" style="display:flex;flex-direction:column;gap:12px">
        <div class="form-field">
          <label for="aiTopicInput">Topic or Chapter</label>
          <input id="aiTopicInput" type="text" class="form-control" value="${escHtml(extra.prefillTopic || '')}" placeholder="e.g. Organic Chemistry Functional Groups, WWII Pacific Theater" required />
        </div>
        <div class="form-field">
          <label for="aiFolderSelect">Folder</label>
          <select id="aiFolderSelect" class="form-control">
            ${this.store.state.folders.map((f) => `<option value="${f.id}" ${f.id === defaultFolder ? 'selected' : ''}>${escHtml(f.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label for="aiNotesInput">Optional Notes / Vocab List</label>
          <textarea id="aiNotesInput" class="form-control" rows="4" placeholder="Paste lecture notes or terms to organize into a mind map..."></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn-soft" data-modal-close>Cancel</button>
          <button type="submit" id="aiGenSubmitBtn" class="btn-primary">✨ Generate Mind Map</button>
        </div>
      </form>
    `;
  }

  renderAiTutorTab() {
    const map = this.store.getActiveMap();
    const sel = map?.nodes?.[map.selectedNodeId];
    const bubbles = this.tutorHistory.length
      ? this.tutorHistory
          .map((m) => `<div class="chat-bubble ${m.role === 'user' ? 'is-user' : 'is-ai'}">${escHtml(m.text)}</div>`)
          .join('')
      : `<div class="chat-bubble is-ai">Hi! Looking at <strong>${escHtml(map?.title || 'your map')}</strong>${sel ? ` (${escHtml(sel.title)})` : ''}. Ask me to quiz you, clarify a tricky concept, or build analogies!</div>`;

    return `
      <div id="tutorLog" class="tutor-chat-log">${bubbles}</div>
      <div class="chat-starter-row">
        <button type="button" class="chat-starter-chip" data-starter="Explain ${escHtml(sel?.title || map?.title)} with a simple analogy">💡 Analogy</button>
        <button type="button" class="chat-starter-chip" data-starter="Ask me 3 tough short-answer exam questions on ${escHtml(map?.title)}">✍️ Tough FRQs</button>
        <button type="button" class="chat-starter-chip" data-starter="What are the top common student mistakes on ${escHtml(map?.title)}?">⚠️ Common Traps</button>
      </div>
      <form id="tutorForm" class="chat-input-row">
        <input id="tutorInput" type="text" class="form-control" placeholder="Ask your AI Study Tutor..." required />
        <button type="submit" id="tutorSendBtn" class="btn-primary">Send</button>
      </form>
    `;
  }

  bindAiModalTabEvents(extra = {}) {
    this.el.modalDialog.querySelectorAll('[data-modal-close]').forEach((b) => {
      b.addEventListener('click', () => this.closeModal());
    });

    if (this.aiModalTab === 'generate') {
      const form = document.getElementById('aiGenMapForm');
      const submitBtn = document.getElementById('aiGenSubmitBtn');
      form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!this.aiClient.isConfigured()) {
          this.closeModal();
          this.setViewMode('settings', { settingsSection: 'ai' });
          this.showToast('Connect Claude, OpenAI, or Gemini in Settings first.', { type: 'warn' });
          return;
        }
        const topic = document.getElementById('aiTopicInput').value.trim();
        const folderId = document.getElementById('aiFolderSelect').value;
        const notes = document.getElementById('aiNotesInput').value.trim();
        const folder = this.store.getFolder(folderId);
        if (!topic) return;

        submitBtn.disabled = true;
        submitBtn.textContent = 'Generating…';
        try {
          const data = await this.aiClient.generateFullMap({ topic, notes, folderName: folder?.name || 'General' });
          const rootId = uid('root');
          const nodes = {};
          const branchIds = [];
          (data.branches || []).slice(0, 6).forEach((br, idx) => {
            const bid = uid('br');
            branchIds.push(bid);
            const childIds = [];
            (br.children || []).slice(0, 5).forEach((ch) => {
              const cid = uid('lf');
              childIds.push(cid);
              nodes[cid] = makeNode(cid, bid, ch.title || 'Sub-concept', {
                definition: ch.definition || '',
                example: ch.example || '',
                mnemonic: ch.mnemonic || '',
              });
            });
            nodes[bid] = makeNode(bid, rootId, br.title || `Branch ${idx + 1}`, {
              side: idx < 2 ? 'left' : 'right',
              color: BRANCH_COLOR_ORDER[idx % BRANCH_COLOR_ORDER.length],
              definition: br.definition || '',
              children: childIds,
            });
          });
          nodes[rootId] = makeNode(rootId, null, data.title || topic, {
            definition: data.definition || '',
            children: branchIds,
          });
          this.store.createMap({ folderId, title: data.title || topic, customTree: { rootId, nodes } });
          this.setViewMode('map');
          this.closeModal();
          this.showToast(`✨ Generated "${data.title || topic}"!`);
        } catch (err) {
          this.showToast(err.message || 'Could not generate map', { type: 'error' });
          submitBtn.disabled = false;
          submitBtn.textContent = '✨ Generate Mind Map';
        }
      });
    } else if (this.aiModalTab === 'tutor') {
      const form = document.getElementById('tutorForm');
      const input = document.getElementById('tutorInput');
      const log = document.getElementById('tutorLog');
      if (log) log.scrollTop = log.scrollHeight;

      const sendPrompt = async (text) => {
        if (!text) return;
        if (!this.aiClient.isConfigured()) {
          this.closeModal();
          this.setViewMode('settings', { settingsSection: 'ai' });
          this.showToast('Connect Claude, OpenAI, or Gemini in Settings first.', { type: 'warn' });
          return;
        }
        this.tutorHistory.push({ role: 'user', text });
        document.getElementById('aiModalContent').innerHTML = this.renderAiTutorTab();
        this.bindAiModalTabEvents(extra);
        try {
          const map = this.store.getActiveMap();
          const sel = map?.nodes?.[map.selectedNodeId];
          const reply = await this.aiClient.tutorChat({
            mapTitle: map?.title || 'Study Map',
            selectedNode: sel,
            mapConcepts: Object.values(map?.nodes || {}),
            userMessage: text,
          });
          this.tutorHistory.push({ role: 'ai', text: reply });
        } catch (err) {
          this.tutorHistory.push({ role: 'ai', text: `Error: ${err.message}` });
        }
        if (this.modalOpen && this.aiModalTab === 'tutor') {
          document.getElementById('aiModalContent').innerHTML = this.renderAiTutorTab();
          this.bindAiModalTabEvents(extra);
        }
      };

      document.querySelectorAll('[data-starter]').forEach((chip) => {
        chip.addEventListener('click', () => sendPrompt(chip.dataset.starter));
      });
      form?.addEventListener('submit', (e) => {
        e.preventDefault();
        const msg = input.value.trim();
        if (msg) sendPrompt(msg);
      });
    }
  }

  // ---------- Export & Backup Modal ----------
  openExportModal() {
    const map = this.store.getActiveMap();
    const safeSlug = (map?.title || 'study-map').toLowerCase().replace(/[^a-z0-9]+/g, '-');

    this.openModal(
      `
      <div class="modal-head">
        <h3>Export Mind Map &amp; Workspace Backup</h3>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <div class="template-grid">
          <button type="button" class="template-card" id="expMdBtn">
            <strong>📝 Study Guide (.md)</strong>
            <span>Download “${escHtml(map?.title)}” with definitions, examples &amp; Q&amp;As.</span>
          </button>
          <button type="button" class="template-card" id="expSvgBtn">
            <strong>🖼️ Vector Mind Map (.svg)</strong>
            <span>Download a high-resolution SVG image of this mind map.</span>
          </button>
          <button type="button" class="template-card" id="expAnkiBtn">
            <strong>🃏 Anki Import Deck (.tsv)</strong>
            <span>Tab-separated deck ready to import straight into Anki desktop.</span>
          </button>
          <button type="button" class="template-card" id="expJsonBtn">
            <strong>💾 Full Backup (.json)</strong>
            <span>Export all folders, maps, SRS history, decks &amp; archive.</span>
          </button>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding-top:4px">
          <button type="button" class="btn-soft" id="impJsonBtn">📂 Restore Workspace Backup (.json)</button>
          <button type="button" class="btn-soft" id="openPdfFromExpBtn">📄 Import PDF / TXT Document</button>
        </div>
        <input id="impFileInput" type="file" accept=".json,application/json" class="hidden" />
      </div>
      <div class="modal-foot">
        <button type="button" class="btn-soft" data-modal-close>Done</button>
      </div>
    `,
      { wide: true },
    );

    document.getElementById('expMdBtn').addEventListener('click', () => {
      downloadFile(`${safeSlug}-study-guide.md`, this.store.exportMapMarkdown(), 'text/markdown;charset=utf-8');
      this.showToast('Downloaded Markdown study guide');
    });
    document.getElementById('expSvgBtn').addEventListener('click', () => {
      downloadFile(`${safeSlug}-mindmap.svg`, this.canvas.exportSvgString(), 'image/svg+xml;charset=utf-8');
      this.showToast('Downloaded SVG mind map');
    });
    document.getElementById('expAnkiBtn').addEventListener('click', () => {
      downloadFile(`${safeSlug}-anki-deck.tsv`, this.store.exportMapAnkiTsv(), 'text/tab-separated-values;charset=utf-8');
      this.showToast('Downloaded Anki TSV deck!');
    });
    document.getElementById('expJsonBtn').addEventListener('click', () => {
      downloadFile(`grove-workspace-backup.json`, this.store.exportWorkspaceJSON(), 'application/json');
      this.showToast('Downloaded full JSON backup');
    });
    document.getElementById('openPdfFromExpBtn').addEventListener('click', () => {
      this.closeModal();
      this.setViewMode('flashcards', { openImport: true });
    });

    const fileInput = document.getElementById('impFileInput');
    document.getElementById('impJsonBtn').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        this.store.importWorkspaceJSON(text);
        this.closeModal();
        this.showToast('Restored workspace backup!', { undo: true });
      } catch (err) {
        this.showToast(err.message || 'Could not import JSON file', { type: 'error' });
      }
    });
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__grove = new GroveApp();
});
