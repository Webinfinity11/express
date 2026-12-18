import { toCatalogProduct, type Catalog, type CatalogProduct } from "./data";
import { normSearch } from "./search-norm";

export const MAX_SELECTION = 100;
export const isProductId = (id: string) => /^[1-9]\d{0,9}$/.test(id);
export const isCartKey = (key: string) => key.split(":").length <= 2 && key.split(":").every(isProductId);

type Selection = { ids: string[] } | { query: string } | { category: string; exclude: string[] };

/** Every public response is bounded; detail descriptions and image galleries never leave here. */
export function selectCatalogProducts(catalog: Catalog<CatalogProduct>, selection: Selection): CatalogProduct[] {
  let selected;
  if ("ids" in selection) {
    const ids = new Set(selection.ids.slice(0, MAX_SELECTION));
    selected = catalog.products.filter((p) => ids.has(p.id));
  } else if ("query" in selection) {
    const words = normSearch(selection.query.trim()).split(/\s+/).filter(Boolean);
    selected = words.length ? catalog.products.filter((p) => {
      const text = normSearch([p.name, p.brand, p.sku].join(" "));
      return words.every((word) => text.includes(word));
    }).slice(0, 6) : [];
  } else {
    const excluded = new Set(selection.exclude);
    const available = catalog.products.filter((p) => !excluded.has(p.id));
    selected = [
      ...available.filter((p) => p.category === selection.category),
      ...available.filter((p) => p.category !== selection.category),
    ].slice(0, 4);
  }
  return selected.map(toCatalogProduct);
}
