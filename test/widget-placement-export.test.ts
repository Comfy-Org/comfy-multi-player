import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  applyOps,
  catalogPlacesDynamicName,
  hasAppliedOp,
  mint,
  overflowWidgetName,
  parseOverflowWidgetName,
  widgetIdentityFromStorageKey,
  widgetStorageKey,
} from "../src/index.js";
import type { TopLevelSetWidgetOp, WidgetCatalog, WorkflowJSON } from "../src/index.js";

const groupFixture = JSON.parse(
  readFileSync(new URL("./fixtures/dynamic-group.json", import.meta.url), "utf8"),
) as { catalog: WidgetCatalog; cases: Record<"empty" | "populated", WorkflowJSON> };

const GROUP_CLASS = "DevToolsNodeWithDynamicGroup";
const groupCatalog = groupFixture.catalog;
const groupEntry = groupCatalog.types[GROUP_CLASS]!;

const comboCatalog: WidgetCatalog = {
  types: {
    ResizeImageMaskNode: {
      widget_order: ["resize_type", "resize_type.width", "resize_type.height"],
      dynamic_combos: {
        resize_type: {
          default: "resize to width/height",
          options: {
            "resize to width/height": {
              widgets: ["resize_type.width", "resize_type.height"],
              defaults: { "resize_type.width": 512, "resize_type.height": 512 },
            },
            "scale by multiplier": {
              widgets: ["resize_type.multiplier"],
              defaults: { "resize_type.multiplier": 1 },
            },
          },
        },
      },
    },
  },
};

const edit = (nodeId: number, widget: string, value: unknown, counter = 1) =>
  ({
    op: "set_widget",
    node_id: nodeId,
    widget,
    value,
    op_id: counter.toString(16).padStart(32, "0"),
    actor: "agent:a",
    base_version: counter,
    stamp: [counter, "agent:a"],
  }) satisfies TopLevelSetWidgetOp;

function applierPlaces(workflow: WorkflowJSON, catalog: WidgetCatalog, widget: string): boolean {
  const doc = mint(structuredClone(workflow), catalog);
  try {
    const nodeId = workflow.nodes[0]!.id as number;
    const attempt = edit(nodeId, widget, "x");
    const before = Y.encodeStateAsUpdate(doc);
    const [outcome] = applyOps(doc, [attempt], catalog).outcomes;
    if (outcome?.outcome === "applied") return true;
    expect(
      outcome?.outcome === "rejected" ? outcome.reason.code : outcome?.outcome,
      `${widget}: expected an applied write or an unknown_widget refusal`,
    ).toBe("unknown_widget");
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    expect(hasAppliedOp(doc, attempt.op_id)).toBe(false);
    return false;
  } finally {
    doc.destroy();
  }
}

function groupWorkflow(rows: number): WorkflowJSON {
  const workflow = structuredClone(groupFixture.cases.empty);
  const values: Record<string, unknown> = { before: "first", loras: rows, after: "last" };
  for (let row = 0; row < rows; row++) {
    values[`loras.${String(row)}.lora_name`] = "A.safetensors";
    values[`loras.${String(row)}.strength`] = 1;
    values[`loras.${String(row)}.enabled`] = true;
  }
  workflow.nodes[0]!.widgets_values = values;
  return workflow;
}

function comboWorkflow(selection: string): WorkflowJSON {
  return {
    ...groupFixture.cases.empty,
    nodes: [
      {
        ...structuredClone(groupFixture.cases.empty.nodes[0]!),
        type: "ResizeImageMaskNode",
        widgets_values: { resize_type: selection },
      },
    ],
  };
}

