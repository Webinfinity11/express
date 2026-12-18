// კატალოგის ტიპები და სუფთა დამხმარე ფუნქციები (კლიენტზეც და სერვერზეც).
// მონაცემები ბაზიდან მოდის: src/lib/catalog.ts → CatalogProvider.

export type Variant = {
  id: string;
  name: string;
  colorHex: string | null;
  sku: string;
  price: number;
  oldPrice: number;
  image: string | null;
  images: string[];
  inStock: boolean;
  specs: [string, string][];
  desc: string; // ცარიელი = პროდუქტის აღწერა
};

export type Product = {
  id: string;
  slug: string;
  sku: string;
  name: string;
  label: string;
  category: string; // კატეგორიის slug
  brand: string;
  brandLogo?: string | null;
  price: number;
  oldPrice: number; // ფასდაკლების გარეშე = price
  image: string;
  gallery: string[];
  // YouTube ვიდეოს ID (გალერეის ბოლოს)
  video: string | null;
  scene: string;
  color: string;
  tone: string;
  hasTone: boolean; // ფერი რეალურად არის არჩეული (tone-ს ნაგულისხმევი შავი აქვს)
  subtitle: string;
  desc: string;
  specs: [string, string][];
  featured: boolean;
  isNew: boolean;
  inStock: boolean;
  keywords: string;
  variants: Variant[];
  // ვარიაციებთან ერთად მთავარი პროდუქტიც იყიდება; ownInStock = მისი საკუთარი მარაგი
  mainOption: boolean;
  optionLabel: string; // ცარიელი = „დასახელება“
  ownInStock: boolean;
  // ლოჯისტიკური კლასი (პროდუქტის ან კატეგორიის); null = საერთო ტარიფი
  ship: ShipClass | null;
};

/** Fields needed by cards, filters and the cart; detail text and galleries stay on the product page. */
export type CatalogProduct = Pick<Product, "id" | "slug" | "sku" | "name" | "label" | "category" | "brand" | "brandLogo" | "price" | "oldPrice" | "image" | "color" | "specs" | "featured" | "isNew" | "inStock" | "keywords" | "mainOption" | "ownInStock" | "ship"> & {
  variants: Pick<Variant, "id" | "name" | "colorHex" | "sku" | "price" | "oldPrice" | "image" | "inStock">[];
};

export function toCatalogProduct(p: CatalogProduct): CatalogProduct {
  return {
    id: p.id, slug: p.slug, sku: p.sku, name: p.name, label: p.label, category: p.category,
    brand: p.brand, brandLogo: p.brandLogo, price: p.price, oldPrice: p.oldPrice, image: p.image,
    color: p.color, specs: p.specs, featured: p.featured, isNew: p.isNew, inStock: p.inStock,
    keywords: p.keywords, mainOption: p.mainOption, ownInStock: p.ownInStock, ship: p.ship,
    variants: p.variants.map((v) => ({ id: v.id, name: v.name, colorHex: v.colorHex, sku: v.sku, price: v.price, oldPrice: v.oldPrice, image: v.image, inStock: v.inStock })),
  };
}

