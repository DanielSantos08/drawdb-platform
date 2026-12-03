import { tableFieldHeight, tableHeaderHeight } from "../../data/constants";
import {
  getCommentHeight,
  getFieldOffsetY,
  getTableWidth,
} from "../../utils/utils";
import {
  DEFAULT_RADIUS,
  DEFAULT_STUB,
  buildRoundedOrthogonalPath,
  dragOrthogonalSegment,
  extractEditableSegments,
  resolveOrthogonalPolyline,
  simplifyOrthogonalWaypoints,
} from "./relationshipRouteCore";

export {
  buildRoundedOrthogonalPath,
  dragOrthogonalSegment,
  extractEditableSegments,
  resolveOrthogonalPolyline,
  simplifyOrthogonalWaypoints,
};

function getAnchorY(table, fieldIndex, tableWidth, showComments) {
  return (
    table.y +
    getFieldOffsetY(table.fields ?? [], fieldIndex, tableWidth, showComments) +
    tableHeaderHeight +
    getCommentHeight(table.comment, tableWidth, showComments) +
    tableFieldHeight / 2
  );
}

export function computeSingleAnchorsAndDefaultPoints(
  r,
  zoom = 1,
  showComments = true,
) {
  if (!r || !r.startTable || !r.endTable) return null;

  const startTableWidth = getTableWidth(r.startTable);
  const endTableWidth = getTableWidth(r.endTable);
  const startWidth = startTableWidth * zoom;
  const endWidth = endTableWidth * zoom;

  const x1 = r.startTable.x;
  const y1 = getAnchorY(
    r.startTable,
    r.startFieldIndex,
    startTableWidth,
    showComments,
  );
  const x2 = r.endTable.x;
  const y2 = getAnchorY(
    r.endTable,
    r.endFieldIndex,
    endTableWidth,
    showComments,
  );

  const radius = DEFAULT_RADIUS * zoom;
  let start;
  let end;
  let startDir;
  let endDir;
  let defaultTurnX;

  if (x1 + startWidth <= x2) {
    start = { x: x1 + startWidth, y: y1 };
    end = { x: x2, y: y2 };
    startDir = 1;
    endDir = -1;
    defaultTurnX = (start.x + end.x) / 2;
  } else if (x2 + endWidth < x1) {
    start = { x: x1, y: y1 };
    end = { x: x2 + endWidth, y: y2 };
    startDir = -1;
    endDir = 1;
    defaultTurnX = (start.x + end.x) / 2;
  } else if (y1 <= y2) {
    if (x1 <= x2) {
      start = { x: x1 + startWidth, y: y1 };
      end = { x: x2 + endWidth, y: y2 };
      startDir = 1;
      endDir = 1;
      defaultTurnX = Math.max(start.x, end.x) + radius * 2;
    } else {
      start = { x: x1, y: y1 };
      end = { x: x2, y: y2 };
      startDir = -1;
      endDir = -1;
      defaultTurnX = Math.min(start.x, end.x) - radius * 2;
    }
  } else if (x1 + startWidth <= x2 + endWidth) {
    start = { x: x1, y: y1 };
    end = { x: x2, y: y2 };
    startDir = -1;
    endDir = -1;
    defaultTurnX = Math.min(start.x, end.x) - radius * 2;
  } else {
    start = { x: x1 + startWidth, y: y1 };
    end = { x: x2 + endWidth, y: y2 };
    startDir = 1;
    endDir = 1;
    defaultTurnX = Math.max(start.x, end.x) + radius * 2;
  }

  const straightAllowed = startDir !== endDir && Math.abs(y1 - y2) <= 6 * zoom;
  const defaultPoints = straightAllowed
    ? [start, { x: end.x, y: start.y }]
    : [
        start,
        { x: defaultTurnX, y: start.y },
        { x: defaultTurnX, y: end.y },
        end,
      ];

  return {
    start,
    end,
    startDir,
    endDir,
    defaultPoints,
  };
}

