import { gzipSync, gunzipSync } from "node:zlib";
import type { Lang } from "@/i18n";
import { toCatalogProduct, type CatalogProduct } from "./data";

export function packCards(products: CatalogProduct[]): string {
  return gzipSync(JSON.stringify(products.map(toCatalogProduct)), { level: 6 }).toString("base64");
}

// Reuse only identical public snapshots. Always consult the tagged cache first,
// so an admin change to price, availability or translation takes effect at once.
const decoded = new Map<Lang, { cards: string; products: CatalogProduct[] }>();
export function readCards(lang: Lang, cards: string): CatalogProduct[] {
  const hit = decoded.get(lang);
  if (hit?.cards === cards) return hit.products;
  const products: CatalogProduct[] = JSON.parse(gunzipSync(Buffer.from(cards, "base64")).toString("utf8"));
  decoded.set(lang, { cards, products });
  return products;
}
