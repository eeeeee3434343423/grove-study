import { BRANCH_COLORS } from './data.js';
import { computeMapLayout, computeSubtreeBounds } from './layout.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export function getGroveMarkSvg(size = 22) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <path d="M14 23V13.5" stroke="#EA6A1F" stroke-width="2.7" stroke-linecap="round"/>
    <path d="M14 14.2C14 10.7 11.4 8.6 7.8 7.4" stroke="#EA6A1F" stroke-width="2.7" stroke-linecap="round"/>
    <path d="M14 14.2C14 10.7 16.6 8.6 20.2 7.4" stroke="#EA6A1F" stroke-width="2.7" stroke-linecap="round"/>
    <circle cx="7.4" cy="7.2" r="2.9" fill="#EA6A1F"/>
    <circle cx="20.6" cy="7.2" r="2.9" fill="#EA6A1F"/>
    <circle cx="14" cy="23" r="2.2" fill="#EA6A1F"/>
    <path d="M14 10.2C14 7.7 15.6 5.6 17.6 4.7C16.9 7.2 15.7 9.1 14 10.2Z" fill="#F59B56"/>
  </svg>`;
}

export class MindMapCanvas {
  constructor({
    viewportEl,
    worldEl,
    edgesSvg,
    nodesLayer,
    minimapSvg,
    zoomLabelEl,
    store,
    onOpenInspector,
    onRequestAiExpand,
    onDeleteNode,
    onFocusInvalidated,
    onToast,
  }) {
    this.viewportEl = viewportEl;
    this.worldEl = worldEl;
    this.edgesSvg = edgesSvg;
    this.nodesLayer = nodesLayer;
    this.minimapSvg = minimapSvg;
    this.zoomLabelEl = zoomLabelEl;
    this.store = store;
    this.onOpenInspector = onOpenInspector;
    this.onRequestAiExpand = onRequestAiExpand;
    this.onDeleteNode = onDeleteNode;
    this.onFocusInvalidated = onFocusInvalidated;
    this.onToast = onToast;

    this.tool = 'select'; // 'select' | 'pan'
    this.panX = 0;
    this.panY = 0;
    this.zoom = 1;
    this.editingNodeId = null;
    this.revealedIds = new Set();
    this.layout = null;
    this.focusRootId = null;
    this.spotlightIds = new Set();
    this.spotlightTimer = null;

    this.spaceHeld = false;
    this.isPanning = false;
    this.panStart = null;

    this.dragState = null;
    this.minimapDragging = false;
    this.lastMapId = null;

    this.bindViewportEvents();
    this.bindMinimapEvents();
  }

  setTool(tool) {
    this.tool = tool;
    this.viewportEl.classList.toggle('is-pan-tool', tool === 'pan');
  }

  setFocusRoot(nodeId) {
    this.focusRootId = nodeId || null;
    this.clearSpotlight();
  }

  getFocusRoot() {
    return this.focusRootId;
  }

  clearSpotlight() {
    if (this.spotlightTimer) {
      clearTimeout(this.spotlightTimer);
      this.spotlightTimer = null;
    }
    if (this.spotlightIds.size) {
      this.spotlightIds.clear();
      this.nodesLayer.querySelectorAll('.is-branch-spotlight').forEach((n) => n.classList.remove('is-branch-spotlight'));
      this.edgesSvg.querySelectorAll('.is-branch-spotlight').forEach((e) => e.classList.remove('is-branch-spotlight'));
    }
  }

  setZoom(nextZoom, pivotClientX = null, pivotClientY = null) {
    const clamped = Math.max(0.35, Math.min(2.6, Math.round(nextZoom * 100) / 100));
    const rect = this.viewportEl.getBoundingClientRect();
    const px = pivotClientX !== null ? pivotClientX - rect.left : rect.width / 2;
    const py = pivotClientY !== null ? pivotClientY - rect.top : rect.height / 2;

    const worldX = (px - this.panX) / this.zoom;
    const worldY = (py - this.panY) / this.zoom;

    this.zoom = clamped;
    this.panX = px - worldX * this.zoom;
    this.panY = py - worldY * this.zoom;
    this.applyTransform();
    this.renderMinimap();
  }

  zoomIn() {
    this.setZoom(this.zoom + 0.14);
  }

  zoomOut() {
    this.setZoom(this.zoom - 0.14);
  }

  fitBounds(bounds, { animate = false, maxZoom = 1.04, minZoom = 0.45, padX = 72, padTop = 86, padBottom = 128 } = {}) {
    if (!bounds) return;
    const rect = this.viewportEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const mapW = Math.max(220, bounds.maxX - bounds.minX);
    const mapH = Math.max(120, bounds.maxY - bounds.minY);
    const availW = Math.max(180, rect.width - padX * 2);
    const availH = Math.max(140, rect.height - padTop - padBottom);

    const scaleX = availW / mapW;
    const scaleY = availH / mapH;
    const fitZoom = Math.max(minZoom, Math.min(maxZoom, Math.min(scaleX, scaleY)));

    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    const targetScreenY = padTop + availH / 2;

    if (animate) {
      this.worldEl.style.transition = 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)';
      setTimeout(() => {
        this.worldEl.style.transition = '';
      }, 280);
    }

    this.zoom = Math.round(fitZoom * 100) / 100;
    this.panX = rect.width / 2 - centerX * this.zoom;
    this.panY = targetScreenY - centerY * this.zoom;
    this.applyTransform();
    this.renderMinimap();
  }

  fitToView(animate = false) {
    if (!this.layout) return;
    const isFocused = Boolean(this.focusRootId);
    this.fitBounds(this.layout.bounds, {
      animate,
      maxZoom: isFocused ? 1.42 : 1.04,
      minZoom: 0.42,
      padX: 72,
      padTop: isFocused ? 104 : 84,
      padBottom: 128,
    });
  }

  zoomToBranch(nodeId, { animate = true } = {}) {
    const map = this.store.getActiveMap();
    if (!map || !this.layout || !map.nodes?.[nodeId]) return false;

    const bounds = computeSubtreeBounds(this.layout, map, nodeId);
    if (!bounds) {
      this.focusNode(nodeId);
      return false;
    }

    const maxZoom = bounds.count === 1 ? 1.85 : bounds.count <= 4 ? 1.58 : 1.38;
    this.fitBounds(bounds, {
      animate,
      maxZoom,
      minZoom: 0.45,
      padX: 72,
      padTop: 100,
      padBottom: 132,
    });

    // Brief visual spotlight on the framed branch & its sub-branches
    this.clearSpotlight();
    this.spotlightIds = new Set(bounds.nodeIds);
    for (const id of this.spotlightIds) {
      const nodeEl = this.nodesLayer.querySelector(`.map-node[data-node-id="${id}"]`);
      if (nodeEl) nodeEl.classList.add('is-branch-spotlight');
    }
    this.edgesSvg.querySelectorAll('.map-edge-path').forEach((edgeEl) => {
      if (this.spotlightIds.has(edgeEl.dataset.edgeFrom) && this.spotlightIds.has(edgeEl.dataset.edgeTo)) {
        edgeEl.classList.add('is-branch-spotlight');
      }
    });
    this.spotlightTimer = setTimeout(() => this.clearSpotlight(), 1700);
    return true;
  }

  focusNode(nodeId) {
    if (!this.layout || !this.layout.nodes[nodeId]) return;
    const item = this.layout.nodes[nodeId];
    const rect = this.viewportEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.worldEl.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)';
    setTimeout(() => {
      this.worldEl.style.transition = '';
    }, 260);
    this.panX = rect.width / 2 - item.x * this.zoom;
    this.panY = rect.height / 2 - item.y * this.zoom;
    this.applyTransform();
    this.renderMinimap();
  }

  applyTransform() {
    this.worldEl.style.transform = `translate(${this.panX.toFixed(1)}px, ${this.panY.toFixed(1)}px) scale(${this.zoom})`;
    const gridSize = 22 * this.zoom;
    this.viewportEl.style.backgroundSize = `${gridSize.toFixed(2)}px ${gridSize.toFixed(2)}px`;
    this.viewportEl.style.backgroundPosition = `${this.panX.toFixed(1)}px ${this.panY.toFixed(1)}px`;
    if (this.zoomLabelEl) {
      this.zoomLabelEl.textContent = `${Math.round(this.zoom * 100)}%`;
    }
  }

  ensureNodeVisible(nodeId, pad = 90) {
    if (!this.layout || !this.layout.nodes[nodeId]) return;
    const item = this.layout.nodes[nodeId];
    const rect = this.viewportEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const screenLeft = item.x * this.zoom + this.panX - (item.width * this.zoom) / 2;
    const screenRight = item.x * this.zoom + this.panX + (item.width * this.zoom) / 2;
    const screenTop = item.y * this.zoom + this.panY - (item.height * this.zoom) / 2;
    const screenBottom = item.y * this.zoom + this.panY + (item.height * this.zoom) / 2;

    let shiftX = 0;
    let shiftY = 0;
    if (screenRight > rect.width - pad) shiftX = rect.width - pad - screenRight;
    else if (screenLeft < pad) shiftX = pad - screenLeft;
    if (screenBottom > rect.height - pad - 60) shiftY = rect.height - pad - 60 - screenBottom;
    else if (screenTop < pad + 20) shiftY = pad + 20 - screenTop;

    if (Math.abs(shiftX) > 2 || Math.abs(shiftY) > 2) {
      this.worldEl.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      setTimeout(() => {
        this.worldEl.style.transition = '';
      }, 240);
      this.panX += shiftX;
      this.panY += shiftY;
      this.applyTransform();
      this.renderMinimap();
    }
  }

  startInlineEdit(nodeId) {
    const map = this.store.getActiveMap();
    if (!map || !map.nodes[nodeId]) return;
    this.editingNodeId = nodeId;
    this.render();
    this.ensureNodeVisible(nodeId, 84);
    requestAnimationFrame(() => {
      const input = this.nodesLayer.querySelector(`input.node-inline-input[data-node-id="${nodeId}"]`);
      if (input) {
        input.focus();
        input.select();
      }
    });
  }

  commitInlineEdit(nodeId, value) {
    if (this.editingNodeId !== nodeId) return;
    this.editingNodeId = null;
    const trimmed = (value || '').trim();
    if (trimmed) {
      this.store.updateNode(nodeId, { title: trimmed }, { recordHistory: true });
    } else {
      this.render();
    }
  }

  cancelInlineEdit() {
    if (!this.editingNodeId) return;
    this.editingNodeId = null;
    this.render();
  }

  render({ fit = false } = {}) {
    const map = this.store.getActiveMap();
    if (!map) return;

    const mapChanged = this.lastMapId !== map.id;
    if (mapChanged) {
      this.lastMapId = map.id;
      this.editingNodeId = null;
      this.revealedIds.clear();
      if (this.focusRootId) {
        this.focusRootId = null;
        this.onFocusInvalidated?.();
      }
    }

    if (this.focusRootId && !map.nodes[this.focusRootId]) {
      this.focusRootId = null;
      this.onFocusInvalidated?.();
    }

    this.layout = computeMapLayout(map, { focusRootId: this.focusRootId });
    const isFocusedSubtree = Boolean(this.layout.focusRootId);
    const blindRecall = Boolean(this.store.state.settings.blindRecall);

    // Render SVG Bézier edges
    this.edgesSvg.innerHTML = '';
    for (const edge of this.layout.edges) {
      const spotlighted = this.spotlightIds.has(edge.from) && this.spotlightIds.has(edge.to);
      const path = svgEl('path', {
        d: edge.d,
        fill: 'none',
        stroke: edge.color,
        'stroke-width': isFocusedSubtree ? '2.9' : '2.65',
        'stroke-linecap': 'round',
        'data-edge-from': edge.from,
        'data-edge-to': edge.to,
        class: spotlighted ? 'map-edge-path is-branch-spotlight' : 'map-edge-path',
      });
      this.edgesSvg.appendChild(path);
    }

    // Render nodes
    this.nodesLayer.innerHTML = '';
    const selectedId = map.selectedNodeId;
    const theme = this.store.state.settings.theme || 'cream-orange';
    const isDark = theme === 'dark' || theme === 'blue-black' || theme === 'orange-black';

    for (const item of Object.values(this.layout.nodes)) {
      const { node, depth, x, y, width, height, colorKey, hiddenCount, isFocusedRoot } = item;
      const isSelected = node.id === selectedId;
      const isEditing = node.id === this.editingNodeId;
      const isRoot = depth === 0;
      const palette = BRANCH_COLORS[colorKey] || BRANCH_COLORS.sage;

      // In Focus Branch mode, Blind Recall cloaks depth >= 1 children so you can recall the branch's sub-items!
      const cloakDepth = isFocusedSubtree ? 1 : 2;
      const isCloaked =
        blindRecall && depth >= cloakDepth && !isEditing && !this.revealedIds.has(node.id);

      const el = document.createElement('div');
      el.className = [
        'map-node',
        isRoot ? 'is-root' : depth === 1 ? 'is-branch' : 'is-leaf',
        isFocusedRoot ? 'is-focus-root' : '',
        isSelected ? 'is-selected' : '',
        this.spotlightIds.has(node.id) ? 'is-branch-spotlight' : '',
        node.mastery === 'mastered' ? 'is-mastered' : '',
        isCloaked ? 'is-cloaked' : '',
      ]
        .filter(Boolean)
        .join(' ');
      el.dataset.nodeId = node.id;
      el.style.left = `${(x - width / 2).toFixed(1)}px`;
      el.style.top = `${(y - height / 2).toFixed(1)}px`;
      el.style.width = `${width}px`;
      el.style.minHeight = `${height}px`;

      if (!isRoot || isFocusedRoot) {
        const bg = isDark
          ? depth <= 1 ? palette.darkBranchBg : palette.darkLeafBg
          : depth <= 1 ? palette.branchBg : palette.leafBg;
        const border = isDark
          ? depth <= 1 ? palette.darkBranchBorder : palette.darkLeafBorder
          : depth <= 1 ? palette.branchBorder : palette.leafBorder;
        el.style.setProperty('--node-bg', bg);
        el.style.setProperty('--node-border', border);
        el.style.setProperty('--node-accent', palette.line);
      }

      // Inner content
      const body = document.createElement('div');
      body.className = 'map-node-body';

      if (isRoot && !isFocusedRoot) {
        const mark = document.createElement('span');
        mark.className = 'root-brand-mark';
        mark.innerHTML = getGroveMarkSvg(24);
        body.appendChild(mark);
      } else if (isFocusedRoot) {
        const dot = document.createElement('span');
        dot.className = 'focus-root-dot';
        dot.style.background = palette.line;
        body.appendChild(dot);
      }

      if (isEditing) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'node-inline-input';
        input.dataset.nodeId = node.id;
        input.value = node.title;
        input.addEventListener('pointerdown', (e) => e.stopPropagation());
        input.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            this.commitInlineEdit(node.id, input.value);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            this.cancelInlineEdit();
          }
        });
        input.addEventListener('blur', () => {
          this.commitInlineEdit(node.id, input.value);
        });
        body.appendChild(input);
      } else {
        const label = document.createElement('span');
        label.className = 'map-node-title';
        label.textContent = isCloaked ? 'Click to recall' : node.title;
        body.appendChild(label);
      }

      el.appendChild(body);

      // Subtle definition dot when node has rich study info (and not map root)
      if ((!isRoot || isFocusedRoot) && !isCloaked && (node.definition || node.notes || node.example)) {
        const infoDot = document.createElement('span');
        infoDot.className = 'node-def-dot';
        infoDot.title = 'Has definition / study notes — click Details to view';
        el.appendChild(infoDot);
      }

      // Mastered check badge
      if (node.mastery === 'mastered' && !isCloaked) {
        const check = document.createElement('span');
        check.className = 'node-mastered-badge';
        check.title = 'Mastered concept';
        check.innerHTML = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M3.5 8.5L6.5 11.5L12.5 4.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        el.appendChild(check);
      }

      // Collapsed descendants badge
      if (hiddenCount > 0) {
        const collapsePill = document.createElement('button');
        collapsePill.type = 'button';
        collapsePill.className = `node-collapse-pill is-${item.side}`;
        collapsePill.title = `Show ${hiddenCount} hidden branch${hiddenCount > 1 ? 'es' : ''}`;
        collapsePill.textContent = `+${hiddenCount}`;
        collapsePill.addEventListener('pointerdown', (e) => e.stopPropagation());
        collapsePill.addEventListener('click', (e) => {
          e.stopPropagation();
          this.store.toggleNodeCollapse(node.id);
        });
        el.appendChild(collapsePill);
      }

      // Selected node floating "+ Add branch" button
      if (isSelected && !isEditing) {
        const addWrap = document.createElement('div');
        addWrap.className = 'node-add-anchor';
        addWrap.innerHTML = `
          <span class="node-add-tooltip">Add branch</span>
          <button type="button" class="node-add-btn" aria-label="Add branch" title="Add branch (Tab)">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M8 3.2V12.8M3.2 8H12.8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
          </button>
        `;
        const addBtn = addWrap.querySelector('.node-add-btn');
        addWrap.addEventListener('pointerdown', (e) => e.stopPropagation());
        addBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const created = this.store.addChildNode(node.id, 'New concept');
          if (created) {
            this.startInlineEdit(created.id);
          }
        });
        el.appendChild(addWrap);
      }

      // Pointer interactions on node
      el.addEventListener('pointerdown', (e) => this.handleNodePointerDown(e, node.id));
      el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (isCloaked) {
          this.revealedIds.add(node.id);
          this.render();
          return;
        }
        this.startInlineEdit(node.id);
      });

      this.nodesLayer.appendChild(el);
    }

    if (fit || mapChanged) {
      this.fitToView(false);
    } else {
      this.applyTransform();
      this.renderMinimap();
    }
  }

  handleNodePointerDown(e, nodeId) {
    if (e.button !== 0) return;
    if (this.tool === 'pan' || this.spaceHeld) return;
    if (this.editingNodeId === nodeId) return;
    e.stopPropagation();

    const map = this.store.getActiveMap();
    const node = map?.nodes?.[nodeId];
    if (!node) return;

    // Reveal cloaked node on click in Blind Recall mode
    const blindRecall = Boolean(this.store.state.settings.blindRecall);
    const layoutItem = this.layout?.nodes?.[nodeId];
    const cloakDepth = this.layout?.focusRootId ? 1 : 2;
    if (blindRecall && layoutItem && layoutItem.depth >= cloakDepth && !this.revealedIds.has(nodeId)) {
      this.revealedIds.add(nodeId);
      this.store.selectNode(nodeId);
      this.render();
      return;
    }

    this.store.selectNode(nodeId);

    this.dragState = {
      nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origDx: node.dx || 0,
      origDy: node.dy || 0,
      moved: false,
      dropTargetId: null,
      historyPushed: false,
    };

    const onMove = (ev) => {
      if (!this.dragState) return;
      const deltaX = ev.clientX - this.dragState.startClientX;
      const deltaY = ev.clientY - this.dragState.startClientY;
      if (!this.dragState.moved && Math.hypot(deltaX, deltaY) < 6) return;

      // Do not drag hoisted root off-center inside focus mode
      if (this.focusRootId && this.dragState.nodeId === this.focusRootId) return;

      if (!this.dragState.moved) {
        this.dragState.moved = true;
        if (!this.dragState.historyPushed) {
          this.store.pushHistory();
          this.dragState.historyPushed = true;
        }
        this.viewportEl.classList.add('is-dragging-node');
      }

      const activeMap = this.store.getActiveMap();
      const targetNode = activeMap?.nodes?.[this.dragState.nodeId];
      if (!targetNode) return;

      targetNode.dx = Math.round(this.dragState.origDx + deltaX / this.zoom);
      targetNode.dy = Math.round(this.dragState.origDy + deltaY / this.zoom);

      // Detect potential reparent drop target under pointer (non-root only)
      let hoverTargetId = null;
      if (this.dragState.nodeId !== activeMap.rootId && this.dragState.nodeId !== this.focusRootId) {
        const rect = this.viewportEl.getBoundingClientRect();
        const wx = (ev.clientX - rect.left - this.panX) / this.zoom;
        const wy = (ev.clientY - rect.top - this.panY) / this.zoom;
        for (const cand of Object.values(this.layout?.nodes || {})) {
          if (cand.id === this.dragState.nodeId) continue;
          if (cand.id === targetNode.parentId) continue;
          if (this.store.isDescendant(activeMap, this.dragState.nodeId, cand.id)) continue;
          if (
            wx >= cand.x - cand.width / 2 - 8 &&
            wx <= cand.x + cand.width / 2 + 8 &&
            wy >= cand.y - cand.height / 2 - 8 &&
            wy <= cand.y + cand.height / 2 + 8
          ) {
            hoverTargetId = cand.id;
            break;
          }
        }
      }
      this.dragState.dropTargetId = hoverTargetId;
      this.render();
      if (hoverTargetId) {
        const targetEl = this.nodesLayer.querySelector(`.map-node[data-node-id="${hoverTargetId}"]`);
        if (targetEl) targetEl.classList.add('is-drop-target');
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      this.viewportEl.classList.remove('is-dragging-node');
      if (!this.dragState) return;
      const st = this.dragState;
      this.dragState = null;

      if (st.moved) {
        if (st.dropTargetId) {
          const ok = this.store.reparentNode(st.nodeId, st.dropTargetId);
          if (ok) {
            const m = this.store.getActiveMap();
            const parentTitle = m?.nodes?.[st.dropTargetId]?.title || 'branch';
            this.onToast?.(`Moved branch under "${parentTitle}"`, { undo: true });
          }
        } else {
          this.store.persistSoon();
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  bindViewportEvents() {
    this.viewportEl.addEventListener('pointerdown', (e) => {
      if (e.button === 1 || this.tool === 'pan' || this.spaceHeld || e.target === this.viewportEl || e.target === this.edgesSvg) {
        if (e.button === 0 && this.tool === 'select' && !this.spaceHeld && !e.target.closest('.map-node')) {
          this.isPanning = true;
          this.panStart = {
            x: e.clientX,
            y: e.clientY,
            origPanX: this.panX,
            origPanY: this.panY,
            dragged: false,
          };
          this.viewportEl.classList.add('is-panning');
        } else if (this.tool === 'pan' || this.spaceHeld || e.button === 1) {
          e.preventDefault();
          this.isPanning = true;
          this.panStart = {
            x: e.clientX,
            y: e.clientY,
            origPanX: this.panX,
            origPanY: this.panY,
            dragged: true,
          };
          this.viewportEl.classList.add('is-panning');
        }
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.isPanning || !this.panStart) return;
      const dx = e.clientX - this.panStart.x;
      const dy = e.clientY - this.panStart.y;
      if (Math.hypot(dx, dy) > 4) this.panStart.dragged = true;
      this.panX = this.panStart.origPanX + dx;
      this.panY = this.panStart.origPanY + dy;
      this.applyTransform();
      this.renderMinimap();
    });

    window.addEventListener('pointerup', () => {
      if (!this.isPanning) return;
      const wasClick = this.panStart && !this.panStart.dragged;
      this.isPanning = false;
      this.panStart = null;
      this.viewportEl.classList.remove('is-panning');
      if (wasClick && this.editingNodeId) {
        this.cancelInlineEdit();
      }
    });

    // Smooth wheel zoom
    this.viewportEl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const factor = e.deltaY < 0 ? 1.07 : 0.93;
          this.setZoom(this.zoom * factor, e.clientX, e.clientY);
        } else if (Math.abs(e.deltaX) > 2) {
          this.panX -= e.deltaX;
          this.panY -= e.deltaY;
          this.applyTransform();
          this.renderMinimap();
        } else {
          const factor = e.deltaY < 0 ? 1.06 : 0.94;
          this.setZoom(this.zoom * factor, e.clientX, e.clientY);
        }
      },
      { passive: false },
    );
  }

  renderMinimap() {
    if (!this.minimapSvg || !this.layout) return;
    const { bounds, edges, nodes } = this.layout;
    const pad = 40;
    const minX = bounds.minX - pad;
    const minY = bounds.minY - pad;
    const worldW = Math.max(300, bounds.maxX - bounds.minX + pad * 2);
    const worldH = Math.max(200, bounds.maxY - bounds.minY + pad * 2);

    this.minimapSvg.setAttribute('viewBox', `${minX} ${minY} ${worldW} ${worldH}`);
    this.minimapSvg.innerHTML = '';

    for (const edge of edges) {
      this.minimapSvg.appendChild(
        svgEl('path', {
          d: edge.d,
          fill: 'none',
          stroke: edge.color,
          'stroke-width': '11',
          'stroke-linecap': 'round',
        }),
      );
    }

    for (const item of Object.values(nodes)) {
      const palette = BRANCH_COLORS[item.colorKey] || BRANCH_COLORS.sage;
      const fill = item.depth === 0 && !item.isFocusedRoot ? '#2D2C2A' : item.depth <= 1 ? palette.branchBg : palette.leafBg;
      const stroke = item.depth === 0 && !item.isFocusedRoot ? '#2D2C2A' : palette.branchBorder;
      this.minimapSvg.appendChild(
        svgEl('rect', {
          x: (item.x - item.width / 2).toFixed(1),
          y: (item.y - item.height / 2).toFixed(1),
          width: item.width,
          height: item.height,
          rx: 16,
          fill,
          stroke,
          'stroke-width': 6,
        }),
      );
    }

    const rect = this.viewportEl.getBoundingClientRect();
    if (rect.width && rect.height) {
      const vx = -this.panX / this.zoom;
      const vy = -this.panY / this.zoom;
      const vw = rect.width / this.zoom;
      const vh = rect.height / this.zoom;
      this.minimapSvg.appendChild(
        svgEl('rect', {
          x: vx.toFixed(1),
          y: vy.toFixed(1),
          width: vw.toFixed(1),
          height: vh.toFixed(1),
          rx: 14,
          fill: 'rgba(222, 91, 16, 0.08)',
          stroke: 'rgba(222, 91, 16, 0.52)',
          'stroke-width': 8,
        }),
      );
    }
  }

  bindMinimapEvents() {
    if (!this.minimapSvg) return;
    const panToClient = (e) => {
      if (!this.layout) return;
      const svgRect = this.minimapSvg.getBoundingClientRect();
      const vb = this.minimapSvg.viewBox.baseVal;
      if (!svgRect.width || !vb.width) return;
      const ratioX = (e.clientX - svgRect.left) / svgRect.width;
      const ratioY = (e.clientY - svgRect.top) / svgRect.height;
      const wx = vb.x + ratioX * vb.width;
      const wy = vb.y + ratioY * vb.height;
      const vpRect = this.viewportEl.getBoundingClientRect();
      this.panX = vpRect.width / 2 - wx * this.zoom;
      this.panY = vpRect.height / 2 - wy * this.zoom;
      this.applyTransform();
      this.renderMinimap();
    };

    this.minimapSvg.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.minimapDragging = true;
      panToClient(e);
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.minimapDragging) return;
      panToClient(e);
    });
    window.addEventListener('pointerup', () => {
      this.minimapDragging = false;
    });
  }

  exportSvgString() {
    if (!this.layout) return '';
    const { bounds, edges, nodes } = this.layout;
    const w = Math.round(bounds.maxX - bounds.minX);
    const h = Math.round(bounds.maxY - bounds.minY);
    const esc = (s) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const edgeMarkup = edges
      .map(
        (e) =>
          `<path d="${e.d}" fill="none" stroke="${e.color}" stroke-width="2.6" stroke-linecap="round"/>`,
      )
      .join('\n  ');

    const nodeMarkup = Object.values(nodes)
      .map((item) => {
        const palette = BRANCH_COLORS[item.colorKey] || BRANCH_COLORS.sage;
        const fill =
          item.depth === 0 && !item.isFocusedRoot ? '#2A2927' : item.depth <= 1 ? palette.branchBg : palette.leafBg;
        const stroke =
          item.depth === 0 && !item.isFocusedRoot ? '#2A2927' : item.depth <= 1 ? palette.branchBorder : palette.leafBorder;
        const textFill = item.depth === 0 && !item.isFocusedRoot ? '#FFFFFF' : '#1E1D1A';
        const fontSize = item.depth === 0 ? 18 : 14;
        const x = (item.x - item.width / 2).toFixed(1);
        const y = (item.y - item.height / 2).toFixed(1);
        const lines = item.lines || [item.node.title];
        const lineH = fontSize + 5;
        const startY = item.y - ((lines.length - 1) * lineH) / 2 + fontSize * 0.35;
        const tspans = lines
          .map(
            (ln, idx) =>
              `<text x="${item.x.toFixed(1)}" y="${(startY + idx * lineH).toFixed(1)}" text-anchor="middle" fill="${textFill}" font-family="Inter, -apple-system, sans-serif" font-size="${fontSize}" font-weight="${item.depth <= 1 ? 600 : 500}">${esc(ln)}</text>`,
          )
          .join('');
        return `<g><rect x="${x}" y="${y}" width="${item.width}" height="${item.height}" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>${tspans}</g>`;
      })
      .join('\n  ');

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds.minX} ${bounds.minY} ${w} ${h}" width="${w}" height="${h}">
  <rect x="${bounds.minX}" y="${bounds.minY}" width="${w}" height="${h}" fill="#FAF8F4"/>
  ${edgeMarkup}
  ${nodeMarkup}
</svg>`;
  }
}
