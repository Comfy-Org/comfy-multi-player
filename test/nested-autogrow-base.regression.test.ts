/**
 * A collision rename in an autogrow group nested under a dynamic combo (e.g.
 * `model.reference_images`) stays in that group, the same as comfy-cli
 * `_autogrow_base`. The applier used to rename from the first dot segment, so
 * it minted `model.model0`, a slot the server cannot map. Ranking stays on the
 * first segment so nested sibling groups still converge.
 */
import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { applyOps, mint, project, type ConnectOp, type WorkflowJSON } from "../src/index.js";
import { noOpIds, rejectedOutcome } from "./apply-result-helpers.js";
import { loadCatalog } from "./helpers.js";

const catalog = loadCatalog();

let seq = 0;
function envelope(actor: string) {
  const op_id = ("e" + String(seq++).padStart(4, "0")).padEnd(32, "0");
  return { op_id, actor, base_version: 2, stamp: [2, actor] as [number, string] };
}

function grow(actor: string, linkId: number, name: string): ConnectOp {
  return {
    op: "connect",
    ...envelope(actor),
    link_id: linkId,
    from_node: 11,
    from_slot: 0,
    to_node: 10,
    to_slot: null,
    link_type: "IMAGE",
    grow: { name, type: "IMAGE" },
  };
}

const base: WorkflowJSON = {
  nodes: [
    {
      id: 10,
      type: "NestedAutogrowTestNode",
      inputs: [{ name: "model.reference_images", type: "COMFY_AUTOGROW_V3", link: null }],
      outputs: [],
      widgets_values: [],
    },
    {
      id: 11,
      type: "LoadImage",
      inputs: [],
      outputs: [{ name: "IMAGE", type: "IMAGE", links: [] }],
      widgets_values: ["a.png"],
    },
  ],
  links: [],
  last_node_id: 11,
  last_link_id: 0,
};

/** Two replicas forked from ONE seeded snapshot (KA-10), never two independent mints. */
function forkTwo(): [Y.Doc, Y.Doc] {
  const snapshot = Y.encodeStateAsUpdate(mint(base, catalog));
  const fork = (): Y.Doc => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, snapshot);
    return doc;
  };
  return [fork(), fork()];
}

function inputNames(doc: Y.Doc): string[] {
  const node = project(doc, catalog).nodes.find((n) => n.id === 10)!;
  return (node.inputs as { name: string }[]).map((i) => i.name);
}

describe("nested autogrow rename stays in the nested group (comfy-cli parity)", () => {
  it("a nested collision renames inside the nested group, never to `model.model0`", () => {
    const doc = mint(base, catalog);
    const ops = [
      grow("alice", 901, "model.reference_images.image0"),
      grow("bob", 902, "model.reference_images.image0"),
    ];
    expect(rejectedOutcome(applyOps(doc, ops, catalog))).toBeUndefined();
    const names = inputNames(doc);
    expect(names).not.toContain("model.model0");
    expect(names).toContain("model.reference_images.image0");
    // No catalog template for this class: the fallback element stem is the
    // group's terminal segment, so the element name stays dot-free.
    expect(names).toEqual([
      "model.reference_images",
      "model.reference_images.image0",
      "model.reference_images.reference_image0",
    ]);
  });

  it("colliding nested grows converge in both arrival orders, and a replay is a no-op", () => {
    const a = grow("alice", 911, "model.reference_images.image0");
    const b = grow("bob", 912, "model.reference_images.image0");
    const [d1, d2] = forkTwo();
    expect(rejectedOutcome(applyOps(d1, [a, b], catalog))).toBeUndefined();
    expect(rejectedOutcome(applyOps(d2, [b, a], catalog))).toBeUndefined();
    expect(project(d1, catalog)).toEqual(project(d2, catalog));
    const before = project(d1, catalog);
    const replay = applyOps(d1, [a, b], catalog);
    expect(noOpIds(replay)).toEqual([a.op_id, b.op_id]);
    expect(project(d1, catalog)).toEqual(before);
  });

  it("grows into two nested sibling groups converge in both arrival orders", () => {
    const a = grow("alice", 921, "model.reference_images.image0");
    const b = grow("bob", 922, "model.reference_videos.video0");
    const [d1, d2] = forkTwo();
    expect(rejectedOutcome(applyOps(d1, [a, b], catalog))).toBeUndefined();
    expect(rejectedOutcome(applyOps(d2, [b, a], catalog))).toBeUndefined();
    expect(project(d1, catalog)).toEqual(project(d2, catalog));
    const before = project(d1, catalog);
    expect(noOpIds(applyOps(d1, [a, b], catalog))).toEqual([a.op_id, b.op_id]);
    expect(project(d1, catalog)).toEqual(before);
  });
});
