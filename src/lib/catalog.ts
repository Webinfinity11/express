import "server-only";
import { packCards, readCards } from "./catalog-pack";
import { and, asc, eq } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { brands, categories, db, productVariants, products, shippingClasses } from "@/db";
import { PLACEHOLDER_IMAGE, youtubeId, type Catalog, type CatalogProduct, type Product, type ShipClass } from "@/lib/data";
import { ensureSchema } from "@/db/ensure";
import type { Lang } from "@/i18n";
import { ALL_PRODUCTS_TAG, CATALOG_STRUCTURE_TAG, CATALOG_TAG, productSlugTag, productTag } from "./catalog-tags";

/** ინგლისური ტექსტი, თუ შევსებულია; თორემ ქართული */
const pick = (lang: Lang, ka: string, en: string | undefined) => (lang === "en" && en?.trim() ? en.trim() : ka);

async function getStructure() {
  "use cache";
  cacheLife("hours");
  cacheTag(CATALOG_STRUCTURE_TAG);
  await ensureSchema();
  const [cats, brandRows, classRows] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id)),
    db.select().from(brands).orderBy(asc(brands.sortOrder), asc(brands.id)),
    db.select().from(shippingClasses),
  ]);
  return { cats, brandRows, classRows };
}

/** Only public cards enter the list cache. Detail pages keep their own tags. */
export async function getPackedCatalog(lang: Lang) {
  "use cache";
  cacheLife("hours");
  cacheTag(CATALOG_TAG);
  await ensureSchema();
  const [structure, rows, variants] = await Promise.all([
    getStructure(),
    db.select().from(products).where(eq(products.published, true)).orderBy(asc(products.sortOrder), asc(products.id)),
    db.select().from(productVariants).orderBy(asc(productVariants.sortOrder), asc(productVariants.id)),
  ]);
  const catalog = mapCatalog(lang, structure, rows, variants);
  return { categories: catalog.categories, brands: catalog.brands, cards: packCards(catalog.products) };
}

export async function getCatalog(lang: Lang = "ka"): Promise<Catalog<CatalogProduct>> {
  const { categories, brands, cards } = await getPackedCatalog(lang);
  return { categories, brands, products: readCards(lang, cards) };
}

export async function getCatalogNavigation(lang: Lang): Promise<Omit<Catalog, "products">> {
  "use cache";
  cacheLife("hours");
  const { categories, brands } = mapCatalog(lang, await getStructure(), [], []);
  return { categories, brands };
}

/** A detail page depends only on its own record and shared category/brand structure. */
export async function getProductRecord(lang: Lang, slug: string) {
  "use cache";
  cacheLife("hours");
  cacheTag(ALL_PRODUCTS_TAG, productSlugTag(slug));
  await ensureSchema();
  const [row] = await db.select().from(products).where(and(eq(products.slug, slug), eq(products.published, true))).limit(1);
  if (!row) return null;
  cacheTag(productTag(row.id));
  const [structure, variants] = await Promise.all([
    getStructure(),
    db.select().from(productVariants).where(eq(productVariants.productId, row.id)).orderBy(asc(productVariants.sortOrder), asc(productVariants.id)),
  ]);
  return { product: mapCatalog(lang, structure, [row], variants).products[0], seo: row.seo };
}

export async function getProductSlugs() {
  // Build-time parameters do not need a catalog tag on their output.
  await ensureSchema();
  return db.select({ slug: products.slug }).from(products).where(eq(products.published, true)).orderBy(asc(products.sortOrder), asc(products.id)).limit(20);
}

