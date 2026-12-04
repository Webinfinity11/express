"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { Content } from "@/lib/content-schema";
import { indexCatalog, type Catalog, type CatalogIndex, type CatalogProduct } from "@/lib/data";
import { isProductId, MAX_SELECTION } from "@/lib/catalog-selection";
import { useLang } from "@/i18n/client";

type Value = CatalogIndex & {
  content: Content;
  registerProducts: (products: CatalogProduct[]) => void;
  loadProducts: (ids: string[]) => Promise<CatalogProduct[]>;
};
const Ctx = createContext<Value | null>(null);

/** ბაზიდან წამოღებული კატალოგი და საიტის ტექსტები კლიენტის კომპონენტებისთვის */
export function CatalogProvider({ catalog, content, children }: { catalog: Omit<Catalog, "products">; content: Content; children: React.ReactNode }) {
  const lang = useLang();
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const registerProducts = useCallback((items: CatalogProduct[]) => {
    if (!items.length) return;
    setProducts((previous) => {
      const next = new Map(previous.map((p) => [p.id, p]));
      if (items.every((p) => next.get(p.id) === p)) return previous;
      for (const p of items) next.set(p.id, p);
      return [...next.values()];
    });
  }, []);
  const loadProducts = useCallback(async (ids: string[]) => {
    const unique = [...new Set(ids.filter(isProductId))];
    const found: CatalogProduct[] = [];
    for (let i = 0; i < unique.length; i += MAX_SELECTION) {
      const params = new URLSearchParams({ lang, ids: unique.slice(i, i + MAX_SELECTION).join(",") });
      const res = await fetch(`/api/catalog?${params}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Unable to restore selected products");
      const data = await res.json();
      if (!Array.isArray(data.products)) throw new Error("Invalid catalog response");
      found.push(...data.products);
    }
    registerProducts(found);
    return found;
  }, [lang, registerProducts]);
  const value = useMemo(() => ({ ...indexCatalog({ ...catalog, products }), content, registerProducts, loadProducts }), [catalog, products, content, registerProducts, loadProducts]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCatalog() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useCatalog must be used inside CatalogProvider");
  return ctx;
}
