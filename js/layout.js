import { BRANCH_COLORS } from './data.js';

// Radial-horizontal balanced mind-map layout engine (with branch/sub-branch focus hoisting)

const LEVEL_H_GAP = 64;
const ROOT_H_GAP = 72;
const LEAF_V_GAP = 22;
const BRANCH_V_GAP = 42;

function wrapLines(text, maxChars) {
  const words = (text || 'Untitled').trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if ((current + ' ' + w).length <= maxChars) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : ['Untitled'];
}

export function measureNodeBox(node, depth) {
  const title = (node.title || 'Untitled').trim();
  if (depth === 0) {
    const lines = wrapLines(title, 15);
    const longest = Math.max(...lines.map((l) => l.length), 8);
    const width = Math.max(198, Math.min(284, longest * 10.6 + 68));
    const height = Math.max(66, lines.length * 24 + 28);
    return { width: Math.round(width), height: Math.round(height), lines };
  }

  if (depth === 1) {
    const lines = wrapLines(title, 18);
    const longest = Math.max(...lines.map((l) => l.length), 7);
    const width = Math.max(122, Math.min(204, longest * 8.6 + 40));
    const height = Math.max(46, lines.length * 20 + 24);
    return { width: Math.round(width), height: Math.round(height), lines };
  }

  const lines = wrapLines(title, 16);
  const longest = Math.max(...lines.map((l) => l.length), 6);
  const width = Math.max(118, Math.min(198, longest * 8.1 + 36));
  const height = Math.max(46, lines.length * 19 + 22);
  return { width: Math.round(width), height: Math.round(height), lines };
}

function resolveInheritedColor(map, nodeId) {
  let cur = map?.nodes?.[nodeId];
  while (cur) {
    if (cur.color) return cur.color;
    cur = cur.parentId ? map.nodes[cur.parentId] : null;
  }
  return 'sage';
}

export function getSubtreeNodeIds(map, rootNodeId) {
  if (!map || !map.nodes || !map.nodes[rootNodeId]) return [];
  const ids = [];
  const stack = [rootNodeId];
  const seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (!id || seen.has(id) || !map.nodes[id]) continue;
    seen.add(id);
    ids.push(id);
    const kids = map.nodes[id].children || [];
    for (let i = kids.length - 1; i >= 0; i -= 1) {
      stack.push(kids[i]);
    }
  }
  return ids;
}

export function computeSubtreeBounds(layout, map, rootNodeId) {
  if (!layout || !layout.nodes || !map || !map.nodes?.[rootNodeId]) return null;
  const subtreeIds = getSubtreeNodeIds(map, rootNodeId);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const id of subtreeIds) {
    const item = layout.nodes[id];
    if (!item) continue;
    minX = Math.min(minX, item.x - item.width / 2);
    maxX = Math.max(maxX, item.x + item.width / 2);
    minY = Math.min(minY, item.y - item.height / 2);
    maxY = Math.max(maxY, item.y + item.height / 2);
    count += 1;
  }

  if (!count || !isFinite(minX)) return null;
  return {
    minX: minX - 36,
    maxX: maxX + 36,
    minY: minY - 36,
    maxY: maxY + 36,
    count,
    nodeIds: subtreeIds.filter((id) => Boolean(layout.nodes[id])),
  };
}