function mapCatalog(
  lang: Lang,
  { cats, brandRows, classRows }: Awaited<ReturnType<typeof getStructure>>,
  rows: (typeof products.$inferSelect)[],
  variants: (typeof productVariants.$inferSelect)[],
): Catalog {
  const slugOf = new Map(cats.map((c) => [c.id, c.slug]));

  // ლოჯისტიკური კლასი: პროდუქტის → კატეგორიის → მშობელი კატეგორიის
  const classes = new Map<number, ShipClass>(classRows.map((c) => [c.id, { code: c.code, tbilisi: c.tbilisi, regions: c.regions }]));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const categoryClass = (id: number | null): ShipClass | null => {
    for (let n = 0, c = id ? catById.get(id) : undefined; c && n < 10; n++, c = c.parentId ? catById.get(c.parentId) : undefined)
      if (c.shippingClassId && classes.has(c.shippingClassId)) return classes.get(c.shippingClassId)!;
    return null;
  };

  const logoOf = new Map(brandRows.filter((b) => b.logo && !b.logo.startsWith("/images/brands/")).map((b) => [b.name.trim().toLowerCase(), b.logo!]));
  // Preserve the SQL ordering without scanning every variant for every product.
  const grouped = new Map<number, typeof variants>();
  for (const variant of variants) {
    const group = grouped.get(variant.productId);
    if (group) group.push(variant);
    else grouped.set(variant.productId, [variant]);
  }
  const list: Product[] = rows.map((p) => {
    const price = p.price;
    const oldPrice = p.oldPrice && p.oldPrice > price ? p.oldPrice : price;
    const gallery = p.images.length ? p.images : [PLACEHOLDER_IMAGE];
    const vs = (grouped.get(p.id) ?? [])
      .map((v) => {
        const vPrice = v.price ?? price;
        const vOld = v.oldPrice && v.oldPrice > vPrice ? v.oldPrice : v.price == null ? oldPrice : vPrice;
        return {
          id: String(v.id),
          name: pick(lang, v.name, v.en?.name),
          colorHex: v.colorHex,
          sku: v.sku,
          price: vPrice,
          oldPrice: vOld,
          image: v.images?.[0] ?? v.image,
          images: v.images?.length ? v.images : v.image ? [v.image] : [],
          inStock: v.stockQty == null ? v.inStock : v.stockQty > 0,
          specs: (v.specs ?? []).map((s) => [s.label, s.value] as [string, string]),
          // ინგლისურზე: ვარიაციის ინგლისური, თორემ ვარიაციის ქართული; ცარიელი = პროდუქტის აღწერა
          desc: pick(lang, v.description, v.en?.description),
        };
      });
    const ownInStock = p.stockQty == null ? p.inStock : p.stockQty > 0;
    const mainOption = p.mainOption && vs.length > 0;
    return {
      id: String(p.id),
      slug: p.slug,
      sku: p.sku,
      name: pick(lang, p.name, p.en?.name),
      label: pick(lang, p.label, p.en?.label),
      category: (p.categoryId && slugOf.get(p.categoryId)) || "",
      brand: p.brand,
      brandLogo: logoOf.get(p.brand.trim().toLowerCase()) ?? null,
      price,
      oldPrice,
      image: gallery[0],
      gallery,
      video: youtubeId(p.videoUrl),
      scene: p.sceneImage || gallery[gallery.length - 1],
      color: pick(lang, p.colorName, p.en?.colorName),
      tone: p.colorHex || "#151515",
      hasTone: !!p.colorHex,
      subtitle: pick(lang, p.subtitle, p.en?.subtitle),
      desc: pick(lang, p.description, p.en?.description),
      specs: (lang === "en" && p.en?.specs?.length ? p.en.specs : p.specs).map((s) => [s.label, s.value] as [string, string]),
      // ძიება ორივე ენაზე
      keywords: lang === "en" ? [p.keywords, p.name].filter(Boolean).join(" ") : p.keywords,
      featured: p.featured,
      isNew: p.isNew,
      inStock: vs.length ? vs.some((v) => v.inStock) || (mainOption && ownInStock) : ownInStock,
      mainOption,
      optionLabel: pick(lang, p.optionLabel, p.en?.optionLabel),
      ownInStock,
      variants: vs,
      ship: (p.shippingClassId && classes.get(p.shippingClassId)) || categoryClass(p.categoryId),
    };
  });

  return {
    products: list,
    categories: cats.map((c) => ({
      id: c.slug,
      name: pick(lang, c.name, c.en?.name),
      image: c.image || "",
      parent: c.parentId ? (slugOf.get(c.parentId) ?? null) : null,
      showOnHome: c.showOnHome,
      showInMenu: c.showInMenu,
      filters: c.filters ?? null,
      banner: c.banner
        ? {
            image: c.banner.image ?? "",
            title: pick(lang, c.banner.title ?? "", c.banner.en?.title),
            accent: pick(lang, c.banner.accent ?? "", c.banner.en?.accent),
            text: pick(lang, c.banner.text ?? "", c.banner.en?.text),
          }
        : null,
    })),
    brands: brandRows.filter((b) => b.showInStrip).map((b) => ({ name: b.name, logo: b.logo })),
  };
}
