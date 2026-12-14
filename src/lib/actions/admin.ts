"use server";

import { createHash, timingSafeEqual } from "node:crypto";
import { put } from "@vercel/blob";
import { and, eq, ne, sql } from "drizzle-orm";
import { updateTag } from "next/cache";
import { invalidateCatalogStructure, invalidateProduct } from "@/lib/catalog-invalidation";
import { redirect } from "next/navigation";
import { z } from "zod";
import { brands, categories, db, orders, pages, productVariants, products, promoCodes, settings, shippingClasses } from "@/db";
import { ensureSchema } from "@/db/ensure";
import { ORDER_STATUSES, slugify } from "@/lib/admin-shared";
import { createSession, destroySession, requireAdmin } from "@/lib/auth";
import { BOG_SETTINGS_KEY, getBogConfig, token as bogToken } from "@/lib/bog";
import { FLITT_SETTINGS_KEY, testFlitt } from "@/lib/flitt";
import { CREDO_SETTINGS_KEY, syncPendingCredoOrders } from "@/lib/credo";
import { enKey, sanitizeSection } from "@/lib/content";
import { contentDefaults, type ContentKey } from "@/lib/content-schema";
import { RESERVED_SLUGS } from "@/lib/site-links";
import { youtubeId } from "@/lib/data";

export type ActionResult = { ok: true; id?: number } | { ok: false; error: string };

const fail = (error: string): ActionResult => ({ ok: false, error });

// ───────── შესვლა ─────────

const digest = (s: string) => createHash("sha256").update(s).digest();

export async function login(_: unknown, form: FormData): Promise<ActionResult> {
  const username = String(form.get("username") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const expectedUser = (process.env.ADMIN_USERNAME ?? "").trim().toLowerCase();
  const expected = process.env.ADMIN_PASSWORD;
  if (!expectedUser || !expected || !process.env.AUTH_SECRET) return fail("ადმინის მონაცემები სერვერზე არ არის დაყენებული");
  // ჰეშების შედარება მუდმივ დროში; ორივე მოწმდება, რომ არ გამოჩნდეს რომელია არასწორი
  const userOk = timingSafeEqual(digest(username), digest(expectedUser));
  const passOk = timingSafeEqual(digest(password), digest(expected));
  if (!userOk || !passOk) return fail("მომხმარებელი ან პაროლი არასწორია");
  await createSession();
  redirect("/admin");
}

export async function logout() {
  await destroySession();
  redirect("/admin/login");
}

// ───────── სურათები ─────────

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/svg+xml"];

export async function uploadImage(form: FormData): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  await requireAdmin();
  const file = form.get("file");
  if (!(file instanceof File)) return { ok: false, error: "ფაილი ვერ მოიძებნა" };
  if (!IMAGE_TYPES.includes(file.type)) return { ok: false, error: "მხოლოდ სურათები (JPG, PNG, WEBP, SVG)" };
  if (file.size > 6 * 1024 * 1024) return { ok: false, error: "სურათი 6MB-ზე მეტია" };
  const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const blob = await put(`uploads/${Date.now()}.${ext}`, file, { access: "public", addRandomSuffix: true });
  return { ok: true, url: blob.url };
}

// ───────── საერთო ─────────

