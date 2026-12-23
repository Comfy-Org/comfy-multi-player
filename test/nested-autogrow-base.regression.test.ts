/**
 * A nested autogrow group (one under a dynamic combo, e.g.
 * `model.reference_images`) is the name before the LAST dot, the same as
 * comfy-cli `_autogrow_base`. The applier used to split on the first dot, so a
 * collision rename in a nested group minted `model.model0` (a slot the server
 * cannot map) and the nested group shared one write register with every other
 * group under the same combo.
 */
import { describe, expect, it } from "vitest";
import { applyOps, mint, project, writeTarget, type ConnectOp, type WorkflowJSON } from "../src/index.js";
import { rejectedOutcome } from "./apply-result-helpers.js";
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

function inputNames(doc: ReturnType<typeof mint>): string[] {
  const node = project(doc, catalog).nodes.find((n) => n.id === 10)!;
  return (node.inputs as { name: string }[]).map((i) => i.name);
}

describe("nested autogrow group = name before the last dot (comfy-cli parity)", () => {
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
    const grown = names.filter((n) => n !== "model.reference_images");
    expect(grown).toHaveLength(2);
    for (const name of grown) expect(name.startsWith("model.reference_images.")).toBe(true);
  });

  it("converges whichever order the two colliding nested grows arrive in", () => {
    const a = grow("alice", 911, "model.reference_images.image0");
    const b = grow("bob", 912, "model.reference_images.image0");
    const d1 = mint(base, catalog);
    const d2 = mint(base, catalog);
    applyOps(d1, [a, b], catalog);
    applyOps(d2, [b, a], catalog);
    expect(inputNames(d1)).toEqual(inputNames(d2));
  });

  it("nested sibling groups under one combo are separate write registers", () => {
    expect(writeTarget(grow("alice", 1, "model.reference_images.image0"))).toEqual([
      "input",
      "10",
      "grow",
      "model.reference_images",
    ]);
    expect(writeTarget(grow("alice", 2, "model.reference_videos.video0"))).toEqual([
      "input",
      "10",
      "grow",
      "model.reference_videos",
    ]);
  });

  it("a top-level group keeps its one-dot register and rename", () => {
    expect(writeTarget(grow("alice", 3, "images.image0"))).toEqual(["input", "10", "grow", "images"]);
  });
});
