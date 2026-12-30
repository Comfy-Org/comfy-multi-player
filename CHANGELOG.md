# Changelog

All notable changes to `@comfyorg/comfy-multi-player` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this package uses semantic versioning.

## Unreleased

### Changed

- A promoted host write whose `promoted.repair` carries the writer's resolved
  plan now applies the definition input, boundary link, backing slot, host
  input, `proxyWidgets` dispositions and value together, or is refused with
  the document unchanged (ADR-OPS-WIDGET-0041, FRONT-5168). **Breaking for
  producers:** a repair without `plan` (comfy-cli's current ids-only payload)
  is refused `promoted_repair_unresolved` instead of storing the value without
  its declaration. comfy-cli must send `plan` before a doc host adopts this
  release. New rejection codes: `promoted_repair_unresolved`,
  `promoted_repair_mismatch`. No root, key or schema version changes.

## 0.3.15 - 2026-12-29

### Added

- Export `catalogPlacesDynamicName` from the package entry point (#306).
  For occurrence 0, it checks names declared by any DynamicCombo option or
  DynamicGroup field in the pinned catalog, independent of the selected option
  and current group row count. The applier also checks the node's current
  widget order. The wire format, operation kinds and schema version stay
  unchanged.

### Fixed

- `mint()` no longer throws `link <id> destination node id must be a non-empty
  string or safe integer` (or the source twin) on a canvas link whose endpoint
  id is null or otherwise unusable. LiteGraph keeps such tuples, so one of them
  failed every agent turn on that workflow. The tuple is preserved verbatim
  without a `__link_state` descriptor, like a link whose endpoint node is
  missing. An invalid link tuple id is still refused. No wire key, op kind or
  schema version changes.
- `mint()` stores a subgraph definition's interior links that arrive in the
  root six-entry tuple form (string or numeric ids, numeric slots) as link
  objects, at every definition depth (#313). The frontend reads definition
  links as objects and refused the whole subgraph. Other entries and root
  links are kept as given.
- A grow into an autogrow group nested under a dynamic combo now renames a
  collision from the name before the last dot, matching comfy-cli
  `_autogrow_base`, so nested groups no longer share one write register
  (#314). Grow ranking and stored grow records keep their first-segment keys,
  so existing documents are unchanged.

## 0.3.14 - 2026-11-19

A Lamport floor fix (#300). No wire key, op kind or schema version changes.

### Fixed

- `observedDocCounter` no longer throws `__stamps contains a malformed stamp
  tuple` on documents with an autogrow connect or a deleted subgraph instance.
  The applier's own counterless `grow_request` and `interior_route` companion
  rows are passed over; a counter-shaped row under a companion-looking key is
  still counted. Producers that read the floor (the cloud doc host's Lamport
  lift) work on those documents again (schema Amendment A27).

### Added

- Opt-in `observedDocCounter(doc, { skipMalformed: true })` returns
  `{ counter, skipped }` and keeps any readable counter from a malformed row,
  for producers that must keep minting. An unreadable `__clock_reservations`
  root counts as one skipped entry in this mode. The one-argument call and
  `DocDerivedLamportClockStore` stay fail-closed on every other row; only the
  companion-shaped rows above are passed over. `LenientDocCounter` is
  exported.

### Tests

- The full op-pool permutation sweep asserts every generated document's floor
  is readable (#300); add-versus-edit and DynamicGroup layout edges are pinned
  (#299); the permutation-selection test no longer fails on a slow
  `vitest list` (#301).

## 0.3.13 - 2026-10-28

DynamicGroup support in the shared document (#276), with its decision records
(ADR-OPS-WIDGET-0039, ADR-OPS-WIDGET-0040), replay proof (#295) and its own rejection codes (#283). No
wire key, op kind or schema version changes.

### Added

- Catalog entries may declare `dynamic_groups`: a row-count controller with
  integer `min`/`max` bounds (`0 <= min <= max`), relative row `widgets` and
  fresh-row `defaults`. Rows expand after their controller as
  `<controller>.<index>.<field>`. See `docs/dynamic-groups.md`.
- Group fields keep their identities across import, projection, top-level,
  interior and promoted writes, and replay, including two groups on one node,
  DynamicCombo composition, trailing widgets and seed companions.
- Rejection codes `dynamic_group_count_out_of_range` (a row count outside `min`
  to the allocation bound, on `set_widget` or as a saved count in an
  `add_node`, `insert_workflow` or `define_subgraph` payload) and
  `dynamic_group_form_mismatch` (a count change that would require replacing an
  explicit `widgets_values_form`). A row-field name beyond the bound stays
  `unknown_widget`, and a catalog whose group `min` exceeds the bound stays
  `apply_failed` (#283).

### Changed

- A count change only changes projection. Hidden row fields keep their
  name-keyed registers and reappear with their retained values when the count
  grows; newly visible fields without a stored value project template defaults
  (ADR-OPS-WIDGET-0039).
- Agent row changes are whole-group replacement over existing `set_widget`
  ops, not a structural row operation (ADR-OPS-WIDGET-0040).

### Fixed

- Refuse, before mutation: counts below the group `min` or above the
  allocation bound, row-field indices beyond that bound, count changes that
  would require replacing an explicit `widgets_values_form`, and catalogs with
  duplicate controllers, conflicting generated names, or a controller that a
  selector could lay out twice. A selector write on a declared ARRAY form is
  refused, before the selector is written, when the newly selected option
  would lay out a stored count outside the group range (#297).

### Compatibility

- Adopt this reader everywhere before pinning a catalog that contains
  `dynamic_groups`. No reader up to and including 0.3.12 understands
  `dynamic_groups`. The schema-v5 readers among them (0.3.8 to 0.3.10, and
  0.3.12) can bind trailing writes to a row position, throw on a document with
  stored row values, and drop rows that have none. This is the reverse of the
  usual order, where the catalog pin moves first.

## 0.3.12 - 2026-10-21

The first MIT release of the current line. (0.3.11 is a maintenance release of
the schema-4 line: the 0.3.7 code relicensed to MIT.)

### Changed

- Relicensed from GPL-3.0-only to MIT. Releases up to and including 0.3.10
  remain available under GPL-3.0-only.

### Added

- Accept a non-empty owner-instance `path` and optional
  `container_incarnation` on `delete_node`, deleting a node inside a
  single-instance subgraph definition. The delete uses a path-scoped presence
  register, removes incident interior links and their endpoint references
  (including subgraph input/output `linkIds`), preserves same-id root nodes,
  and rejects shared unforked definitions (PM-2138). A 0.3.10 reader ignores
  `path` and would delete the same-id ROOT node, so a host must run this
  version before any producer emits interior deletes.

## 0.3.10 - 2026-10-04

### Fixed

- Refuse legacy widget overflow identities at or above the one-million-slot
  allocation ceiling on both mint and projection, including occurrence-encoded
  storage keys. This prevents caller-supplied workflows from allocating
  unbounded placeholder arrays and prevents mint from accepting a document
  that projection would then refuse. The ceiling is checked after decoding the
  storage identity so the two legs interpret every reachable spelling the same
  way (#272, BE-17528).

## 0.3.9 - 2026-10-04

### Added

- Let a producer declare one node instance's ordered serializable-widget
  identity in `widgets_values_form` (schema Amendment A24). A node that
  declares one is decomposed, addressed by `(widget, widget_occurrence)` and
  projected back in its original serialization shape through that declaration
  with no catalog lookup — so an uncatalogued class becomes writable instead of
  rejected `opaque_widgets`, two same-named widgets stay independently
  addressable where a class-level `widget_order` cannot describe them, and
  every serialized key the declaration does not name round-trips verbatim and
  cannot be clobbered by a widget write. The declaration is closed to
  `{order}`, a malformed one is refused rather than ignored, and a node that
  carries none behaves exactly as before. `SCHEMA_VERSION` is unchanged at v5:
  the reserved `__widgets_form` key is reachable only on a node that opted in,
  so no earlier v5 document can contain it. One pre-existing path stays
  narrower than the rest: `insert_workflow` strips every `__`-prefixed key at
  every depth, so a serializer's own `__`-prefixed data key inside
  `widgets_values` does not survive that path, while the same node minted,
  added or written through `set_widget` keeps it (#273).
- Export `WIDGET_FORM_FIELD`, `WIDGET_FORM_KEY`, `WidgetValuesForm` and
  `WidgetFormShape` so a producer and a catalog-less follower do not hardcode
  the names. Interpreting a declaration stays package-private (#273).

### Fixed

- Derive a numeric id for an `insert_workflow` group instead of the string
  derived id every other remapped kind gets, at the root and inside
  `definitions.subgraphs[].groups`. The frontend's workflow schema declares
  `groups[].id` as a number and refuses the whole workflow when one is a
  string, so an insert carrying groups projected a workflow the canvas
  rejected, after which the canvas kept its own copy of the graph and stopped
  taking the document's projection. A document that already stores the string
  form reads back through the same fold, so it projects the number a fresh
  insert derives and `project` → `mint` → `project` stays a fixed point; only
  that derived form is coerced, and a workflow's own string group id, a numeric
  one and an absent one are untouched. Link ids are unchanged (#264).

## 0.3.8 - 2026-10-03

### Added

- Address duplicate widget names by zero-based occurrence so each occurrence
  has an independent stored value and LWW target. Schema v5 fails closed on
  older layouts, which the host re-mints from source rather than migrating in
  place (#266).

### Fixed

- Keep an existing `widgets_values_named` passthrough value coherent when
  `set_widget` changes the final occurrence of that name, including top-level,
  subgraph-interior, and promoted-host writes. Earlier duplicate occurrences
  remain independent, and missing or unresolvable name registers are not
  invented (#269).

## 0.3.7 - 2026-09-26

### Added

- Consume every option of a dynamic combo from the catalog's `dynamic_combos`
  map, so option sub-widgets (including nested dynamic combos and options other
  than the default) can be named, validated, minted, written and projected.
  Writes to a child of an inactive option are accepted, and a selector write
  changes no stored values: option defaults are applied at read time, so the
  result does not depend on the order ops arrive in (#240).

### Changed

- `project(mint(w, catalog), catalog)` now fills the selected option's
  defaults for sub-widget slots `w` does not carry, matching how the frontend
  loads such a node. Schema section 7 defines `canonical(w)` accordingly (#240).

### Fixed

- A legacy overflow slot (`_extra_N`) keeps projecting after a selector write
  instead of making the node unprojectable; the selected option's child takes
  that position while it is active (#240).
- `applyConnect` rejects a non-string `grow.inputcount.widget` before any slot
  growth, so a refused op leaves the document unchanged (#240).

## 0.3.6 - 2026-09-23

### Added

- Support `add_node` inside a subgraph definition via a non-empty instance
  `path`, with path-scoped LWW identity, deterministic interior node ordering,
  shared-definition protection, and explicit missing-container rejection.

### Fixed

- Resolve a definition's own interior node `type` (and `properties.proxyWidgets`
  interior-id references) against its sibling scope when the nested-children
  scope has no match, so a subgraph instance nested inside another subgraph's
  own type — the flat-sibling shape litegraph's real serializer
  (`LGraph.asSerialisable()` / `findUsedSubgraphIds()`) actually emits — now
  remaps correctly instead of leaving the raw blueprint id un-remapped and
  falling back to a plain, widget-less node in ComfyUI_frontend's materializer
  (#253).

## 0.3.5 - 2026-09-23

### Fixed

- Declared `structuredClone` as an ambient global in `src/global.d.ts` instead
  of relying on a consumer's resolved `@types/node` version or the `"DOM"`
  lib. TypeScript only knows about `structuredClone`'s type via
  `lib.dom.d.ts`/`lib.webworker.d.ts`, or via `@types/node`'s `web-globals`
  module, which only later `@types/node` releases ship. A toolchain that
  resolves an older `@types/node` with no `"DOM"` in `lib` (this package's own
  `tsconfig.json` has `lib: ["ES2022"]`) hit `TS2304: Cannot find name
  'structuredClone'` across `applier.ts`, `project.ts`, `mint.ts`,
  `compact.ts`, and `doc.ts`, even though the function is present at runtime
  in Node >=17 and every evergreen browser. The declaration coexists with
  `@types/node`'s own when a newer version is resolved, and does not add
  `"DOM"` to `lib`, which would conflict with this package's `check:purity`
  guard against DOM globals leaking into the Node-side build.

## 0.3.4 - 2026-09-23

### Fixed

- Mint genuine numeric link IDs for `insert_workflow` instead of folding them
  into strings. Link IDs are now derived purely from immutable operation
  content (`op_id`, graph scope, and raw link ID) via SHA-256 folded into the
  full JavaScript safe-integer range, matching the branded-number `LinkId`
  type ComfyUI_frontend expects and removing the reproducible collisions the
  prior 32-bit string-folding workaround produced (ADR-WORKFLOW-0033).

### Changed

- `insert_workflow` link-ID derivation no longer reads document state or
  retries against already-present IDs, so replicas applying colliding
  operations in different arrival orders still assign the same ID.

## 0.3.3 - 2026-09-22

### Fixed

- Keep nodes inserted by `insert_workflow` editable and remap promoted-widget
  references to their renamed interior nodes, preserving reserved IO sentinels.
- Measure benchmark apply operations against fresh documents rather than
  already-applied operations.

### Added

- Typed per-field node metadata operations with independent conflict ordering.
- `readApplied()` for inspecting the applied-operation ledger.
- `compact()` for creating a fresh document lineage while retaining conflict
  stamps, node incarnations, link state and clock reservations. Hosts still own
  replica cutover; publishing this helper does not enable compaction in consumers.
- Regression coverage for duplicate-create convergence and CLI-created Note
  nodes, plus a document-growth benchmark matrix.

## 0.3.2 - 2026-09-21

### Fixed

- Republishes the 0.3.1 release, which never reached npm: the tag was never
  pushed, so the version bump landed on `main` without a corresponding package
  publish. 0.3.2 carries the same `insert_workflow` fix as 0.3.1 (see below)
  and is published through the new label-gated release automation.

## 0.3.1 - 2026-09-21

### Fixed

- Fixed `insert_workflow` remap dropping a pasted subgraph definition's
  promoted-input and exposed-output `linkIds`. The synthetic IO node
  sentinels a promoted input resolves against were being treated as missing
  nodes during dangling-link dropping, so every sentinel-fed link was
  discarded and the promoted widget silently stopped being recognized after
  an insert.

## 0.3.0 - 2026-09-19

### Changed

- Breaking: advances the published package from document schema 2 to schema 4.
  Durable link state lives in `__link_state`, and Lamport reservations now live
  in `__clock_reservations`, separate from the winning write-target stamps
  returned by `readStamps()`.
- Old document layouts are refused without mutation. `migrate()` validates the
  current layout; it does not upgrade or relabel schemas 1–3. Hosts must
  re-mint source workflows into a new lineage and settle or discard old pending
  queues before a coordinated consumer cutover. Publication alone does not
  authorize that cutover or establish frontend rollout sign-off.

### Added

- Added the standalone `insert_workflow` op for atomic workflow-template
  insertion. The applier derives every carried node, link, group, and
  definition ID from the operation ID and graph scope, avoiding allocation
  against mutable document state.
- Recovered standalone link, definition, scoped interior-connect, operation
  inspection, and checked public operation-type surfaces.

### Fixed

- Hardened stamp admission, opaque-widget projection, hostile snapshot keys,
  definition identities, interior link preservation, and draft-07 event-schema
  compatibility.
- Restored standalone package gates and release retry verification. Existing
  npm versions are reused only when artifact integrity and verified provenance
  match the tagged source; different bytes must use a new version.

## 0.2.0 - 2026-08-30

### Changed

- Breaking: replaced the 0.1.0 `ApplyResult` shape with ADR-API-0007's ordered,
  discriminated per-op `outcomes` records and renamed `version` to `ops_seen`.
- Added ADR-OBSERVABILITY-0008's caller-owned event sink contract so hosts can receive
  structured cmp events without a package-global registry or telemetry
  dependency.
- Exported the agent event schema surface from `src/index.ts`, including
  `AGENT_EVENT_JSON_SCHEMA`, `CMP_EVENT_SCHEMA_VERSION`, and event types.
- Added the ADR-011 replay-never-wipe reconnect contract to the 0.2.0 surface:
  reconnects continue from document state and state-vector delta replay instead
  of replacing follower documents during ordinary catch-up.
- Added ADR-ORDERING-0021's `DocDerivedLamportClockStore`, deriving Lamport floors from
  the caller-owned document's committed `__stamps` ledger rather than package
  process state.

## 0.1.0 - 2026-08-13

### Added

- Initial op-based CRDT applier for Comfy workflow graph edits.
- Stamp-based conflict identity and idempotent op replay keyed by `op_id`.
- Catalog SHA binding at mint time for deterministic widget projection.
- Read-only snapshot and projection surfaces for consumers that need workflow
  JSON without direct document mutation.