const money = z.coerce.number().min(0).max(10_000_000);
const optMoney = z.union([z.literal(""), z.null(), money]).optional();
const optInt = z.union([z.literal(""), z.null(), z.coerce.number().int().min(0).max(1_000_000)]).optional();
// ატვირთული (https) ან საიტის საკუთარი (/images/...) სურათი
const imageUrl = z.union([z.url({ protocol: /^https$/ }), z.string().regex(/^\/[^/]/)]);
const hex = z.union([z.literal(""), z.null(), z.string().regex(/^#[0-9a-fA-F]{6}$/, "ფერი ფორმატით #RRGGBB")]).optional();
const num = (v: unknown) => (v === "" || v == null ? null : Number(v));

async function uniqueSlug(table: typeof products | typeof categories, base: string, id?: number) {
  const root = base || "item";
  for (let n = 1; ; n++) {
    const slug = n === 1 ? root : `${root}-${n}`;
    const [hit] = await db
      .select({ id: table.id })
      .from(table)
      .where(id ? and(eq(table.slug, slug), ne(table.id, id)) : eq(table.slug, slug));
    if (!hit) return slug;
  }
}

// ───────── პროდუქტები ─────────

const variantSchema = z.object({
  id: z.number().int().nullable(),
  name: z.string().trim().min(1, "მიუთითეთ ვარიაციის სახელი").max(80),
  colorHex: hex,
  sku: z.string().trim().max(60),
  price: optMoney,
  oldPrice: optMoney,
  images: z.array(imageUrl).max(12),
  inStock: z.boolean(),
  stockQty: optInt,
  specs: z.array(z.object({ label: z.string().trim().max(80), value: z.string().trim().max(200) })).max(40).optional(),
  description: z.string().max(20000),
  en: z.object({ name: z.string().trim().max(80), description: z.string().trim().max(20000) }).partial().optional(),
});

// ინგლისური ვერსია (ცარიელი ველი = საიტზე ქართული ჩანს)
const enText = (max: number) => z.string().trim().max(max).optional();
const enSpecs = z.array(z.object({ label: z.string().trim().max(80), value: z.string().trim().max(200) })).max(40).optional();
/** ცარიელ ველებს ვშლით, რომ jsonb სუფთა დარჩეს */
function cleanEn<T extends Record<string, unknown>>(en: T | undefined): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(en ?? {})) {
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
    else if (Array.isArray(v)) {
      const list = v.filter((s: { label?: string; value?: string }) => s?.label && s?.value);
      if (list.length) out[k] = list;
    }
  }
  return out as Partial<T>;
}

const productSchema = z.object({
  en: z
    .object({ name: enText(200), label: enText(120), subtitle: enText(300), description: enText(20000), specs: enSpecs, colorName: enText(80), optionLabel: enText(60) })
    .optional(),
  name: z.string().trim().min(2, "მიუთითეთ დასახელება").max(200),
  slug: z.string().trim().max(100).optional(),
  sku: z.string().trim().max(60),
  label: z.string().trim().max(120),
  brand: z.string().trim().max(80),
  categoryId: z.number().int().nullable(),
  shippingClassId: z.number().int().nullable().optional(),
  price: money,
  oldPrice: optMoney,
  images: z.array(imageUrl).max(12),
  sceneImage: z.union([z.literal(""), z.null(), imageUrl]).optional(),
  videoUrl: z.string().trim().max(300).nullable().optional(),
  subtitle: z.string().max(300),
  description: z.string().max(20000),
  specs: z.array(z.object({ label: z.string().trim().max(80), value: z.string().trim().max(200) })).max(40),
  keywords: z.string().max(1000),
  colorName: z.string().trim().max(80),
  colorHex: hex,
  mainOption: z.boolean(),
  optionLabel: z.string().trim().max(60),
  featured: z.boolean(),
  isNew: z.boolean(),
  published: z.boolean(),
  inStock: z.boolean(),
  stockQty: optInt,
  variants: z.array(variantSchema).max(50),
});
export type ProductInput = z.input<typeof productSchema>;

export async function saveProduct(id: number | null, input: ProductInput): Promise<ActionResult> {
  await requireAdmin();
  await ensureSchema();
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const d = parsed.data;
  const oldPrice = num(d.oldPrice);
  if (oldPrice !== null && oldPrice <= d.price) return fail("ძველი ფასი ახალ ფასზე მეტი უნდა იყოს (ან დატოვეთ ცარიელი)");
  if (d.videoUrl && !youtubeId(d.videoUrl)) return fail("YouTube ბმული ვერ ამოვიცანით. მაგ. https://www.youtube.com/watch?v=...");
  const [previous] = id ? await db.select({ slug: products.slug }).from(products).where(eq(products.id, id)) : [];

  const values = {
    name: d.name,
    slug: await uniqueSlug(products, slugify(d.slug || d.name), id ?? undefined),
    sku: d.sku,
    label: d.label,
    brand: d.brand,
    categoryId: d.categoryId,
    ...(d.shippingClassId !== undefined && { shippingClassId: d.shippingClassId }),
    price: d.price,
    oldPrice,
    images: d.images,
    sceneImage: d.sceneImage || null,
    ...(d.videoUrl !== undefined && { videoUrl: d.videoUrl || null }),
    subtitle: d.subtitle.trim(),
    description: d.description.trim(),
    specs: d.specs.filter((s) => s.label && s.value),
    keywords: d.keywords.trim(),
    colorName: d.colorName,
    colorHex: d.colorHex || null,
    mainOption: d.mainOption,
    optionLabel: d.optionLabel,
    featured: d.featured,
    isNew: d.isNew,
    published: d.published,
    inStock: d.inStock,
    stockQty: num(d.stockQty),
    ...(d.en && { en: cleanEn(d.en) }),
    updatedAt: new Date(),
  };

  let productId = id;
  if (id) await db.update(products).set(values).where(eq(products.id, id));
  else [{ id: productId }] = await db.insert(products).values(values).returning({ id: products.id });

  // ვარიაციები: არსებული განახლდება, ახალი დაემატება, ამოღებული წაიშლება
  const existing = await db.select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.productId, productId!));
  const keep = new Set(d.variants.map((v) => v.id).filter((x): x is number => x !== null));
  for (const v of existing) if (!keep.has(v.id)) await db.delete(productVariants).where(eq(productVariants.id, v.id));
  for (const [i, v] of d.variants.entries()) {
    const row = {
      productId: productId!,
      name: v.name,
      colorHex: v.colorHex || null,
      sku: v.sku,
      price: num(v.price),
      oldPrice: num(v.oldPrice),
      images: v.images,
      image: v.images[0] ?? null,
      inStock: v.inStock,
      stockQty: num(v.stockQty),
      specs: (v.specs ?? []).filter((s) => s.label && s.value),
      description: v.description.trim(),
      ...(v.en && { en: cleanEn(v.en) }),
      sortOrder: i,
    };
    if (v.id && existing.some((e) => e.id === v.id)) await db.update(productVariants).set(row).where(eq(productVariants.id, v.id));
    else await db.insert(productVariants).values(row);
  }

  invalidateProduct(productId!, values.slug, previous?.slug);
  return { ok: true, id: productId! };
}

