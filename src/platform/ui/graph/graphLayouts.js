export const ROLE_COLORS = {
  hub: "#7c3aed",
  bridge: "#0891b2",
  root: "#2563eb",
  leaf: "#059669",
  isolated: "#64748b",
  normal: "#475569",
};

export const GROUP_PALETTE = [
  { bg: "rgba(59, 130, 246, 0.08)", border: "rgba(59, 130, 246, 0.35)" },
  { bg: "rgba(124, 58, 237, 0.08)", border: "rgba(124, 58, 237, 0.35)" },
  { bg: "rgba(16, 185, 129, 0.08)", border: "rgba(16, 185, 129, 0.35)" },
  { bg: "rgba(245, 158, 11, 0.08)", border: "rgba(245, 158, 11, 0.35)" },
  { bg: "rgba(6, 182, 212, 0.08)", border: "rgba(6, 182, 212, 0.35)" },
  { bg: "rgba(236, 72, 153, 0.08)", border: "rgba(236, 72, 153, 0.35)" },
];

export const GRAPH_EXPORT_FORMATS = [
  {
    id: "graphml",
    label: "GraphML 1.0 (Gephi / Cytoscape)",
    ext: "graphml",
    icon: "fa-solid fa-diagram-project",
  },
  {
    id: "graphql",
    label: "GraphQL SDL",
    ext: "graphql",
    icon: "fa-solid fa-code",
  },
  {
    id: "pgq",
    label: "ISO SQL:2023 SQL/PGQ",
    ext: "pgq.sql",
    icon: "fa-solid fa-share-nodes",
  },
];