export function computeSingleRelationshipGeometry(
  pathValues,
  waypoints,
  zoom = 1,
  showComments = true,
) {
  const base = computeSingleAnchorsAndDefaultPoints(
    pathValues,
    zoom,
    showComments,
  );
  if (!base) return null;

  const customPoints = resolveOrthogonalPolyline(
    base.start,
    base.end,
    waypoints,
  );
  const points = customPoints ?? base.defaultPoints;
  const path = buildRoundedOrthogonalPath(points, DEFAULT_RADIUS * zoom);
  const segments = extractEditableSegments(points);

  return {
    path,
    points,
    segments,
    startDir: base.startDir,
    endDir: base.endDir,
    hasCustomRoute: Boolean(customPoints),
  };
}

export function computeCompositeRelationshipGeometry(
  r,
  waypoints,
  zoom = 1,
  showComments = true,
) {
  if (!r || !r.startFieldIndices?.length || !r.endFieldIndices?.length) {
    return null;
  }

  const startTableWidth = getTableWidth(r.startTable);
  const endTableWidth = getTableWidth(r.endTable);
  const startWidth = startTableWidth * zoom;
  const endWidth = endTableWidth * zoom;

  const startYs = r.startFieldIndices.map((i) =>
    getAnchorY(r.startTable, i, startTableWidth, showComments),
  );
  const endYs = r.endFieldIndices.map((i) =>
    getAnchorY(r.endTable, i, endTableWidth, showComments),
  );

  const startCenter = r.startTable.x + startWidth / 2;
  const endCenter = r.endTable.x + endWidth / 2;
  const startIsLeft = startCenter <= endCenter;
  const startX = startIsLeft ? r.startTable.x + startWidth : r.startTable.x;
  const endX = startIsLeft ? r.endTable.x : r.endTable.x + endWidth;
  const dir = startIsLeft ? 1 : -1;
  const fork = DEFAULT_STUB * zoom;
  const mergeStartX = startX + dir * fork;
  const mergeEndX = endX - dir * fork;

  const trunkStartY = (Math.min(...startYs) + Math.max(...startYs)) / 2;
  const trunkEndY = (Math.min(...endYs) + Math.max(...endYs)) / 2;

  const trunkStart = { x: mergeStartX, y: trunkStartY };
  const trunkEnd = { x: mergeEndX, y: trunkEndY };
  const midX = (mergeStartX + mergeEndX) / 2;

  const defaultTrunk =
    Math.abs(trunkStartY - trunkEndY) < 0.5
      ? [trunkStart, trunkEnd]
      : [
          trunkStart,
          { x: midX, y: trunkStartY },
          { x: midX, y: trunkEndY },
          trunkEnd,
        ];

  const customTrunk = resolveOrthogonalPolyline(
    trunkStart,
    trunkEnd,
    waypoints,
  );
  const trunkPoints = customTrunk ?? defaultTrunk;
  const radius = DEFAULT_RADIUS * zoom;

  const branch = (fromX, fromY, cornerX, toY) => {
    if (Math.abs(fromY - toY) < 0.5) {
      return `M ${fromX} ${fromY} L ${cornerX} ${toY}`;
    }
    const dx = Math.sign(cornerX - fromX);
    const dy = Math.sign(toY - fromY);
    const cr = Math.min(
      radius,
      Math.abs(toY - fromY),
      Math.abs(cornerX - fromX),
    );
    return `M ${fromX} ${fromY} L ${cornerX - dx * cr} ${fromY} Q ${cornerX} ${fromY} ${cornerX} ${fromY + dy * cr} L ${cornerX} ${toY}`;
  };

  const segs = [];
  startYs.forEach((y) =>
    segs.push(branch(startX, y, mergeStartX, trunkStartY)),
  );
  segs.push(buildRoundedOrthogonalPath(trunkPoints, radius));
  endYs.forEach((y) => segs.push(branch(endX, y, mergeEndX, trunkEndY)));

  const editableSegments = extractEditableSegments(trunkPoints);
  const midSeg = editableSegments[Math.floor(editableSegments.length / 2)] ?? {
    midX,
    midY: (trunkStartY + trunkEndY) / 2,
  };

  return {
    path: segs.join(" "),
    points: trunkPoints,
    segments: editableSegments,
    startDir: dir,
    endDir: -dir,
    hasCustomRoute: Boolean(customTrunk),
    labelPoint: { x: midSeg.midX, y: midSeg.midY },
    startCardinality: { x: mergeStartX, y: trunkStartY },
    endCardinality: { x: mergeEndX, y: trunkEndY },
  };
}