export async function deleteProduct(id: number): Promise<ActionResult> {
  await requireAdmin();
  const [previous] = await db.select({ slug: products.slug }).from(products).where(eq(products.id, id));
  await db.delete(products).where(eq(products.id, id));
  invalidateProduct(id, previous?.slug);
  return { ok: true };
}

/** ასლი დამალულ (დრაფტ) მდგომარეობაში, ვარიაციებით; აბრუნებს ახალ id-ს. */
export async function duplicateProduct(id: number): Promise<ActionResult> {
  await requireAdmin();
  await ensureSchema();
  const [src] = await db.select().from(products).where(eq(products.id, id));
  if (!src) return fail("პროდუქტი ვერ მოიძებნა");
  const taken = new Set(
    (await db.select({ slug: products.slug }).from(products).where(sql`${products.slug} like ${src.slug + "-copy%"}`)).map((r) => r.slug),
  );
  let slug = `${src.slug}-copy`;
  for (let n = 2; taken.has(slug); n++) slug = `${src.slug}-copy-${n}`;
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = src;
  const [copy] = await db
    .insert(products)
    .values({ ...rest, slug, name: `${src.name} (ასლი)`, published: false, featured: false, seo: {} })
    .returning({ id: products.id });
  const variants = await db.select().from(productVariants).where(eq(productVariants.productId, id));
  if (variants.length) await db.insert(productVariants).values(variants.map(({ id: _v, ...v }) => ({ ...v, productId: copy.id })));
  // A hidden draft has no public catalog entry or cached detail page to invalidate.
  return { ok: true, id: copy.id };
}

