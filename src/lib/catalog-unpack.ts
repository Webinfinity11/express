import { gunzipSync } from "fflate";
import type { CatalogProduct } from "./data";

// The shop receives the same public cards in its initial response, without
// a second request or a separately expiring browser cache.
export function unpackCards(cards: string): CatalogProduct[] {
  const binary = atob(cards);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(gunzipSync(bytes)));
}
