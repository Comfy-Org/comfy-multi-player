// FRONT-5168, ADR-OPS-WIDGET-0041: a promoted host write whose repair carries
// the writer's resolved proxyWidgets plan applies the declaration, backing
// slot, link, skip dispositions and value in one step, or is refused with the
// document byte-identical. https://linear.app/comfyorg/issue/FRONT-5168
//
// Inputs are the unedited fixtures of `front5168-promoted-repair.contract`
// (comfy-cli e159c6275f writes from ComfyUI_frontend#25638). The plan is the
// one comfy-cli's `plan_proxy_migration` resolves for this host, written out
// here as the writer would send it: `25.noise_seed` needs a new INT input and
// a new RandomNoise slot, `25.control_after_generate` has no backing input,
// and the other six entries are already linked.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"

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
type Arrival = "complete" | "incremental"
const ARRIVALS: Arrival[] = ["incremental", "complete"]
const VALUES = [
  "synthetic first agent prompt",
  "synthetic-unet-a.safetensors",
  "synthetic-clip-b.safetensors",
  "synthetic-vae-c.safetensors",
  "synthetic-lora-d.safetensors",
  true,
  424242,
]

function arrive(arrival: Arrival) {
  const workflow: WorkflowJSON = fixture("workflow.json")
  const doc = mint(arrival === "complete" ? structuredClone(workflow) : { nodes: [], links: [] }, catalog)
  if (arrival === "incremental") {
    const insert = { op: "insert_workflow", op_id: "a".repeat(32), actor: ACTOR, base_version: 1, stamp: [1, ACTOR], workflow }
    expect(applyOps(doc, [insert as unknown as Op], catalog).outcomes[0]?.outcome).toBe("applied")
  }
  return doc
}

const host = (wf: WorkflowJSON) => {
  const subgraphs = (wf.definitions?.subgraphs ?? []) as any[]
  const node = wf.nodes.find((n: any) => subgraphs.some((s) => s.id === n.type)) as any
  return { sg: subgraphs.find((s) => s.id === node.type), node }
}

/** The writer's resolved plan for this host, as `plan_proxy_migration` decides it. */
function resolvedPlan(doc: Y.Doc, write: any) {
  const { node } = host(project(doc, catalog))
  const entries = node.properties.proxyWidgets as [string, string][]
  const [key, ids] = Object.entries(write.promoted.repair.ids)[0] as [string, { input: string; links: number[] }]
  const seed = entries.find(([, widget]) => widget === "noise_seed")!
  expect(`${seed[0]}.${seed[1]}`).toBe(key)
  return {
    declarations: [{
      entry: seed,
      input: { id: ids.input, name: "noise_seed", type: "INT" },
      links: [ids.links[0]],
      backing: { node: seed[0], slot: 0, widget: "noise_seed", create: true },
    }],
    consumed: entries.filter(([, widget]) => widget !== "noise_seed" && widget !== "control_after_generate"),
    skipped: entries
      .filter(([, widget]) => widget === "control_after_generate")
      .map((entry) => ({ entry, reason: "missingSubgraphInput" })),
  }
}

function writeOf(arrival: Arrival, doc: Y.Doc, edit: (plan: any, op: any) => void = () => {}): Op {
  const write = fixture(`agent-host-write-${arrival}.json`)
  const plan = resolvedPlan(doc, write)
  const op = { ...write, base_version: 2, stamp: [2, write.actor] }
  op.promoted = { ...op.promoted, repair: { ...op.promoted.repair, plan } }
  edit(plan, op)
  return op as Op
}

const bytes = (doc: Y.Doc) => Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64")

