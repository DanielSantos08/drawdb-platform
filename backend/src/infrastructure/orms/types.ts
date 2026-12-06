import type { DiagramDocument } from "../../domain/entities/diagram.js";

export type OrmFormat = "prisma" | "drizzle" | "sqlalchemy" | "django";

export const ORM_FORMATS: readonly OrmFormat[] = [
  "prisma",
  "drizzle",
  "sqlalchemy",
  "django",
] as const;

export interface IOrmCodec {
  readonly format: OrmFormat;
  readonly displayName: string;
  readonly fileExtension: string;
  readonly defaultFileName: string;
  exportOrm(doc: DiagramDocument): string;
}

export function toPascalCase(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .split("_")
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join("");
  return cleaned || "Model";
}

export function toCamelCase(raw: string): string {
  const pascal = toPascalCase(raw);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

export function toSafeSnake(raw: string): string {
  const s = raw
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/^(\d)/, "_$1");
  return s || "field";
}
