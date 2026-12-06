import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Action, Cardinality, ObjectType, Tab } from "../../data/constants";
import {
  useCanvas,
  useDiagram,
  useLayout,
  useSelect,
  useSettings,
  useTransform,
  useUndoRedo,
} from "../../hooks";
import { useTranslation } from "react-i18next";
import { Button, SideSheet } from "@douyinfe/semi-ui";
import RelationshipInfo from "../EditorSidePanel/RelationshipsTab/RelationshipInfo";
import {
  getVisibleFieldEntries,
  getRelationshipFields,
  getTableWidth,
} from "../../utils/utils";
import {
  computeCompositeRelationshipGeometry,
  computeSingleRelationshipGeometry,
  dragOrthogonalSegment,
  simplifyOrthogonalWaypoints,
} from "../../platform/routing/relationshipRoute";
import { usePlatformI18n } from "../../platform/i18n/platformI18n";

const labelFontSize = 16;
const cardinalityOffset = 28;

function waypointsEqual(a, b) {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i++) {
    if (arrA[i].x !== arrB[i].x || arrA[i].y !== arrB[i].y) return false;
  }
  return true;
}

export default memo(function Relationship({
  data,
  startTable,
  endTable,
  startRelatedFieldKeys,
  endRelatedFieldKeys,
}) {
  const { layout } = useLayout();
  const { selectedElement, setSelectedElement } = useSelect();

  const isEditingRoute =
    !layout.readOnly &&
    selectedElement.element === ObjectType.RELATIONSHIP &&
    selectedElement.id === data.id &&
    Boolean(selectedElement.editingRoute);

  const enterLineEdit = useCallback(
    (e) => {
      e?.stopPropagation();
      if (layout.readOnly) {
        setSelectedElement((prev) => ({
          ...prev,
          ...(layout.sidebar && { currentTab: Tab.RELATIONSHIPS }),
          element: ObjectType.RELATIONSHIP,
          id: data.id,
          open: !layout.sidebar,
          editingRoute: false,
        }));
        return;
      }

      setSelectedElement((prev) => ({
        ...prev,
        ...(layout.sidebar && { currentTab: Tab.RELATIONSHIPS }),
        element: ObjectType.RELATIONSHIP,
        id: data.id,
        open: false,
        editingRoute: true,
      }));
      if (layout.sidebar) {
        document
          .getElementById(`scroll_ref_${data.id}`)
          ?.scrollIntoView({ behavior: "smooth" });
      }
    },
    [data.id, layout.readOnly, layout.sidebar, setSelectedElement],
  );

  const exitLineEdit = useCallback(() => {
    setSelectedElement((prev) =>
      prev.element === ObjectType.RELATIONSHIP &&
      prev.id === data.id &&
      prev.editingRoute
        ? { ...prev, editingRoute: false }
        : prev,
    );
  }, [data.id, setSelectedElement]);

  const openPropertiesSheet = useCallback(() => {
    setSelectedElement((prev) => ({
      ...prev,
      ...(layout.sidebar && { currentTab: Tab.RELATIONSHIPS }),
      element: ObjectType.RELATIONSHIP,
      id: data.id,
      open: true,
      editingRoute: false,
    }));
  }, [data.id, layout.sidebar, setSelectedElement]);

  return (
    <RelationshipPath
      data={data}
      startTable={startTable}
      endTable={endTable}
      startRelatedFieldKeys={startRelatedFieldKeys}
      endRelatedFieldKeys={endRelatedFieldKeys}
      isEditingRoute={isEditingRoute}
      onDoubleClickLine={enterLineEdit}
      onExitLineEdit={exitLineEdit}
      onOpenProperties={openPropertiesSheet}
    />
  );
});

export function RelationshipEditSheet() {
  const { layout } = useLayout();
  const { selectedElement, setSelectedElement } = useSelect();
  const { relationships } = useDiagram();
  const { t } = useTranslation();

  const data =
    selectedElement.element === ObjectType.RELATIONSHIP &&
    selectedElement.open &&
    !layout.sidebar
      ? relationships.find((r) => r.id === selectedElement.id)
      : null;

  return (
    <SideSheet
      title={t("edit")}
      size="small"
      visible={Boolean(data)}
      onCancel={() => {
        setSelectedElement((prev) => ({
          ...prev,
          open: false,
        }));
      }}
      style={{ paddingBottom: "16px" }}
    >
      <div className="sidesheet-theme">
        {data && <RelationshipInfo data={data} />}
      </div>
    </SideSheet>
  );
}