describe("ADR-API-0023 catalogPlacesDynamicName", () => {
  it("agrees with applyOps on every dynamically placed name, and on every name it refuses", () => {
    const cases: readonly {
      label: string;
      workflow: WorkflowJSON;
      catalog: WidgetCatalog;
      type: string;
      widget: string;
      placed: boolean;
    }[] = [
      { label: "group row 0 field", workflow: groupWorkflow(3), catalog: groupCatalog, type: GROUP_CLASS, widget: "loras.0.strength", placed: true },
      { label: "group row 1 field (prod lockout)", workflow: groupWorkflow(3), catalog: groupCatalog, type: GROUP_CLASS, widget: "loras.1.strength", placed: true },
      { label: "group row 2 field (prod lockout)", workflow: groupWorkflow(3), catalog: groupCatalog, type: GROUP_CLASS, widget: "loras.2.enabled", placed: true },
      { label: "group row 1 field past a one-row count", workflow: groupWorkflow(1), catalog: groupCatalog, type: GROUP_CLASS, widget: "loras.1.strength", placed: true },
      { label: "group row 2 field past a one-row count", workflow: groupWorkflow(1), catalog: groupCatalog, type: GROUP_CLASS, widget: "loras.2.strength", placed: true },
      { label: "field the group does not declare", workflow: groupWorkflow(3), catalog: groupCatalog, type: GROUP_CLASS, widget: "loras.1.nope", placed: false },
      { label: "non-canonical row index", workflow: groupWorkflow(3), catalog: groupCatalog, type: GROUP_CLASS, widget: "loras.01.strength", placed: false },
      { label: "negative row index", workflow: groupWorkflow(3), catalog: groupCatalog, type: GROUP_CLASS, widget: "loras.-1.strength", placed: false },
      { label: "row field of an undeclared controller", workflow: groupWorkflow(3), catalog: groupCatalog, type: GROUP_CLASS, widget: "other.0.strength", placed: false },
      { label: "unrelated name", workflow: groupWorkflow(3), catalog: groupCatalog, type: GROUP_CLASS, widget: "totally_unknown", placed: false },
      { label: "selected option child", workflow: comboWorkflow("resize to width/height"), catalog: comboCatalog, type: "ResizeImageMaskNode", widget: "resize_type.width", placed: true },
      { label: "unselected option child (prod lockout)", workflow: comboWorkflow("resize to width/height"), catalog: comboCatalog, type: "ResizeImageMaskNode", widget: "resize_type.multiplier", placed: true },
      { label: "option child under the other selection", workflow: comboWorkflow("scale by multiplier"), catalog: comboCatalog, type: "ResizeImageMaskNode", widget: "resize_type.height", placed: true },
      { label: "name no option owns", workflow: comboWorkflow("scale by multiplier"), catalog: comboCatalog, type: "ResizeImageMaskNode", widget: "resize_type.depth", placed: false },
    ];

    expect(cases.filter((c) => c.placed).length).toBeGreaterThan(1);
    expect(cases.filter((c) => !c.placed).length).toBeGreaterThan(1);

    for (const { label, workflow, catalog, type, widget, placed } of cases) {
      const predicate = catalogPlacesDynamicName(catalog.types[type], widget);
      const applier = applierPlaces(workflow, catalog, widget);
      expect(predicate, `${label}: predicate disagrees with the recorded verdict`).toBe(placed);
      expect(applier, `${label}: applyOps disagrees with catalogPlacesDynamicName`).toBe(predicate);
    }
  });

  it("aborts the remainder of a batch after a placement refusal", () => {
    const workflow = groupWorkflow(3);
    const nodeId = workflow.nodes[0]!.id as number;
    const doc = mint(structuredClone(workflow), groupCatalog);
    const before = Y.encodeStateAsUpdate(doc);
    const refused = edit(nodeId, "loras.1.nope", "x", 1);
    const trailing = edit(nodeId, "loras.1.strength", 2, 2);

    const { outcomes } = applyOps(doc, [refused, trailing], groupCatalog);

    expect(outcomes.map((o) => o.outcome)).toEqual(["rejected", "rejected"]);
    expect(outcomes[1]?.outcome === "rejected" ? outcomes[1].reason.code : undefined).toBe("batch_aborted");
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    expect(hasAppliedOp(doc, trailing.op_id)).toBe(false);
    doc.destroy();
  });

  it("places no name at a later occurrence: one slot per dynamically placed name", () => {
    expect(catalogPlacesDynamicName(groupEntry, "loras.1.strength", 0)).toBe(true);
    expect(catalogPlacesDynamicName(groupEntry, "loras.1.strength", 1)).toBe(false);
    expect(catalogPlacesDynamicName(comboCatalog.types["ResizeImageMaskNode"], "resize_type.multiplier", 2)).toBe(false);
  });

  it("refuses a row index at or past the allocation bound every group shares", () => {
    const bound = Math.floor(4096 / 3);
    expect(catalogPlacesDynamicName(groupEntry, `loras.${String(bound - 1)}.strength`)).toBe(true);
    expect(catalogPlacesDynamicName(groupEntry, `loras.${String(bound)}.strength`)).toBe(false);
  });

  it("places nothing from an absent, value-blind, or group-less entry (fail-closed)", () => {
    expect(catalogPlacesDynamicName(undefined, "loras.1.strength")).toBe(false);
    const valueBlind = { widget_order: groupEntry.widget_order };
    expect(catalogPlacesDynamicName(valueBlind, "loras.1.strength")).toBe(false);
    expect(catalogPlacesDynamicName(valueBlind, "loras.0.strength")).toBe(false);
  });
});

describe("ADR-API-0023 stored-name spellings", () => {
  it("round-trips the overflow placeholder spelling a consumer would otherwise copy", () => {
    for (const index of [0, 1, 3, 4095]) {
      expect(parseOverflowWidgetName(overflowWidgetName(index))).toBe(index);
    }
    expect(overflowWidgetName(3)).toBe("_extra_3");
    for (const notOverflow of ["_extra_", "_extra_01", "_extra_-1", "extra_1", "loras.1.strength", "_extra_1x"]) {
      expect(parseOverflowWidgetName(notOverflow), notOverflow).toBeNull();
    }
  });

  it("round-trips the occurrence storage key a consumer would otherwise copy", () => {
    expect(widgetStorageKey("strength")).toBe("strength");
    expect(widgetStorageKey("strength", 0)).toBe("strength");
    expect(widgetIdentityFromStorageKey(widgetStorageKey("strength", 0))).toEqual({ name: "strength", occurrence: 0 });
    expect(widgetIdentityFromStorageKey(widgetStorageKey("strength", 2))).toEqual({ name: "strength", occurrence: 2 });
    expect(widgetStorageKey("strength", 1).startsWith("\u0000")).toBe(true);
  });
});
