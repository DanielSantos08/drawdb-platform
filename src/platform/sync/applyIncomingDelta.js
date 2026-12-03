function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Applies an incoming remote DiagramDelta onto drawDB's React state setters.
 */
export function applyIncomingDeltaToSetters(delta, setters) {
  if (!delta || !setters) return;
  const { target, action, entityId, data } = delta;
  const payload = Array.isArray(data) ? data : [];

  switch (target) {
    case "database": {
      if (typeof payload[0] === "string") {
        setters.setDatabase?.(payload[0]);
      }
      break;
    }

    case "sqlHeader": {
      if (typeof payload[0] === "string") {
        setters.setSqlHeader?.(payload[0]);
      }
      break;
    }

    case "table": {
      const id = String(entityId);
      if (action === "create" && isObject(payload[0])) {
        const created = payload[0];
        setters.setTables?.((prev) => {
          const exists = prev.some((t) => t.id === created.id);
          return exists
            ? prev.map((t) => (t.id === created.id ? created : t))
            : [...prev, created];
        });
      } else if (action === "delete") {
        setters.setRelationships?.((prev) =>
          prev.filter((r) => r.startTableId !== id && r.endTableId !== id),
        );
        setters.setTables?.((prev) => prev.filter((t) => t.id !== id));
      } else if (action === "update") {
        if (
          payload.length >= 3 &&
          (typeof payload[1] === "string" || typeof payload[1] === "number") &&
          isObject(payload[2])
        ) {
          const fieldId = String(payload[1]);
          const fieldPatch = payload[2];
          setters.setTables?.((prev) =>
            prev.map((table) =>
              table.id === id
                ? {
                    ...table,
                    fields: table.fields.map((f) =>
                      String(f.id) === fieldId ? { ...f, ...fieldPatch } : f,
                    ),
                  }
                : table,
            ),
          );
        } else if (isObject(payload[1])) {
          const tablePatch = payload[1];
          setters.setTables?.((prev) =>
            prev.map((t) => (t.id === id ? { ...t, ...tablePatch } : t)),
          );
        }
      }
      break;
    }

    case "relationship": {
      const id = String(entityId);
      if (action === "create" && isObject(payload[0])) {
        const created = payload[0];
        setters.setRelationships?.((prev) => {
          const exists = prev.some((r) => String(r.id) === String(created.id));
          return exists
            ? prev.map((r) =>
                String(r.id) === String(created.id) ? created : r,
              )
            : [...prev, created];
        });
      } else if (action === "delete") {
        setters.setRelationships?.((prev) =>
          prev.filter((r) => String(r.id) !== id),
        );
      } else if (action === "update" && isObject(payload[1])) {
        const patch = payload[1];
        setters.setRelationships?.((prev) =>
          prev.map((r) => (String(r.id) === id ? { ...r, ...patch } : r)),
        );
      }
      break;
    }

    case "area": {
      const id = String(entityId);
      if (action === "create" && isObject(payload[0])) {
        const created = payload[0];
        setters.setAreas?.((prev) =>
          prev.some((a) => String(a.id) === String(created.id))
            ? prev.map((a) =>
                String(a.id) === String(created.id) ? created : a,
              )
            : [...prev, created],
        );
      } else if (action === "delete") {
        setters.setAreas?.((prev) => prev.filter((a) => String(a.id) !== id));
      } else if (action === "update" && isObject(payload[1])) {
        const patch = payload[1];
        setters.setAreas?.((prev) =>
          prev.map((a) => (String(a.id) === id ? { ...a, ...patch } : a)),
        );
      }
      break;
    }

    case "note": {
      if (action === "create" && isObject(payload[0])) {
        const created = payload[0];
        setters.setNotes?.((prev) => [
          ...prev,
          { ...created, id: prev.length },
        ]);
      } else if (action === "delete") {
        setters.setNotes?.((prev) =>
          prev
            .filter((n) => String(n.id) !== String(entityId))
            .map((n, idx) => ({ ...n, id: idx })),
        );
      } else if (action === "update" && isObject(payload[1])) {
        const patch = payload[1];
        setters.setNotes?.((prev) =>
          prev.map((n) =>
            String(n.id) === String(entityId) ? { ...n, ...patch } : n,
          ),
        );
      }
      break;
    }

    case "view": {
      const id = String(entityId);
      if (action === "create" && isObject(payload[0])) {
        const created = payload[0];
        setters.setViews?.((prev) =>
          prev.some((v) => v.id === created.id)
            ? prev.map((v) => (v.id === created.id ? created : v))
            : [...prev, created],
        );
      } else if (action === "delete") {
        setters.setViews?.((prev) => prev.filter((v) => v.id !== id));
      } else if (action === "update" && isObject(payload[1])) {
        const patch = payload[1];
        setters.setViews?.((prev) =>
          prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
        );
      }
      break;
    }

    case "enums": {
      if (Array.isArray(payload[0])) {
        setters.setEnums?.(payload[0]);
      }
      break;
    }

    case "types": {
      if (Array.isArray(payload[0])) {
        setters.setTypes?.(payload[0]);
      }
      break;
    }

    default:
      break;
  }
}

export function applySnapshotDocumentToSetters(doc, setters) {
  if (!doc || !setters) return;
  if (doc.database) setters.setDatabase?.(doc.database);
  setters.setTables?.(doc.tables ?? []);
  setters.setRelationships?.(doc.references ?? doc.relationships ?? []);
  setters.setAreas?.(doc.areas ?? doc.subjectAreas ?? []);
  setters.setNotes?.(doc.notes ?? []);
  setters.setViews?.(doc.views ?? []);
  setters.setEnums?.(doc.enums ?? []);
  setters.setTypes?.(doc.types ?? []);
  setters.setSqlHeader?.(doc.sqlHeader ?? "");
}