const RelationshipPath = memo(function RelationshipPath({
  data,
  startTable,
  endTable,
  startRelatedFieldKeys,
  endRelatedFieldKeys,
  isEditingRoute,
  onDoubleClickLine,
  onExitLineEdit,
  onOpenProperties,
}) {
  const { settings } = useSettings();
  const { layout } = useLayout();
  const { transform } = useTransform();
  const { coords, pointer } = useCanvas();
  const { updateRelationship } = useDiagram();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const { t } = useTranslation();
  const { pt } = usePlatformI18n();

  const [hovered, setHovered] = useState(false);
  const [hoveredSegIndex, setHoveredSegIndex] = useState(null);
  const [activeSegIndex, setActiveSegIndex] = useState(null);
  const [draftWaypoints, setDraftWaypoints] = useState(null);
  const [anchors, setAnchors] = useState(null);

  const pathRef = useRef(null);
  const labelRef = useRef(null);
  const isDraggingRef = useRef(false);

  const pathValues = useMemo(() => {
    if (!startTable || !endTable || startTable.hidden || endTable.hidden)
      return null;

    const startEntries = getVisibleFieldEntries(
      startTable,
      startRelatedFieldKeys,
    );
    const endEntries = getVisibleFieldEntries(endTable, endRelatedFieldKeys);
    const indexOf = (entries, fieldId) =>
      entries.findIndex(
        ({ field, originalIndex }) =>
          field.id === fieldId || originalIndex === fieldId,
      );

    const pairs = getRelationshipFields(data);

    return {
      startFieldIndex: indexOf(startEntries, data.startFieldId),
      endFieldIndex: indexOf(endEntries, data.endFieldId),
      startFieldIndices: pairs.map((p) =>
        indexOf(startEntries, p.startFieldId),
      ),
      endFieldIndices: pairs.map((p) => indexOf(endEntries, p.endFieldId)),
      startTable: {
        x: startTable.x,
        y: startTable.y,
        width: getTableWidth(startTable),
        comment: startTable.comment,
        fields: startEntries.map(({ field }) => field),
      },
      endTable: {
        x: endTable.x,
        y: endTable.y,
        width: getTableWidth(endTable),
        comment: endTable.comment,
        fields: endEntries.map(({ field }) => field),
      },
    };
  }, [startTable, endTable, startRelatedFieldKeys, endRelatedFieldKeys, data]);

  const isComposite = (pathValues?.startFieldIndices?.length ?? 0) > 1;
  const effectiveWaypoints = draftWaypoints ?? data.waypoints;

  const geometry = useMemo(() => {
    if (!pathValues) return null;
    if (isComposite) {
      return computeCompositeRelationshipGeometry(
        {
          startTable: pathValues.startTable,
          endTable: pathValues.endTable,
          startFieldIndices: pathValues.startFieldIndices,
          endFieldIndices: pathValues.endFieldIndices,
        },
        effectiveWaypoints,
        1,
        settings.showComments,
      );
    }
    return computeSingleRelationshipGeometry(
      pathValues,
      effectiveWaypoints,
      1,
      settings.showComments,
    );
  }, [pathValues, isComposite, effectiveWaypoints, settings.showComments]);

  const d = geometry?.path ?? null;

  // Exit edit mode on Escape or left-click outside the relationship & edit bar
  useEffect(() => {
    if (!isEditingRoute) {
      setHoveredSegIndex(null);
      setActiveSegIndex(null);
      return undefined;
    }

    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        onExitLineEdit();
      }
    };

    const handleDocPointerDown = (e) => {
      if (isDraggingRef.current) return;
      // Allow middle/right button canvas panning while keeping edit mode active
      if (e.button !== 0) return;
      const target = e.target;
      if (
        target?.closest?.(`[data-relationship-edit="${data.id}"]`) ||
        target?.closest?.(`[data-relationship-edit-bar="${data.id}"]`)
      ) {
        return;
      }
      onExitLineEdit();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handleDocPointerDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handleDocPointerDown, true);
    };
  }, [isEditingRoute, data.id, onExitLineEdit]);

  const commitWaypoints = useCallback(
    (nextWaypoints) => {
      const prevWaypoints = Array.isArray(data.waypoints) ? data.waypoints : [];
      const cleaned = Array.isArray(nextWaypoints) ? nextWaypoints : [];
      if (waypointsEqual(prevWaypoints, cleaned)) return;

      updateRelationship(data.id, { waypoints: cleaned });
      setUndoStack((prev) => [
        ...prev,
        {
          action: Action.EDIT,
          element: ObjectType.RELATIONSHIP,
          component: "self",
          rid: data.id,
          undo: { waypoints: prevWaypoints },
          redo: { waypoints: cleaned },
          message: t("edit_relationship", {
            refName: data.name,
            extra: "[route]",
          }),
        },
      ]);
      setRedoStack([]);
    },
    [
      data.id,
      data.name,
      data.waypoints,
      setRedoStack,
      setUndoStack,
      t,
      updateRelationship,
    ],
  );

  const handleResetRoute = useCallback(() => {
    setDraftWaypoints(null);
    commitWaypoints([]);
  }, [commitWaypoints]);

  const startSegmentDrag = useCallback(
    (e, segment) => {
      if (!isEditingRoute || layout.readOnly || !geometry || e.button !== 0) {
        return;
      }
      e.stopPropagation();
      e.preventDefault();

      const svg = pathRef.current?.ownerSVGElement;
      if (!svg) return;

      isDraggingRef.current = true;
      setActiveSegIndex(segment.index);

      // Lock directional resize cursor globally during drag:
      // horizontal segment -> ns-resize (vertical), vertical segment -> ew-resize (horizontal)
      const dragCursor = segment.cursor;
      const prevBodyCursor = document.body.style.cursor;
      document.body.style.cursor = dragCursor;
      pointer.setStyle(dragCursor);

      let workingPoints = geometry.points.map((p) => ({ x: p.x, y: p.y }));
      let workingSegIndex = segment.index;
      const startDir = geometry.startDir;
      const endDir = geometry.endDir;

      const onMove = (ev) => {
        const rect = svg.getBoundingClientRect();
        const diagramPt = coords.toDiagramSpace({
          x: ev.clientX - rect.left,
          y: ev.clientY - rect.top,
        });
        const moved = dragOrthogonalSegment(
          workingPoints,
          workingSegIndex,
          diagramPt,
          startDir,
          endDir,
        );
        workingPoints = moved.points;
        workingSegIndex = moved.activeSegIndex;
        setActiveSegIndex(workingSegIndex);
        setDraftWaypoints(workingPoints.slice(1, -1));
      };

      const finish = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);

        isDraggingRef.current = false;
        setActiveSegIndex(null);
        document.body.style.cursor = prevBodyCursor;
        pointer.setStyle("default");

        const simplified = simplifyOrthogonalWaypoints(workingPoints);
        setDraftWaypoints(null);
        commitWaypoints(simplified);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [
      commitWaypoints,
      coords,
      geometry,
      isEditingRoute,
      layout.readOnly,
      pointer,
    ],
  );

  useLayoutEffect(() => {
    if (!d || !pathRef.current) {
      setAnchors(null);
      return;
    }

    const labelBox = labelRef.current?.getBBox();
    const labelWidth = labelBox?.width ?? 0;
    const labelHeight = labelBox?.height ?? 0;

    let labelPoint;
    let startPoint;
    let endPoint;
    if (isComposite && geometry) {
      labelPoint = geometry.labelPoint;
      startPoint = geometry.startCardinality;
      endPoint = geometry.endCardinality;
    } else {
      const path = pathRef.current;
      const pathLength = path.getTotalLength();
      labelPoint = path.getPointAtLength(pathLength / 2);
      startPoint = path.getPointAtLength(
        Math.min(cardinalityOffset, pathLength / 2),
      );
      endPoint = path.getPointAtLength(
        Math.max(pathLength - cardinalityOffset, pathLength / 2),
      );
    }

    setAnchors({
      label: {
        x: labelPoint.x - labelWidth / 2,
        y: labelPoint.y + labelHeight / 2,
      },
      start: { x: startPoint.x, y: startPoint.y },
      end: { x: endPoint.x, y: endPoint.y },
      startAngle: computePathEndAngle(pathRef.current, true),
      endAngle: computePathEndAngle(pathRef.current, false),
    });
  }, [d, isComposite, geometry, data.name, settings.showRelationshipLabels]);

  let cardinalityStart = "1";
  let cardinalityEnd = "1";

  switch (data.cardinality) {
    // the translated values are to ensure backwards compatibility
    case t(Cardinality.MANY_TO_ONE):
    case Cardinality.MANY_TO_ONE:
      cardinalityStart = data.manyLabel || "n";
      cardinalityEnd = "1";
      break;
    case t(Cardinality.ONE_TO_MANY):
    case Cardinality.ONE_TO_MANY:
      cardinalityStart = "1";
      cardinalityEnd = data.manyLabel || "n";
      break;
    case t(Cardinality.ONE_TO_ONE):
    case Cardinality.ONE_TO_ONE:
      cardinalityStart = "1";
      cardinalityEnd = "1";
      break;
    default:
      break;
  }

  if (!d) return null;

  const invZoom = 1 / Math.max(0.25, transform.zoom || 1);
  const editStrokeColor = "#0284c7";
  const activeStrokeColor = "#0ea5e9";

  return (
    <>
      <g
        data-relationship-edit={data.id}
        className="select-none group"
        onPointerDown={(e) => {
          if (e.button === 0) e.stopPropagation();
        }}
        onDoubleClick={onDoubleClickLine}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
      >
        {/* Soft highlight halo when editing the line */}
        {isEditingRoute && (
          <path
            d={d}
            fill="none"
            stroke={editStrokeColor}
            strokeOpacity={0.22}
            strokeWidth={8 * invZoom}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none"
          />
        )}

        {/* Wide invisible hit path for hover / double-click when not in edit mode */}
        {!isEditingRoute && (
          <path
            d={d}
            fill="none"
            stroke="transparent"
            strokeWidth={12}
            cursor="pointer"
          />
        )}

        <path
          ref={pathRef}
          d={d}
          className="relationship-path"
          style={{
            stroke: isEditingRoute
              ? editStrokeColor
              : hovered
                ? undefined
                : data.color,
            strokeWidth: isEditingRoute ? 2.5 * invZoom : undefined,
          }}
          fill="none"
          cursor={isEditingRoute ? "default" : "pointer"}
        />

        {/* Interactive segment hit-targets & directional handles in Line Edit Mode */}
        {isEditingRoute &&
          geometry?.segments.map((seg) => {
            const isSegActive =
              activeSegIndex === seg.index || hoveredSegIndex === seg.index;
            const isHorizontal = seg.orientation === "horizontal";
            const showHandle = seg.length >= 16 * invZoom;
            const pillW = (isHorizontal ? 22 : 10) * invZoom;
            const pillH = (isHorizontal ? 10 : 22) * invZoom;
            const arrowSize = 2.6 * invZoom;

            return (
              <g
                key={`${seg.index}-${seg.orientation}`}
                data-relationship-segment={seg.index}
                data-segment-orientation={seg.orientation}
                data-segment-cursor={seg.cursor}
              >
                {/* Active/hover segment accent */}
                {isSegActive && (
                  <line
                    x1={seg.x1}
                    y1={seg.y1}
                    x2={seg.x2}
                    y2={seg.y2}
                    stroke={activeStrokeColor}
                    strokeWidth={3.5 * invZoom}
                    strokeLinecap="round"
                    className="pointer-events-none"
                  />
                )}

                {/* Wide hit area carrying exact directional cursor:
                    horizontal line -> ns-resize (vertical)
                    vertical line   -> ew-resize (horizontal) */}
                <line
                  x1={seg.x1}
                  y1={seg.y1}
                  x2={seg.x2}
                  y2={seg.y2}
                  stroke="transparent"
                  strokeWidth={16 * invZoom}
                  strokeLinecap="round"
                  style={{ cursor: seg.cursor }}
                  onPointerDown={(e) => startSegmentDrag(e, seg)}
                  onPointerEnter={() => setHoveredSegIndex(seg.index)}
                  onPointerLeave={() =>
                    setHoveredSegIndex((prev) =>
                      prev === seg.index ? null : prev,
                    )
                  }
                />

                {/* Midpoint drag handle pill */}
                {showHandle && (
                  <g
                    style={{ cursor: seg.cursor }}
                    onPointerDown={(e) => startSegmentDrag(e, seg)}
                    onPointerEnter={() => setHoveredSegIndex(seg.index)}
                    onPointerLeave={() =>
                      setHoveredSegIndex((prev) =>
                        prev === seg.index ? null : prev,
                      )
                    }
                  >
                    <rect
                      x={seg.midX - pillW / 2}
                      y={seg.midY - pillH / 2}
                      width={pillW}
                      height={pillH}
                      rx={5 * invZoom}
                      ry={5 * invZoom}
                      fill={
                        isSegActive
                          ? editStrokeColor
                          : "var(--semi-color-bg-0, #ffffff)"
                      }
                      stroke={editStrokeColor}
                      strokeWidth={1.6 * invZoom}
                    />
                    {/* Directional arrows inside pill: vertical arrows on H-segment, horizontal arrows on V-segment */}
                    {isHorizontal ? (
                      <path
                        d={`M ${seg.midX - arrowSize} ${seg.midY - 0.8 * invZoom} L ${seg.midX} ${seg.midY - 3.2 * invZoom} L ${seg.midX + arrowSize} ${seg.midY - 0.8 * invZoom} M ${seg.midX - arrowSize} ${seg.midY + 0.8 * invZoom} L ${seg.midX} ${seg.midY + 3.2 * invZoom} L ${seg.midX + arrowSize} ${seg.midY + 0.8 * invZoom}`}
                        fill="none"
                        stroke={isSegActive ? "#ffffff" : editStrokeColor}
                        strokeWidth={1.3 * invZoom}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="pointer-events-none"
                      />
                    ) : (
                      <path
                        d={`M ${seg.midX - 0.8 * invZoom} ${seg.midY - arrowSize} L ${seg.midX - 3.2 * invZoom} ${seg.midY} L ${seg.midX - 0.8 * invZoom} ${seg.midY + arrowSize} M ${seg.midX + 0.8 * invZoom} ${seg.midY - arrowSize} L ${seg.midX + 3.2 * invZoom} ${seg.midY} L ${seg.midX + 0.8 * invZoom} ${seg.midY + arrowSize}`}
                        fill="none"
                        stroke={isSegActive ? "#ffffff" : editStrokeColor}
                        strokeWidth={1.3 * invZoom}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="pointer-events-none"
                      />
                    )}
                  </g>
                )}
              </g>
            );
          })}

        {settings.showRelationshipLabels && (
          <text
            x={anchors?.label.x ?? 0}
            y={anchors?.label.y ?? 0}
            fill={
              isEditingRoute
                ? editStrokeColor
                : data.color ??
                  (settings.mode === "dark" ? "lightgrey" : "#333")
            }
            fontSize={labelFontSize}
            fontWeight={500}
            ref={labelRef}
            className="group-hover:fill-sky-600 pointer-events-none"
          >
            {data.name}
          </text>
        )}
        {anchors &&
          settings.showCardinality &&
          (settings.crowsFoot ? (
            <>
              <CrowsFootMarker
                x={anchors.start.x}
                y={anchors.start.y}
                angleDeg={anchors.startAngle ?? 0}
                isMany={cardinalityStart !== "1"}
                color={isEditingRoute ? editStrokeColor : data.color}
              />
              <CrowsFootMarker
                x={anchors.end.x}
                y={anchors.end.y}
                angleDeg={anchors.endAngle ?? 0}
                isMany={cardinalityEnd !== "1"}
                color={isEditingRoute ? editStrokeColor : data.color}
              />
            </>
          ) : (
            <>
              <CardinalityLabel
                x={anchors.start.x}
                y={anchors.start.y}
                text={cardinalityStart}
                color={isEditingRoute ? editStrokeColor : data.color}
              />
              <CardinalityLabel
                x={anchors.end.x}
                y={anchors.end.y}
                text={cardinalityEnd}
                color={isEditingRoute ? editStrokeColor : data.color}
              />
            </>
          ))}
      </g>

      {/* Floating Line Edit Mode toolbar */}
      {isEditingRoute &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-relationship-edit-bar={data.id}
            className="fixed top-[74px] left-1/2 -translate-x-1/2 z-40 flex items-center gap-2.5 px-3.5 py-1.5 rounded-full shadow-lg text-xs select-none"
            style={{
              backgroundColor: "var(--semi-color-bg-0)",
              color: "var(--semi-color-text-0)",
              border: "1px solid var(--semi-color-border)",
            }}
          >
            <span
              className="inline-block w-2 h-2 rounded-full animate-pulse shrink-0"
              style={{ backgroundColor: editStrokeColor }}
            />
            <span className="font-semibold">{pt("relEdit.badge")}</span>
            <span
              className="hidden sm:inline max-w-[180px] truncate"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {data.name} · {pt("relEdit.hint")}
            </span>
            {geometry?.hasCustomRoute && (
              <Button size="small" type="tertiary" onClick={handleResetRoute}>
                {pt("relEdit.resetRoute")}
              </Button>
            )}
            {!layout.sidebar && (
              <Button size="small" type="tertiary" onClick={onOpenProperties}>
                {pt("relEdit.properties")}
              </Button>
            )}
            <Button
              size="small"
              type="primary"
              theme="solid"
              onClick={onExitLineEdit}
            >
              {pt("relEdit.done")}
            </Button>
          </div>,
          document.body,
        )}
    </>
  );
});