export async function setProductFlag(id: number, flag: "published" | "inStock" | "featured", value: boolean): Promise<ActionResult> {
  await requireAdmin();
  const [previous] = await db.select({ slug: products.slug }).from(products).where(eq(products.id, id));
  await db.update(products).set({ [flag]: value, updatedAt: new Date() }).where(eq(products.id, id));
  invalidateProduct(id, previous?.slug);
  return { ok: true };
}

// ───────── კატეგორიები ─────────

const categorySchema = z.object({
  name: z.string().trim().min(2, "მიუთითეთ დასახელება").max(120),
  slug: z.string().trim().max(100).optional(),
  parentId: z.number().int().nullable(),
  image: z.union([z.literal(""), z.null(), imageUrl]),
  showOnHome: z.boolean(),
  showInMenu: z.boolean().optional(),
  shippingClassId: z.number().int().nullable().optional(),
  sortOrder: z.coerce.number().int().min(-1000).max(1000),
  en: z.object({ name: enText(120) }).optional(),
  filters: z.array(z.string().max(120)).max(60).nullable().optional(),
  banner: z
    .object({
      image: z.union([z.literal(""), imageUrl]),
      title: enText(80),
      accent: enText(80),
      text: enText(160),
      en: z.object({ title: enText(80), accent: enText(80), text: enText(160) }),
    })
    .optional(),
});
export type CategoryInput = z.input<typeof categorySchema>;

export async function saveCategory(id: number | null, input: CategoryInput): Promise<ActionResult> {
  await requireAdmin();
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const d = parsed.data;
  await ensureSchema();

  if (id && d.parentId) {
    // კატეგორია საკუთარ თავში ან ქვეკატეგორიაში ვერ გადავა
    const all = await db.select({ id: categories.id, parentId: categories.parentId }).from(categories);
    for (let p: number | null = d.parentId; p; p = all.find((c) => c.id === p)?.parentId ?? null)
      if (p === id) return fail("კატეგორია საკუთარ ქვეკატეგორიაში ვერ გადავა");
  }

  const values = {
    name: d.name,
    slug: await uniqueSlug(categories, slugify(d.slug || d.name), id ?? undefined),
    parentId: d.parentId,
    image: d.image || null,
    showOnHome: d.showOnHome,
    ...(d.showInMenu !== undefined && { showInMenu: d.showInMenu }),
    ...(d.shippingClassId !== undefined && { shippingClassId: d.shippingClassId }),
    sortOrder: d.sortOrder,
    ...(d.en && { en: cleanEn(d.en) }),
    ...(d.filters !== undefined && { filters: d.filters }),
    // სურათის ან რომელიმე ტექსტის გარეშე ბანერი არ ინახება
    ...(d.banner && { banner: d.banner.image || d.banner.title || d.banner.accent || d.banner.text ? d.banner : null }),
  };
  let categoryId = id;
  if (id) await db.update(categories).set(values).where(eq(categories.id, id));
  else [{ id: categoryId }] = await db.insert(categories).values(values).returning({ id: categories.id });
  invalidateCatalogStructure();
  return { ok: true, id: categoryId! };
}

export async function setCategoryFlag(id: number, flag: "showOnHome" | "showInMenu", value: boolean): Promise<ActionResult> {
  await requireAdmin();
  if (flag !== "showOnHome" && flag !== "showInMenu") return fail("უცნობი ველი");
  await db.update(categories).set({ [flag]: value }).where(eq(categories.id, id));
  invalidateCatalogStructure();
  return { ok: true };
}

