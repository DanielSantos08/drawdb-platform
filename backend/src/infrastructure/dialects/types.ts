import type {
  DatabaseDialect,
  DiagramDocument,
  DiagramTable,
  GeneratedColumnSpec,
  TableDialectOptions,
} from "../../domain/entities/diagram.js";

export type DbmlImporterDialect = "postgres" | "mysql" | "mssql" | "oracle";

export interface DialectCapabilities {
  supportsSchemas: boolean;
  supportsEnums: boolean;
  supportsCompositeTypes: boolean;
  supportsSystemVersioning: boolean;
  supportsOnUpdateFk: boolean;
  supportsMaterializedViews: boolean;
  supportsVectors: boolean;
  supportsUnsigned: boolean;
  supportsTableStrictOptions: boolean;
  quoteChar: '"' | "`" | "[";
}

export interface ColumnMetadataPatch {
  type?: string;
  size?: string | number;
  isArray?: boolean;
  unsigned?: boolean;
  check?: string;
  generated?: GeneratedColumnSpec;
  defaultValue?: string;
  increment?: boolean;
  comment?: string;
}

export interface TableMetadataPatch {
  schema?: string;
  options?: TableDialectOptions;
  inherits?: string[];
  columns: Map<string, ColumnMetadataPatch>;
}

export interface IndexMetadataPatch {
  tableName: string;
  indexName: string;
  method?: string;
  where?: string;
}

export interface SqlPreprocessResult {
  sanitizedSql: string;
  dbmlImportFormat: DbmlImporterDialect;
  tableMetadata: Map<string, TableMetadataPatch>;
  indexMetadata: IndexMetadataPatch[];
  extensions: string[];
  warnings: string[];
}

export interface ISqlDialectAdapter {
  readonly dialect: DatabaseDialect;
  readonly capabilities: DialectCapabilities;
  quoteIdentifier(name: string): string;
  formatTableName(table: Pick<DiagramTable, "name" | "schema">): string;
  preprocessImportSql(rawSql: string): SqlPreprocessResult;
  hydrateImportedDocument(
    doc: DiagramDocument,
    prep: SqlPreprocessResult,
  ): DiagramDocument;
  exportSql(doc: DiagramDocument): string;
}
