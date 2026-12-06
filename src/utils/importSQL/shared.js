import { DB } from "../../data/constants";

export function findReferencedTable(
  tables,
  currentTable,
  name,
  existingTables = [],
) {
  if (currentTable && currentTable.name === name) return currentTable;
  return (
    tables.find((table) => table.name === name) ??
    existingTables.find((table) => table.name === name)
  );
}

function quoteColumn(str, db) {
  switch (db) {
    case DB.MYSQL:
      return `\`${str}\``;
    case DB.SQLITE:
      return `"${str}"`;
    case DB.POSTGRES:
      return `"${str}"`;
    case DB.MSSQL:
      return `[${str}]`;
    case DB.MARIADB:
      return `\`${str}\``;
  }
}

function extractIdentifierName(node) {
  if (typeof node === "string") return node;
  if (!node || typeof node !== "object") return "";
  if (typeof node.value === "string") return node.value;
  if (node.expr) return extractIdentifierName(node.expr);
  if (Array.isArray(node.name) && node.name.length > 0) {
    return node.name.map(extractIdentifierName).filter(Boolean).join(".");
  }
  if (typeof node.column === "string") return node.column;
  if (node.column) return extractIdentifierName(node.column);
  return "";
}

export function buildSQLFromAST(ast, db = DB.MYSQL) {
  if (!ast) return "";
  if (ast.type === "binary_expr") {
    const leftSQL = buildSQLFromAST(ast.left, db);
    const rightSQL = buildSQLFromAST(ast.right, db);
    return `${leftSQL} ${ast.operator} ${rightSQL}`;
  }

  if (ast.type === "unary_expr") {
    return `${ast.operator} ${buildSQLFromAST(ast.expr, db)}`;
  }

  if (ast.type === "function") {
    let expr = extractIdentifierName(ast.name) || String(ast.name ?? "");
    if (ast.args?.value) {
      expr +=
        "(" +
        ast.args.value
          .map((v) => {
            if (v.type === "column_ref") {
              const colName = extractIdentifierName(v.column);
              return quoteColumn(colName, db) ?? colName;
            }
            if (
              v.type === "single_quote_string" ||
              v.type === "double_quote_string"
            )
              return "'" + v.value + "'";
            return buildSQLFromAST(v, db);
          })
          .join(", ") +
        ")";
    }
    return expr;
  } else if (ast.type === "column_ref") {
    const colName = extractIdentifierName(ast.column);
    return quoteColumn(colName, db) ?? colName;
  } else if (ast.type === "expr_list") {
    const items = (ast.value ?? []).map((v) => buildSQLFromAST(v, db));
    return `(${items.join(", ")})`;
  } else if (ast.type === "single_quote_string" || ast.type === "string") {
    return `'${ast.value}'`;
  } else if (ast.type === "null") {
    return "NULL";
  } else {
    return typeof ast.value === "string"
      ? "'" + ast.value + "'"
      : String(ast.value ?? "");
  }
}
