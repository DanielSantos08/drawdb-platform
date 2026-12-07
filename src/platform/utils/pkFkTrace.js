/**
 * Computes all bidirectional PK <-> FK column correspondences across tables,
 * supporting both single-column and composite foreign keys.
 */
export function getRelationshipColumnPairs(rel) {
  if (
    Array.isArray(rel?.startFieldIds) &&
    Array.isArray(rel?.endFieldIds) &&
    rel.startFieldIds.length > 0 &&
    rel.startFieldIds.length === rel.endFieldIds.length
  ) {
    return rel.startFieldIds.map((sId, idx) => ({
      startFieldId: String(sId),
      endFieldId: String(rel.endFieldIds[idx]),
    }));
  }
  if (rel?.startFieldId !== undefined && rel?.endFieldId !== undefined) {
    return [
      {
        startFieldId: String(rel.startFieldId),
        endFieldId: String(rel.endFieldId),
      },
    ];
  }
  return [];
}

export function getForeignKeyFieldKeySet(relationships) {
  const fkSet = new Set();
  for (const rel of relationships || []) {
    const pairs = getRelationshipColumnPairs(rel);
    for (const pair of pairs) {
      fkSet.add(`${rel.startTableId}::${pair.startFieldId}`);
      fkSet.add(`${rel.endTableId}::${pair.endFieldId}`);
    }
  }
  return fkSet;
}

export function computePkFkCorrespondences(relationships, anchor) {
  const matchedColumnKeys = new Set();
  const matchedTableIds = new Set();
  const matchedRelationshipIds = new Set();

  if (
    !anchor?.tableId ||
    anchor?.fieldId === undefined ||
    anchor?.fieldId === null
  ) {
    return { matchedColumnKeys, matchedTableIds, matchedRelationshipIds };
  }

  const startKey = `${anchor.tableId}::${String(anchor.fieldId)}`;
  matchedColumnKeys.add(startKey);
  matchedTableIds.add(anchor.tableId);

  const queue = [{ tableId: anchor.tableId, fieldId: String(anchor.fieldId) }];

  while (queue.length > 0) {
    const current = queue.shift();
    for (const rel of relationships || []) {
      const pairs = getRelationshipColumnPairs(rel);
      for (const pair of pairs) {
        // Match on start side -> propagate to end side
        if (
          rel.startTableId === current.tableId &&
          pair.startFieldId === current.fieldId
        ) {
          matchedRelationshipIds.add(rel.id);
          const nextKey = `${rel.endTableId}::${pair.endFieldId}`;
          if (!matchedColumnKeys.has(nextKey)) {
            matchedColumnKeys.add(nextKey);
            matchedTableIds.add(rel.endTableId);
            queue.push({ tableId: rel.endTableId, fieldId: pair.endFieldId });
          }
        }
        // Match on end side -> propagate to start side
        if (
          rel.endTableId === current.tableId &&
          pair.endFieldId === current.fieldId
        ) {
          matchedRelationshipIds.add(rel.id);
          const nextKey = `${rel.startTableId}::${pair.startFieldId}`;
          if (!matchedColumnKeys.has(nextKey)) {
            matchedColumnKeys.add(nextKey);
            matchedTableIds.add(rel.startTableId);
            queue.push({
              tableId: rel.startTableId,
              fieldId: pair.startFieldId,
            });
          }
        }
      }
    }
  }

  return { matchedColumnKeys, matchedTableIds, matchedRelationshipIds };
}