describe("FRONT-5168: the resolved repair plan applies with the value", () => {
  for (const arrival of ARRIVALS) {
    it(`${arrival}: declaration, backing slot, link, dispositions and value land together`, () => {
      const doc = arrive(arrival)
      const op = writeOf(arrival, doc)
      const ids = Object.values((op as any).promoted.repair.ids)[0] as { input: string; links: number[] }

      expect(applyOps(doc, [op], catalog).outcomes[0]).toEqual({ op_id: op.op_id, outcome: "applied" })
      const { sg, node } = host(project(doc, catalog))

      const declared = sg.inputs.find((i: any) => i.id === ids.input)
      expect(declared).toEqual({ id: ids.input, name: "noise_seed", type: "INT", linkIds: ids.links })
      expect(sg.inputs.map((i: any) => i.name)).toEqual([
        "image", "image_1", "text", "unet_name", "clip_name", "vae_name", "lora_name", "value", "noise_seed",
      ])
      const seed = sg.nodes.find((n: any) => n.type === "RandomNoise")
      expect(seed.inputs).toEqual([
        { localized_name: "noise_seed", name: "noise_seed", type: "INT", widget: { name: "noise_seed" }, link: ids.links[0] },
      ])
      expect(seed.widgets_values).toEqual([424242, "randomize"])
      expect(sg.links.find((l: any) => l.id === ids.links[0])).toEqual({
        id: ids.links[0], origin_id: -10, origin_slot: 8, target_id: seed.id, target_slot: 0, type: "INT",
      })
      expect(node.inputs.at(-1)).toEqual({ name: "noise_seed", type: "INT", widget: { name: "noise_seed" }, link: null })
      expect(node.properties.proxyWidgets).toBeUndefined()
      expect(node.properties.proxyWidgetErrorQuarantine).toEqual([
        { originalEntry: [String(seed.id), "control_after_generate"], reason: "missingSubgraphInput", attemptedAtVersion: 1 },
      ])
      expect(node.widgets_values).toEqual(VALUES)

      // The projection is a document mint accepts and reproduces.
      const reminted = project(mint(project(doc, catalog), catalog), catalog)
      expect(reminted).toEqual(project(doc, catalog))
    })

    it(`${arrival}: replaying the same op is a byte-identical no-op`, () => {
      const doc = arrive(arrival)
      const op = writeOf(arrival, doc)
      applyOps(doc, [op], catalog)
      const before = bytes(doc)
      expect(applyOps(doc, [op], catalog).outcomes[0]?.outcome).toBe("no-op")
      expect(bytes(doc)).toBe(before)
    })

    it(`${arrival}: a second op carrying the already-applied plan writes only its value`, () => {
      const doc = arrive(arrival)
      const first = writeOf(arrival, doc)
      const second = writeOf(arrival, doc, (_plan, op) => {
        op.op_id = "b".repeat(32)
        op.stamp = [3, ACTOR]
        op.base_version = 3
        op.value = "synthetic second agent prompt"
      })
      applyOps(doc, [first], catalog)
      expect(applyOps(doc, [second], catalog).outcomes[0]?.outcome).toBe("applied")
      const { sg, node } = host(project(doc, catalog))
      expect(sg.inputs.filter((i: any) => i.name === "noise_seed")).toHaveLength(1)
      expect(node.widgets_values).toEqual(["synthetic second agent prompt", ...VALUES.slice(1)])
    })

    it(`${arrival}: a repair write and a later plain write converge in both arrival orders`, () => {
      const seedDoc = arrive(arrival)
      const repair = writeOf(arrival, seedDoc)
      const later = structuredClone(fixture(`agent-host-write-${arrival}.json`))
      later.op_id = "c".repeat(32)
      later.stamp = [3, ACTOR]
      later.base_version = 3
      later.value = "synthetic later prompt"
      later.promoted.host_widgets_values = ["synthetic later prompt", ...VALUES.slice(1)]
      delete later.promoted.repair

      const a = arrive(arrival)
      const b = arrive(arrival)
      expect(applyOps(a, [repair, later as Op], catalog).outcomes.map((o) => o.outcome)).toEqual(["applied", "applied"])
      expect(applyOps(b, [later as Op, repair], catalog).outcomes.map((o) => o.outcome)).toEqual(["applied", "lww-dropped"])
      expect(project(b, catalog)).toEqual(project(a, catalog))
      expect(host(project(a, catalog)).node.widgets_values).toEqual(["synthetic later prompt", ...VALUES.slice(1)])
    })

    for (const [age, stamp] of [["newer", 3], ["older", 1]] as const) it(`${arrival}: a concurrent ${age} write to another promoted widget converges with a repair write in both orders`, () => {
      // The repair stores the writer's whole array over the repaired layout but
      // stamps only its own widget. A concurrent write by another actor to a
      // sibling widget must win that index whichever op this replica meets first.
      const seedDoc = arrive(arrival)
      const repair = writeOf(arrival, seedDoc)
      const other = structuredClone(fixture(`agent-host-write-${arrival}.json`))
      other.op_id = "d".repeat(32)
      other.actor = "user:human"
      other.stamp = [stamp, "user:human"]
      other.base_version = 3
      other.widget = "unet_name"
      other.old = VALUES[1]
      other.value = "synthetic-unet-z.safetensors"
      other.promoted.value_index = 1
      other.promoted.host_widgets_values = [VALUES[0], "synthetic-unet-z.safetensors", ...VALUES.slice(2)]
      delete other.promoted.repair

      const a = arrive(arrival)
      const b = arrive(arrival)
      expect(applyOps(a, [repair, other as Op], catalog).outcomes.map((o) => o.outcome)).toEqual(["applied", "applied"])
      expect(applyOps(b, [other as Op, repair], catalog).outcomes.map((o) => o.outcome)).toEqual(["applied", "applied"])
      expect(project(b, catalog)).toEqual(project(a, catalog))
      expect(host(project(b, catalog)).node.widgets_values).toEqual([VALUES[0], "synthetic-unet-z.safetensors", ...VALUES.slice(2)])
    })
  }
})

