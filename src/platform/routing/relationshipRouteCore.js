export const DEFAULT_STUB = 24;
export const DEFAULT_RADIUS = 10;
export const SNAP_EPSILON = 4;

/**
 * Reconstructs a strictly orthogonal polyline from fixed endpoints and stored
 * interior waypoints. Guarantees:
 * - first segment (start -> W[0]) is horizontal
 * - last segment (W[last] -> end) is horizontal
 * - intermediate segments strictly alternate V, H, V, ...
 */
export function resolveOrthogonalPolyline(start, end, waypoints) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) {
    return null;
  }

  const valid = waypoints
    .filter(
      (p) =>
        p &&
        typeof p.x === "number" &&
        typeof p.y === "number" &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y),
    )
    .map((p) => ({ x: p.x, y: p.y }));

  if (valid.length < 2) return null;

  const interior =
    valid.length % 2 === 0
      ? valid
      : [...valid, { x: valid[valid.length - 1].x, y: end.y }];

  interior[0].y = start.y;
  interior[interior.length - 1].y = end.y;

  for (let i = 0; i < interior.length - 1; i++) {
    if (i % 2 === 0) {
      interior[i + 1].x = interior[i].x;
    } else {
      interior[i + 1].y = interior[i].y;
    }
  }

  return [{ x: start.x, y: start.y }, ...interior, { x: end.x, y: end.y }];
}

/**
 * Builds an SVG path string with smooth quadratic rounded corners for any
 * orthogonal polyline `[P0, P1, ..., Pn]`.
 */
export function buildRoundedOrthogonalPath(points, radius = DEFAULT_RADIUS) {
  if (!points || points.length < 2) return "";
  if (points.length === 2) {
    const [a, b] = points;
    const by = Math.abs(a.y - b.y) < 0.01 ? b.y + 0.1 : b.y;
    return `M ${a.x} ${a.y} L ${b.x} ${by}`;
  }

  const cmds = [`M ${points[0].x} ${points[0].y}`];

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 0.5 || len2 < 0.5) {
      cmds.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const u1x = v1x / len1;
    const u1y = v1y / len1;
    const u2x = v2x / len2;
    const u2y = v2y / len2;

    const cross = Math.abs(u1x * u2y - u1y * u2x);
    if (cross < 0.01) {
      cmds.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const cr = Math.min(radius, len1 / 2, len2 / 2);
    if (cr <= 0.5) {
      cmds.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const inX = curr.x - u1x * cr;
    const inY = curr.y - u1y * cr;
    const outX = curr.x + u2x * cr;
    const outY = curr.y + u2y * cr;

    cmds.push(`L ${inX} ${inY}`);
    cmds.push(`Q ${curr.x} ${curr.y} ${outX} ${outY}`);
  }

  const last = points[points.length - 1];
  cmds.push(`L ${last.x} ${last.y}`);
  return cmds.join(" ");
}

/**
 * Extracts editable segments with exact orientation and directional resize cursor:
 * - Horizontal line segment -> vertical resize cursor (`ns-resize`)
 * - Vertical line segment   -> horizontal resize cursor (`ew-resize`)
 */
export function extractEditableSegments(points) {
  if (!points || points.length < 2) return [];
  const segments = [];

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 4) continue;

    const orientation =
      Math.abs(dy) <= Math.abs(dx) ? "horizontal" : "vertical";
    const cursor = orientation === "horizontal" ? "ns-resize" : "ew-resize";

    segments.push({
      index: i,
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
      length,
      orientation,
      cursor,
    });
  }

  return segments;
}

/**
 * Applies an orthogonal drag to segment `segIndex` toward `targetPos = { x, y }`.
 * - Vertical segments move horizontally along X.
 * - Horizontal segments move vertically along Y; if attached directly to a table
 *   endpoint, a clean orthogonal stub is automatically inserted so the anchor
 *   remains glued to the table column.
 */