export async function deleteCategory(id: number): Promise<ActionResult> {
  await requireAdmin();
  const [{ children }] = await db
    .select({ children: sql<number>`count(*)::int` })
    .from(categories)
    .where(eq(categories.parentId, id));
  if (children > 0) return fail("ჯერ წაშალეთ ან გადაიტანეთ ქვეკატეგორიები");
  await db.delete(categories).where(eq(categories.id, id));
  invalidateCatalogStructure();
  return { ok: true };
}

// ───────── ბრენდები ─────────

const brandSchema = z.object({
  name: z.string().trim().min(1, "მიუთითეთ სახელი").max(80),
  logo: z.union([z.literal(""), z.null(), imageUrl]),
  showInStrip: z.boolean(),
  sortOrder: z.coerce.number().int().min(-1000).max(1000),
});
export type BrandInput = z.input<typeof brandSchema>;

export async function saveBrand(id: number | null, input: BrandInput): Promise<ActionResult> {
  await requireAdmin();
  const parsed = brandSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const d = parsed.data;
  const [dup] = await db
    .select({ id: brands.id })
    .from(brands)
    .where(id ? and(eq(brands.name, d.name), ne(brands.id, id)) : eq(brands.name, d.name));
  if (dup) return fail("ასეთი ბრენდი უკვე არსებობს");
  const values = { name: d.name, logo: d.logo || null, showInStrip: d.showInStrip, sortOrder: d.sortOrder };
  let brandId = id;
  if (id) await db.update(brands).set(values).where(eq(brands.id, id));
  else [{ id: brandId }] = await db.insert(brands).values(values).returning({ id: brands.id });
  invalidateCatalogStructure();
  return { ok: true, id: brandId! };
}

// პროდუქტის ფორმიდან ბრენდის ლოგოს დაყენება (ბრენდი იქმნება, თუ არ არსებობს)
export async function setBrandLogo(name: string, logo: string | null): Promise<ActionResult> {
  await requireAdmin();
  const n = name.trim();
  if (!n) return fail("ჯერ ბრენდის სახელი ჩაწერე");
  const [row] = await db.select({ id: brands.id }).from(brands).where(sql`lower(${brands.name}) = lower(${n})`);
  if (row) await db.update(brands).set({ logo: logo || null }).where(eq(brands.id, row.id));
  else await db.insert(brands).values({ name: n, logo: logo || null, showInStrip: false });
  invalidateCatalogStructure();
  return { ok: true };
}

export async function deleteBrand(id: number): Promise<ActionResult> {
  await requireAdmin();
  await db.delete(brands).where(eq(brands.id, id));
  invalidateCatalogStructure();
  return { ok: true };
}

// ───────── ლოჯისტიკური კლასები ─────────

const shippingClassSchema = z.object({
  id: z.number().int().nullable(),
  code: z.string().trim().min(1, "მიუთითეთ კლასის კოდი").max(10),
  name: z.string().trim().max(120),
  tbilisi: money,
  regions: money,
});
export type ShippingClassInput = z.input<typeof shippingClassSchema>;

/** მთელი სია ერთად: არსებული განახლდება, ახალი დაემატება, ამოღებული წაიშლება */
export async function saveShippingClasses(input: ShippingClassInput[]): Promise<ActionResult> {
  await requireAdmin();
  const parsed = z.array(shippingClassSchema).max(30).safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const list = parsed.data.map((c) => ({ ...c, code: c.code.toUpperCase() }));
  if (new Set(list.map((c) => c.code)).size !== list.length) return fail("კლასის კოდები არ უნდა მეორდებოდეს");

  const existing = await db.select({ id: shippingClasses.id }).from(shippingClasses);
  const keep = new Set(list.map((c) => c.id).filter((x): x is number => x !== null));
  for (const c of existing) if (!keep.has(c.id)) await db.delete(shippingClasses).where(eq(shippingClasses.id, c.id));
  // კოდები დროებით იცვლება, რომ გადანაცვლებისას unique არ დაირღვეს
  for (const c of list) if (c.id) await db.update(shippingClasses).set({ code: `~${c.id}` }).where(eq(shippingClasses.id, c.id));
  for (const [i, c] of list.entries()) {
    const row = { code: c.code, name: c.name, tbilisi: c.tbilisi, regions: c.regions, sortOrder: i };
    if (c.id && existing.some((e) => e.id === c.id)) await db.update(shippingClasses).set(row).where(eq(shippingClasses.id, c.id));
    else await db.insert(shippingClasses).values(row);
  }
  invalidateCatalogStructure();
  return { ok: true };
}

