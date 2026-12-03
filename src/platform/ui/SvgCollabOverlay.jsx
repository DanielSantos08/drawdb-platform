import { useEffect, useMemo } from "react";
import {
  useCanvas,
  useCollab,
  useDiagram,
  useSelect,
  useTransform,
} from "../../hooks";
import { ObjectType, tableWidth } from "../../data/constants";
import { usePlatform } from "../context/PlatformInternalContext";

export default function SvgCollabOverlay() {
  const platform = usePlatform();
  const { pointer } = useCanvas();
  const { transform } = useTransform();
  const { selectedElement } = useSelect();
  const { tables } = useDiagram();
  const { emitAwareness } = useCollab();

  const cursorX = pointer?.spaces?.diagram?.x;
  const cursorY = pointer?.spaces?.diagram?.y;

  useEffect(() => {
    if (
      typeof cursorX === "number" &&
      typeof cursorY === "number" &&
      Number.isFinite(cursorX) &&
      Number.isFinite(cursorY)
    ) {
      emitAwareness({
        cursor: {
          x: Math.round(cursorX * 10) / 10,
          y: Math.round(cursorY * 10) / 10,
        },
      });
    }
  }, [cursorX, cursorY, emitAwareness]);

  useEffect(() => {
    emitAwareness({
      selected:
        selectedElement && selectedElement.element !== ObjectType.NONE
          ? {
              element: selectedElement.element,
              id: selectedElement.id ?? null,
            }
          : null,
    });
  }, [selectedElement, emitAwareness]);

  const remotePeers = useMemo(() => {
    if (!platform) return [];
    const mySessionId = platform.sessionId;
    const myClientId = platform.identity?.clientId;
    return platform.participants.filter(
      (p) => p.sessionId !== mySessionId && p.clientId !== myClientId,
    );
  }, [platform]);

  const tablesById = useMemo(
    () => new Map(tables.map((t) => [String(t.id), t])),
    [tables],
  );

  if (!platform || remotePeers.length === 0) {
    return null;
  }

  const invZoom = 1 / Math.max(0.15, transform.zoom || 1);

  return (
    <g className="pointer-events-none select-none">
      {/* Remote selection highlights on tables */}
      {remotePeers.map((peer) => {
        const sel = peer.awareness?.selected;
        if (sel?.element !== ObjectType.TABLE || sel?.id == null) {
          return null;
        }
        const table = tablesById.get(String(sel.id));
        if (!table) return null;
        const color = peer.actor?.color || "#3b82f6";
        const w = table.width || tableWidth;

        return (
          <g key={`sel-${peer.sessionId}`}>
            <rect
              x={table.x - 4}
              y={table.y - 24 * invZoom}
              width={Math.min(w, 150 * invZoom)}
              height={20 * invZoom}
              rx={4 * invZoom}
              fill={color}
            />
            <text
              x={table.x + 4 * invZoom}
              y={table.y - 10 * invZoom}
              fill="#ffffff"
              fontSize={11 * invZoom}
              fontWeight="600"
            >
              {peer.actor?.name || "Peer"}
            </text>
          </g>
        );
      })}

      {/* Remote active relationship-drawing preview lines */}
      {remotePeers.map((peer) => {
        const link = peer.awareness?.linking;
        if (!link) return null;
        const color = peer.actor?.color || "#ef4444";
        return (
          <path
            key={`link-${peer.sessionId}`}
            d={`M ${link.startX} ${link.startY} L ${link.endX} ${link.endY}`}
            stroke={color}
            strokeWidth={2 * invZoom}
            strokeDasharray={`${6 * invZoom},${6 * invZoom}`}
          />
        );
      })}

      {/* Remote live cursors */}
      {remotePeers.map((peer) => {
        const cursor = peer.awareness?.cursor;
        if (
          !cursor ||
          typeof cursor.x !== "number" ||
          typeof cursor.y !== "number"
        ) {
          return null;
        }
        const color = peer.actor?.color || "#2563eb";
        const label = peer.actor?.name || "Collaborator";
        const badgeWidth = Math.max(56, label.length * 7.2 + 16);

        return (
          <g
            key={`cursor-${peer.sessionId}`}
            transform={`translate(${cursor.x}, ${cursor.y}) scale(${invZoom})`}
            style={{ transition: "transform 45ms linear" }}
          >
            <path
              d="M0,0 L0,17 L4.6,13.2 L8.2,20.5 L10.8,19.2 L7.2,12 L13,12 Z"
              fill={color}
              stroke="#ffffff"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <g transform="translate(12, 16)">
              <rect
                x="0"
                y="0"
                width={badgeWidth}
                height="22"
                rx="6"
                fill={color}
              />
              <text
                x="8"
                y="14.5"
                fill="#ffffff"
                fontSize="11.5"
                fontWeight="600"
                fontFamily="system-ui, -apple-system, sans-serif"
              >
                {label}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}