describe("FRONT-5168: repair plans converge and stay consistent (PR 315 review)", () => {
  for (const arrival of ARRIVALS) {
    it(`${arrival}: a repair that loses LWW still stores the repaired layout, keeping the winning value`, () => {
      const seedDoc = arrive(arrival)
      const repair = writeOf(arrival, seedDoc)
      const newer = structuredClone(fixture(`agent-host-write-${arrival}.json`))
      newer.op_id = "e".repeat(32)
      newer.actor = "user:human"
      newer.stamp = [5, "user:human"]
      newer.base_version = 5
      newer.value = "synthetic human prompt"
      newer.promoted.host_widgets_values = ["synthetic human prompt", ...VALUES.slice(1, 6)]
      delete newer.promoted.repair

      const a = arrive(arrival)
      const b = arrive(arrival)
      applyOps(a, [repair, newer as Op], catalog)
      expect(applyOps(b, [newer as Op, repair], catalog).outcomes.map((o) => o.outcome)).toEqual(["applied", "lww-dropped"])
      expect(project(b, catalog)).toEqual(project(a, catalog))
      expect(host(project(b, catalog)).node.widgets_values).toEqual(["synthetic human prompt", ...VALUES.slice(1)])
    })

    it(`${arrival}: a second op carrying an applied plan with remaining entries writes its value`, () => {
      const doc = arrive(arrival)
      const keep = (plan: any) => { plan.remaining = [plan.consumed.pop()] }
      const first = writeOf(arrival, doc, keep)
      const second = writeOf(arrival, doc, (plan, op) => {
        keep(plan)
        op.op_id = "f".repeat(32)
        op.stamp = [3, ACTOR]
        op.base_version = 3
        op.value = "synthetic second agent prompt"
      })
      expect(applyOps(doc, [first], catalog).outcomes[0]?.outcome).toBe("applied")
      expect(applyOps(doc, [second], catalog).outcomes[0]?.outcome).toBe("applied")
      expect(host(project(doc, catalog)).node.widgets_values[0]).toBe("synthetic second agent prompt")
    })

    it(`${arrival}: two declarations may not reserve the same created backing slot`, () => {
      const doc = arrive(arrival)
      const op = writeOf(arrival, doc, (plan, op) => {
        const [skip] = plan.skipped.splice(0, 1)
        const ids = { input: "0f0f0f0f-0000-4000-8000-000000000001", links: [3040688214605078] }
        op.promoted.repair.ids[`${skip.entry[0]}.${skip.entry[1]}`] = ids
        plan.declarations.push({
          entry: skip.entry,
          input: { id: ids.input, name: "control_after_generate", type: "COMBO" },
          links: ids.links,
          backing: { node: skip.entry[0], slot: 0, widget: "control_after_generate", create: true },
        })
        op.promoted.host_widgets_values = [...VALUES, "randomize"]
      })
      const before = bytes(doc)
      const [outcome] = applyOps(doc, [op], catalog).outcomes
      expect(outcome?.outcome === "rejected" ? outcome.reason.code : outcome?.outcome).toBe("promoted_repair_mismatch")
      expect(bytes(doc)).toBe(before)
    })
  }
})

