import { DB } from "../../data/constants";

export const DIALECT_OPTIONS = [
  { value: DB.POSTGRES, label: "PostgreSQL" },
  { value: DB.MYSQL, label: "MySQL" },
  { value: DB.SQLITE, label: "SQLite" },
  { value: DB.MARIADB, label: "MariaDB" },
  { value: DB.MSSQL, label: "SQL Server (MSSQL)" },
  { value: DB.ORACLESQL, label: "Oracle SQL" },
  { value: DB.GENERIC, label: "Generic SQL" },
];

export function initialsOf(name) {
  const parts = String(name || "U")
    .trim()
    .split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return String(name || "U")
    .slice(0, 2)
    .toUpperCase();
}

export function evaluatePasswordStrength(pw) {
  if (!pw) return null;
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score += 1;
  if (score <= 1) {
    return {
      level: "weak",
      pct: 33,
      labelKey: "portal.strengthWeak",
      color: "var(--semi-color-danger)",
    };
  }
  if (score <= 2) {
    return {
      level: "medium",
      pct: 66,
      labelKey: "portal.strengthMedium",
      color: "var(--semi-color-warning)",
    };
  }
  return {
    level: "strong",
    pct: 100,
    labelKey: "portal.strengthStrong",
    color: "var(--semi-color-success)",
  };
}
