import type { DiagramDocument } from "../../domain/entities/diagram.js";
import { analyzeSchemaGraph } from "../../domain/services/schemaGraphEngine.js";
import { resolveAllForeignKeys } from "../dialects/BaseSqlDialectAdapter.js";
import { toPascalCase } from "../orms/types.js";

/**
 * Exports an ISO SQL:2023 Part 16 (SQL/PGQ — Property Graph Queries) DDL
 * definition (`CREATE PROPERTY GRAPH`) directly over the diagram's relational
 * tables, classifying entity tables as VERTEX TABLES and N:N join/bridge
 * tables (or FK edges) as EDGE TABLES, along with sample `GRAPH_TABLE` queries.
 */
export class SqlPgqCodec {
  exportSqlPgq(doc: DiagramDocument, graphName = "schema_graph"): string {
    const topology = analyzeSchemaGraph(doc);
    const allFks = resolveAllForeignKeys(doc);
    const bridgeSet = new Set(topology.bridgeTables.map((n) => n.toLowerCase()));

    const vertexTables = doc.tables.filter(
      (t) => !bridgeSet.has(t.name.toLowerCase()),
    );
    const bridgeTables = doc.tables.filter((t) =>
      bridgeSet.has(t.name.toLowerCase()),
    );

    const fmtTable = (name: string, schema?: string) =>
      schema?.trim() ? `"${schema.trim()}"."${name}"` : `"${name}"`;

    const vertexClauses: string[] = vertexTables.map((t) => {
      const pkCols = t.fields.filter((f) => f.primary).map((f) => `"${f.name}"`);
      const keyCols =
        pkCols.length > 0
          ? pkCols
          : t.fields[0]
            ? [`"${t.fields[0].name}"`]
            : [];
      const props = t.fields
        .filter((f) => !f.primary)
        .slice(0, 12)
        .map((f) => `"${f.name}"`);
      const label = toPascalCase(t.name);
      const parts = [
        `    ${fmtTable(t.name, t.schema)}`,
        ...(keyCols.length > 0 ? [`      KEY (${keyCols.join(", ")})`] : []),
        `      LABEL "${label}"`,
        ...(props.length > 0 ? [`      PROPERTIES (${props.join(", ")})`] : []),
      ];
      return parts.join("\n");
    });

    const edgeClauses: string[] = [];
    const sampleQueries: string[] = [];

    // 1. N:N bridge tables become first-class EDGE TABLES connecting their two referenced vertex tables
    for (const bt of bridgeTables) {
      const fks = allFks.filter((fk) => fk.fkTable.id === bt.id);
      if (fks.length < 2) continue;
      const srcFk = fks[0]!;
      const dstFk = fks[1]!;
      const fkColSet = new Set(
        [...srcFk.fkColumns, ...dstFk.fkColumns].map((c) => c.toLowerCase()),
      );
      const edgeProps = bt.fields
        .filter((f) => !f.primary && !fkColSet.has(f.name.toLowerCase()))
        .map((f) => `"${f.name}"`);

      const edgeLabel = bt.name.toUpperCase();
      edgeClauses.push(
        [
          `    ${fmtTable(bt.name, bt.schema)}`,
          `      SOURCE KEY (${srcFk.fkColumns.map((c) => `"${c}"`).join(", ")}) REFERENCES ${fmtTable(srcFk.refTable.name, srcFk.refTable.schema)} (${srcFk.refColumns.map((c) => `"${c}"`).join(", ")})`,
          `      DESTINATION KEY (${dstFk.fkColumns.map((c) => `"${c}"`).join(", ")}) REFERENCES ${fmtTable(dstFk.refTable.name, dstFk.refTable.schema)} (${dstFk.refColumns.map((c) => `"${c}"`).join(", ")})`,
          `      LABEL "${edgeLabel}"`,
          ...(edgeProps.length > 0
            ? [`      PROPERTIES (${edgeProps.join(", ")})`]
            : []),
        ].join("\n"),
      );

      if (sampleQueries.length < 2) {
        sampleQueries.push(
          `-- Sample ISO SQL:2023 GRAPH_TABLE traversal over "${bt.name}"\nSELECT *\nFROM GRAPH_TABLE (${graphName}\n  MATCH (a:${toPascalCase(srcFk.refTable.name)})-[e:${edgeLabel}]->(b:${toPascalCase(dstFk.refTable.name)})\n  COLUMNS (a."${srcFk.refColumns[0]}" AS source_id, b."${dstFk.refColumns[0]}" AS target_id)\n);`,
        );
      }
    }

    // 2. Direct foreign keys between vertex tables exposed as EDGE TABLES
    for (const fk of allFks) {
      if (
        bridgeSet.has(fk.fkTable.name.toLowerCase()) ||
        bridgeSet.has(fk.refTable.name.toLowerCase())
      ) {
        continue;
      }
      const fkTablePk = fk.fkTable.fields
        .filter((f) => f.primary)
        .map((f) => `"${f.name}"`);
      const sourceKeyCols =
        fkTablePk.length > 0
          ? fkTablePk
          : fk.fkColumns.map((c) => `"${c}"`);
      const edgeLabel = fk.relationship.name.toUpperCase();

      edgeClauses.push(
        [
          `    ${fmtTable(fk.fkTable.name, fk.fkTable.schema)} AS "${fk.relationship.name}"`,
          `      SOURCE KEY (${sourceKeyCols.join(", ")}) REFERENCES ${fmtTable(fk.fkTable.name, fk.fkTable.schema)} (${sourceKeyCols.join(", ")})`,
          `      DESTINATION KEY (${fk.fkColumns.map((c) => `"${c}"`).join(", ")}) REFERENCES ${fmtTable(fk.refTable.name, fk.refTable.schema)} (${fk.refColumns.map((c) => `"${c}"`).join(", ")})`,
          `      LABEL "${edgeLabel}"`,
        ].join("\n"),
      );

      if (sampleQueries.length < 2) {
        sampleQueries.push(
          `-- Sample ISO SQL:2023 GRAPH_TABLE traversal along "${fk.relationship.name}"\nSELECT *\nFROM GRAPH_TABLE (${graphName}\n  MATCH (src:${toPascalCase(fk.fkTable.name)})-[e:${edgeLabel}]->(dst:${toPascalCase(fk.refTable.name)})\n  COLUMNS (src."${fk.fkColumns[0]}" AS fk_value, dst."${fk.refColumns[0]}" AS ref_value)\n);`,
        );
      }
    }

    const lines: string[] = [
      `-- ISO SQL:2023 Part 16 (SQL/PGQ) Property Graph Definition`,
      `CREATE PROPERTY GRAPH "${graphName}"`,
    ];

    if (vertexClauses.length > 0) {
      lines.push("  VERTEX TABLES (");
      lines.push(vertexClauses.join(",\n"));
      lines.push("  )");
    }

    if (edgeClauses.length > 0) {
      lines.push("  EDGE TABLES (");
      lines.push(edgeClauses.join(",\n"));
      lines.push("  )");
    }

    const ddl = `${lines.join("\n")};`;
    return sampleQueries.length > 0
      ? `${ddl}\n\n${sampleQueries.join("\n\n")}\n`
      : `${ddl}\n`;
  }
}

export const defaultSqlPgqCodec = new SqlPgqCodec();
