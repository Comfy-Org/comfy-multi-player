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
import { describe, expect, it } from "vitest"
import type * as Y from "yjs"

import { applyOps, mint, project, type Op, type PromotedRepairPlan, type ProxyWidgetEntry, type WorkflowJSON } from "../src/index.js"
import {
  ACTOR,
  ARRIVALS,
  type Arrival,
  type HostNode,
  type HostWrite,
  type RepairIds,
  arrive,
  bytes,
  catalog,
  expectUntouched,
  host,
  hostWriteFixture,
  workflowFixture,
} from "./front5168-fixtures.js"

const VALUES = [
  "synthetic first agent prompt",
  "synthetic-unet-a.safetensors",
  "synthetic-clip-b.safetensors",
  "synthetic-vae-c.safetensors",
  "synthetic-lora-d.safetensors",
  true,
  424242,
]

/** The one minted id pair a fixture write carries. */
function mintedIds(write: HostWrite): [string, RepairIds] {
  const [first] = Object.entries(write.promoted.repair?.ids ?? {})
  if (first === undefined) throw new Error("fixture write carries no repair ids")
  return first
}

/** The writer's resolved plan for this host, as `plan_proxy_migration` decides it. */
function resolvedPlan(doc: Y.Doc, write: HostWrite): PromotedRepairPlan {
  const { node } = host(project(doc, catalog))
  const entries = node.properties.proxyWidgets ?? []
  const [key, ids] = mintedIds(write)
  const seed = entries.find(([, widget]) => widget === "noise_seed")
  if (seed === undefined) throw new Error("fixture host has no noise_seed entry")
  expect(`${seed[0]}.${seed[1]}`).toBe(key)
  return {
    declarations: [{
      entry: seed,
      input: { id: ids.input, name: "noise_seed", type: "INT" },
      links: [ids.links[0]!],
      backing: { node: seed[0], slot: 0, widget: "noise_seed", create: true },
    }],
    consumed: entries.filter(([, widget]) => widget !== "noise_seed" && widget !== "control_after_generate"),
    skipped: entries
      .filter(([, widget]) => widget === "control_after_generate")
      .map((entry) => ({ entry, reason: "missingSubgraphInput" })),
  }
}

type PlanEdit = (plan: PromotedRepairPlan, op: HostWrite) => void

function writeOf(arrival: Arrival, doc: Y.Doc, edit: PlanEdit = () => {}): HostWrite {
  const write = hostWriteFixture(arrival)
  const plan = resolvedPlan(doc, write)
  const op: HostWrite = { ...write, base_version: 2, stamp: [2, write.actor] }
  op.promoted = { ...op.promoted, repair: { ...op.promoted.repair!, plan } }
  edit(plan, op)
  return op
}

/** A plain write (no repair) derived from the arrival's fixture. */
function plainWrite(arrival: Arrival, edit: (op: HostWrite) => void): HostWrite {
  const op = structuredClone(hostWriteFixture(arrival))
  delete op.promoted.repair
  edit(op)
  return op
}

const firstDeclaration = (plan: PromotedRepairPlan) => plan.declarations[0]!

const run = (doc: Y.Doc, ...ops: Array<HostWrite | Op>) => applyOps(doc, ops.map((op) => op as Op), catalog)

