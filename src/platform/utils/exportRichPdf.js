import jsPDF from "jspdf";
import { toJpeg } from "html-to-image";
import { databases } from "../../data/databases";
import { dbToTypes } from "../../data/datatypes";
import { getRelationshipFields } from "../../utils/utils";
import { buildViewSQL } from "../../utils/views";

function formatFieldType(field, database) {
  const typeMeta = dbToTypes[database]?.[field.type];
  const hasSize =
    (typeMeta?.isSized || typeMeta?.hasPrecision) &&
    field.size &&
    field.size !== "";
  return `${field.type || ""}${hasSize ? `(${field.size})` : ""}`;
}

function formatFieldSettings(field, isFk) {
  const parts = [];
  if (field.primary) parts.push("PK");
  if (isFk) parts.push("FK");
  if (field.notNull) parts.push("NOT NULL");
  if (field.unique) parts.push("UNIQUE");
  if (field.increment) parts.push("AUTO_INC");
  if (field.default) parts.push(`DEFAULT ${field.default}`);
  return parts.join(", ") || "NULL";
}

function findFieldReferences(tableId, fieldId, tables, relationships) {
  const tableById = new Map(tables.map((t) => [t.id, t]));
  const refs = [];
  (relationships || []).forEach((r) => {
    const pairs = getRelationshipFields(r);
    pairs.forEach((p) => {
      if (
        String(r.startTableId) === String(tableId) &&
        String(p.startFieldId) === String(fieldId)
      ) {
        const target = tableById.get(r.endTableId);
        const targetField = target?.fields?.find(
          (f) => String(f.id) === String(p.endFieldId),
        );
        if (target) {
          refs.push(
            targetField ? `${target.name}.${targetField.name}` : target.name,
          );
        }
      }
    });
  });
  return refs;
}

/**
 * Generates a rich, multi-page technical PDF document containing:
 *  - Page 1 (Landscape): Cover header, schema metrics, and high-res diagram snapshot
 *  - Following Pages (Portrait): Detailed Tables & Columns specs, Indexes,
 *    Relationships, Views, and Enums/Custom Types — matching the Markdown export.
 */
