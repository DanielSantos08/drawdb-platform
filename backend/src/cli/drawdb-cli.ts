#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseDrawDbJsonDocument } from "../application/GitHubSyncApplicationService.js";
import {
  EXPORT_FORMAT_SET,
  type SupportedExportFormat,
} from "../application/toolCatalog.js";
import {
  DatabaseDialectSchema,
  type DatabaseDialect,
  type DiagramDocument,
} from "../domain/entities/diagram.js";
import { analyzeSchemaGraph } from "../domain/services/schemaGraphEngine.js";
import { generateSchemaMigrationDiff } from "../domain/services/schemaMigrationDiff.js";
import { auditSchemaQuality } from "../domain/services/schemaQualityAuditor.js";
import { SqlDbmlCodec } from "../infrastructure/codecs/SqlDbmlCodec.js";
import { defaultGraphMlCodec } from "../infrastructure/graphs/GraphMlCodec.js";
import { defaultGraphQlSdlCodec } from "../infrastructure/graphs/GraphQlSdlCodec.js";
import { defaultSqlPgqCodec } from "../infrastructure/graphs/SqlPgqCodec.js";
import { defaultOrmCodecRegistry } from "../infrastructure/orms/OrmCodecRegistry.js";

const codec = new SqlDbmlCodec();

function parseFlag(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= argv.length) return undefined;
  return argv[idx + 1];
}

export function loadDocumentFromFile(
  filePath: string,
  dialect: DatabaseDialect,
): DiagramDocument {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Input file not found: ${resolved}`);
  }
  const source = fs.readFileSync(resolved, "utf8");
  const lower = resolved.toLowerCase();

  if (lower.endsWith(".drawdb.json") || lower.endsWith(".json")) {
    return parseDrawDbJsonDocument(source, dialect);
  }
  if (lower.endsWith(".dbml")) {
    return codec.importDbml(source, dialect);
  }
  if (lower.endsWith(".graphml") || lower.endsWith(".xml")) {
    return defaultGraphMlCodec.importGraphMl(source, dialect);
  }
  if (lower.endsWith(".prisma")) {
    return defaultOrmCodecRegistry.importOrm("prisma", source, dialect);
  }
  if (lower.endsWith(".ts") || lower.endsWith(".js")) {
    return defaultOrmCodecRegistry.importOrm("drizzle", source, dialect);
  }
  if (lower.endsWith(".py")) {
    const isDjango = /models\.Model/.test(source);
    return defaultOrmCodecRegistry.importOrm(
      isDjango ? "django" : "sqlalchemy",
      source,
      dialect,
    );
  }
  return codec.importSql(source, dialect);
}

export function runCli(argv: string[]): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  const [command, ...rest] = argv;
  const rawDialect = parseFlag(rest, "--dialect") ?? "postgresql";
  const parsedDialect = DatabaseDialectSchema.safeParse(rawDialect);
  if (!parsedDialect.success) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `Unsupported dialect "${rawDialect}".`,
    };
  }
  const dialect = parsedDialect.data;

  try {
    switch (command) {
      case "audit": {
        const file = rest[0];
        if (!file || file.startsWith("--")) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "Usage: drawdb-cli audit <schema-file> [--dialect postgresql] [--min-score 80]",
          };
        }
        const minScore = Number(parseFlag(rest, "--min-score") ?? "0");
        const doc = loadDocumentFromFile(file, dialect);
        const report = auditSchemaQuality(doc);
        const failed =
          report.score < minScore ||
          (minScore > 0 && report.stats.errors > 0);
        return {
          exitCode: failed ? 1 : 0,
          stdout: `${JSON.stringify(report, null, 2)}\n`,
          stderr: failed
            ? `Audit gate failed: score ${report.score}/100 (min ${minScore}), errors=${report.stats.errors}\n`
            : "",
        };
      }

      case "export": {
        const file = rest[0];
        const target = parseFlag(rest, "--to") ?? "sql";
        if (!file || file.startsWith("--") || !EXPORT_FORMAT_SET.has(target)) {
          return {
            exitCode: 1,
            stdout: "",
            stderr:
              "Usage: drawdb-cli export <schema-file> --to <sql|dbml|mermaid|json|prisma|drizzle|sqlalchemy|django|graphml|graphql|pgq> [--dialect postgresql]",
          };
        }
        const doc = loadDocumentFromFile(file, dialect);
        const fmt = target as SupportedExportFormat;
        let output: string;
        if (fmt === "dbml") output = codec.exportDbml(doc);
        else if (fmt === "mermaid") output = codec.exportMermaid(doc);
        else if (fmt === "graphml") output = defaultGraphMlCodec.exportGraphMl(doc);
        else if (fmt === "graphql") output = defaultGraphQlSdlCodec.exportGraphQlSdl(doc);
        else if (fmt === "pgq") output = defaultSqlPgqCodec.exportSqlPgq(doc);
        else if (defaultOrmCodecRegistry.isOrmFormat(fmt)) {
          output = defaultOrmCodecRegistry.get(fmt).exportOrm(doc);
        } else if (fmt === "json") {
          output = JSON.stringify(doc, null, 2);
        } else {
          output = codec.exportSql(doc, dialect);
        }
        return { exitCode: 0, stdout: `${output}\n`, stderr: "" };
      }

      case "graph": {
        const file = rest[0];
        if (!file || file.startsWith("--")) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "Usage: drawdb-cli graph <schema-file> [--dialect postgresql]",
          };
        }
        const doc = loadDocumentFromFile(file, dialect);
        const topo = analyzeSchemaGraph(doc);
        return {
          exitCode: 0,
          stdout: `${JSON.stringify(topo, null, 2)}\n`,
          stderr: "",
        };
      }

      case "diff": {
        const fromFile = rest[0];
        const toFile = rest[1];
        if (!fromFile || !toFile || fromFile.startsWith("--") || toFile.startsWith("--")) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "Usage: drawdb-cli diff <from-file> <to-file> [--dialect postgresql]",
          };
        }
        const fromDoc = loadDocumentFromFile(fromFile, dialect);
        const toDoc = loadDocumentFromFile(toFile, dialect);
        const diff = generateSchemaMigrationDiff(fromDoc, toDoc, dialect);
        return {
          exitCode: 0,
          stdout: `${diff.sql}\n`,
          stderr: "",
        };
      }

      default:
        return {
          exitCode: command === "--help" || command === "-h" ? 0 : 1,
          stdout: [
            "drawDB Platform CLI — CI/CD Schema Audit, Diff, Export & Graph Analytics",
            "",
            "Commands:",
            "  audit <file> [--dialect postgresql] [--min-score 80]",
            "  export <file> --to <format> [--dialect postgresql]",
            "  graph <file> [--dialect postgresql]",
            "  diff <from-file> <to-file> [--dialect postgresql]",
          ].join("\n") + "\n",
          stderr: "",
        };
    }
  } catch (err) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `${err instanceof Error ? err.message : String(err)}\n`,
    };
  }
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("drawdb-cli.ts") ||
    process.argv[1].endsWith("drawdb-cli.js"));

if (isMain) {
  const res = runCli(process.argv.slice(2));
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.exitCode);
}