export function computeMapLayout(map, { focusRootId = null } = {}) {
  if (!map || !map.nodes || !map.nodes[map.rootId]) {
    return {
      nodes: {},
      edges: [],
      focusRootId: null,
      bounds: { minX: -200, maxX: 200, minY: -120, maxY: 120 },
    };
  }

  const effectiveRootId =
    focusRootId && map.nodes[focusRootId] ? focusRootId : map.rootId;
  const isFocusedSubtree = effectiveRootId !== map.rootId;
  const root = map.nodes[effectiveRootId];
  const rootBox = measureNodeBox(root, 0);
  const rootColorKey = isFocusedSubtree
    ? resolveInheritedColor(map, effectiveRootId)
    : 'charcoal';

  const layoutNodes = {};
  const edges = [];

  // Measure every visible node & compute subtree height
  const subtreeHeight = {};
  const boxes = {};

  function measureSubtree(nodeId, depth) {
    const node = map.nodes[nodeId];
    if (!node) return 0;
    const box = measureNodeBox(node, depth);
    boxes[nodeId] = box;

    if (node.collapsed || !node.children || !node.children.length) {
      subtreeHeight[nodeId] = box.height;
      return box.height;
    }

    const visibleChildren = node.children.filter((cid) => Boolean(map.nodes[cid]));
    if (!visibleChildren.length) {
      subtreeHeight[nodeId] = box.height;
      return box.height;
    }

    const gap = depth === 0 ? BRANCH_V_GAP : LEAF_V_GAP;
    let total = 0;
    visibleChildren.forEach((cid, idx) => {
      total += measureSubtree(cid, depth + 1);
      if (idx > 0) total += gap;
    });

    subtreeHeight[nodeId] = Math.max(box.height, total);
    return subtreeHeight[nodeId];
  }

  // Partition effective root's direct children into left and right sides
  const directChildren = (root.children || []).filter((cid) => Boolean(map.nodes[cid]));
  const leftIds = [];
  const rightIds = [];

  if (isFocusedSubtree) {
    // Clean spatial ergonomics when isolated:
    // 1-2 children flow neatly left-to-right; 3+ children radiate symmetrically to fill widescreen space!
    if (directChildren.length <= 2) {
      rightIds.push(...directChildren);
    } else {
      const splitAt = Math.ceil(directChildren.length / 2);
      rightIds.push(...directChildren.slice(0, splitAt));
      leftIds.push(...directChildren.slice(splitAt));
    }
  } else {
    directChildren.forEach((cid, i) => {
      const child = map.nodes[cid];
      if (child.side === 'left') leftIds.push(cid);
      else if (child.side === 'right') rightIds.push(cid);
      else if (i % 2 === 0) leftIds.push(cid);
      else rightIds.push(cid);
    });
  }

  boxes[root.id] = rootBox;
  leftIds.forEach((cid) => measureSubtree(cid, 1));
  rightIds.forEach((cid) => measureSubtree(cid, 1));

  // Place effective root centered at (0, 0) (in focus mode always center cleanly without map-level drag drift)
  const rootX = isFocusedSubtree ? 0 : root.dx || 0;
  const rootY = isFocusedSubtree ? 0 : root.dy || 0;
  const rootCollapsed = !isFocusedSubtree && Boolean(root.collapsed);

  layoutNodes[root.id] = {
    id: root.id,
    node: root,
    depth: 0,
    side: 'center',
    colorKey: rootColorKey,
    isFocusedRoot: isFocusedSubtree,
    x: rootX,
    y: rootY,
    width: rootBox.width,
    height: rootBox.height,
    lines: rootBox.lines,
    hiddenCount: rootCollapsed ? countDescendants(map, root.id) : 0,
  };

  function placeSubtree(nodeId, depth, side, colorKey, anchorEdgeX, centerY) {
    const node = map.nodes[nodeId];
    const box = boxes[nodeId];
    if (!node || !box) return;

    const resolvedColor = node.color || colorKey || 'sage';
    const baseCenterX =
      side === 'right'
        ? anchorEdgeX + box.width / 2
        : anchorEdgeX - box.width / 2;

    const x = baseCenterX + (node.dx || 0);
    const y = centerY + (node.dy || 0);

    layoutNodes[nodeId] = {
      id: nodeId,
      node,
      depth,
      side,
      colorKey: resolvedColor,
      isFocusedRoot: false,
      x,
      y,
      width: box.width,
      height: box.height,
      lines: box.lines,
      hiddenCount: node.collapsed ? countDescendants(map, nodeId) : 0,
    };

    if (node.collapsed || !node.children || !node.children.length) return;
    const kids = node.children.filter((cid) => Boolean(map.nodes[cid]));
    if (!kids.length) return;

    const gap = LEAF_V_GAP;
    let totalH = 0;
    kids.forEach((cid, i) => {
      totalH += subtreeHeight[cid];
      if (i > 0) totalH += gap;
    });

    let cursorY = y - totalH / 2;
    const nextAnchorEdgeX =
      side === 'right'
        ? x + box.width / 2 + LEVEL_H_GAP
        : x - box.width / 2 - LEVEL_H_GAP;

    for (const cid of kids) {
      const h = subtreeHeight[cid];
      const childCenterY = cursorY + h / 2;
      placeSubtree(cid, depth + 1, side, resolvedColor, nextAnchorEdgeX, childCenterY);
      cursorY += h + gap;
    }
  }

  function layoutSide(ids, side) {
    if (!ids.length || rootCollapsed) return;
    const gap = isFocusedSubtree ? Math.max(LEAF_V_GAP + 6, 28) : BRANCH_V_GAP;
    let totalH = 0;
    ids.forEach((cid, i) => {
      totalH += subtreeHeight[cid];
      if (i > 0) totalH += gap;
    });

    let cursorY = rootY - totalH / 2;
    const startAnchorX =
      side === 'right'
        ? rootX + rootBox.width / 2 + ROOT_H_GAP
        : rootX - rootBox.width / 2 - ROOT_H_GAP;

    for (const cid of ids) {
      const h = subtreeHeight[cid];
      const childCenterY = cursorY + h / 2;
      const colorKey = map.nodes[cid]?.color || (isFocusedSubtree ? rootColorKey : 'sage');
      placeSubtree(cid, 1, side, colorKey, startAnchorX, childCenterY);
      cursorY += h + gap;
    }
  }

  layoutSide(leftIds, 'left');
  layoutSide(rightIds, 'right');

  // Build smooth cubic Bézier edges between parent and every placed child
  for (const item of Object.values(layoutNodes)) {
    const parentId = item.node.parentId;
    if (!parentId || !layoutNodes[parentId]) continue;
    const parent = layoutNodes[parentId];
    const palette = BRANCH_COLORS[item.colorKey] || BRANCH_COLORS.sage;

    let x1, y1, x2, y2;
    if (item.side === 'right') {
      x1 = parent.x + parent.width / 2;
      y1 = parent.y;
      x2 = item.x - item.width / 2;
      y2 = item.y;
    } else {
      x1 = parent.x - parent.width / 2;
      y1 = parent.y;
      x2 = item.x + item.width / 2;
      y2 = item.y;
    }

    if (parent.depth === 0) {
      const offsetY = Math.max(-14, Math.min(14, (y2 - y1) * 0.12));
      y1 += offsetY;
      x1 += item.side === 'right' ? -4 : 4;
    }

    const dx = Math.abs(x2 - x1);
    const bend = Math.max(26, dx * 0.52);
    const c1x = item.side === 'right' ? x1 + bend : x1 - bend;
    const c2x = item.side === 'right' ? x2 - bend : x2 + bend;

    edges.push({
      id: `${parentId}->${item.id}`,
      from: parentId,
      to: item.id,
      color: palette.line,
      d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${y1.toFixed(1)}, ${c2x.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    });
  }

  // Compute world bounds for Fit-to-View & Minimap
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of Object.values(layoutNodes)) {
    minX = Math.min(minX, n.x - n.width / 2);
    maxX = Math.max(maxX, n.x + n.width / 2);
    minY = Math.min(minY, n.y - n.height / 2);
    maxY = Math.max(maxY, n.y + n.height / 2);
  }
  if (!isFinite(minX)) {
    minX = -200;
    maxX = 200;
    minY = -120;
    maxY = 120;
  }

  return {
    nodes: layoutNodes,
    edges,
    focusRootId: isFocusedSubtree ? effectiveRootId : null,
    bounds: {
      minX: minX - 60,
      maxX: maxX + 60,
      minY: minY - 60,
      maxY: maxY + 60,
    },
  };
}

export function countDescendants(map, nodeId) {
  const node = map.nodes[nodeId];
  if (!node || !node.children) return 0;
  let count = 0;
  for (const cid of node.children) {
    if (map.nodes[cid]) {
      count += 1 + countDescendants(map, cid);
    }
  }
  return count;
}