function computePathEndAngle(pathEl, isStart) {
  if (!pathEl || typeof pathEl.getTotalLength !== "function") return 0;
  try {
    const total = pathEl.getTotalLength();
    if (!Number.isFinite(total) || total < 1) return 0;
    const step = Math.min(8, total / 2);
    const pA = isStart
      ? pathEl.getPointAtLength(0)
      : pathEl.getPointAtLength(total);
    const pB = isStart
      ? pathEl.getPointAtLength(step)
      : pathEl.getPointAtLength(Math.max(0, total - step));
    return (Math.atan2(pB.y - pA.y, pB.x - pA.x) * 180) / Math.PI;
  } catch {
    return 0;
  }
}

function CrowsFootMarker({ x, y, angleDeg, isMany, color }) {
  return (
    <g
      transform={`translate(${x}, ${y}) rotate(${angleDeg})`}
      stroke={color}
      strokeWidth={1.75}
      strokeLinecap="round"
      fill="none"
      className="pointer-events-none"
    >
      {isMany ? (
        <>
          <line x1={-10} y1={-6} x2={0} y2={0} />
          <line x1={-10} y1={0} x2={0} y2={0} />
          <line x1={-10} y1={6} x2={0} y2={0} />
          <line x1={4} y1={-5.5} x2={4} y2={5.5} />
        </>
      ) : (
        <>
          <line x1={-5} y1={-5.5} x2={-5} y2={5.5} />
          <line x1={1} y1={-5.5} x2={1} y2={5.5} />
        </>
      )}
    </g>
  );
}

function CardinalityLabel({ x, y, text, color, r = 12, padding = 14 }) {
  const [textWidth, setTextWidth] = useState(0);
  const textRef = useRef(null);

  useEffect(() => {
    if (textRef.current) {
      const bbox = textRef.current.getBBox();
      setTextWidth(bbox.width);
    }
  }, [text]);

  return (
    <g className="pointer-events-none">
      <rect
        x={x - textWidth / 2 - padding / 2}
        y={y - r}
        rx={r}
        ry={r}
        width={textWidth + padding}
        height={r * 2}
        fill={color ?? "grey"}
        className="group-hover:fill-sky-600"
      />
      <text
        ref={textRef}
        x={x}
        y={y}
        fill="white"
        strokeWidth="0.5"
        textAnchor="middle"
        alignmentBaseline="middle"
      >
        {text}
      </text>
    </g>
  );
}