describe("FRONT-5168: an incomplete or inconsistent repair is refused without a write", () => {
  const refusals: Array<[string, string, (plan: any, op: any) => void]> = [
    ["the ids-only payload (no plan)", "promoted_repair_unresolved", (_plan, op) => { delete op.promoted.repair.plan }],
    ["a plan that omits the skipped control", "promoted_repair_mismatch", (plan) => { plan.skipped = [] }],
    ["a plan that omits a consumed entry", "promoted_repair_mismatch", (plan) => { plan.consumed.pop() }],
    ["a plan that lists an entry twice", "malformed_op", (plan) => { plan.consumed.push(plan.consumed[0]) }],
    ["a plan with no declaration for the minted ids", "malformed_op", (plan) => {
      plan.skipped.push({ entry: plan.declarations[0].entry, reason: "missingSubgraphInput" })
      plan.declarations = []
    }],
    ["a backing slot on the companion control", "malformed_op", (plan) => {
      plan.declarations[0].backing.widget = "control_after_generate"
    }],
    ["a backing slot on another node", "malformed_op", (plan) => {
      plan.declarations[0].backing.node = plan.consumed[0][0]
    }],
    ["a created slot at the wrong index", "promoted_repair_mismatch", (plan) => { plan.declarations[0].backing.slot = 1 }],
    ["an existing slot that does not exist", "promoted_repair_mismatch", (plan) => { plan.declarations[0].backing.create = false }],
    ["a link id that disagrees with repair.ids", "malformed_op", (plan) => { plan.declarations[0].links = [12345] }],
    ["an input id that disagrees with repair.ids", "malformed_op", (plan) => {
      plan.declarations[0].input.id = "00000000-0000-4000-8000-000000000000"
    }],
    ["an input name the definition already declares", "promoted_repair_mismatch", (plan) => {
      plan.declarations[0].input.name = "text"
    }],
    ["a missing socket type", "malformed_op", (plan) => { delete plan.declarations[0].input.type }],
    ["a consumed entry no declared input backs", "promoted_repair_mismatch", (plan) => {
      const control = plan.skipped.pop().entry
      plan.consumed.push(control)
    }],
    ["values laid out over the unrepaired definition", "promoted_repair_mismatch", (_plan, op) => {
      op.promoted.host_widgets_values = op.promoted.host_widgets_values.slice(0, 6)
    }],
    ["a value_index that is not the written widget", "promoted_repair_mismatch", (_plan, op) => { op.promoted.value_index = 1 }],
    ["a skip without a reason", "malformed_op", (plan) => { plan.skipped[0].reason = "" }],
  ]
  for (const arrival of ARRIVALS) {
    for (const [name, code, edit] of refusals) {
      it(`${arrival}: ${name} is refused ${code}`, () => {
        const doc = arrive(arrival)
        const op = writeOf(arrival, doc, edit)
        const before = bytes(doc)
        const projected = project(doc, catalog)
        const [outcome] = applyOps(doc, [op], catalog).outcomes
        expect(outcome?.outcome).toBe("rejected")
        expect(outcome?.outcome === "rejected" ? outcome.reason.code : null).toBe(code)
        expect(bytes(doc)).toBe(before)
        expect(project(doc, catalog)).toEqual(projected)
      })
    }
  }

  // Complete load only: two instances of one definition. comfy-cli would fork
  // first, and the fork id is not on the wire.
  it("complete: a repair on a shared definition is refused before any write", () => {
    const workflow: WorkflowJSON = fixture("workflow.json")
    const twin = structuredClone(workflow.nodes.find((n: any) => n.id === 62)) as any
    twin.id = 9062
    twin.inputs = twin.inputs.map((input: any) => ({ ...input, link: null }))
    const doc = mint({ ...structuredClone(workflow), nodes: [...structuredClone(workflow.nodes), twin] } as WorkflowJSON, catalog)
    const op = writeOf("complete", doc)
    const before = bytes(doc)
    const [outcome] = applyOps(doc, [op], catalog).outcomes
    expect(outcome?.outcome === "rejected" ? outcome.reason.code : outcome?.outcome).toBe("shared_definition_unforked")
    expect(bytes(doc)).toBe(before)
  })
})

