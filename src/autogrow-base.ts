/**
 * The autogrow group a grown slot NAME belongs to: everything before the LAST
 * dot (comfy-cli `_autogrow_base`). Element names never contain a dot, but a
 * group nested under a dynamic combo does (`model.reference_images.image1` →
 * `model.reference_images`); renaming from the first dot named the combo
 * (`model`), so a nested collision minted `model.model0`, a slot the server
 * cannot map. A name without a dot is its own group.
 *
 * Naming only: the grow rank scope and stored grow records keep the first dot
 * segment (see `growInputSlot`).
 */
export function autogrowBase(slotName: string): string {
  const dot = slotName.lastIndexOf(".");
  return dot < 0 ? slotName : slotName.slice(0, dot);
}
