/**
 * The autogrow group a grown slot name belongs to: everything before the LAST
 * dot (comfy-cli `_autogrow_base`). Element names never contain a dot, but a
 * group nested under a dynamic combo does (`model.reference_images.image1` →
 * `model.reference_images`); splitting on the first dot named the combo
 * (`model`), so a nested collision minted `model.model0` and the nested group
 * shared one write register with its siblings. A name without a dot is its
 * own group.
 */
export function autogrowBase(slotName: string): string {
  const dot = slotName.lastIndexOf(".");
  return dot < 0 ? slotName : slotName.slice(0, dot);
}
