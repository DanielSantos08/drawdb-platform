import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEmptyDiagramDocument } from "../src/domain/entities/diagram.js";
import { auditSchemaQuality } from "../src/domain/services/schemaQualityAuditor.js";

describe("Dialect-Aware Schema Quality Auditor Rules", () => {
  it("catches FK_TARGET_NOT_UNIQUE, CASCADE_CYCLE, DUPLICATE_INDEX, and CORRUPT_CHECK_EXPRESSION", () => {
    const doc = createEmptyDiagramDocument("postgresql");
    doc.tables = [
      {
        id: "t_a",
        name: "alpha",
        x: 0,
        y: 0,
        locked: false,
        comment: "",
        color: "#175e7a",
        indices: [
          { id: 0, name: "idx_alpha_pk_dup", unique: false, fields: ["id"] },
        ],
        fields: [
          {
            id: "a_id",
            name: "id",
            type: "SERIAL",
            default: "",
            check: "",
            primary: true,
            unique: false,
            notNull: true,
            increment: true,
            comment: "",
          },
          {
            id: "a_beta",
            name: "beta_code",
            type: "VARCHAR",
            size: 50,
            default: "",
            check: '"[object Object]" > 0',
            primary: false,
            unique: false,
            notNull: false,
            increment: false,
            comment: "",
          },
          {
            id: "a_created",
            name: "created_at",
            type: "TIMESTAMP",
            default: "",
            check: "",
            primary: false,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
        ],
      },
      {
        id: "t_b",
        name: "beta",
        x: 300,
        y: 0,
        locked: false,
        comment: "",
        color: "#175e7a",
        indices: [],
        fields: [
          {
            id: "b_id",
            name: "id",
            type: "INT",
            default: "",
            check: "",
            primary: true,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
          {
            id: "b_code",
            name: "code",
            type: "VARCHAR",
            size: 50,
            default: "",
            check: "",
            primary: false,
            unique: false, // NOT unique!
            notNull: true,
            increment: false,
            comment: "",
          },
          {
            id: "b_alpha",
            name: "alpha_id",
            type: "INT",
            default: "",
            check: "",
            primary: false,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
        ],
      },
    ];

    doc.references = [
      {
        id: "r1",
        name: "fk_alpha_beta",
        startTableId: "t_a",
        startFieldId: "a_beta",
        endTableId: "t_b",
        endFieldId: "b_code",
        cardinality: "many_to_one",
        updateConstraint: "No action",
        deleteConstraint: "Cascade",
      },
      {
        id: "r2",
        name: "fk_beta_alpha",
        startTableId: "t_b",
        startFieldId: "b_alpha",
        endTableId: "t_a",
        endFieldId: "a_id",
        cardinality: "many_to_one",
        updateConstraint: "No action",
        deleteConstraint: "Cascade",
      },
    ];

    const report = auditSchemaQuality(doc);
    const rules = new Set(report.findings.map((f) => f.rule));
    assert.ok(rules.has("FK_TARGET_NOT_UNIQUE"));
    assert.ok(rules.has("CASCADE_CYCLE"));
    assert.ok(rules.has("DUPLICATE_INDEX"));
    assert.ok(rules.has("CORRUPT_CHECK_EXPRESSION"));
    assert.ok(rules.has("PG_LEGACY_SERIAL"));
    assert.ok(rules.has("PG_NAIVE_TIMESTAMP"));
  });

  it("enforces MariaDB, Oracle, and SQLite dialect-specific rules", () => {
    const mariaDoc = createEmptyDiagramDocument("mariadb");
    mariaDoc.tables = [
      {
        id: "m1",
        name: "docs",
        x: 0,
        y: 0,
        locked: false,
        comment: "",
        color: "#175e7a",
        indices: [],
        options: { systemVersioning: true },
        fields: [
          {
            id: "m_id",
            name: "id",
            type: "UUID",
            default: "",
            check: "",
            primary: true,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
          {
            id: "m_body",
            name: "body",
            type: "LONGTEXT",
            size: 65535,
            default: "",
            check: "",
            primary: false,
            unique: false,
            notNull: false,
            increment: false,
            comment: "",
          },
          {
            id: "m_rs",
            name: "row_start",
            type: "VARCHAR",
            size: 40,
            default: "",
            check: "",
            primary: false,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
        ],
      },
    ];
    const mariaReport = auditSchemaQuality(mariaDoc);
    const mariaRules = new Set(mariaReport.findings.map((f) => f.rule));
    assert.ok(mariaRules.has("MYSQL_TEXT_BLOB_WITH_SIZE"));
    assert.ok(mariaRules.has("MARIADB_SYSTEM_VERSIONING_COLUMN_CONFLICT"));

    const oracleDoc = createEmptyDiagramDocument("oraclesql");
    oracleDoc.tables = [
      {
        id: "o1",
        name: "parent",
        x: 0,
        y: 0,
        locked: false,
        comment: "",
        color: "#175e7a",
        indices: [],
        fields: [
          {
            id: "p_id",
            name: "id",
            type: "NUMBER",
            default: "",
            check: "",
            primary: true,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
        ],
      },
      {
        id: "o2",
        name: "child",
        x: 0,
        y: 0,
        locked: false,
        comment: "",
        color: "#175e7a",
        indices: [],
        fields: [
          {
            id: "c_id",
            name: "id",
            type: "NUMBER",
            default: "",
            check: "",
            primary: true,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
          {
            id: "c_pid",
            name: "parent_id",
            type: "NUMBER",
            default: "",
            check: "",
            primary: false,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
        ],
      },
    ];
    oracleDoc.references = [
      {
        id: "or1",
        name: "fk_child_parent",
        startTableId: "o2",
        startFieldId: "c_pid",
        endTableId: "o1",
        endFieldId: "p_id",
        cardinality: "many_to_one",
        updateConstraint: "Cascade",
        deleteConstraint: "Cascade",
      },
    ];
    const oracleReport = auditSchemaQuality(oracleDoc);
    assert.ok(
      oracleReport.findings.some((f) => f.rule === "ORACLE_UNSUPPORTED_ON_UPDATE"),
    );

    const sqliteDoc = createEmptyDiagramDocument("sqlite");
    sqliteDoc.tables = [
      {
        id: "s1",
        name: "bad_autoinc",
        x: 0,
        y: 0,
        locked: false,
        comment: "",
        color: "#175e7a",
        indices: [],
        fields: [
          {
            id: "s_t",
            name: "tenant_id",
            type: "INTEGER",
            default: "",
            check: "",
            primary: true,
            unique: false,
            notNull: true,
            increment: false,
            comment: "",
          },
          {
            id: "s_u",
            name: "user_id",
            type: "INTEGER",
            default: "",
            check: "",
            primary: true,
            unique: false,
            notNull: true,
            increment: true, // invalid on composite PK in SQLite
            comment: "",
          },
        ],
      },
    ];
    const sqliteReport = auditSchemaQuality(sqliteDoc);
    assert.ok(
      sqliteReport.findings.some((f) => f.rule === "SQLITE_INVALID_AUTOINCREMENT"),
    );
  });
});
