import { z } from "zod";
import { DiagramDeltaSchema } from "../../domain/commands/deltaReducer.js";

export const CursorPointSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
  })
  .nullable();

export const LinkingVectorSchema = z
  .object({
    startX: z.number().finite(),
    startY: z.number().finite(),
    endX: z.number().finite(),
    endY: z.number().finite(),
  })
  .nullable();

export const SelectedEntityRefSchema = z
  .object({
    element: z.union([z.number(), z.string()]),
    id: z.union([z.string(), z.number(), z.null()]),
  })
  .nullable();

export const InboundWsMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("room.join"),
    diagramId: z.string().min(1).max(128),
    clientId: z.string().min(1).max(128),
    name: z.string().min(1).max(80),
    color: z.string().max(32).optional(),
    knownRevision: z.number().int().nonnegative().optional(),
    shareToken: z.string().max(256).optional(),
  }),
  z.object({
    type: z.literal("room.update_profile"),
    name: z.string().min(1).max(80),
    color: z.string().max(32).optional(),
  }),
  z.object({
    type: z.literal("collab.delta"),
    delta: DiagramDeltaSchema,
  }),
  z.object({
    type: z.literal("collab.awareness"),
    cursor: CursorPointSchema.optional(),
    selected: SelectedEntityRefSchema.optional(),
    linking: LinkingVectorSchema.optional(),
  }),
  z.object({
    type: z.literal("collab.ping"),
    ts: z.number().optional(),
  }),
]);

export type InboundWsMessage = z.infer<typeof InboundWsMessageSchema>;