export function dragOrthogonalSegment(
  points,
  segIndex,
  targetPos,
  startDir = 1,
  endDir = -1,
  stubLength = DEFAULT_STUB,
) {
  if (!points || segIndex < 0 || segIndex >= points.length - 1) {
    return { points: points ?? [], activeSegIndex: segIndex };
  }

  const next = points.map((p) => ({ x: p.x, y: p.y }));
  const n = next.length - 1;
  const a = next[segIndex];
  const b = next[segIndex + 1];
  const isHorizontal = Math.abs(b.y - a.y) <= Math.abs(b.x - a.x);

  if (!isHorizontal) {
    const newX = Math.round(targetPos.x);
    if (segIndex > 0 && segIndex < n) {
      next[segIndex].x = newX;
      next[segIndex + 1].x = newX;
    }
    return { points: next, activeSegIndex: segIndex };
  }

  const newY = Math.round(targetPos.y);

  if (segIndex > 0 && segIndex < n - 1) {
    next[segIndex].y = newY;
    next[segIndex + 1].y = newY;
    return { points: next, activeSegIndex: segIndex };
  }

  if (n === 1) {
    if (Math.abs(newY - a.y) < 2) {
      return { points: next, activeSegIndex: 0 };
    }
    const span = Math.abs(b.x - a.x);
    const s = Math.min(stubLength, Math.max(12, span / 4));
    const stubStartX = Math.round(a.x + startDir * s);
    const stubEndX = Math.round(b.x + endDir * s);
    return {
      points: [
        { x: a.x, y: a.y },
        { x: stubStartX, y: a.y },
        { x: stubStartX, y: newY },
        { x: stubEndX, y: newY },
        { x: stubEndX, y: b.y },
        { x: b.x, y: b.y },
      ],
      activeSegIndex: 2,
    };
  }

  if (segIndex === 0) {
    if (Math.abs(newY - a.y) < 2) {
      return { points: next, activeSegIndex: 0 };
    }
    const dx = b.x - a.x;
    const stubX =
      Math.abs(dx) >= stubLength * 2
        ? Math.round(a.x + Math.sign(dx || startDir) * stubLength)
        : Math.round(a.x + startDir * stubLength);
    const tail = next.slice(1);
    tail[0] = { x: tail[0].x, y: newY };
    return {
      points: [
        { x: a.x, y: a.y },
        { x: stubX, y: a.y },
        { x: stubX, y: newY },
        ...tail,
      ],
      activeSegIndex: 2,
    };
  }

  if (Math.abs(newY - b.y) < 2) {
    return { points: next, activeSegIndex: segIndex };
  }
  const dx = b.x - a.x;
  const stubX =
    Math.abs(dx) >= stubLength * 2
      ? Math.round(b.x - Math.sign(dx || -endDir) * stubLength)
      : Math.round(b.x + endDir * stubLength);
  const head = next.slice(0, n);
  head[n - 1] = { x: head[n - 1].x, y: newY };
  return {
    points: [
      ...head,
      { x: stubX, y: newY },
      { x: stubX, y: b.y },
      { x: b.x, y: b.y },
    ],
    activeSegIndex: n - 1,
  };
}

/**
 * Simplifies redundant collinear/micro-jog bends and extracts the minimal
 * interior waypoints array ready for persistence.
 */
export function simplifyOrthogonalWaypoints(points, epsilon = SNAP_EPSILON) {
  if (!points || points.length <= 2) return [];

  const pts = points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));

  let changed = true;
  let guard = 0;
  while (changed && guard < 20) {
    changed = false;
    guard++;

    for (let i = 1; i < pts.length - 2; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < epsilon) {
        if (i === 1) {
          pts[i + 1].y = pts[0].y;
        } else if (i + 1 === pts.length - 2) {
          pts[i].y = pts[pts.length - 1].y;
        }
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
    if (changed) continue;

    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const next = pts[i + 1];
      const sameX =
        Math.abs(prev.x - curr.x) <= epsilon &&
        Math.abs(curr.x - next.x) <= epsilon;
      const sameY =
        Math.abs(prev.y - curr.y) <= epsilon &&
        Math.abs(curr.y - next.y) <= epsilon;
      if (sameX || sameY) {
        if (sameX) next.x = prev.x;
        if (sameY) next.y = prev.y;
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }

  const interior = pts.slice(1, -1);
  if (interior.length < 2) return [];

  const normalized = resolveOrthogonalPolyline(
    pts[0],
    pts[pts.length - 1],
    interior,
  );
  return normalized ? normalized.slice(1, -1) : [];
}
