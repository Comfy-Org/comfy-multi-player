# ADR-OPS-WIDGET-0041: A promoted repair carries the writer's resolved plan and applies with the value

Date: 2026-12-27

Relation: Refines schema Amendment A15 (promoted host writes). A15's positional host write, its LWW
register and its extend-only array rule stay as written for every write that carries no
`promoted.repair`.

## Status

Proposed

- **Decider:** Christian Byrne ruled option A on
  [FRONT-5168](https://linear.app/comfyorg/issue/FRONT-5168) on 2026-12-19. This record writes that
  ruling down as the library contract. Drafted by the in-app Agent program.
- **Constrains:** comfy-cli's `_set_widget` and its `promoted.repair` payload (op vocabulary §14.4),
  the cloud doc host's pin, and the frontend `catalog:` pin.

## Context

When a subgraph host still carries legacy `properties.proxyWidgets`, comfy-cli migrates it before a
promoted host write. The migration adds a definition input, a boundary link and, when needed, a
backing slot on the interior node. It then sends `host_widgets_values` laid out over the migrated
definition. The op carries only `repair.ids = {<entry>: {input, links}}`, and this package ignored it.
So the host stored seven values against six promoted inputs, the declaration never reached the
document, and a person's later edit was lost on reopen. ComfyUI_frontend#25638 reproduces this with
the Agent inserting the host and with the workflow already open. Both cases failed.

The package cannot rebuild the migration from what it receives. The socket type (`INT`) exists only in
`object_info`. The pinned catalog lists `noise_seed` and `control_after_generate` the same way, so it
cannot tell which legacy entries have a backing slot. The writer already knows both, because
`plan_proxy_migration` resolves them.

## Decision

`promoted.repair` gains a required `plan`:

- `declarations[]`, one per entry that needs a new input: the `entry`, `input {id, name, type, label?}`,
  exactly one link id, and `backing {node, slot, widget, create}`. `input.id` and the link must equal
  `repair.ids[<entry>]`. `backing.node` and `backing.widget` must be the entry's own source node and
  widget.
- `consumed[]`: entries already backed by a declared input.
- `skipped[]`: entries with no backing input, each with a `reason` and an optional `host_value`.
  They are quarantined in `proxyWidgetErrorQuarantine`, as the frontend does.
- `remaining[]` (optional): entries left pending in `proxyWidgets`.

The applier validates the whole plan before it writes anything. It then writes the definition input,
the boundary link (object form, `origin_id: -10`, link order recorded), the backing slot, the host
input, the host's `proxyWidgets`/quarantine, and the host value in one transaction. It refuses the op
with the document byte-identical (KA-4) when:

- the plan is missing: `promoted_repair_unresolved`. This is comfy-cli's current ids-only payload.
- the plan is malformed, declares no input, repeats an entry or id, disagrees with `repair.ids`, or wires a declaration to
  a slot other than its own entry's: `malformed_op`. These checks read only the op (A6).
- the plan does not match the document: `promoted_repair_mismatch`. That covers a host
  `proxyWidgets` set that differs from the plan's entries, a created slot not at the node's input
  count, an existing slot that is missing, misnamed or already linked, a name or link id already in the
  definition, a consumed entry no input backs, or `host_widgets_values` and `value_index` that do not
  match the repaired widget-backed inputs.
- the definition is shared: `shared_definition_unforked`. comfy-cli forks first, and the fork id is not
  on the wire.

A plan that is already in the document must match its wiring exactly (input id, name, type, link and
backing slot). It then writes only the value. When its stamp is earlier than the one the repair link was
ordered by, it also takes over the link's order stamp, the input label and its own skip records, so every
replica keeps the earliest matching plan's fields whatever the arrival order. The
structural half lands even when the value loses LWW. That way a replica that meets a later write first
still converges, which matches comfy-cli running its migration unconditionally. The stored array is
the writer's, except at an index whose sibling widget already has its own register on the host: that
index keeps the stored value, so a concurrent sibling edit converges in both arrival orders. No root,
key or `SCHEMA_VERSION` changes.

Proven by `test/front5168-promoted-repair-plan.test.ts` (both #25638 arrivals, 17 refusals each with
byte identity, replay, an already-applied plan, LWW in both orders, mint/project round trip) and by
the unchanged `test/front5168-promoted-repair.contract.test.ts`.

## Alternatives considered

- **(b) Widen the pinned catalog with input types and a control-widget marker.** Rejected in the
  ruling. It changes the catalog hash for every consumer, and the host would still re-derive intent the
  writer already holds.
- **Refuse in the frontend until the library can apply the plan.** Rejected in the ruling. It changes
  what people see and still needs this same atomic step later.
- **Infer the type from the value and the backing slot from the catalog.** Rejected. `424242` does not
  name a socket type, and the catalog cannot tell a frontend-only control from a backed widget.
- **Re-run the frontend migration on the host.** Rejected. It mints unrelated ids on each run.

## What we reject

- Storing a promoted value whose layout assumes a declaration the document does not hold.
- Applying part of a repair. Every check runs before the first write.
- Deriving a socket type, a backing slot or a skip from anything other than the writer's plan.

## Consequences

- **Rollout order matters.** At this package's current pin the doc host ignores `repair`, so a
  comfy-cli that sends `plan` is harmless there. A doc host on this change refuses comfy-cli's current
  ids-only writes. So comfy-cli must emit `plan` before the cloud pin moves, and the cloud Go consumer
  check should list the new rejection codes.
- Only the `createSubgraphInput` shape is covered: one boundary link per declaration. A primitive
  bypass fans out to several targets and is refused as malformed until a plan shape covers it.
- A write without `repair` to a host whose definition was never repaired still extends the array as
  A15 says. This record does not close that path.
- A later `define_subgraph` that replaces the definition drops the repair, as it drops any interior
  edit it does not restore.

## Revisit triggers

- comfy-cli's emitted plan shape differs from this one when its PR opens.
- The FRONT-5168 alert shows a shape the plan does not cover, such as the 12-17 zero-value case or a
  primitive bypass.
- No release carries this by 2027-01-05. That is the ruling's stopgap date.
