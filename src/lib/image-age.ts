/**
 * Image visibility by viewer age group.
 *
 * ImageAsset has two age-related fields today:
 *   - legacy `ageGroup: AgeGroup`     — single value, defaults to FAMILY
 *   - new    `ageGroups: AgeGroup[]`  — multi-value, defaults to []
 *
 * Writes go into `ageGroups`. Reads prefer `ageGroups` when non-empty
 * and fall back to [ageGroup] for rows written before the migration.
 *
 * Rules:
 *   - An image with an empty effective list is "all ages" — always visible.
 *   - Otherwise it's visible when the viewer's ageGroup is in the list.
 *   - FAMILY always matches: a FAMILY viewer sees any image, and an image
 *     tagged FAMILY shows for every viewer. FAMILY is how we spell "this
 *     works for a parent-plus-kids audience, so show it widely."
 */

export type AgeGroupValue = "LITTLE_ONES" | "YOUTH" | "ADULT" | "FAMILY";

export interface ImageAgeSource {
  ageGroup?: AgeGroupValue | null;
  ageGroups?: AgeGroupValue[] | null;
}

/** The effective multi-age list after fallback. */
export function effectiveAgeGroups(image: ImageAgeSource): AgeGroupValue[] {
  if (image.ageGroups && image.ageGroups.length > 0) return image.ageGroups;
  if (image.ageGroup) return [image.ageGroup];
  return [];
}

/**
 * Does this image show for `viewer`? A viewer with no profile age
 * defaults to FAMILY (matches the JigsawPuzzle component's default).
 */
export function isImageVisibleTo(
  image: ImageAgeSource,
  viewer: AgeGroupValue | null | undefined,
): boolean {
  const effective = effectiveAgeGroups(image);
  if (effective.length === 0) return true; // "all ages"
  const viewerAge = viewer ?? "FAMILY";
  if (viewerAge === "FAMILY") return true;
  if (effective.includes("FAMILY")) return true;
  return effective.includes(viewerAge);
}

/** Filter helper for a list of images. Preserves order. */
export function filterImagesForViewer<T extends ImageAgeSource>(
  images: T[],
  viewer: AgeGroupValue | null | undefined,
): T[] {
  return images.filter((img) => isImageVisibleTo(img, viewer));
}