// ───────── პრომოკოდები ─────────

const dateOrNull = z.union([z.literal(""), z.null(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional();
const promoSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3, "კოდი მინიმუმ 3 სიმბოლო")
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, "კოდში მხოლოდ ლათინური ასოები, ციფრები, - და _"),
  kind: z.enum(["percent", "fixed"]),
  value: z.coerce.number().positive("მიუთითეთ ფასდაკლება").max(1_000_000),
  minTotal: money,
  maxDiscount: optMoney,
  maxUses: optInt,
  startsAt: dateOrNull,
  endsAt: dateOrNull,
  active: z.boolean(),
});
export type PromoInput = z.input<typeof promoSchema>;

export async function savePromo(id: number | null, input: PromoInput): Promise<ActionResult> {
  await requireAdmin();
  const parsed = promoSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const d = parsed.data;
  if (d.kind === "percent" && d.value > 100) return fail("პროცენტი 100-ზე მეტი ვერ იქნება");
  const code = d.code.toUpperCase();
  const [dup] = await db
    .select({ id: promoCodes.id })
    .from(promoCodes)
    .where(id ? and(eq(promoCodes.code, code), ne(promoCodes.id, id)) : eq(promoCodes.code, code));
  if (dup) return fail("ასეთი კოდი უკვე არსებობს");
  // თარიღები თბილისის დროით: დასაწყისი დღის დასაწყისიდან, დასასრული დღის ბოლომდე
  const values = {
    code,
    kind: d.kind,
    value: d.value,
    minTotal: d.minTotal,
    maxDiscount: d.kind === "percent" ? num(d.maxDiscount) || null : null,
    maxUses: num(d.maxUses),
    startsAt: d.startsAt ? new Date(`${d.startsAt}T00:00:00+04:00`) : null,
    endsAt: d.endsAt ? new Date(`${d.endsAt}T23:59:59+04:00`) : null,
    active: d.active,
  };
  let promoId = id;
  if (id) await db.update(promoCodes).set(values).where(eq(promoCodes.id, id));
  else [{ id: promoId }] = await db.insert(promoCodes).values(values).returning({ id: promoCodes.id });
  return { ok: true, id: promoId! };
}

export async function deletePromo(id: number): Promise<ActionResult> {
  await requireAdmin();
  await db.delete(promoCodes).where(eq(promoCodes.id, id));
  return { ok: true };
}

export async function setPromoActive(id: number, active: boolean): Promise<ActionResult> {
  await requireAdmin();
  await db.update(promoCodes).set({ active }).where(eq(promoCodes.id, id));
  return { ok: true };
}

// ───────── შეკვეთები ─────────

export async function setOrderStatus(id: number, status: string): Promise<ActionResult> {
  await requireAdmin();
  if (!ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) return fail("უცნობი სტატუსი");
  await db.update(orders).set({ status }).where(eq(orders.id, id));
  return { ok: true };
}

export async function deleteOrder(id: number): Promise<ActionResult> {
  await requireAdmin();
  await db.delete(orders).where(eq(orders.id, id));
  return { ok: true };
}

// ───────── საიტის ტექსტები ─────────