export function computeGraphLayout(
  nodes,
  edges,
  mode,
  isTableCards,
  groupKeyByNodeId = null,
) {
  const map = new Map();
  const count = nodes.length;
  if (count === 0) return map;

  const spacingX = isTableCards ? 280 : 190;
  const spacingY = isTableCards ? 210 : 140;
  const cx = 560;
  const cy = 340;

  // Cluster-aware non-overlapping layout when grouping is active
  if (groupKeyByNodeId && groupKeyByNodeId.size > 0) {
    const groups = new Map();
    nodes.forEach((n) => {
      const key = groupKeyByNodeId.get(n.id) || "Other";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(n);
    });

    const sortedGroups = Array.from(groups.entries()).sort(
      (a, b) => b[1].length - a[1].length,
    );
    const cellW = isTableCards ? 270 : 175;
    const cellH = isTableCards ? 210 : 125;
    const groupPadX = 110;
    const groupPadY = 120;
    const maxRowWidth = Math.max(
      1200,
      Math.ceil(Math.sqrt(count)) * cellW * 1.4,
    );

    let cursorX = 120;
    let cursorY = 120;
    let rowMaxH = 0;

    sortedGroups.forEach(([, groupNodes]) => {
      const gCount = groupNodes.length;
      const gCols = Math.max(1, Math.ceil(Math.sqrt(gCount)));
      const gRows = Math.ceil(gCount / gCols);
      const gWidth = Math.max(cellW, gCols * cellW);
      const gHeight = Math.max(cellH, gRows * cellH);

      if (cursorX > 120 && cursorX + gWidth > maxRowWidth) {
        cursorX = 120;
        cursorY += rowMaxH + groupPadY;
        rowMaxH = 0;
      }

      groupNodes.forEach((n, idx) => {
        const col = idx % gCols;
        const row = Math.floor(idx / gCols);
        map.set(n.id, {
          x: cursorX + col * cellW + cellW / 2,
          y: cursorY + row * cellH + cellH / 2,
        });
      });

      cursorX += gWidth + groupPadX;
      rowMaxH = Math.max(rowMaxH, gHeight);
    });

    return map;
  }

  if (mode === "grid") {
    const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
    nodes.forEach((n, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      map.set(n.id, {
        x: 160 + col * spacingX,
        y: 140 + row * spacingY,
      });
    });
    return map;
  }

  if (mode === "circular") {
    const r = Math.max(190, count * (isTableCards ? 48 : 30));
    nodes.forEach((n, i) => {
      const angle = (2 * Math.PI * i) / count - Math.PI / 2;
      map.set(n.id, {
        x: cx + r * Math.cos(angle),
        y: cy + r * 0.78 * Math.sin(angle),
      });
    });
    return map;
  }

  if (mode === "hierarchy") {
    const inDeg = new Map(nodes.map((n) => [n.id, 0]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    edges.forEach((e) => {
      if (adj.has(e.toTableId) && inDeg.has(e.fromTableId)) {
        adj.get(e.toTableId).push(e.fromTableId);
        inDeg.set(e.fromTableId, (inDeg.get(e.fromTableId) || 0) + 1);
      }
    });

    const layers = [];
    const visited = new Set();
    let frontier = nodes
      .filter((n) => (inDeg.get(n.id) || 0) === 0)
      .map((n) => n.id);
    if (frontier.length === 0) frontier = [nodes[0].id];

    while (visited.size < count) {
      const layer = frontier.filter((id) => !visited.has(id));
      if (layer.length === 0) {
        const remaining = nodes
          .filter((n) => !visited.has(n.id))
          .map((n) => n.id);
        layers.push(remaining);
        remaining.forEach((id) => visited.add(id));
        break;
      }
      layers.push(layer);
      layer.forEach((id) => visited.add(id));
      const next = [];
      layer.forEach((id) => {
        (adj.get(id) || []).forEach((child) => {
          if (!visited.has(child) && !next.includes(child)) next.push(child);
        });
      });
      frontier = next;
    }

    layers.forEach((layer, rowIdx) => {
      const rowWidth = (layer.length - 1) * spacingX;
      const startX = cx - rowWidth / 2;
      layer.forEach((id, colIdx) => {
        map.set(id, {
          x: startX + colIdx * spacingX,
          y: 120 + rowIdx * spacingY,
        });
      });
    });
    return map;
  }

  // Default: Radial (Hubs in inner ring, others on outer concentric ring)
  const sorted = [...nodes].sort((a, b) => b.totalDegree - a.totalDegree);
  if (count === 1) {
    map.set(sorted[0].id, { x: cx, y: cy });
    return map;
  }
  const innerCount = count >= 5 ? Math.min(3, Math.ceil(count / 4)) : 0;
  const inner = sorted.slice(0, innerCount);
  const outer = sorted.slice(innerCount);

  inner.forEach((n, i) => {
    const angle = (2 * Math.PI * i) / inner.length - Math.PI / 2;
    const r = inner.length === 1 ? 0 : isTableCards ? 230 : 110;
    map.set(n.id, {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    });
  });

  const rx = Math.max(
    isTableCards ? 460 : 250,
    outer.length * (isTableCards ? 76 : 30),
  );
  const ry = Math.max(
    isTableCards ? 360 : 195,
    outer.length * (isTableCards ? 62 : 24),
  );
  outer.forEach((n, i) => {
    const angle = (2 * Math.PI * i) / outer.length - Math.PI / 2;
    map.set(n.id, {
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    });
  });

  return map;
}

export function getNeighborhood(centerId, edges, maxHops) {
  const included = new Set([centerId]);
  let frontier = [centerId];
  for (let hop = 0; hop < maxHops; hop += 1) {
    const next = [];
    frontier.forEach((id) => {
      edges.forEach((e) => {
        if (e.fromTableId === id && !included.has(e.toTableId)) {
          included.add(e.toTableId);
          next.push(e.toTableId);
        } else if (e.toTableId === id && !included.has(e.fromTableId)) {
          included.add(e.fromTableId);
          next.push(e.fromTableId);
        }
      });
    });
    frontier = next;
    if (frontier.length === 0) break;
  }
  return included;
}

/**
 * Resolves CSS custom properties (var(--...)) and fits the SVG viewBox to the
 * exact bounding box of all visible graph nodes and clusters so exported SVG
 * and PNG files render identically in external viewers without clipping.
 */
export function buildStandaloneGraphSvg(
  svgElement,
  {
    visibleNodes = [],
    nodePositions = new Map(),
    clusters = [],
    isTableCards = false,
  },
) {
  if (!svgElement) return null;

  const rootStyle = window.getComputedStyle(document.documentElement);
  const bodyStyle = window.getComputedStyle(document.body);
  const resolveVar = (val) => {
    if (!val || typeof val !== "string" || !val.includes("var(")) return val;
    return val.replace(
      /var\((--[^,)]+)(?:,\s*([^)]+))?\)/g,
      (_, name, fallback) => {
        const computed =
          rootStyle.getPropertyValue(name).trim() ||
          bodyStyle.getPropertyValue(name).trim();
        return computed || (fallback ? fallback.trim() : "#334155");
      },
    );
  };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const halfW = isTableCards ? 125 : 85;
  const halfH = isTableCards ? 115 : 58;

  visibleNodes.forEach((n) => {
    const p = nodePositions.get(n.id);
    if (!p) return;
    minX = Math.min(minX, p.x - halfW);
    maxX = Math.max(maxX, p.x + halfW);
    minY = Math.min(minY, p.y - halfH);
    maxY = Math.max(maxY, p.y + halfH);
  });

  clusters.forEach((c) => {
    minX = Math.min(minX, c.x);
    minY = Math.min(minY, c.y);
    maxX = Math.max(maxX, c.x + c.width);
    maxY = Math.max(maxY, c.y + c.height);
  });

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1200;
    maxY = 800;
  }

  const pad = 48;
  const vbX = Math.floor(minX - pad);
  const vbY = Math.floor(minY - pad);
  const vbW = Math.max(400, Math.ceil(maxX - minX + pad * 2));
  const vbH = Math.max(300, Math.ceil(maxY - minY + pad * 2));

  const clone = svgElement.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(vbW));
  clone.setAttribute("height", String(vbH));
  clone.setAttribute("viewBox", `${vbX} ${vbY} ${vbW} ${vbH}`);
  clone.removeAttribute("class");
  clone.setAttribute(
    "style",
    "font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;",
  );

  // Reset the interactive pan/zoom transform on the main viewport <g>
  const viewportGroup = clone.querySelector("g[transform]");
  if (viewportGroup) {
    viewportGroup.removeAttribute("transform");
  }

  // Insert solid theme background rect
  const bgFill =
    resolveVar("var(--semi-color-bg-0)") ||
    bodyStyle.backgroundColor ||
    "#ffffff";
  const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bgRect.setAttribute("x", String(vbX));
  bgRect.setAttribute("y", String(vbY));
  bgRect.setAttribute("width", String(vbW));
  bgRect.setAttribute("height", String(vbH));
  bgRect.setAttribute("fill", bgFill);
  const defs = clone.querySelector("defs");
  if (defs && defs.nextSibling) {
    clone.insertBefore(bgRect, defs.nextSibling);
  } else {
    clone.insertBefore(bgRect, clone.firstChild);
  }

  // Inline-resolve all CSS variables in attributes & styles
  const allEls = [clone, ...clone.querySelectorAll("*")];
  allEls.forEach((el) => {
    for (const attr of ["fill", "stroke", "color", "stop-color", "style"]) {
      const val = el.getAttribute(attr);
      if (val && val.includes("var(")) {
        el.setAttribute(attr, resolveVar(val));
      }
    }
  });

  const serializer = new XMLSerializer();
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(clone)}`;
  return { xml, width: vbW, height: vbH };
}
