import type { DatabaseDialect } from "../../domain/entities/diagram.js";
import { MariaDbDialectAdapter } from "./MariaDbDialectAdapter.js";
import { MssqlDialectAdapter } from "./MssqlDialectAdapter.js";
import { MySqlDialectAdapter } from "./MySqlDialectAdapter.js";
import { OracleDialectAdapter } from "./OracleDialectAdapter.js";
import { PostgresDialectAdapter } from "./PostgresDialectAdapter.js";
import { SqliteDialectAdapter } from "./SqliteDialectAdapter.js";
import type { ISqlDialectAdapter } from "./types.js";

/**
 * Strategy Registry mapping each DatabaseDialect to its dedicated adapter.
 * Adding a new database (e.g. ClickHouse, DuckDB, Snowflake) only requires
 * implementing ISqlDialectAdapter and registering it here.
 */
export class SqlDialectRegistry {
  private readonly adapters = new Map<DatabaseDialect, ISqlDialectAdapter>();
  private readonly fallback: ISqlDialectAdapter;

  constructor(customAdapters?: ISqlDialectAdapter[]) {
    const postgres = new PostgresDialectAdapter();
    this.fallback = postgres;

    const defaults: ISqlDialectAdapter[] = [
      postgres,
      new MariaDbDialectAdapter(),
      new MySqlDialectAdapter(),
      new SqliteDialectAdapter(),
      new MssqlDialectAdapter(),
      new OracleDialectAdapter(),
    ];

    for (const adapter of customAdapters ?? defaults) {
      this.register(adapter);
    }
  }

  register(adapter: ISqlDialectAdapter): void {
    this.adapters.set(adapter.dialect, adapter);
  }

  get(dialect: DatabaseDialect): ISqlDialectAdapter {
    return this.adapters.get(dialect) ?? this.fallback;
  }

  listDialects(): DatabaseDialect[] {
    return Array.from(this.adapters.keys());
  }
}

export const defaultSqlDialectRegistry = new SqlDialectRegistry();
