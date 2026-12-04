import { getCatalog } from "@/lib/catalog";
import { isProductId, MAX_SELECTION, selectCatalogProducts } from "@/lib/catalog-selection";
import { isLang } from "@/i18n";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const lang = sp.get("lang") ?? "ka";
  if (!isLang(lang)) return Response.json({ error: "Invalid language" }, { status: 400 });
  const modes = [sp.has("ids"), sp.has("q"), sp.get("recommend") === "1"];
  if (modes.filter(Boolean).length !== 1) return Response.json({ error: "Choose one catalog selection" }, { status: 400 });
  const ids = (sp.get("ids") ?? "").split(",").filter(Boolean);
  const exclude = (sp.get("exclude") ?? "").split(",").filter(Boolean);
  if (ids.length > MAX_SELECTION || exclude.length > MAX_SELECTION || [...ids, ...exclude].some((id) => !isProductId(id))) {
    return Response.json({ error: "Invalid product selection" }, { status: 400 });
  }
  if (sp.has("ids") && !ids.length) return Response.json({ products: [] });
  const selection = sp.has("ids") ? { ids } : sp.has("q") ? { query: (sp.get("q") ?? "").slice(0, 100) } : { category: (sp.get("category") ?? "").slice(0, 200), exclude };
  const products = selectCatalogProducts(await getCatalog(lang), selection);
  // Prices and stock must reflect an admin's invalidation immediately, including saved carts.
  return Response.json({ products }, { headers: { "Cache-Control": "no-store" } });
}