/** lang "en" — ინგლისური ვერსია ინახება გასაღებით "en:<key>" */
export async function saveContent(key: string, value: unknown, lang: "ka" | "en" = "ka"): Promise<ActionResult> {
  await requireAdmin();
  if (!(key in contentDefaults)) return fail("უცნობი სექცია");
  const clean = sanitizeSection(key as ContentKey, value);
  const storeKey = lang === "en" ? enKey(key) : key;
  await db
    .insert(settings)
    .values({ key: storeKey, value: clean })
    .onConflictDoUpdate({ target: settings.key, set: { value: clean, updatedAt: new Date() } });
  updateTag("content");
  return { ok: true };
}

export async function resetContent(key: string, lang: "ka" | "en" = "ka"): Promise<ActionResult> {
  await requireAdmin();
  if (!(key in contentDefaults)) return fail("უცნობი სექცია");
  await db.delete(settings).where(eq(settings.key, lang === "en" ? enKey(key) : key));
  updateTag("content");
  return { ok: true };
}

// ───────── გვერდები ─────────

const pageSchema = z.object({
  title: z.string().trim().min(2, "მიუთითეთ სათაური").max(160),
  slug: z.string().trim().max(100).optional(),
  eyebrow: z.string().trim().max(120),
  subtitle: z.string().trim().max(400),
  image: z.union([z.literal(""), z.null(), imageUrl]),
  body: z.string().max(50_000),
  buttonText: z.string().trim().max(80),
  buttonHref: z.union([z.literal(""), z.string().trim().regex(/^(\/(?!\/)|https?:\/\/|tel:|mailto:|#)/i, "ღილაკის ბმული არასწორია")]),
  metaDescription: z.string().trim().max(300),
  published: z.boolean(),
  en: z
    .object({ title: enText(160), eyebrow: enText(120), subtitle: enText(400), body: enText(50_000), buttonText: enText(80), metaDescription: enText(300) })
    .optional(),
});
export type PageInput = z.input<typeof pageSchema>;

export async function savePage(id: number | null, input: PageInput): Promise<ActionResult> {
  await requireAdmin();
  const parsed = pageSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const d = parsed.data;
  let slug = slugify(d.slug || d.title) || "page";
  if (RESERVED_SLUGS.includes(slug)) slug += "-page";
  for (let n = 2; ; n++) {
    const [hit] = await db
      .select({ id: pages.id })
      .from(pages)
      .where(id ? and(eq(pages.slug, slug), ne(pages.id, id)) : eq(pages.slug, slug));
    if (!hit) break;
    slug = `${slug.replace(/-\d+$/, "")}-${n}`;
  }
  const { en, ...rest } = d;
  const values = { ...rest, ...(en && { en: cleanEn(en) }), slug, image: d.image || null, updatedAt: new Date() };
  let pageId = id;
  if (id) await db.update(pages).set(values).where(eq(pages.id, id));
  else [{ id: pageId }] = await db.insert(pages).values(values).returning({ id: pages.id });
  updateTag("pages");
  return { ok: true, id: pageId! };
}

export async function deletePage(id: number): Promise<ActionResult> {
  await requireAdmin();
  await db.delete(pages).where(eq(pages.id, id));
  updateTag("pages");
  return { ok: true };
}

export async function setPagePublished(id: number, published: boolean): Promise<ActionResult> {
  await requireAdmin();
  await db.update(pages).set({ published, updatedAt: new Date() }).where(eq(pages.id, id));
  updateTag("pages");
  return { ok: true };
}

/* ---------- გადახდები: საქართველოს ბანკი (BOG Pay) ---------- */
export async function saveBogSettings(form: FormData) {
  await requireAdmin();
  const current = await getBogConfig();
  const [row] = await db.select().from(settings).where(eq(settings.key, BOG_SETTINGS_KEY));
  const stored = (row?.value ?? {}) as Record<string, unknown>;
  const clientId = String(form.get("clientId") ?? "").trim().slice(0, 200);
  const newSecret = String(form.get("clientSecret") ?? "").trim().slice(0, 500);
  const loanClientId = String(form.get("loanClientId") ?? "").trim().slice(0, 200);
  const newLoanSecret = String(form.get("loanClientSecret") ?? "").trim().slice(0, 500);
  const value = {
    enabled: form.get("enabled") === "on",
    loanEnabled: form.get("loanEnabled") === "on",
    clientId,
    // ცარიელი ველი = ძველი საიდუმლო გასაღები რჩება
    clientSecret: newSecret || (typeof stored.clientSecret === "string" ? stored.clientSecret : ""),
    loanClientId,
    // განვადების Client ID წაშლისას საიდუმლოც იშლება
    loanClientSecret: loanClientId ? newLoanSecret || (typeof stored.loanClientSecret === "string" ? stored.loanClientSecret : "") : "",
  };
  await db
    .insert(settings)
    .values({ key: BOG_SETTINGS_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  updateTag("payments");

  let result = "saved";
  if (value.clientId && (value.clientSecret || current.clientSecret)) {
    try {
      await bogToken({ clientId: value.clientId, clientSecret: value.clientSecret || current.clientSecret });
      result = "connected";
      if (value.loanClientId) {
        try {
          await bogToken({ clientId: value.loanClientId, clientSecret: value.loanClientSecret });
        } catch (e) {
          console.error("[bog] loan test failed", e);
          result = "loan-auth-failed";
        }
      }
    } catch (e) {
      console.error("[bog] test failed", e);
      result = "auth-failed";
    }
  }
  redirect(`/admin/payments?r=${result}`);
}

/* ---------- გადახდები: Flitt (ბარათი, Apple Pay, Google Pay) ---------- */
export async function saveFlittSettings(form: FormData) {
  await requireAdmin();
  const [row] = await db.select().from(settings).where(eq(settings.key, FLITT_SETTINGS_KEY));
  const stored = (row?.value ?? {}) as Record<string, unknown>;
  const newSecret = String(form.get("secretKey") ?? "").trim().slice(0, 500);
  const value = {
    enabled: form.get("enabled") === "on",
    merchantId: String(form.get("merchantId") ?? "").replace(/D/g, "").slice(0, 12),
    // ცარიელი ველი = ძველი საიდუმლო გასაღები რჩება
    secretKey: newSecret || (typeof stored.secretKey === "string" ? stored.secretKey : ""),
  };
  await db
    .insert(settings)
    .values({ key: FLITT_SETTINGS_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  updateTag("payments");

  let r = "flitt-saved";
  let m = "";
  if (value.merchantId && value.secretKey) {
    try {
      const res = await testFlitt(value);
      r = res.ok ? "flitt-connected" : "flitt-failed";
      m = res.ok ? "" : res.msg;
    } catch (e) {
      r = "flitt-failed";
      m = e instanceof Error ? e.message : String(e);
    }
  }
  redirect(`/admin/payments?r=${r}${m ? `&m=${encodeURIComponent(m.slice(0, 300))}` : ""}`);
}

/* ---------- გადახდები: კრედო ბანკის განვადება ---------- */
export async function saveCredoSettings(form: FormData) {
  await requireAdmin();
  const [row] = await db.select().from(settings).where(eq(settings.key, CREDO_SETTINGS_KEY));
  const stored = (row?.value ?? {}) as Record<string, unknown>;
  const password = String(form.get("password") ?? "").trim().slice(0, 500);
  const value = {
    enabled: form.get("enabled") === "on",
    merchantId: String(form.get("merchantId") ?? "").trim().slice(0, 50),
    // ცარიელი ველი = ძველი პაროლი რჩება
    password: password || (typeof stored.password === "string" ? stored.password : ""),
  };
  await db
    .insert(settings)
    .values({ key: CREDO_SETTINGS_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  updateTag("payments");
  redirect("/admin/payments?r=credo-saved");
}

export async function syncCredo() {
  await requireAdmin();
  return syncPendingCredoOrders();
}
