import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  computePkFkCorrespondences,
  getForeignKeyFieldKeySet,
} from "../../src/platform/utils/pkFkTrace.js";
import {
  computeGraphLayout,
  getNeighborhood,
} from "../../src/platform/ui/graph/graphLayouts.js";

describe("Frontend Core Unit Suite: PK/FK Trace, Graph Layouts & i18n Parity", () => {
  const sampleRelationships = [
    {
      id: "rel-1",
      startTableId: "t_orders",
      startFieldId: "f_order_user_id",
      endTableId: "t_users",
      endFieldId: "f_user_id",
    },
    {
      id: "rel-2",
      startTableId: "t_items",
      startFieldIds: ["f_item_tenant", "f_item_order"],
      endTableId: "t_orders",
      endFieldIds: ["f_order_tenant", "f_order_id"],
    },
  ];

  it("traces PK -> FK and FK -> PK correspondences bidirectionally (single & composite)", () => {
    const fkKeys = getForeignKeyFieldKeySet(sampleRelationships);
    assert.ok(fkKeys.has("t_orders::f_order_user_id"));
    assert.ok(fkKeys.has("t_users::f_user_id"));

    // Click PK on users -> lights up FK on orders
    const fromPk = computePkFkCorrespondences(sampleRelationships, {
      tableId: "t_users",
      fieldId: "f_user_id",
    });
    assert.ok(fromPk.matchedColumnKeys.has("t_users::f_user_id"));
    assert.ok(fromPk.matchedColumnKeys.has("t_orders::f_order_user_id"));
    assert.ok(fromPk.matchedRelationshipIds.has("rel-1"));

    // Click FK on items (composite) -> lights up matching column on orders
    const fromCompositeFk = computePkFkCorrespondences(sampleRelationships, {
      tableId: "t_items",
      fieldId: "f_item_order",
    });
    assert.ok(fromCompositeFk.matchedColumnKeys.has("t_items::f_item_order"));
    assert.ok(fromCompositeFk.matchedColumnKeys.has("t_orders::f_order_id"));
    assert.ok(!fromCompositeFk.matchedColumnKeys.has("t_orders::f_order_tenant"));

    // Sad path: null anchor returns empty sets cleanly
    const empty = computePkFkCorrespondences(sampleRelationships, null);
    assert.equal(empty.matchedColumnKeys.size, 0);
  });

  it("computes all 4 graph layouts and neighborhood isolation hops", () => {
    const nodes = [
      { id: "a", totalDegree: 2 },
      { id: "b", totalDegree: 2 },
      { id: "c", totalDegree: 1 },
    ];
    const edges = [
      { fromTableId: "b", toTableId: "a" },
      { fromTableId: "c", toTableId: "b" },
    ];

    for (const mode of ["radial", "hierarchy", "circular", "grid"]) {
      const pos = computeGraphLayout(nodes, edges, mode, false);
      assert.equal(pos.size, 3);
      for (const p of pos.values()) {
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
      }
    }

    // Empty graph sad path
    assert.equal(computeGraphLayout([], [], "radial", false).size, 0);

    // Neighborhood hops
    const hop1 = getNeighborhood("a", edges, 1);
    assert.deepEqual([...hop1].sort(), ["a", "b"]);
    const hop2 = getNeighborhood("a", edges, 2);
    assert.deepEqual([...hop2].sort(), ["a", "b", "c"]);
  });

  it("maintains 100% PT-BR and EN key parity in platformI18n.js", () => {
    const i18nPath = path.resolve(
      process.cwd(),
      "src/platform/i18n/platformI18n.js",
    );
    const src = fs.readFileSync(i18nPath, "utf8");
    const ptSection = src.slice(src.indexOf("pt: {"), src.indexOf("en: {"));
    const enSection = src.slice(
      src.indexOf("en: {"),
      src.indexOf("export function resolvePlatformLocale"),
    );

    const extractKeys = (block) =>
      new Set([...block.matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]));

    const ptKeys = extractKeys(ptSection);
    const enKeys = extractKeys(enSection);
    const missingInEn = [...ptKeys].filter((k) => !enKeys.has(k));
    const missingInPt = [...enKeys].filter((k) => !ptKeys.has(k));

    assert.deepEqual(missingInEn, [], `Missing EN keys: ${missingInEn.join(", ")}`);
    assert.deepEqual(missingInPt, [], `Missing PT keys: ${missingInPt.join(", ")}`);
    assert.ok(ptKeys.size >= 500);
  });
});
