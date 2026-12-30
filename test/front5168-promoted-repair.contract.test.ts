// FRONT-5168 contract: a promoted host write that carries a legacy
// `promoted.repair` must either apply the declaration its values assume, in
// the same transaction, or refuse before any mutation. It must never report
// `applied` while storing a value for an input the definition does not declare.
//
// Inputs are unedited: the template host (image_flux2_fp8 node 62, synthetic
// values) and the comfy-cli e159c6275f host writes captured by
// ComfyUI_frontend#25638 (`browser_tests/assets/agent/migrated-host-value`).
// Only `stamp` and `base_version` are assigned, as the agent service does.
import { describe, expect, it } from "vitest"

import { applyOps, project } from "../src/index.js"
import { ARRIVALS, arrive as load, asOp, bytes, catalog, expectUntouched, host, hostWriteFixture, type Arrival } from "./front5168-fixtures.js"

function arrive(arrival: Arrival) {
  const doc = load(arrival)
  const write = hostWriteFixture(arrival)
  const [ids] = Object.values(write.promoted.repair?.ids ?? {})
  if (ids === undefined) throw new Error("fixture write carries no repair ids")
  return { doc, op: { ...write, base_version: 2, stamp: [2, write.actor] as [number, string] }, ids }
}

describe("FRONT-5168: promoted host write with a legacy repair", () => {
  for (const arrival of ARRIVALS) {
    it(`${arrival}: declares what it stores, or refuses without mutation`, () => {
      const { doc, op, ids } = arrive(arrival)
      const before = project(doc, catalog)
      expect(host(before).sg.inputs.map((i) => i.name)).not.toContain("noise_seed")
      expect(host(before).node.widgets_values ?? []).toEqual([])

      const beforeBytes = bytes(doc)
      const [outcome] = applyOps(doc, [asOp(op)], catalog).outcomes
      if (outcome?.outcome !== "applied") {
        // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5092569314
        // A refusal is an explicit rejection that leaves the bytes and
        // __applied untouched, not any outcome other than "applied".
        expect(outcome?.outcome).toBe("rejected")
        expectUntouched(doc, beforeBytes, [op.op_id])
        return
      }
      const after = project(doc, catalog)
      const { sg, node } = host(after)
      const declared = sg.inputs.find((i) => i.id === ids.input)
      expect(declared, "the repair's supplied input id is declared").toBeDefined()
      expect(declared?.name).toBe("noise_seed")
      expect(declared?.linkIds).toEqual(ids.links)
      expect(sg.inputs.map((i) => i.name)).toEqual([
        "image", "image_1", "text", "unet_name", "clip_name", "vae_name", "lora_name", "value", "noise_seed",
      ])
      expect(sg.nodes.find((n) => n.type === "RandomNoise")?.widgets_values).toEqual([424242, "randomize"])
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
