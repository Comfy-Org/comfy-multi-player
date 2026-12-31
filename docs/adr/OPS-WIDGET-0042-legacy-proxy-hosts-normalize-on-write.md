# ADR-OPS-WIDGET-0042: Legacy proxyWidgets hosts normalize to declared-input order on insert and first write

Date: 2026-12-31

Relation: Refines schema Amendment A15 (promoted host writes) and builds on ADR-OPS-WIDGET-0041.
A15's LWW register and extend-only rule stay for every host without `properties.proxyWidgets`, and
0041 still governs every write that carries `promoted.repair`.

## Status

Proposed

- **Direction:** dante01yoon on
  [ComfyUI_frontend#26188](https://github.com/Comfy-Org/ComfyUI_frontend/pull/26188#issuecomment-8190062861)
  (2026-12-29): comfy-multi-player owns the normalization, on insert and on the first promoted write.
- **Constrains:** the cloud doc host's pin and the frontend `catalog:` pin; the frontend must also
  drop `proxyWidgets` from a live node when the document drops it (see Consequences).

## Context

A subgraph host saved before the frontend's proxy migration keeps `properties.proxyWidgets` and a
`widgets_values` array positional over those entries. Agent template inserts reach the document
through `insert_workflow` without the frontend's load-time flush, and documents already holding such
a host are never re-inserted. comfy-cli then writes `promoted.value_index` in declared-input order
without a repair (it sends `repair` only when an entry needs a new input), so with entries
`seed, control_after_generate, steps` a `steps` edit lands on the control (`[42, 50, 35]`). This is
the main shape of Sentry CLOUD-FRONTEND-PROD-2E7 (`doc_names_length_differs`). The frontend cannot
fix it read-side: a mixed array and an untouched legacy array have the same length and both keep
`proxyWidgets`.

## Decision

- Pair each declared input with exactly one proxy entry: through its single boundary link to the
  interior node and widget, or by name for a `["-1", name]` entry. A duplicate match, an input with
  several boundary links, or more values than entries makes the host unpairable.
- `insert_workflow` re-lays every pairable host (root, flat sibling definitions and definitions
  nested under another definition) in declared-input order, drops `proxyWidgets` and quarantines
  unmatched entries with their `hostValue`. A trailing hole takes the interior node's value, read by
  its own `widgets_values_form` order when it declares one, else by the pinned catalog. An unpairable
  host is inserted unchanged.
- The first positional write without `repair` does the same in the write's transaction. It needs
  the pinned catalog to project the definition; a catalog-free write, an empty `proxyWidgets` list
  and an empty host array keep A15. It refuses
  with `promoted_repair_mismatch` and no mutation when the host cannot be paired, when the write's
  widget is not at `value_index` after pairing, or when a promoted widget of the host already has a
  stamp. Two stamped layouts are unambiguous and proceed: an array of exactly
  `host_widgets_values.length` entries that differs from the proxy count (the declared layout A15 gives
  an empty legacy host on its first write) is written as A15; with equal counts and proxy order equal
  to declared order, the host is normalized.

## Alternatives considered

- Pair by proxy position in the frontend (the first 26188 design): rejected, it cannot tell a mixed
  array from a legacy one and sends edits to the wrong widget silently.
- Refuse unless proxy order equals declared order: rejected as the fix, extra entries still shift
  positions, and `docOpMinter` keeps refusing a person's edit as `layout_drift`.
- Normalize in `migrate()`: no-op at the current schema version and would need a bump.

## What we reject

- Guessing a pairing for a stamped array whose layout is ambiguous. A refusal keeps the value where
  the person sees it; a guess moves it to another widget.

## Consequences

- An open tab keeps `proxyWidgets` on its live node after the document drops it, because the
  frontend applier only sets property keys. A save from that tab followed by reload re-pairs values by
  the stale entries. The frontend change that deletes dropped keys must ship before or with the pin
  bump that adopts this.
- A host already mixed by an earlier write on the old applier is refused rather than repaired. The
  frontend keeps its `layout_drift` refusal for those hosts.
- Known limits: a stamped legacy array whose length happens to equal the declared count and differ
  from the proxy count is treated as declared-order, as A15 treats it today. An empty legacy host whose
  proxy count equals its declared count but in another order is refused after its first write.
- A trailing hole is filled from the interior value at the time of the first write and then stored
  on the host, so a later interior edit does not reach it. This is the same order dependence A15's
  extend-from-`host_widgets_values` rule already has; the doc host applies each op once, so replicas
  still converge on one stored result.
- A stamped host whose proxy entries back no declared input keeps A15. That covers a repair's pending
  `remaining` entries, but it cannot tell them from an old-applier array over entries no input backs;
  such a host takes the write as A15 did before this change. Telling them apart needs declared-layout
  provenance stored by the repair, a stored-shape change that needs its own ADR and KA-11 analysis.