describe("FRONT-5168: the resolved repair plan applies with the value", () => {
  for (const arrival of ARRIVALS) {
    it(`${arrival}: declaration, backing slot, link, dispositions and value land together`, () => {
      const doc = arrive(arrival)
      const op = writeOf(arrival, doc)
      const [, ids] = mintedIds(op)

      expect(run(doc, op).outcomes[0]).toEqual({ op_id: op.op_id, outcome: "applied" })
      const { sg, node } = host(project(doc, catalog))

      const declared = sg.inputs.find((i) => i.id === ids.input)
      expect(declared).toEqual({ id: ids.input, name: "noise_seed", type: "INT", linkIds: ids.links })
      expect(sg.inputs.map((i) => i.name)).toEqual([
        "image", "image_1", "text", "unet_name", "clip_name", "vae_name", "lora_name", "value", "noise_seed",
      ])
      const seed = sg.nodes.find((n) => n.type === "RandomNoise")!
      expect(seed.inputs).toEqual([
        { localized_name: "noise_seed", name: "noise_seed", type: "INT", widget: { name: "noise_seed" }, link: ids.links[0] },
      ])
      expect(seed.widgets_values).toEqual([424242, "randomize"])
      expect(sg.links.find((l) => l.id === ids.links[0])).toEqual({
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
      run(doc, op)
      const before = bytes(doc)
      expect(run(doc, op).outcomes[0]?.outcome).toBe("no-op")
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
      run(doc, first)
      expect(run(doc, second).outcomes[0]?.outcome).toBe("applied")
      const { sg, node } = host(project(doc, catalog))
      expect(sg.inputs.filter((i) => i.name === "noise_seed")).toHaveLength(1)
      expect(node.widgets_values).toEqual(["synthetic second agent prompt", ...VALUES.slice(1)])
    })

    it(`${arrival}: a repair write and a later plain write converge in both arrival orders`, () => {
      const seedDoc = arrive(arrival)
      const repair = writeOf(arrival, seedDoc)
      const later = plainWrite(arrival, (op) => {
        op.op_id = "c".repeat(32)
        op.stamp = [3, ACTOR]
        op.base_version = 3
        op.value = "synthetic later prompt"
        op.promoted.host_widgets_values = ["synthetic later prompt", ...VALUES.slice(1)]
      })

      const a = arrive(arrival)
      const b = arrive(arrival)
      expect(run(a, repair, later).outcomes.map((o) => o.outcome)).toEqual(["applied", "applied"])
      expect(run(b, later, repair).outcomes.map((o) => o.outcome)).toEqual(["applied", "lww-dropped"])
      expect(project(b, catalog)).toEqual(project(a, catalog))
      expect(host(project(a, catalog)).node.widgets_values).toEqual(["synthetic later prompt", ...VALUES.slice(1)])
    })

    for (const [age, stamp] of [["newer", 3], ["older", 1]] as const) it(`${arrival}: a concurrent ${age} write to another promoted widget converges with a repair write in both orders`, () => {
      // The repair stores the writer's whole array over the repaired layout but
      // stamps only its own widget. A concurrent write by another actor to a
      // sibling widget must win that index whichever op this replica meets first.
      const seedDoc = arrive(arrival)
      const repair = writeOf(arrival, seedDoc)
      const other = plainWrite(arrival, (op) => {
        op.op_id = "d".repeat(32)
        op.actor = "user:human"
        op.stamp = [stamp, "user:human"]
        op.base_version = 3
        op.widget = "unet_name"
        op.old = VALUES[1]
        op.value = "synthetic-unet-z.safetensors"
        op.promoted.value_index = 1
        op.promoted.host_widgets_values = [VALUES[0], "synthetic-unet-z.safetensors", ...VALUES.slice(2)]
      })

      const a = arrive(arrival)
      const b = arrive(arrival)
      expect(run(a, repair, other).outcomes.map((o) => o.outcome)).toEqual(["applied", "applied"])
      expect(run(b, other, repair).outcomes.map((o) => o.outcome)).toEqual(["applied", "applied"])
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
      const newer = plainWrite(arrival, (op) => {
        op.op_id = "e".repeat(32)
        op.actor = "user:human"
        op.stamp = [5, "user:human"]
        op.base_version = 5
        op.value = "synthetic human prompt"
        op.promoted.host_widgets_values = ["synthetic human prompt", ...VALUES.slice(1, 6)]
      })

      const a = arrive(arrival)
      const b = arrive(arrival)
      run(a, repair, newer)
      expect(run(b, newer, repair).outcomes.map((o) => o.outcome)).toEqual(["applied", "lww-dropped"])
      expect(project(b, catalog)).toEqual(project(a, catalog))
      expect(host(project(b, catalog)).node.widgets_values).toEqual(["synthetic human prompt", ...VALUES.slice(1)])
    })

    it(`${arrival}: a second op carrying an applied plan with remaining entries writes its value`, () => {
      const doc = arrive(arrival)
      const keep = (plan: PromotedRepairPlan) => { plan.remaining = [plan.consumed.pop()!] }
      const first = writeOf(arrival, doc, keep)
      const second = writeOf(arrival, doc, (plan, op) => {
        keep(plan)
        op.op_id = "f".repeat(32)
        op.stamp = [3, ACTOR]
        op.base_version = 3
        op.value = "synthetic second agent prompt"
      })
      expect(run(doc, first).outcomes[0]?.outcome).toBe("applied")
      expect(run(doc, second).outcomes[0]?.outcome).toBe("applied")
      expect(host(project(doc, catalog)).node.widgets_values?.[0]).toBe("synthetic second agent prompt")
    })

    it(`${arrival}: two declarations may not reserve the same created backing slot`, () => {
      const doc = arrive(arrival)
      const op = writeOf(arrival, doc, (plan, op) => {
        const [skip] = plan.skipped.splice(0, 1)
        const entry: ProxyWidgetEntry = skip!.entry
        const ids = { input: "0f0f0f0f-0000-4000-8000-000000000001", links: [3040688214605078] as [number] }
        op.promoted.repair!.ids[`${entry[0]}.${entry[1]}`] = ids
        plan.declarations.push({
          entry,
          input: { id: ids.input, name: "control_after_generate", type: "COMBO" },
          links: ids.links,
          backing: { node: entry[0], slot: 0, widget: "control_after_generate", create: true },
        })
        op.promoted.host_widgets_values = [...VALUES, "randomize"]
      })
      const before = bytes(doc)
      const [outcome] = run(doc, op).outcomes
      expect(outcome?.outcome === "rejected" ? outcome.reason.code : outcome?.outcome).toBe("promoted_repair_mismatch")
      expect(bytes(doc)).toBe(before)
    })
  }
})

describe("FRONT-5168: an incomplete or inconsistent repair is refused without a write", () => {
  const first = firstDeclaration
  const refusals: Array<[string, string, PlanEdit]> = [
    ["the ids-only payload (no plan)", "promoted_repair_unresolved", (_plan, op) => { delete op.promoted.repair!.plan }],
    ["a plan that omits the skipped control", "promoted_repair_mismatch", (plan) => { plan.skipped = [] }],
    ["a plan that omits a consumed entry", "promoted_repair_mismatch", (plan) => { plan.consumed.pop() }],
    ["a plan that lists an entry twice", "malformed_op", (plan) => { plan.consumed.push(plan.consumed[0]!) }],
    ["a plan with no declaration for the minted ids", "malformed_op", (plan) => {
      plan.skipped.push({ entry: first(plan).entry, reason: "missingSubgraphInput" })
      plan.declarations = []
    }],
    ["a backing slot on the companion control", "malformed_op", (plan) => {
      first(plan).backing.widget = "control_after_generate"
    }],
    ["a backing slot on another node", "malformed_op", (plan) => {
      first(plan).backing.node = plan.consumed[0]![0]
    }],
    ["a created slot at the wrong index", "promoted_repair_mismatch", (plan) => { first(plan).backing.slot = 1 }],
    ["an existing slot that does not exist", "promoted_repair_mismatch", (plan) => { first(plan).backing.create = false }],
    ["a link id that disagrees with repair.ids", "malformed_op", (plan) => { first(plan).links = [12345] }],
    ["an input id that disagrees with repair.ids", "malformed_op", (plan) => {
      first(plan).input.id = "00000000-0000-4000-8000-000000000000"
    }],
    ["an input name the definition already declares", "promoted_repair_mismatch", (plan) => {
      first(plan).input.name = "text"
    }],
    ["a missing socket type", "malformed_op", (plan) => { delete (first(plan).input as { type?: string }).type }],
    ["a consumed entry no declared input backs", "promoted_repair_mismatch", (plan) => {
      plan.consumed.push(plan.skipped.pop()!.entry)
    }],
    ["values laid out over the unrepaired definition", "promoted_repair_mismatch", (_plan, op) => {
      op.promoted.host_widgets_values = op.promoted.host_widgets_values.slice(0, 6)
    }],
    ["a value_index that is not the written widget", "promoted_repair_mismatch", (_plan, op) => { op.promoted.value_index = 1 }],
    ["a skip without a reason", "malformed_op", (plan) => { plan.skipped[0]!.reason = "" }],
    // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5092991081
    ["a skip-only plan with no ids", "malformed_op", (plan, op) => {
      op.promoted.repair!.ids = {}
      plan.skipped.push({ entry: firstDeclaration(plan).entry, reason: "missingSubgraphInput" })
      plan.declarations = []
    }],
  ]
  // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5092569307
  // Each refusal is followed by a valid write in the same batch: the batch
  // aborts, so neither op is applied or consumed (abort-remainder).
  for (const arrival of ARRIVALS) {
    for (const [name, code, edit] of refusals) {
      it(`${arrival}: ${name} is refused ${code} and aborts the rest of the batch`, () => {
        const doc = arrive(arrival)
        const op = writeOf(arrival, doc, edit)
        const trailing = writeOf(arrival, doc, (_plan, valid) => { valid.op_id = "9".repeat(32) })
        const before = bytes(doc)
        const projected = project(doc, catalog)
        const outcomes = run(doc, op, trailing).outcomes
        expect(outcomes.map((o) => (o.outcome === "rejected" ? o.reason.code : o.outcome))).toEqual([code, "batch_aborted"])
        expectUntouched(doc, before, [op.op_id, trailing.op_id])
        expect(project(doc, catalog)).toEqual(projected)
      })
    }
  }

  // Complete load only: two instances of one definition. comfy-cli would fork
  // first, and the fork id is not on the wire.
  it("complete: a repair on a shared definition is refused before any write and aborts the rest of the batch", () => {
    const workflow = workflowFixture()
    const original = (workflow.nodes as unknown as HostNode[]).find((n) => n.id === 62)!
    const twin: HostNode = { ...structuredClone(original), id: 9062, inputs: original.inputs.map((input) => ({ ...input, link: null })) }
    const shared = { ...structuredClone(workflow), nodes: [...structuredClone(workflow.nodes), twin] } as WorkflowJSON
    const loadImage = {
      op: "set_widget", op_id: "8".repeat(32), actor: ACTOR, base_version: 2, stamp: [2, ACTOR],
      node_id: 46, widget: "image", value: "synthetic-other.png", old: "synthetic-left.png",
    } as unknown as Op
    expect(run(mint(structuredClone(shared), catalog), loadImage).outcomes[0]?.outcome).toBe("applied")

    const doc = mint(shared, catalog)
    const op = writeOf("complete", doc)
    const before = bytes(doc)
    const outcomes = run(doc, op, loadImage).outcomes
    expect(outcomes.map((o) => (o.outcome === "rejected" ? o.reason.code : o.outcome))).toEqual(["shared_definition_unforked", "batch_aborted"])
    expectUntouched(doc, before, [op.op_id, "8".repeat(32)])
  })
})

describe("FRONT-5168: identical repair plans agree on everything they write (PR 315 review, round 2)", () => {
  const repairAt = (doc: Y.Doc, stamp: number, idChar: string, edit: (plan: PromotedRepairPlan) => void = () => {}): HostWrite =>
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
    run(a, early, connect, late)
    run(b, late, connect, early)
    expect(project(b, catalog)).toEqual(project(a, catalog))
    const links = host(project(a, catalog)).sg.links.map((l) => l.id)
    expect(links.indexOf(3040688214605077)).toBeLessThan(links.indexOf(9001))
  })

  // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5092991072
  it("complete: a host input that already carries a label takes the plan's label in both orders", () => {
    const workflow = workflowFixture()
    const hostNode = (workflow.nodes as unknown as HostNode[]).find((n) => n.id === 62)!
    hostNode.inputs.push({ label: "Old seed", name: "noise_seed", type: "INT", widget: { name: "noise_seed" }, link: null })
    const load = () => mint(structuredClone(workflow), catalog)
    const early = repairAt(load(), 1, "1")
    const late = repairAt(load(), 3, "3")
    const a = load()
    const b = load()
    run(a, early, late)
    run(b, late, early)
    expect(project(b, catalog)).toEqual(project(a, catalog))
    expect(host(project(a, catalog)).node.inputs.find((i) => i.name === "noise_seed")?.["label"]).toBeUndefined()
  })

  // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5093157776
  it("complete: a stale quarantine record for a skipped entry converges in both orders", () => {
    const workflow = workflowFixture()
    const hostNode = (workflow.nodes as unknown as HostNode[]).find((n) => n.id === 62)!
    hostNode.properties["proxyWidgetErrorQuarantine"] = [
      { originalEntry: ["25", "control_after_generate"], reason: "stale", attemptedAtVersion: 1, hostValue: "increment" },
    ]
    const load = () => mint(structuredClone(workflow), catalog)
    const early = repairAt(load(), 1, "1")
    const late = repairAt(load(), 3, "3", (plan) => { plan.skipped[0]!.host_value = "fixed" })
    const a = load()
    const b = load()
    run(a, early, late)
    run(b, late, early)
    expect(project(b, catalog)).toEqual(project(a, catalog))
    expect(host(project(a, catalog)).node.properties["proxyWidgetErrorQuarantine"]).toEqual([
      { originalEntry: ["25", "control_after_generate"], reason: "missingSubgraphInput", attemptedAtVersion: 1 },
    ])
  })

  // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5092687999
  // https://github.com/Comfy-Org/comfy-multi-player/pull/315#discussion_r5092869820
  // Two plans that agree on the wiring but not on a label or a skip record:
  // the earliest-stamped plan's fields win on every replica, whatever arrives first.
  for (const [what, edit, check] of [
    ["label", (plan: PromotedRepairPlan) => { firstDeclaration(plan).input.label = "Seed" }, (doc: Y.Doc) => {
      const { sg, node } = host(project(doc, catalog))
      return [sg.inputs.find((i) => i.name === "noise_seed")?.label, node.inputs.find((i) => i.name === "noise_seed")?.["label"]]
    }],
    ["skip record", (plan: PromotedRepairPlan) => { plan.skipped[0]!.host_value = "fixed" }, (doc: Y.Doc) =>
      host(project(doc, catalog)).node.properties["proxyWidgetErrorQuarantine"]],
  ] as const) {
    it(`complete: two matching plans with a different ${what} converge on the earliest plan's, in both orders`, () => {
      const seedDoc = arrive("complete")
      const early = repairAt(seedDoc, 1, "1")
      const late = repairAt(seedDoc, 3, "3", edit)
      const a = arrive("complete")
      const b = arrive("complete")
      expect(run(a, early, late).outcomes.map((o) => o.outcome)).toEqual(["applied", "applied"])
      expect(run(b, late, early).outcomes.map((o) => o.outcome)).toEqual(["applied", "lww-dropped"])
      expect(project(b, catalog)).toEqual(project(a, catalog))
      const alone = arrive("complete")
      run(alone, early)
      expect(check(b)).toEqual(check(alone))
    })
  }
})
