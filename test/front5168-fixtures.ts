// Shared FRONT-5168 fixture shapes for the promoted-repair suites. The
// fixtures are JSON, so they are typed once here and every test reads them
// through these shapes (no `any`).
import { readFileSync } from "node:fs"
import { expect } from "vitest"
import * as Y from "yjs"

import { appliedMap } from "../src/doc.js"
import {
  applyOps,
  mint,
  type NodeId,
  type Op,
  type PromotedRepairPlan,
  type ProxyWidgetEntry,
  type WidgetCatalog,
  type WorkflowJSON,
} from "../src/index.js"

export type Arrival = "complete" | "incremental"
export const ARRIVALS: Arrival[] = ["incremental", "complete"]
export const ACTOR = "agent:probe:turn-1"

export const catalog: WidgetCatalog = {
  types: {
    CLIPLoader: { widget_order: ["clip_name", "type", "device"] },
    CLIPTextEncode: { widget_order: ["text"] },
    ImageScaleToTotalPixels: { widget_order: ["upscale_method", "megapixels", "resolution_steps"] },
    LoadImage: { widget_order: ["image", "upload"] },
    LoraLoaderModelOnly: { widget_order: ["lora_name", "strength_model"] },
    PrimitiveBoolean: { widget_order: ["value"] },
    RandomNoise: { widget_order: ["noise_seed", "control_after_generate"] },
    UNETLoader: { widget_order: ["unet_name", "weight_dtype"] },
    VAELoader: { widget_order: ["vae_name"] },
  },
}

export interface RepairIds { input: string; links: number[] }

/** A comfy-cli promoted host write as the fixtures (and the wire) carry it. */
export interface HostWrite {
  op: "set_widget"
  op_id: string
  actor: string
  base_version: number
  stamp: [number, string]
  node_id: NodeId
  widget: string
  value: unknown
  old?: unknown
  promoted: {
    instance_path: string[]
    value_index: number
    host_widgets_values: unknown[]
    repair?: { entry?: ProxyWidgetEntry; ids: Record<string, RepairIds>; plan?: PromotedRepairPlan }
  }
}

export interface SlotRecord { name?: string; link?: number | null; [key: string]: unknown }
export interface InteriorNode { id: NodeId; type: string; inputs?: SlotRecord[]; widgets_values?: unknown[] }
export interface DefinitionInput { id: string; name: string; type: string; label?: string; linkIds: number[] }
export interface DefinitionLink {
  id: number
  origin_id: NodeId
  origin_slot: number
  target_id: NodeId
  target_slot: number
  type: string
}
export interface Definition { id: string; inputs: DefinitionInput[]; nodes: InteriorNode[]; links: DefinitionLink[] }
export interface HostNode {
  id: NodeId
  type: string
  inputs: SlotRecord[]
  widgets_values?: unknown[]
  properties: { proxyWidgets?: ProxyWidgetEntry[]; [key: string]: unknown }
}

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/front5168/${name}`, import.meta.url), "utf8"))

export const workflowFixture = (): WorkflowJSON => read("workflow.json") as WorkflowJSON
export const hostWriteFixture = (arrival: Arrival): HostWrite => read(`agent-host-write-${arrival}.json`) as HostWrite

/** The write as the agent service stamps it, typed as the applier takes it. */
export const asOp = (write: HostWrite): Op => write as unknown as Op

export function arrive(arrival: Arrival): Y.Doc {
  const workflow = workflowFixture()
  const doc = mint(arrival === "complete" ? structuredClone(workflow) : { nodes: [], links: [] }, catalog)
  if (arrival === "incremental") {
    const insert = { op: "insert_workflow", op_id: "a".repeat(32), actor: ACTOR, base_version: 1, stamp: [1, ACTOR], workflow }
    expect(applyOps(doc, [insert as unknown as Op], catalog).outcomes[0]?.outcome).toBe("applied")
  }
  return doc
}

/** The subgraph host and its definition. An inserted definition is re-keyed, so the host is found by its definition. */
export function host(wf: WorkflowJSON): { sg: Definition; node: HostNode } {
  const subgraphs = (wf.definitions?.subgraphs ?? []) as Definition[]
  const node = (wf.nodes as unknown as HostNode[]).find((n) => subgraphs.some((s) => s.id === n.type))
  const sg = subgraphs.find((s) => s.id === node?.type)
  if (node === undefined || sg === undefined) throw new Error("FRONT-5168 fixture: no subgraph host")
  return { sg, node }
}

export const bytes = (doc: Y.Doc): string => Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64")

/** The KA-4 rejection oracle: the document bytes are unchanged and no op id was consumed. */
export function expectUntouched(doc: Y.Doc, before: string, opIds: string[]): void {
  expect(bytes(doc)).toBe(before)
  for (const id of opIds) expect(appliedMap(doc).has(id), `${id} must not be consumed`).toBe(false)
}
