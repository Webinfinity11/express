import { createHash } from "node:crypto";

export const CATALOG_TAG = "catalog";
export const CATALOG_STRUCTURE_TAG = "catalog:structure";
export const ALL_PRODUCTS_TAG = "catalog:products";
export const productTag = (id: number | string) => `product:id:${id}`;
// Slugs can contain Georgian characters and exceed the tag length limit when encoded.
export const productSlugTag = (slug: string) => `product:slug:${createHash("sha256").update(slug).digest("hex")}`;

export function changedProductTags(id: number, ...slugs: (string | undefined)[]) {
  return [...new Set([CATALOG_TAG, productTag(id), ...slugs.filter((s): s is string => !!s).map(productSlugTag)])];
}
