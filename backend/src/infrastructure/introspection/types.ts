import type {
  DatabaseDialect,
  DiagramDocument,
} from "../../domain/entities/diagram.js";

export interface IntrospectionResult {
  dialect: DatabaseDialect;
  tableCount: number;
  relationshipCount: number;
  document: DiagramDocument;
}

export interface IDatabaseIntrospector<TConfig = unknown> {
  readonly dialect: DatabaseDialect;
  introspect(config: TConfig): Promise<IntrospectionResult> | IntrospectionResult;
}
