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

export function computeGraphLayout(nodes, edges, mode, isTableCards) {
  const map = new Map();
  const count = nodes.length;
  if (count === 0) return map;

  const spacingX = isTableCards ? 280 : 190;
  const spacingY = isTableCards ? 210 : 140;
  const cx = 560;
  const cy = 340;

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
    const r = inner.length === 1 ? 0 : isTableCards ? 155 : 105;
    map.set(n.id, {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    });
  });

  const rx = Math.max(250, outer.length * (isTableCards ? 44 : 28));
  const ry = Math.max(195, outer.length * (isTableCards ? 34 : 22));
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
