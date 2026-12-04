import {
  BRANCH_COLOR_ORDER,
  FOLDER_COLORS,
  MAP_TEMPLATES,
  createInitialData,
  makeNode,
} from './data.js';
import {
  createDefaultCardSrs,
  createDefaultMapSrs,
  isSrsDue,
  recordMapReview,
  scheduleCardReview,
} from './srs.js';

const STORAGE_KEY = 'grove_study_workspace_v2';
const LEGACY_V1_KEY = 'grove_study_workspace_v1';
const MAX_HISTORY = 40;

let idCounter = 1;
export function uid(prefix = 'id') {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeMap(map) {
  if (!map.status) {
    map.status = map.completed ? 'mastered' : 'active';
  }
  if (!map.srs) {
    map.srs = createDefaultMapSrs({ enabled: true, stageIndex: 0 });
  }
  for (const node of Object.values(map.nodes || {})) {
    if (!node.srs) node.srs = createDefaultCardSrs({ dueNow: true });
  }
  return map;
}

export class GroveStore {
  constructor() {
    this.listeners = new Set();
    this.saveListeners = new Set();
    this.undoStack = [];
    this.redoStack = [];
    this.saveTimer = null;
    this.saveState = 'saved';
    this.onAfterPersist = null;
    this.state = this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_V1_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.folders) && parsed.maps) {
          const base = createInitialData();
          for (const m of Object.values(parsed.maps)) {
            normalizeMap(m);
          }
          const merged = {
            version: 2,
            activeMapId:
              parsed.activeMapId && parsed.maps[parsed.activeMapId]
                ? parsed.activeMapId
                : Object.keys(parsed.maps)[0] || null,
            folders: parsed.folders,
            maps: parsed.maps,
            customDecks: parsed.customDecks || base.customDecks,
            missedBank: Array.isArray(parsed.missedBank) ? parsed.missedBank : [],
            settings: {
              ...base.settings,
              ...(parsed.settings || {}),
            },
          };
          return merged;
        }
      }
    } catch (err) {
      console.warn('GroveStore load fallback:', err);
    }
    return createInitialData();
  }

  hydrateFromRemote(remoteData) {
    if (!remoteData || !Array.isArray(remoteData.folders) || !remoteData.maps) return false;
    for (const m of Object.values(remoteData.maps)) normalizeMap(m);
    const base = createInitialData();
    this.state = {
      version: 2,
      activeMapId:
        remoteData.activeMapId && remoteData.maps[remoteData.activeMapId]
          ? remoteData.activeMapId
          : Object.keys(remoteData.maps)[0] || null,
      folders: remoteData.folders,
      maps: remoteData.maps,
      customDecks: remoteData.customDecks || base.customDecks,
      missedBank: Array.isArray(remoteData.missedBank) ? remoteData.missedBank : [],
      settings: {
        ...base.settings,
        ...(remoteData.settings || {}),
      },
    };
    this.ensureValidActiveMap();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore
    }
    this.notify('sync-hydrate');
    return true;
  }

  persistSoon() {
    this.saveState = 'saving';
    this.notifySave();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(async () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch (err) {
        console.warn('Failed to persist localStorage:', err);
      }
      if (this.onAfterPersist) {
        try {
          await this.onAfterPersist(this.state);
        } catch {
          // Handled silently by sync manager
        }
      }
      this.saveState = 'saved';
      this.notifySave();
    }, 300);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  subscribeSave(fn) {
    this.saveListeners.add(fn);
    return () => this.saveListeners.delete(fn);
  }

  notify(reason = 'update') {
    for (const fn of this.listeners) {
      try {
        fn(this.state, reason);
      } catch (err) {
        console.error('Store listener error:', err);
      }
    }
  }

  notifySave() {
    for (const fn of this.saveListeners) {
      fn(this.saveState);
    }
  }

  pushHistory() {
    this.undoStack.push(
      deepClone({
        activeMapId: this.state.activeMapId,
        folders: this.state.folders,
        maps: this.state.maps,
        customDecks: this.state.customDecks,
      }),
    );
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(
      deepClone({
        activeMapId: this.state.activeMapId,
        folders: this.state.folders,
        maps: this.state.maps,
        customDecks: this.state.customDecks,
      }),
    );
    const snap = this.undoStack.pop();
    this.state.activeMapId = snap.activeMapId;
    this.state.folders = snap.folders;
    this.state.maps = snap.maps;
    this.state.customDecks = snap.customDecks || this.state.customDecks;
    this.persistSoon();
    this.notify('undo');
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(
      deepClone({
        activeMapId: this.state.activeMapId,
        folders: this.state.folders,
        maps: this.state.maps,
        customDecks: this.state.customDecks,
      }),
    );
    const snap = this.redoStack.pop();
    this.state.activeMapId = snap.activeMapId;
    this.state.folders = snap.folders;
    this.state.maps = snap.maps;
    this.state.customDecks = snap.customDecks || this.state.customDecks;
    this.persistSoon();
    this.notify('redo');
    return true;
  }

  getActiveMap() {
    return this.state.maps[this.state.activeMapId] || null;
  }

  getFolder(folderId) {
    return this.state.folders.find((f) => f.id === folderId) || null;
  }

  getMapsInFolder(folderId) {
    return Object.values(this.state.maps)
      .filter((m) => m.folderId === folderId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  getDueReminders(nowMs = Date.now()) {
    return Object.values(this.state.maps)
      .filter((m) => m.status === 'active' && m.srs?.enabled && isSrsDue(m.srs, nowMs))
      .sort((a, b) => new Date(a.srs.nextReviewAt).getTime() - new Date(b.srs.nextReviewAt).getTime());
  }

  getMapStats(map) {
    if (!map) return { total: 0, mastered: 0, learning: 0, reviewing: 0, percent: 0 };
    const nodes = Object.values(map.nodes || {});
    let mastered = 0;
    let learning = 0;
    let reviewing = 0;
    for (const n of nodes) {
      if (n.mastery === 'mastered') mastered += 1;
      else if (n.mastery === 'learning') learning += 1;
      else if (n.mastery === 'reviewing') reviewing += 1;
    }
    const total = nodes.length;
    return {
      total,
      mastered,
      learning,
      reviewing,
      percent: total ? Math.round((mastered / total) * 100) : 0,
    };
  }

  getWorkspaceStats() {
    const allMaps = Object.values(this.state.maps);
    let totalNodes = 0;
    let masteredNodes = 0;
    let masteredMaps = 0;
    let retiredMaps = 0;
    let activeMaps = 0;
    for (const m of allMaps) {
      if (m.status === 'mastered') masteredMaps += 1;
      else if (m.status === 'retired') retiredMaps += 1;
      else activeMaps += 1;
      for (const n of Object.values(m.nodes || {})) {
        totalNodes += 1;
        if (n.mastery === 'mastered') masteredNodes += 1;
      }
    }
    return {
      totalMaps: allMaps.length,
      activeMaps,
      masteredMaps,
      retiredMaps,
      dueMaps: this.getDueReminders().length,
      totalFolders: this.state.folders.length,
      totalNodes,
      masteredNodes,
      customDecksCount: Object.keys(this.state.customDecks || {}).length,
    };
  }

  getNodeBranchColor(map, nodeId) {
    if (!map || !map.nodes[nodeId]) return 'sage';
    let cur = map.nodes[nodeId];
    while (cur) {
      if (cur.color) return cur.color;
      if (!cur.parentId) break;
      cur = map.nodes[cur.parentId];
    }
    return 'sage';
  }

  getNodePath(map, nodeId) {
    const trail = [];
    let cur = map?.nodes?.[nodeId];
    while (cur) {
      trail.unshift(cur);
      cur = cur.parentId ? map.nodes[cur.parentId] : null;
    }
    return trail;
  }

  // ---------- Settings ----------
  updateSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.persistSoon();
    this.notify('settings');
  }

  // ---------- Folders ----------
  addFolder(name, color = FOLDER_COLORS[0].hex) {
    const clean = (name || '').trim();
    if (!clean) return null;
    this.pushHistory();
    const folder = { id: uid('folder'), name: clean, color, expanded: true };
    this.state.folders.push(folder);
    this.persistSoon();
    this.notify('folder-add');
    return folder;
  }

  renameFolder(folderId, newName, newColor) {
    const f = this.getFolder(folderId);
    const clean = (newName || '').trim();
    if (!f || !clean) return;
    this.pushHistory();
    f.name = clean;
    if (newColor) f.color = newColor;
    this.persistSoon();
    this.notify('folder-rename');
  }

  toggleFolder(folderId) {
    const f = this.getFolder(folderId);
    if (!f) return;
    f.expanded = !f.expanded;
    this.persistSoon();
    this.notify('folder-toggle');
  }

  deleteFolder(folderId, mode = 'move') {
    const idx = this.state.folders.findIndex((f) => f.id === folderId);
    if (idx === -1) return false;
    this.pushHistory();
    const mapsInFolder = this.getMapsInFolder(folderId);
    this.state.folders.splice(idx, 1);

    if (mode === 'delete-all') {
      for (const m of mapsInFolder) delete this.state.maps[m.id];
    } else {
      let targetFolder = this.state.folders[0];
      if (!targetFolder) {
        targetFolder = { id: uid('folder'), name: 'General', color: '#DE5B10', expanded: true };
        this.state.folders.push(targetFolder);
      }
      for (const m of mapsInFolder) m.folderId = targetFolder.id;
    }

    this.ensureValidActiveMap();
    this.persistSoon();
    this.notify('folder-delete');
    return true;
  }

  // ---------- Maps ----------
  ensureValidActiveMap() {
    if (this.state.activeMapId && this.state.maps[this.state.activeMapId]) return;
    const ids = Object.keys(this.state.maps);
    if (ids.length) {
      this.state.activeMapId = ids[0];
      return;
    }
    let folder = this.state.folders[0];
    if (!folder) {
      folder = { id: uid('folder'), name: 'General', color: '#DE5B10', expanded: true };
      this.state.folders.push(folder);
    }
    const created = this._buildMapObject({ folderId: folder.id, title: 'New Study Topic', templateId: 'blank' });
    this.state.maps[created.id] = created;
    this.state.activeMapId = created.id;
  }

  _buildMapObject({ folderId, title, templateId = 'blank', customTree = null, subjectNote = '', srsEnabled = true }) {
    const now = new Date().toISOString();
    const mapId = uid('map');
    let tree;
    if (customTree && customTree.rootId && customTree.nodes) {
      tree = customTree;
    } else {
      const tmpl = MAP_TEMPLATES.find((t) => t.id === templateId) || MAP_TEMPLATES[0];
      tree = tmpl.build(title);
    }
    return {
      id: mapId,
      folderId,
      title,
      subjectNote,
      status: 'active',
      archivedAt: null,
      confidence: 0,
      reflection: '',
      srs: createDefaultMapSrs({ enabled: srsEnabled, stageIndex: 0, offsetMs: 3600 * 1000 }),
      createdAt: now,
      updatedAt: now,
      rootId: tree.rootId,
      selectedNodeId: tree.rootId,
      nodes: tree.nodes,
    };
  }

  createMap({ folderId, title, templateId = 'blank', customTree = null, subjectNote = '', srsEnabled = true }) {
    const clean = (title || 'Untitled Map').trim();
    let targetFolderId = folderId;
    if (!targetFolderId || !this.getFolder(targetFolderId)) {
      if (!this.state.folders.length) {
        this.state.folders.push({ id: uid('folder'), name: 'General', color: '#DE5B10', expanded: true });
      }
      targetFolderId = this.state.folders[0].id;
    }
    const folder = this.getFolder(targetFolderId);
    if (folder) folder.expanded = true;

    this.pushHistory();
    const map = this._buildMapObject({
      folderId: targetFolderId,
      title: clean,
      templateId,
      customTree,
      subjectNote,
      srsEnabled,
    });
    this.state.maps[map.id] = map;
    this.state.activeMapId = map.id;
    this.persistSoon();
    this.notify('map-create');
    return map;
  }

  selectMap(mapId, focusNodeId = null) {
    const map = this.state.maps[mapId];
    if (!map) return;
    this.state.activeMapId = mapId;
    if (focusNodeId && map.nodes[focusNodeId]) map.selectedNodeId = focusNodeId;
    const folder = this.getFolder(map.folderId);
    if (folder) folder.expanded = true;
    this.persistSoon();
    this.notify('map-select');
  }

  renameMap(mapId, newTitle) {
    const map = this.state.maps[mapId];
    const clean = (newTitle || '').trim();
    if (!map || !clean) return;
    this.pushHistory();
    map.title = clean;
    if (map.nodes[map.rootId]) map.nodes[map.rootId].title = clean;
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('map-rename');
  }

  moveMapToFolder(mapId, targetFolderId) {
    const map = this.state.maps[mapId];
    const folder = this.getFolder(targetFolderId);
    if (!map || !folder) return;
    this.pushHistory();
    map.folderId = targetFolderId;
    folder.expanded = true;
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('map-move');
  }

  duplicateMap(mapId) {
    const source = this.state.maps[mapId];
    if (!source) return null;
    this.pushHistory();
    const copy = deepClone(source);
    const now = new Date().toISOString();
    copy.id = uid('map');
    copy.title = `${source.title} (Copy)`;
    copy.status = 'active';
    copy.archivedAt = null;
    copy.srs = createDefaultMapSrs({ enabled: Boolean(source.srs?.enabled), stageIndex: 0, offsetMs: 3600 * 1000 });
    copy.createdAt = now;
    copy.updatedAt = now;
    this.state.maps[copy.id] = copy;
    this.state.activeMapId = copy.id;
    this.persistSoon();
    this.notify('map-duplicate');
    return copy;
  }

  // Archive / Retire / True Mastery lifecycle (never forced automatically from a single quiz!)
  setMapStatus(mapId, status, { confidence, reflection, markAllMastered = false } = {}) {
    const map = this.state.maps[mapId];
    if (!map) return;
    this.pushHistory();
    map.status = status; // 'active' | 'mastered' | 'retired'
    map.archivedAt = status === 'active' ? null : new Date().toISOString();
    if (typeof confidence === 'number') map.confidence = confidence;
    if (typeof reflection === 'string') map.reflection = reflection.trim();
    if (status === 'mastered' && markAllMastered) {
      for (const n of Object.values(map.nodes)) n.mastery = 'mastered';
    }
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('map-status');
  }

  setMapSrsEnabled(mapId, enabled) {
    const map = this.state.maps[mapId];
    if (!map) return;
    if (!map.srs) map.srs = createDefaultMapSrs({ enabled });
    map.srs.enabled = Boolean(enabled);
    if (enabled && !map.srs.nextReviewAt) {
      map.srs.nextReviewAt = new Date(Date.now() + 3600 * 1000).toISOString();
    }
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('map-srs-toggle');
  }

  recordMapSpacedReview(mapId, { mode, scorePct, correct, total }) {
    const map = this.state.maps[mapId];
    if (!map) return null;
    map.srs = recordMapReview(map.srs, { mode, scorePct, correct, total });
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('map-srs-review');
    return map.srs;
  }

  deleteMap(mapId) {
    if (!this.state.maps[mapId]) return false;
    this.pushHistory();
    delete this.state.maps[mapId];
    this.ensureValidActiveMap();
    this.persistSoon();
    this.notify('map-delete');
    return true;
  }

  // ---------- Nodes ----------
  selectNode(nodeId) {
    const map = this.getActiveMap();
    if (!map) return;
    if (nodeId !== null && !map.nodes[nodeId]) return;
    if (map.selectedNodeId === nodeId) return;
    map.selectedNodeId = nodeId;
    this.persistSoon();
    this.notify('node-select');
  }

  addChildNode(parentId, title = 'New concept', extra = {}) {
    const map = this.getActiveMap();
    if (!map || !map.nodes[parentId]) return null;
    this.pushHistory();
    const parent = map.nodes[parentId];
    parent.collapsed = false;
    const nodeExtra = { ...extra };
    if (parentId === map.rootId) {
      const level1 = parent.children.map((id) => map.nodes[id]).filter(Boolean);
      const leftCount = level1.filter((n) => n.side === 'left').length;
      const rightCount = level1.filter((n) => n.side === 'right').length;
      if (!nodeExtra.side) nodeExtra.side = rightCount <= leftCount ? 'right' : 'left';
      if (!nodeExtra.color) {
        const used = new Set(level1.map((n) => n.color).filter(Boolean));
        nodeExtra.color =
          BRANCH_COLOR_ORDER.find((c) => !used.has(c)) ||
          BRANCH_COLOR_ORDER[level1.length % BRANCH_COLOR_ORDER.length];
      }
    }
    const node = makeNode(uid('n'), parentId, title, nodeExtra);
    map.nodes[node.id] = node;
    parent.children.push(node.id);
    map.selectedNodeId = node.id;
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('node-add');
    return node;
  }

  addSiblingNode(nodeId, title = 'New concept') {
    const map = this.getActiveMap();
    if (!map || !map.nodes[nodeId]) return null;
    const node = map.nodes[nodeId];
    return this.addChildNode(node.parentId || nodeId, title);
  }

  addMultipleChildren(parentId, items = []) {
    const map = this.getActiveMap();
    if (!map || !map.nodes[parentId] || !items.length) return [];
    this.pushHistory();
    const parent = map.nodes[parentId];
    parent.collapsed = false;
    const created = [];
    for (const item of items) {
      const extra = {
        definition: item.definition || '',
        example: item.example || '',
        mnemonic: item.mnemonic || '',
        notes: item.notes || '',
        question: item.question || '',
        answer: item.answer || '',
      };
      if (parentId === map.rootId) {
        const level1 = parent.children.map((id) => map.nodes[id]).filter(Boolean);
        const leftCount = level1.filter((n) => n.side === 'left').length;
        const rightCount = level1.filter((n) => n.side === 'right').length;
        extra.side = item.side || (rightCount <= leftCount ? 'right' : 'left');
        const used = new Set(level1.map((n) => n.color).filter(Boolean));
        extra.color =
          item.color ||
          BRANCH_COLOR_ORDER.find((c) => !used.has(c)) ||
          BRANCH_COLOR_ORDER[level1.length % BRANCH_COLOR_ORDER.length];
      }
      const node = makeNode(uid('n'), parentId, (item.title || 'Concept').trim(), extra);
      map.nodes[node.id] = node;
      parent.children.push(node.id);
      created.push(node);
    }
    if (created[0]) map.selectedNodeId = created[0].id;
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('node-batch-add');
    return created;
  }

  updateNode(nodeId, patch, { recordHistory = false, mapId = null } = {}) {
    const map = mapId ? this.state.maps[mapId] : this.getActiveMap();
    if (!map || !map.nodes[nodeId]) return;
    if (recordHistory) this.pushHistory();
    Object.assign(map.nodes[nodeId], patch);
    if (nodeId === map.rootId && typeof patch.title === 'string' && patch.title.trim()) {
      map.title = patch.title.trim();
    }
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('node-update');
  }

  rateNodeCard(mapId, nodeId, rating) {
    const map = this.state.maps[mapId];
    const node = map?.nodes?.[nodeId];
    if (!node) return null;
    node.srs = scheduleCardReview(node.srs, rating);
    // Graduated mastery progression — one pass advances a step rather than instant mastery
    if (rating === 'again') {
      node.mastery = 'learning';
    } else if (rating === 'hard') {
      node.mastery = node.mastery === 'new' ? 'learning' : node.mastery;
    } else if (rating === 'good') {
      if (node.mastery === 'new') node.mastery = 'learning';
      else if (node.mastery === 'learning') node.mastery = 'reviewing';
      else if (node.mastery === 'reviewing' && node.srs.stageIndex >= 2) node.mastery = 'mastered';
    } else if (rating === 'easy') {
      node.mastery = node.srs.reviews >= 2 ? 'mastered' : 'reviewing';
    }
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('node-srs');
    return node.srs;
  }

  advanceNodeFromQuiz(mapId, nodeId, correct) {
    const map = this.state.maps[mapId];
    const node = map?.nodes?.[nodeId];
    if (!node) return;
    if (correct) {
      // Single quiz pass advances 1 tier; repeat spaced reviews earn Mastered
      if (node.mastery === 'new') node.mastery = 'learning';
      else if (node.mastery === 'learning') node.mastery = 'reviewing';
      else if (node.mastery === 'reviewing') node.mastery = 'mastered';
      node.srs = scheduleCardReview(node.srs, 'good');
    } else {
      node.mastery = 'learning';
      node.srs = scheduleCardReview(node.srs, 'again');
    }
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('node-quiz-update');
  }

  toggleNodeMastery(nodeId) {
    const map = this.getActiveMap();
    if (!map || !map.nodes[nodeId]) return;
    this.pushHistory();
    const node = map.nodes[nodeId];
    node.mastery = node.mastery === 'mastered' ? 'reviewing' : 'mastered';
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('node-mastery');
  }

  toggleNodeCollapse(nodeId) {
    const map = this.getActiveMap();
    if (!map || !map.nodes[nodeId]) return;
    const node = map.nodes[nodeId];
    if (!node.children.length) return;
    node.collapsed = !node.collapsed;
    this.persistSoon();
    this.notify('node-collapse');
  }

  deleteNode(nodeId) {
    const map = this.getActiveMap();
    if (!map || !map.nodes[nodeId] || nodeId === map.rootId) return false;
    this.pushHistory();
    const target = map.nodes[nodeId];
    const parentId = target.parentId;
    if (parentId && map.nodes[parentId]) {
      map.nodes[parentId].children = map.nodes[parentId].children.filter((id) => id !== nodeId);
    }
    const stack = [nodeId];
    while (stack.length) {
      const curId = stack.pop();
      const cur = map.nodes[curId];
      if (!cur) continue;
      for (const cid of cur.children || []) stack.push(cid);
      delete map.nodes[curId];
    }
    map.selectedNodeId = parentId || map.rootId;
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('node-delete');
    return true;
  }

  isDescendant(map, ancestorId, possibleDescendantId) {
    let cur = map.nodes[possibleDescendantId];
    while (cur) {
      if (cur.id === ancestorId) return true;
      cur = cur.parentId ? map.nodes[cur.parentId] : null;
    }
    return false;
  }

  reparentNode(nodeId, newParentId) {
    const map = this.getActiveMap();
    if (!map || !map.nodes[nodeId] || !map.nodes[newParentId]) return false;
    if (nodeId === map.rootId || nodeId === newParentId) return false;
    if (this.isDescendant(map, nodeId, newParentId)) return false;
    const node = map.nodes[nodeId];
    if (node.parentId === newParentId) return false;

    this.pushHistory();
    const oldParent = map.nodes[node.parentId];
    if (oldParent) oldParent.children = oldParent.children.filter((id) => id !== nodeId);
    const newParent = map.nodes[newParentId];
    newParent.collapsed = false;
    newParent.children.push(nodeId);
    node.parentId = newParentId;
    node.dx = 0;
    node.dy = 0;

    if (newParentId === map.rootId) {
      const level1 = newParent.children.map((id) => map.nodes[id]).filter(Boolean);
      const leftCount = level1.filter((n) => n.id !== nodeId && n.side === 'left').length;
      const rightCount = level1.filter((n) => n.id !== nodeId && n.side === 'right').length;
      if (!node.side) node.side = rightCount <= leftCount ? 'right' : 'left';
      if (!node.color) node.color = BRANCH_COLOR_ORDER[level1.length % BRANCH_COLOR_ORDER.length];
    } else {
      node.side = null;
      node.color = null;
    }
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('node-reparent');
    return true;
  }

  resetNodeOffsets() {
    const map = this.getActiveMap();
    if (!map) return;
    this.pushHistory();
    for (const node of Object.values(map.nodes)) {
      node.dx = 0;
      node.dy = 0;
    }
    map.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('layout-reset');
  }

  // ---------- Custom Imported Flashcard Decks ----------
  createCustomDeck({ name, sourceFile = '', cards = [] }) {
    this.pushHistory();
    const now = new Date().toISOString();
    const id = uid('deck');
    const normalizedCards = cards.map((c) => ({
      id: uid('dc'),
      front: (c.front || 'Term').trim(),
      back: (c.back || '').trim(),
      label: (c.label || 'General').trim(),
      example: (c.example || '').trim(),
      srs: createDefaultCardSrs({ dueNow: true }),
    }));
    const labels = [...new Set(normalizedCards.map((c) => c.label))];
    const deck = {
      id,
      name: (name || 'Imported Deck').trim(),
      sourceFile,
      createdAt: now,
      updatedAt: now,
      labels,
      cards: normalizedCards,
    };
    this.state.customDecks[id] = deck;
    this.persistSoon();
    this.notify('deck-create');
    return deck;
  }

  addCardToCustomDeck(deckId, { front, back, label = 'General', example = '' }) {
    const deck = this.state.customDecks[deckId];
    if (!deck) return null;
    this.pushHistory();
    const card = {
      id: uid('dc'),
      front: (front || '').trim(),
      back: (back || '').trim(),
      label: (label || 'General').trim(),
      example: (example || '').trim(),
      srs: createDefaultCardSrs({ dueNow: true }),
    };
    deck.cards.push(card);
    if (!deck.labels.includes(card.label)) deck.labels.push(card.label);
    deck.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('deck-update');
    return card;
  }

  rateCustomCard(deckId, cardId, rating) {
    const deck = this.state.customDecks[deckId];
    const card = deck?.cards?.find((c) => c.id === cardId);
    if (!card) return null;
    card.srs = scheduleCardReview(card.srs, rating);
    deck.updatedAt = new Date().toISOString();
    this.persistSoon();
    this.notify('deck-srs');
    return card.srs;
  }

  deleteCustomDeck(deckId) {
    if (!this.state.customDecks[deckId]) return false;
    this.pushHistory();
    delete this.state.customDecks[deckId];
    this.persistSoon();
    this.notify('deck-delete');
    return true;
  }

  // ---------- Missed Quiz Question Drill Bank ----------
  recordMissedQuestion(item) {
    const existingIdx = this.state.missedBank.findIndex(
      (m) => m.question === item.question && m.sourceKey === item.sourceKey,
    );
    const entry = {
      id: existingIdx >= 0 ? this.state.missedBank[existingIdx].id : uid('miss'),
      ...item,
      missedAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) this.state.missedBank[existingIdx] = entry;
    else this.state.missedBank.unshift(entry);
    this.state.missedBank = this.state.missedBank.slice(0, 60);
    this.persistSoon();
    this.notify('missed-update');
  }

  resolveMissedQuestion(questionText) {
    const before = this.state.missedBank.length;
    this.state.missedBank = this.state.missedBank.filter((m) => m.question !== questionText);
    if (this.state.missedBank.length !== before) {
      this.persistSoon();
      this.notify('missed-update');
    }
  }

  clearMissedBank() {
    this.state.missedBank = [];
    this.persistSoon();
    this.notify('missed-update');
  }

  // ---------- Search ----------
  search(query) {
    const q = (query || '').trim().toLowerCase();
    if (!q) return [];
    const results = [];
    for (const map of Object.values(this.state.maps)) {
      const folder = this.getFolder(map.folderId);
      const folderName = folder ? folder.name : 'General';
      if (map.title.toLowerCase().includes(q)) {
        results.push({
          type: 'map',
          mapId: map.id,
          nodeId: map.rootId,
          title: map.title,
          subtitle: `${folderName} (${map.status})`,
        });
      }
      for (const node of Object.values(map.nodes)) {
        if (node.id === map.rootId) continue;
        const hay = `${node.title} ${node.definition} ${node.notes} ${node.mnemonic}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            type: 'node',
            mapId: map.id,
            nodeId: node.id,
            title: node.title,
            subtitle: `${folderName} / ${map.title}`,
            snippet: node.definition ? node.definition.slice(0, 72) : '',
          });
        }
      }
    }
    return results.slice(0, 20);
  }

  // ---------- Exports ----------
  exportMapMarkdown(mapId = this.state.activeMapId) {
    const map = this.state.maps[mapId];
    if (!map) return '';
    const folder = this.getFolder(map.folderId);
    const lines = [
      `# ${map.title}`,
      '',
      `- **Folder:** ${folder ? folder.name : 'General'}`,
      `- **Status:** ${map.status}`,
      `- **Spaced Retention:** ${map.srs?.enabled ? `Enabled (Stage ${(map.srs.stageIndex || 0) + 1}/7)` : 'Off'}`,
      '',
    ];

    const walk = (nodeId, depth) => {
      const node = map.nodes[nodeId];
      if (!node) return;
      const prefix = depth === 0 ? '## Overview' : `${'#'.repeat(Math.min(depth + 1, 6))} ${node.title}`;
      lines.push(prefix);
      if (node.definition) lines.push(`> **Definition:** ${node.definition}`);
      if (node.example) lines.push(`- **Example:** ${node.example}`);
      if (node.mnemonic) lines.push(`- **Memory Hook:** ${node.mnemonic}`);
      if (node.notes) lines.push(`- **Notes:** ${node.notes}`);
      if (node.question && node.answer) {
        lines.push(`- **Q:** ${node.question}`);
        lines.push(`- **A:** ${node.answer}`);
      }
      lines.push('');
      for (const cid of node.children || []) walk(cid, depth + 1);
    };
    walk(map.rootId, 0);
    return lines.join('\n');
  }

  exportMapAnkiTsv(mapId = this.state.activeMapId) {
    const map = this.state.maps[mapId];
    if (!map) return '';
    const clean = (s) => String(s || '').replace(/\t/g, ' ').replace(/\r?\n/g, '<br>');
    const rows = [];
    for (const node of Object.values(map.nodes)) {
      const front = node.question || node.title;
      const backParts = [
        node.answer || node.definition,
        node.example ? `Example: ${node.example}` : '',
        node.mnemonic ? `Memory Hook: ${node.mnemonic}` : '',
      ].filter(Boolean);
      const tag = (map.title || 'ultro_studium').replace(/\s+/g, '_');
      rows.push(`${clean(front)}\t${clean(backParts.join(' | '))}\t${clean(tag)}`);
    }
    return rows.join('\n');
  }

  exportWorkspaceJSON() {
    return JSON.stringify(this.state, null, 2);
  }

  importWorkspaceJSON(rawText) {
    const parsed = JSON.parse(rawText);
    if (!parsed || !Array.isArray(parsed.folders) || !parsed.maps) {
      throw new Error('Invalid Ultro Studium workspace JSON file.');
    }
    this.pushHistory();
    this.hydrateFromRemote(parsed);
    this.persistSoon();
  }
}