export async function exportRichDiagramPdf({
  canvasElement,
  title,
  database,
  tables = [],
  relationships = [],
  views = [],
  enums = [],
  types = [],
  mode = "light",
}) {
  const dbName = databases[database]?.name || database || "SQL";
  const nowStr = new Date().toLocaleString();
  const safeName = (title || "diagram")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const filename = `${safeName || "diagram"}_${new Date().toISOString().slice(0, 10)}.pdf`;

  // Capture high-res diagram image first (if canvas is mounted)
  let diagramDataUrl = null;
  let canvasW = 1200;
  let canvasH = 720;
  if (
    canvasElement &&
    canvasElement.offsetWidth > 0 &&
    canvasElement.offsetHeight > 0
  ) {
    canvasW = canvasElement.offsetWidth;
    canvasH = canvasElement.offsetHeight;
    diagramDataUrl = await toJpeg(canvasElement, {
      quality: 0.94,
      pixelRatio: 2,
      backgroundColor: mode === "dark" ? "#1e1e22" : "#ffffff",
      cacheBust: true,
    });
  }

  // Page 1: Landscape A4 with Cover Banner + Full Diagram Snapshot
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 36;

  // Top Header Band
  doc.setFillColor(24, 34, 56);
  doc.rect(0, 0, pageW, 74, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(title || "Database Schema Documentation", margin, 32);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `${dbName}  •  ${tables.length} tables  •  ${relationships.length} relationships` +
      (views.length ? `  •  ${views.length} views` : "") +
      (enums.length ? `  •  ${enums.length} enums` : ""),
    margin,
    54,
  );
  doc.text(`Exported: ${nowStr}`, pageW - margin, 54, { align: "right" });

  // Diagram Image Frame
  if (diagramDataUrl) {
    const maxImgW = pageW - margin * 2;
    const maxImgH = pageH - 110 - margin;
    const aspect = canvasW / Math.max(1, canvasH);
    let drawW = maxImgW;
    let drawH = drawW / aspect;
    if (drawH > maxImgH) {
      drawH = maxImgH;
      drawW = drawH * aspect;
    }
    const imgX = margin + (maxImgW - drawW) / 2;
    const imgY = 92 + (maxImgH - drawH) / 2;

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.75);
    doc.rect(imgX - 1, imgY - 1, drawW + 2, drawH + 2);
    doc.addImage(diagramDataUrl, "JPEG", imgX, imgY, drawW, drawH);
  } else {
    doc.setTextColor(100, 116, 139);
    doc.setFontSize(12);
    doc.text(
      "Diagram canvas snapshot unavailable in current view.",
      pageW / 2,
      pageH / 2,
      { align: "center" },
    );
  }

  // Helper for Portrait Specification Pages
  const pMargin = 38;
  let curY = 0;
  let pW = 0;
  let pH = 0;

  const startPortraitPage = () => {
    doc.addPage("a4", "portrait");
    pW = doc.internal.pageSize.getWidth();
    pH = doc.internal.pageSize.getHeight();
    curY = pMargin + 10;
  };

  const ensureSpace = (neededHeight) => {
    if (curY + neededHeight > pH - pMargin - 16) {
      startPortraitPage();
    }
  };

  const drawSectionTitle = (label) => {
    ensureSpace(34);
    doc.setFillColor(241, 245, 249);
    doc.rect(pMargin, curY - 14, pW - pMargin * 2, 22, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(label, pMargin + 8, curY + 1);
    curY += 20;
  };

  const drawTableGrid = (headers, colWidths, rows) => {
    const headerH = 18;
    const drawHeader = () => {
      ensureSpace(headerH + 18);
      doc.setFillColor(30, 41, 59);
      doc.rect(pMargin, curY, pW - pMargin * 2, headerH, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(255, 255, 255);
      let x = pMargin + 5;
      headers.forEach((h, i) => {
        doc.text(h, x, curY + 12);
        x += colWidths[i];
      });
      curY += headerH;
    };

    drawHeader();

    rows.forEach((row, rIdx) => {
      const wrappedCols = row.map((cell, cIdx) =>
        doc.splitTextToSize(
          String(cell ?? ""),
          Math.max(24, colWidths[cIdx] - 8),
        ),
      );
      const maxLines = Math.max(1, ...wrappedCols.map((w) => w.length));
      const rowH = Math.max(16, maxLines * 10.5 + 6);

      if (curY + rowH > pH - pMargin - 16) {
        startPortraitPage();
        drawHeader();
      }

      if (rIdx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(pMargin, curY, pW - pMargin * 2, rowH, "F");
      }

      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.5);
      doc.line(pMargin, curY + rowH, pW - pMargin, curY + rowH);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);

      let x = pMargin + 5;
      wrappedCols.forEach((lines, cIdx) => {
        if (cIdx === 0) doc.setFont("helvetica", "bold");
        else doc.setFont("helvetica", "normal");
        doc.text(lines, x, curY + 11);
        x += colWidths[cIdx];
      });

      curY += rowH;
    });

    curY += 12;
  };

  if (tables.length > 0 || relationships.length > 0 || views.length > 0) {
    startPortraitPage();
    const contentW = pW - pMargin * 2;

    // 1. Tables & Columns Section
    if (tables.length > 0) {
      drawSectionTitle(`Table Structure (${tables.length})`);

      const colWidths = [
        contentW * 0.21,
        contentW * 0.17,
        contentW * 0.24,
        contentW * 0.18,
        contentW * 0.2,
      ];

      tables.forEach((table) => {
        ensureSpace(46);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);
        doc.setTextColor(15, 23, 42);
        const fullTableName = table.schema
          ? `${table.schema}.${table.name}`
          : table.name;
        doc.text(fullTableName, pMargin, curY);
        curY += 12;

        if (table.comment) {
          doc.setFont("helvetica", "italic");
          doc.setFontSize(8.5);
          doc.setTextColor(71, 85, 105);
          const commentLines = doc.splitTextToSize(table.comment, contentW);
          doc.text(commentLines, pMargin, curY);
          curY += commentLines.length * 10 + 4;
        }

        const fieldRows = (table.fields || []).map((field) => {
          const refs = findFieldReferences(
            table.id,
            field.id,
            tables,
            relationships,
          );
          return [
            field.name,
            formatFieldType(field, database),
            formatFieldSettings(field, refs.length > 0),
            refs.join(", "),
            field.comment || "",
          ];
        });

        drawTableGrid(
          ["Column", "Type", "Constraints", "References", "Note"],
          colWidths,
          fieldRows,
        );

        if ((table.indices || []).length > 0) {
          ensureSpace(24);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(8.5);
          doc.setTextColor(51, 65, 85);
          doc.text("Indexes:", pMargin, curY);
          curY += 11;
          doc.setFont("helvetica", "normal");
          doc.setFontSize(8);
          table.indices.forEach((idx) => {
            ensureSpace(12);
            doc.text(
              `• ${idx.name}${idx.unique ? " (UNIQUE)" : ""}: ${(idx.fields || []).join(", ")}`,
              pMargin + 10,
              curY,
            );
            curY += 11;
          });
          curY += 6;
        }
      });
    }

    // 2. Relationships Section
    if (relationships.length > 0) {
      drawSectionTitle(`Relationships (${relationships.length})`);
      const tableById = new Map(tables.map((t) => [t.id, t]));
      const relRows = relationships.map((r) => {
        const startTbl = tableById.get(r.startTableId);
        const endTbl = tableById.get(r.endTableId);
        const pairs = getRelationshipFields(r);
        const cols = pairs
          .map((p) => {
            const sf = startTbl?.fields?.find((f) => f.id === p.startFieldId);
            const ef = endTbl?.fields?.find((f) => f.id === p.endFieldId);
            return `${sf?.name || "?"} → ${ef?.name || "?"}`;
          })
          .join(", ");
        return [
          startTbl?.name || "?",
          endTbl?.name || "?",
          cols,
          r.cardinality || "",
          `${r.deleteConstraint || "No action"} / ${r.updateConstraint || "No action"}`,
        ];
      });

      drawTableGrid(
        ["From Table", "To Table", "Columns", "Cardinality", "Delete / Update"],
        [
          contentW * 0.2,
          contentW * 0.2,
          contentW * 0.25,
          contentW * 0.15,
          contentW * 0.2,
        ],
        relRows,
      );
    }

    // 3. Views Section
    if (views.length > 0) {
      drawSectionTitle(`Views (${views.length})`);
      views.forEach((view) => {
        ensureSpace(36);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        doc.text(
          `${view.name}${view.materialized ? " (MATERIALIZED)" : ""}`,
          pMargin,
          curY,
        );
        curY += 12;

        const sql = buildViewSQL(view, tables, database);
        if (sql) {
          doc.setFont("courier", "normal");
          doc.setFontSize(7.5);
          doc.setTextColor(51, 65, 85);
          const sqlLines = doc.splitTextToSize(sql, contentW - 12);
          ensureSpace(sqlLines.length * 9.5 + 10);
          doc.text(sqlLines, pMargin + 6, curY);
          curY += sqlLines.length * 9.5 + 10;
        }
      });
    }

    // 4. Enums / Custom Types Section
    if (enums.length > 0 || types.length > 0) {
      drawSectionTitle("Enums & Custom Types");
      const enumRows = [
        ...enums.map((e) => [e.name, "ENUM", (e.values || []).join(", ")]),
        ...types.map((tp) => [
          tp.name,
          "TYPE",
          (tp.fields || []).map((f) => `${f.name}: ${f.type}`).join(", "),
        ]),
      ];
      drawTableGrid(
        ["Name", "Kind", "Definition"],
        [contentW * 0.25, contentW * 0.15, contentW * 0.6],
        enumRows,
      );
    }
  }

  // Add subtle page numbers to every page
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `${title || "drawDB"} — Page ${i} of ${totalPages}`,
      pw - 36,
      ph - 18,
      {
        align: "right",
      },
    );
  }

  doc.save(filename);
  return filename;
}