describe("FRONT-5168: identical repair plans agree on everything they write (PR 315 review, round 2)", () => {
  const repairAt = (doc: Y.Doc, stamp: number, idChar: string, edit: (plan: any) => void = () => {}): Op =>
    writeOf("complete", doc, (plan, op) => {
      edit(plan)
      op.op_id = idChar.repeat(32)
      op.stamp = [stamp, ACTOR]
      op.base_version = stamp
      op.value = `synthetic prompt ${String(stamp)}`
      op.promoted.host_widgets_values = [`synthetic prompt ${String(stamp)}`, ...VALUES.slice(1)]
    })

  // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5092569291
  it("complete: the repair link takes the earliest matching repair's order stamp, whatever the arrival order", () => {
    const connect = {
      op: "connect", op_id: "c0".repeat(16), actor: "human:a", base_version: 2, stamp: [2, "human:a"],
      path: ["62"], link_id: 9001, from_node: 12, from_slot: 0, to_node: 88, to_slot: 0, link_type: "MODEL",
    } as unknown as Op
    const seedDoc = arrive("complete")
    const early = repairAt(seedDoc, 1, "1")
    const late = repairAt(seedDoc, 3, "3")
    const a = arrive("complete")
    const b = arrive("complete")
    applyOps(a, [early, connect, late], catalog)
    applyOps(b, [late, connect, early], catalog)
    expect(project(b, catalog)).toEqual(project(a, catalog))
    const links = host(project(a, catalog)).sg.links.map((l: any) => l.id)
    expect(links.indexOf(3040688214605077)).toBeLessThan(links.indexOf(9001))
  })

  // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5092687999
  it("complete: an applied declaration with another label refuses the second plan, in both orders", () => {
    const seedDoc = arrive("complete")
    const plain = repairAt(seedDoc, 1, "1")
    const labelled = repairAt(seedDoc, 3, "3", (plan) => { plan.declarations[0].input.label = "Seed" })
    for (const [first, second] of [[plain, labelled], [labelled, plain]] as const) {
      const doc = arrive("complete")
      expect(applyOps(doc, [first], catalog).outcomes[0]?.outcome).toBe("applied")
      const before = bytes(doc)
      const [outcome] = applyOps(doc, [second], catalog).outcomes
      expect(outcome?.outcome === "rejected" ? outcome.reason.code : outcome?.outcome).toBe("promoted_repair_mismatch")
      expect(bytes(doc)).toBe(before)
    }
  })
})