/** YouTube ბმულიდან ვიდეოს ID (watch?v=, youtu.be/, shorts/, embed/, live/) ან null */
export function youtubeId(url: string | null | undefined): string | null {
  const s = (url ?? "").trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/^(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([\w-]{11})(?:[?&#/]|$)/i);
  return m ? m[1] : null;
}

export type ShipClass = { code: string; tbilisi: number; regions: number };

export type Category = { id: string; name: string; image: string; parent: string | null; showOnHome: boolean; showInMenu: boolean; filters: string[] | null; banner?: { image: string; title: string; accent: string; text: string } | null };
export type Brand = { name: string; logo: string | null };
export type Catalog<P extends CatalogProduct = Product> = { products: P[]; categories: Category[]; brands: Brand[] };

export type MenuLink = { name: string; href: string };
export type MenuGroup = { title: string; href: string; items?: MenuLink[] };
export type MenuSection = { id: string; name: string; image: string; href: string; groups: MenuGroup[] };

export type Promo = { code: string; kind: "percent" | "fixed"; value: number; minTotal: number; maxDiscount?: number | null };

export const PLACEHOLDER_IMAGE = "/images/logo.webp";

export const discountPercent = (p: { price: number; oldPrice: number }) =>
  p.oldPrice > p.price ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n).replace(/,/g, " ");
/** ლარი → "1 299" */
export const money = (value: number) => fmt(value);
/** თეთრი → "1 299 ₾" */
export const gel = (tetri: number) => fmt(tetri / 100) + " ₾";

export const productHref = (p: { slug: string }) => "/product/" + p.slug;
export const categoryHref = (slug: string) => "/products?category=" + slug;

/** კალათის გასაღები: "12" ან ვარიაციით "12:5" */
export const lineKey = (productId: string, variantId?: string | null) => (variantId ? `${productId}:${variantId}` : productId);

// მიწოდება (ფასები ადმინიდან — ლოჯისტიკური კლასები)
export const CITIES = { tbilisi: "თბილისი", regions: "რეგიონები" } as const;
export type City = keyof typeof CITIES;

/** კლასის ფასი ქალაქისთვის (₾): თბილისი ან რეგიონი */
export const classPrice = (c: ShipClass, city: City) => (city === "tbilisi" ? c.tbilisi : c.regions);

/** მიწოდების ღირებულება თეთრებში: ერთი მიწოდება — კალათის ყველაზე ძვირი კლასის ფასი (კლასის გარეშე ნივთი = 0) */
export function shippingCost(city: City, items: { ship: ShipClass | null; qty: number }[], courier: boolean) {
  if (!courier) return 0;
  return items.reduce((n, i) => Math.max(n, i.ship ? Math.round(classPrice(i.ship, city) * 100) : 0), 0);
}

/** პრომოკოდის ფასდაკლება თეთრებში */
export function promoDiscount(promo: Promo | null, sub: number) {
  if (!promo || sub < Math.round(promo.minTotal * 100)) return 0;
  const off = promo.kind === "percent" ? Math.round((sub * Math.min(100, promo.value)) / 100) : Math.round(promo.value * 100);
  const cap = promo.kind === "percent" && promo.maxDiscount ? Math.round(promo.maxDiscount * 100) : Infinity;
  return Math.min(sub, off, cap);
}

/** კატალოგის ძიების ცხრილები და კალათის ხაზის ამოხსნა */
export function indexCatalog<P extends CatalogProduct>(c: Catalog<P>) {
  const byId = new Map(c.products.map((p) => [p.id, p]));
  const bySlug = new Map(c.products.map((p) => [p.slug, p]));
  const catBySlug = new Map(c.categories.map((x) => [x.id, x]));
  const children = new Map<string, Category[]>();
  for (const x of c.categories) {
    const k = x.parent ?? "";
    children.set(k, [...(children.get(k) ?? []), x]);
  }

  const categoryName = (slug: string) => catBySlug.get(slug)?.name ?? "ყველა პროდუქტი";
  /** კატეგორია და მისი ყველა ქვეკატეგორია */
  const subtree = (slug: string) => {
    const out = new Set<string>([slug]);
    const walk = (s: string) => (children.get(s) ?? []).forEach((x) => (out.add(x.id), walk(x.id)));
    walk(slug);
    return out;
  };

  const line = (key: string) => {
    const [pid, vid] = key.split(":");
    const p = byId.get(pid);
    if (!p) return null;
    const v = vid ? p.variants.find((x) => x.id === vid) : undefined;
    if (vid && !v) return null;
    if (!vid && p.variants.length && !p.mainOption) return null;
    const main = !v && p.mainOption;
    return {
      key,
      product: p,
      variant: v ?? null,
      name: p.name,
      variantName: v?.name ?? (main ? p.color || "ძირითადი" : null),
      image: v?.image || p.image,
      price: v ? v.price : p.price,
      oldPrice: v ? v.oldPrice : p.oldPrice,
      sku: v?.sku || p.sku,
      inStock: v ? v.inStock : p.ownInStock,
      href: productHref(p),
    };
  };

  /** ბარათიდან დამატებისას: ვარიაციებიანი პროდუქტი → პირველი მარაგში არსებული ვარიაცია */
  const defaultKey = (p: CatalogProduct) => {
    if (!p.variants.length || (p.mainOption && p.ownInStock)) return p.id;
    const v = p.variants.find((x) => x.inStock) ?? p.variants[0];
    return lineKey(p.id, v.id);
  };

  // ჰედერის მენიუ: მხოლოდ „მენიუში“ მონიშნული კატეგორიები
  const inMenu = (slug: string) => (children.get(slug) ?? []).filter((x) => x.showInMenu);
  const menu: MenuSection[] = inMenu("").map((s) => ({
    id: s.id,
    name: s.name,
    image: s.image,
    href: categoryHref(s.id),
    groups: inMenu(s.id).map((g) => {
      const items = inMenu(g.id);
      return {
        title: g.name,
        href: categoryHref(g.id),
        items: items.length ? items.map((i) => ({ name: i.name, href: categoryHref(i.id) })) : undefined,
      };
    }),
  }));

  return { ...c, byId, bySlug, catBySlug, categoryName, subtree, line, defaultKey, menu };
}

export type CatalogIndex = ReturnType<typeof indexCatalog<CatalogProduct>>;
export type CartLine = NonNullable<ReturnType<CatalogIndex["line"]>>;
