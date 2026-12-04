import "server-only";
import { updateTag } from "next/cache";
import { ALL_PRODUCTS_TAG, CATALOG_STRUCTURE_TAG, CATALOG_TAG, changedProductTags } from "./catalog-tags";

/** Lists refresh together; unrelated product detail pages keep their cached output. */
export function invalidateProduct(id: number, ...slugs: (string | undefined)[]) {
  for (const tag of changedProductTags(id, ...slugs)) updateTag(tag);
}

export function invalidateCatalogStructure() {
  updateTag(CATALOG_TAG);
  updateTag(CATALOG_STRUCTURE_TAG);
}

/** Bulk imports may affect every product, unlike an individual edit. */
export function invalidateAllProducts() {
  updateTag(CATALOG_TAG);
  updateTag(ALL_PRODUCTS_TAG);
}
