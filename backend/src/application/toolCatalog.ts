/**
 * Single Source of Truth for supported schema export/import formats and
 * read-only tool governance shared across HTTP API, AI Architect, and MCP Server.
 */

export const ALL_EXPORT_FORMATS = [
  "sql",
  "dbml",
  "mermaid",
  "json",
  "prisma",
  "drizzle",
  "sqlalchemy",
  "django",
  "graphml",
  "graphql",
  "pgq",
] as const;

export type SupportedExportFormat = (typeof ALL_EXPORT_FORMATS)[number];

export const ALL_IMPORT_FORMATS = [
  "sql",
  "dbml",
  "json",
  "graphml",
  "prisma",
  "drizzle",
  "sqlalchemy",
  "django",
] as const;

export type SupportedImportFormat = (typeof ALL_IMPORT_FORMATS)[number];

export const EXPORT_FORMAT_SET: ReadonlySet<string> = new Set(
  ALL_EXPORT_FORMATS,
);

export const IMPORT_FORMAT_SET: ReadonlySet<string> = new Set(
  ALL_IMPORT_FORMATS,
);
