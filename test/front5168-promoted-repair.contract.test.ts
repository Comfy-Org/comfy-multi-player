// FRONT-5168 contract: a promoted host write that carries a legacy
// `promoted.repair` must either apply the declaration its values assume, in
// the same transaction, or refuse before any mutation. It must never report
// `applied` while storing a value for an input the definition does not declare.
//
// Inputs are unedited: the template host (image_flux2_fp8 node 62, synthetic
// values) and the comfy-cli e159c6275f host writes captured by
// ComfyUI_frontend#25638 (`browser_tests/assets/agent/migrated-host-value`).
// Only `stamp` and `base_version` are assigned, as the agent service does.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import { applyOps, mint, project, type Op, type WidgetCatalog, type WorkflowJSON } from "../src/index.js"

const fixture = (name: string): any =>
  JSON.parse(readFileSync(new URL(`./fixtures/front5168/${name}`, import.meta.url), "utf8"))

const catalog: WidgetCatalog = {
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
const ACTOR = "agent:probe:turn-1"

function arrive(arrival: "complete" | "incremental") {
  const workflow: WorkflowJSON = fixture("workflow.json")
  const doc = mint(arrival === "complete" ? structuredClone(workflow) : { nodes: [], links: [] }, catalog)
  if (arrival === "incremental") {
    const insert = { op: "insert_workflow", op_id: "a".repeat(32), actor: ACTOR, base_version: 1, stamp: [1, ACTOR], workflow }
    expect(applyOps(doc, [insert as unknown as Op], catalog).outcomes[0]?.outcome).toBe("applied")
  }
  const write = fixture(`agent-host-write-${arrival}.json`)
  return { doc, op: { ...write, base_version: 2, stamp: [2, write.actor] } as Op, ids: Object.values(write.promoted.repair.ids)[0] as { input: string; links: number[] } }
}

const host = (wf: WorkflowJSON) => {
  // An inserted definition is re-keyed, so find the host by its definition.
  const subgraphs = (wf.definitions?.subgraphs ?? []) as any[]
  const node = wf.nodes.find((n: any) => subgraphs.some((s) => s.id === n.type)) as any
  return { sg: subgraphs.find((s) => s.id === node.type), node }
}

describe("FRONT-5168: promoted host write with a legacy repair", () => {
  for (const arrival of ["incremental", "complete"] as const) {
    it(`${arrival}: declares what it stores, or refuses without mutation`, () => {
      const { doc, op, ids } = arrive(arrival)
      const before = project(doc, catalog)
      expect(host(before).sg.inputs.map((i: any) => i.name)).not.toContain("noise_seed")
      expect(host(before).node.widgets_values ?? []).toEqual([])

      const outcome = applyOps(doc, [op], catalog).outcomes[0]?.outcome
      const after = project(doc, catalog)
      if (outcome !== "applied") {
        expect(after).toEqual(before)
        return
      }
      const { sg, node } = host(after)
      const declared = sg.inputs.find((i: any) => i.id === ids.input)
      expect(declared, "the repair's supplied input id is declared").toBeDefined()
      expect(declared.name).toBe("noise_seed")
      expect(declared.linkIds).toEqual(ids.links)
      expect(sg.inputs.map((i: any) => i.name)).toEqual([
        "image", "image_1", "text", "unet_name", "clip_name", "vae_name", "lora_name", "value", "noise_seed",
      ])
      expect(sg.nodes.find((n: any) => n.type === "RandomNoise").widgets_values).toEqual([424242, "randomize"])
      expect(node.widgets_values).toEqual([
        "synthetic first agent prompt",
        "synthetic-unet-a.safetensors",
        "synthetic-clip-b.safetensors",
        "synthetic-vae-c.safetensors",
        "synthetic-lora-d.safetensors",
        true,
        424242,
      ])
    })
  }
})
