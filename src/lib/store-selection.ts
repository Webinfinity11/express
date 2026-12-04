import { isCartKey, isProductId } from "./catalog-selection";
import { indexCatalog, type CatalogProduct } from "./data";

export type StoredSelection = { cart: Record<string, number>; favorites: string[] };

export function readStoredSelection(value: unknown): StoredSelection {
  const saved = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const cart: Record<string, number> = {};
  if (saved.cart && typeof saved.cart === "object" && !Array.isArray(saved.cart)) {
    for (const [key, qty] of Object.entries(saved.cart)) {
      if (isCartKey(key) && typeof qty === "number" && Number.isInteger(qty) && qty > 0) cart[key] = Math.min(99, qty);
    }
  }
  const favorites = Array.isArray(saved.favorites) ? [...new Set(saved.favorites.filter((id): id is string => typeof id === "string" && isProductId(id)))] : [];
  return { cart, favorites };
}

export function selectionProductIds(selection: StoredSelection) {
  return [...new Set([...Object.keys(selection.cart).map((key) => key.split(":")[0]), ...selection.favorites])];
}

/** Run only after a successful fetch: a network error must never erase a saved basket. */
export function resolveStoredSelection(saved: StoredSelection, products: CatalogProduct[]): StoredSelection {
  const catalog = indexCatalog({ products, categories: [], brands: [] });
  return {
    cart: Object.fromEntries(Object.entries(saved.cart).filter(([key]) => catalog.line(key))),
    favorites: saved.favorites.filter((id) => catalog.byId.has(id)),
  };
}
