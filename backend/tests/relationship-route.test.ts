import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRoundedOrthogonalPath,
  dragOrthogonalSegment,
  extractEditableSegments,
  resolveOrthogonalPolyline,
  simplifyOrthogonalWaypoints,
} from "../../src/platform/routing/relationshipRouteCore.js";

function assertStrictlyOrthogonal(points) {
  assert.ok(points.length >= 2);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const isH = Math.abs(b.y - a.y) < 0.01;
    const isV = Math.abs(b.x - a.x) < 0.01;
    assert.ok(
      isH || isV,
      `Segment ${i} (${a.x},${a.y})->(${b.x},${b.y}) is diagonal!`,
    );
  }
}

describe("Orthogonal Relationship Line Routing & Cursors", () => {
  it("assigns vertical cursor (ns-resize) to horizontal segments and horizontal cursor (ew-resize) to vertical segments", () => {
    const zRoute = [
      { x: 100, y: 100 },
      { x: 250, y: 100 },
      { x: 250, y: 300 },
      { x: 400, y: 300 },
    ];
    const segments = extractEditableSegments(zRoute);
    assert.equal(segments.length, 3);
    assert.equal(segments[0].orientation, "horizontal");
    assert.equal(segments[0].cursor, "ns-resize");
    assert.equal(segments[1].orientation, "vertical");
    assert.equal(segments[1].cursor, "ew-resize");
    assert.equal(segments[2].orientation, "horizontal");
    assert.equal(segments[2].cursor, "ns-resize");
  });

  it("drags an interior vertical segment horizontally while preserving strict orthogonality", () => {
    const zRoute = [
      { x: 100, y: 100 },
      { x: 250, y: 100 },
      { x: 250, y: 300 },
      { x: 400, y: 300 },
    ];
    const res = dragOrthogonalSegment(zRoute, 1, { x: 310, y: 200 }, 1, -1);
    assert.equal(res.activeSegIndex, 1);
    assertStrictlyOrthogonal(res.points);
    assert.deepEqual(res.points[1], { x: 310, y: 100 });
    assert.deepEqual(res.points[2], { x: 310, y: 300 });
  });

  it("splits an attached horizontal segment cleanly with an orthogonal stub when dragged vertically", () => {
    const straight = [
      { x: 100, y: 200 },
      { x: 400, y: 200 },
    ];
    const res1 = dragOrthogonalSegment(straight, 0, { x: 250, y: 120 }, 1, -1);
    assert.equal(res1.activeSegIndex, 2);
    assert.equal(res1.points.length, 6);
    assertStrictlyOrthogonal(res1.points);
    assert.deepEqual(res1.points[0], { x: 100, y: 200 });
    assert.deepEqual(res1.points[5], { x: 400, y: 200 });
    assert.equal(res1.points[2].y, 120);
    assert.equal(res1.points[3].y, 120);

    // Subsequent frame moves the interior horizontal segment without splitting again
    const res2 = dragOrthogonalSegment(res1.points, res1.activeSegIndex, { x: 250, y: 80 }, 1, -1);
    assert.equal(res2.points.length, 6);
    assert.equal(res2.activeSegIndex, 2);
    assertStrictlyOrthogonal(res2.points);
    assert.equal(res2.points[2].y, 80);
    assert.equal(res2.points[3].y, 80);

    // Dragging back to y=200 simplifies cleanly back to straight line (empty waypoints)
    const res3 = dragOrthogonalSegment(res2.points, res2.activeSegIndex, { x: 250, y: 200 }, 1, -1);
    const simplified = simplifyOrthogonalWaypoints(res3.points);
    assert.deepEqual(simplified, []);
  });

  it("re-anchors custom waypoints cleanly when tables move without producing diagonal segments", () => {
    const waypoints = [
      { x: 124, y: 100 },
      { x: 124, y: 40 },
      { x: 376, y: 40 },
      { x: 376, y: 100 },
    ];
    // Move startTable down by +35 and endTable down by +70
    const moved = resolveOrthogonalPolyline(
      { x: 100, y: 135 },
      { x: 420, y: 170 },
      waypoints,
    );
    assert.ok(moved);
    assertStrictlyOrthogonal(moved);
    assert.equal(moved[0].y, 135);
    assert.equal(moved[1].y, 135);
    assert.equal(moved[2].y, 40);
    assert.equal(moved[3].y, 40);
    assert.equal(moved[4].y, 170);
    assert.equal(moved[5].y, 170);

    const svgPath = buildRoundedOrthogonalPath(moved, 10);
    assert.ok(svgPath.startsWith("M 100 135"));
    assert.ok(svgPath.includes("Q "));
    assert.ok(svgPath.endsWith("L 420 170"));
  });
});
