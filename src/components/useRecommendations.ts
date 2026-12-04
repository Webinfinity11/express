"use client";

import { useEffect, useState } from "react";
import { useLang } from "@/i18n/client";
import type { CatalogProduct } from "@/lib/data";
import { MAX_SELECTION } from "@/lib/catalog-selection";

/** Recommendations load separately, so a list edit cannot invalidate every product page. */
export function useRecommendations(category: string, exclude: string[]) {
  const lang = useLang();
  const excluded = exclude.slice(0, MAX_SELECTION).sort().join(",");
  const [result, setResult] = useState<{ key: string; products: CatalogProduct[] } | null>(null);
  const key = `${lang}:${category}:${excluded}`;
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ lang, recommend: "1", category, exclude: excluded });
    fetch(`/api/catalog?${params}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("Unable to load recommendations");
        const data = await res.json();
        if (!controller.signal.aborted && Array.isArray(data.products)) setResult({ key, products: data.products });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [lang, category, excluded, key]);
  return result?.key === key ? result.products : [];
}
