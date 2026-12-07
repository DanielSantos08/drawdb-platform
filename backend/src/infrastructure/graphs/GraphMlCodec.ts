import { nanoid } from "nanoid";
import {
  createEmptyDiagramDocument,
  type DatabaseDialect,
  type DiagramDocument,
  type DiagramRelationship,
  type DiagramTable,
  type TableField,
} from "../../domain/entities/diagram.js";
import { SchemaValidationError } from "../../domain/errors.js";
import { arrangeDiagramTables } from "../../domain/services/autoLayout.js";
import { analyzeSchemaGraph } from "../../domain/services/schemaGraphEngine.js";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(value: string): string {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || "#175e7a").replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { r: 23, g: 94, b: 122 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

/**
 * Bidirectional W3C GraphML 1.0 codec compatible with Gephi, Cytoscape, yEd,
 * and NetworkX. Encodes typed <key> metadata for both semantic ERD structure
 * and Gephi-compatible visual coordinates/colors.
 */
export class GraphMlCodec {
  exportGraphMl(doc: DiagramDocument): string {
    const topology = analyzeSchemaGraph(doc);
    const nodeMetricById = new Map(topology.nodes.map((n) => [n.id, n]));

    const lines: string[] = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<graphml xmlns="http://graphml.graphdrawing.org/xmlns"',
      '         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
      '         xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">',
      '  <key id="g_dialect" for="graph" attr.name="database_dialect" attr.type="string"/>',
      '  <key id="g_tables" for="graph" attr.name="table_count" attr.type="int"/>',
      '  <key id="g_edges" for="graph" attr.name="edge_count" attr.type="int"/>',
      '  <key id="n_label" for="node" attr.name="label" attr.type="string"/>',
      '  <key id="n_schema" for="node" attr.name="schema" attr.type="string"/>',
      '  <key id="n_cols_count" for="node" attr.name="columns_count" attr.type="int"/>',
      '  <key id="n_pks" for="node" attr.name="primary_keys" attr.type="string"/>',
      '  <key id="n_role" for="node" attr.name="graph_role" attr.type="string"/>',
      '  <key id="n_degree" for="node" attr.name="degree" attr.type="int"/>',
      '  <key id="n_cols_json" for="node" attr.name="columns_json" attr.type="string"/>',
      '  <key id="n_x" for="node" attr.name="x" attr.type="double"/>',
      '  <key id="n_y" for="node" attr.name="y" attr.type="double"/>',
      '  <key id="n_r" for="node" attr.name="r" attr.type="int"/>',
      '  <key id="n_g" for="node" attr.name="g" attr.type="int"/>',
      '  <key id="n_b" for="node" attr.name="b" attr.type="int"/>',
      '  <key id="n_size" for="node" attr.name="size" attr.type="double"/>',
      '  <key id="e_label" for="edge" attr.name="label" attr.type="string"/>',
      '  <key id="e_card" for="edge" attr.name="cardinality" attr.type="string"/>',
      '  <key id="e_fk_cols" for="edge" attr.name="fk_columns" attr.type="string"/>',
      '  <key id="e_ref_cols" for="edge" attr.name="ref_columns" attr.type="string"/>',
      '  <key id="e_on_delete" for="edge" attr.name="on_delete" attr.type="string"/>',
      '  <key id="e_on_update" for="edge" attr.name="on_update" attr.type="string"/>',
      '  <graph id="drawdb_schema_graph" edgedefault="directed">',
      `    <data key="g_dialect">${escapeXml(doc.database)}</data>`,
      `    <data key="g_tables">${doc.tables.length}</data>`,
      `    <data key="g_edges">${topology.edges.length}</data>`,
    ];

    for (const table of doc.tables) {
      const m = nodeMetricById.get(table.id);
      const rgb = hexToRgb(table.color);
      const size = 20 + (m?.totalDegree ?? 0) * 6;
      const compactCols = table.fields.map((f) => ({
        name: f.name,
        type: f.type,
        ...(f.size !== undefined ? { size: f.size } : {}),
        primary: f.primary,
        notNull: f.notNull,
        unique: f.unique,
      }));

      lines.push(`    <node id="${escapeXml(table.id)}">`);
      lines.push(`      <data key="n_label">${escapeXml(table.name)}</data>`);
      if (table.schema) {
        lines.push(
          `      <data key="n_schema">${escapeXml(table.schema)}</data>`,
        );
      }
      lines.push(
        `      <data key="n_cols_count">${table.fields.length}</data>`,
      );
      lines.push(
        `      <data key="n_pks">${escapeXml((m?.pkColumns ?? []).join(","))}</data>`,
      );
      lines.push(
        `      <data key="n_role">${escapeXml(m?.role ?? "normal")}</data>`,
      );
      lines.push(
        `      <data key="n_degree">${m?.totalDegree ?? 0}</data>`,
      );
      lines.push(
        `      <data key="n_cols_json">${escapeXml(JSON.stringify(compactCols))}</data>`,
      );
      lines.push(`      <data key="n_x">${Number(table.x || 0)}</data>`);
      lines.push(`      <data key="n_y">${Number(table.y || 0)}</data>`);
      lines.push(`      <data key="n_r">${rgb.r}</data>`);
      lines.push(`      <data key="n_g">${rgb.g}</data>`);
      lines.push(`      <data key="n_b">${rgb.b}</data>`);
      lines.push(`      <data key="n_size">${size}</data>`);
      lines.push("    </node>");
    }

    for (const edge of topology.edges) {
      lines.push(
        `    <edge id="${escapeXml(edge.id)}" source="${escapeXml(edge.fromTableId)}" target="${escapeXml(edge.toTableId)}">`,
      );
      lines.push(`      <data key="e_label">${escapeXml(edge.name)}</data>`);
      lines.push(
        `      <data key="e_card">${escapeXml(edge.cardinality)}</data>`,
      );
      lines.push(
        `      <data key="e_fk_cols">${escapeXml(edge.fkColumns.join(","))}</data>`,
      );
      lines.push(
        `      <data key="e_ref_cols">${escapeXml(edge.refColumns.join(","))}</data>`,
      );
      lines.push(
        `      <data key="e_on_delete">${escapeXml(edge.onDelete)}</data>`,
      );
      lines.push(
        `      <data key="e_on_update">${escapeXml(edge.onUpdate)}</data>`,
      );
      lines.push("    </edge>");
    }

    lines.push("  </graph>");
    lines.push("</graphml>");
    return `${lines.join("\n")}\n`;
  }

  importGraphMl(
    xmlSource: string,
    targetDialect: DatabaseDialect = "postgresql",
  ): DiagramDocument {
    const trimmedXml = String(xmlSource || "").trim();
    if (!trimmedXml || !/<graphml\b/i.test(trimmedXml)) {
      throw new SchemaValidationError(
        "Invalid GraphML input: missing <graphml> root element.",
      );
    }

    // Strip XML comments cleanly while preserving CDATA sections
    const sanitizedXml = trimmedXml.replace(
      /(<!\[CDATA\[[\s\S]*?\]\]>)|<!--[\s\S]*?-->/g,
      (_m, cdata) => (cdata ? String(cdata) : ""),
    );

    const doc = createEmptyDiagramDocument(targetDialect);

    // Map <key id="..." attr.name="...">
    const keyNameById = new Map<string, string>();
    for (const km of sanitizedXml.matchAll(/<key\s+([^>]+?)\/?>/gi)) {
      const attrs = km[1]!;
      const id = attrs.match(/\bid="([^"]+)"/i)?.[1];
      const attrName = attrs.match(/\battr\.name="([^"]+)"/i)?.[1];
      if (id && attrName) keyNameById.set(id, attrName);
    }

    const parseDataTags = (block: string): Map<string, string> => {
      const data = new Map<string, string>();
      for (const dm of block.matchAll(
        /<data\s+[^>]*\bkey="([^"]+)"[^>]*>([\s\S]*?)<\/data>/gi,
      )) {
        const keyId = dm[1]!;
        const rawInner = (dm[2] ?? "").trim();
        const cdataMatch = rawInner.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
        const val = cdataMatch ? cdataMatch[1]! : unescapeXml(rawInner);
        const attrName = keyNameById.get(keyId) ?? keyId;
        data.set(attrName, val);
      }
      return data;
    };

    const tableByNodeId = new Map<string, DiagramTable>();
    let hasCoordinates = false;

    for (const nm of sanitizedXml.matchAll(
      /<node\s+[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/node>/gi,
    )) {
      const nodeId = unescapeXml(nm[1]!);
      const data = parseDataTags(nm[2] ?? "");
      const name = data.get("label") || data.get("name") || nodeId;
      const schema = data.get("schema") || undefined;

      let fields: TableField[] = [];
      const colsJson = data.get("columns_json");
      if (colsJson) {
        try {
          const parsed = JSON.parse(colsJson) as Array<{
            name: string;
            type?: string;
            size?: string | number;
            primary?: boolean;
            notNull?: boolean;
            unique?: boolean;
          }>;
          fields = parsed.map((c) => ({
            id: nanoid(10),
            name: c.name,
            type: (c.type || "VARCHAR").toUpperCase(),
            ...(c.size !== undefined ? { size: c.size } : {}),
            default: "",
            check: "",
            primary: Boolean(c.primary),
            unique: Boolean(c.unique),
            notNull: Boolean(c.notNull || c.primary),
            increment: false,
            comment: "",
          }));
        } catch {
          fields = [];
        }
      }

      if (fields.length === 0) {
        fields = [
          {
            id: nanoid(10),
            name: "id",
            type: "INT",
            default: "",
            check: "",
            primary: true,
            unique: false,
            notNull: true,
            increment: true,
            comment: "",
          },
        ];
      }

      const x = Number(data.get("x") ?? 0);
      const y = Number(data.get("y") ?? 0);
      if (x !== 0 || y !== 0) hasCoordinates = true;

      const r = data.has("r") ? Number(data.get("r")) : NaN;
      const g = data.has("g") ? Number(data.get("g")) : NaN;
      const b = data.has("b") ? Number(data.get("b")) : NaN;
      const color =
        Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)
          ? rgbToHex(r, g, b)
          : "#175e7a";

      const table: DiagramTable = {
        id: nanoid(10),
        name,
        ...(schema ? { schema } : {}),
        x: Number.isFinite(x) ? x : 0,
        y: Number.isFinite(y) ? y : 0,
        locked: false,
        fields,
        comment: "",
        indices: [],
        uniqueConstraints: [],
        color,
        collapsed: false,
      };
      doc.tables.push(table);
      tableByNodeId.set(nodeId, table);
    }

    for (const em of sanitizedXml.matchAll(
      /<edge\s+([^>]+)>([\s\S]*?)<\/edge>/gi,
    )) {
      const attrs = em[1]!;
      const sourceId = unescapeXml(attrs.match(/\bsource="([^"]+)"/i)?.[1] ?? "");
      const targetId = unescapeXml(attrs.match(/\btarget="([^"]+)"/i)?.[1] ?? "");
      const sourceTable = tableByNodeId.get(sourceId);
      const targetTable = tableByNodeId.get(targetId);
      if (!sourceTable || !targetTable) continue;

      const data = parseDataTags(em[2] ?? "");
      const fkColNames = (data.get("fk_columns") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const refColNames = (data.get("ref_columns") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const pairs: Array<{ startFieldId: string; endFieldId: string }> = [];
      if (fkColNames.length > 0 && fkColNames.length === refColNames.length) {
        for (let i = 0; i < fkColNames.length; i++) {
          const sf = sourceTable.fields.find(
            (f) => f.name.toLowerCase() === fkColNames[i]!.toLowerCase(),
          );
          const ef = targetTable.fields.find(
            (f) => f.name.toLowerCase() === refColNames[i]!.toLowerCase(),
          );
          if (sf && ef) pairs.push({ startFieldId: sf.id, endFieldId: ef.id });
        }
      }

      if (pairs.length === 0) {
        // Synthesize FK column on sourceTable for generic external GraphML imports
        const targetPk =
          targetTable.fields.find((f) => f.primary) ?? targetTable.fields[0]!;
        const fkColName = `${targetTable.name}_id`;
        let fkCol = sourceTable.fields.find(
          (f) => f.name.toLowerCase() === fkColName.toLowerCase(),
        );
        if (!fkCol) {
          fkCol = {
            id: nanoid(10),
            name: fkColName,
            type: targetPk.type,
            default: "",
            check: "",
            primary: false,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          };
          sourceTable.fields.push(fkCol);
        }
        pairs.push({ startFieldId: fkCol.id, endFieldId: targetPk.id });
      }

      const rel: DiagramRelationship = {
        id: nanoid(10),
        name:
          data.get("label") ||
          `fk_${sourceTable.name}_${targetTable.name}`,
        startTableId: sourceTable.id,
        startFieldId: pairs[0]!.startFieldId,
        endTableId: targetTable.id,
        endFieldId: pairs[0]!.endFieldId,
        fields: pairs,
        cardinality:
          data.get("cardinality") === "one_to_one"
            ? "one_to_one"
            : "many_to_one",
        updateConstraint: data.get("on_update") || "No action",
        deleteConstraint: data.get("on_delete") || "No action",
      };
      doc.references.push(rel);
    }

    return hasCoordinates ? doc : arrangeDiagramTables(doc);
  }
}

export const defaultGraphMlCodec = new GraphMlCodec();
