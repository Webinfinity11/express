import { boolean, index, integer, jsonb, numeric, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export type Spec = { label: string; value: string };

/** ინგლისური თარგმანი (ცარიელი ველი = ქართული ჩანს) */
export type CategoryEn = { name?: string };
export type ProductEn = { name?: string; label?: string; subtitle?: string; description?: string; specs?: Spec[]; colorName?: string; optionLabel?: string };
export type VariantEn = { name?: string; description?: string };
export type PageEn = { title?: string; eyebrow?: string; subtitle?: string; body?: string; buttonText?: string; metaDescription?: string };
/** SEO (Rank Math-ის მსგავსი): ცარიელი ველი = Titles & Meta შაბლონი */
export type EntitySeo = {
  title?: string;
  description?: string;
  focusKeyword?: string;
  ogImage?: string;
  canonical?: string;
  noindex?: boolean;
  en?: { title?: string; description?: string; focusKeyword?: string };
};
/** მაღაზიის ბანერი კატეგორიაზე; ცარიელი = ბანერი არ ჩანს */
export type CategoryBanner = { image?: string; title?: string; accent?: string; text?: string; en?: { title?: string; accent?: string; text?: string } };
const seo = () => jsonb("seo").$type<EntitySeo>().notNull().default({});
const en = <T,>() => jsonb("en").$type<T>().notNull().default({} as T);
export type OrderLine = {
  key: string;
  productId: number;
  variantId: number | null;
  name: string;
  variant: string | null;
  sku: string;
  qty: number;
  unit: number; // თეთრი
  total: number; // თეთრი
};

const money = (name: string) => numeric(name, { precision: 10, scale: 2, mode: "number" });
const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** ლოჯისტიკური კლასი (S, M, L, XL): მიწოდების ფასი ერთეულზე: თბილისი და რეგიონები. */
export const shippingClasses = pgTable("shipping_classes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull().default(""),
  tbilisi: money("tbilisi").notNull().default(0),
  regions: money("regions").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** სექცია → ჯგუფი → ქვეკატეგორია (parentId-ით). showOnHome — მთავარი გვერდის ბადე და მაღაზიის ზოლი. */
export const categories = pgTable(
  "categories",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    parentId: integer("parent_id"),
    image: text("image"),
    showOnHome: boolean("show_on_home").notNull().default(false),
    // ჰედერის „კატეგორიების“ მენიუში ჩანს
    showInMenu: boolean("show_in_menu").notNull().default(true),
    en: en<CategoryEn>(),
    seo: seo(),
    // მაღაზიის ფილტრები ამ კატეგორიაში (ჩართული გასაღებები); null = ავტომატური
    filters: jsonb("filters").$type<string[] | null>(),
    banner: jsonb("banner").$type<CategoryBanner | null>(),
    // null = მშობელი კატეგორიის ლოჯისტიკური კლასი
    shippingClassId: integer("shipping_class_id").references(() => shippingClasses.id, { onDelete: "set null" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("categories_parent_idx").on(t.parentId)],
);

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    sku: text("sku").notNull().default(""),
    name: text("name").notNull(),
    label: text("label").notNull().default(""),
    brand: text("brand").notNull().default(""),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    // null = კატეგორიის ლოჯისტიკური კლასი
    shippingClassId: integer("shipping_class_id").references(() => shippingClasses.id, { onDelete: "set null" }),
    price: money("price").notNull().default(0),
    oldPrice: money("old_price"),
    images: jsonb("images").$type<string[]>().notNull().default([]),
    sceneImage: text("scene_image"),
    // YouTube ბმული (გალერეაში ვიდეოდ)
    videoUrl: text("video_url"),
    subtitle: text("subtitle").notNull().default(""),
    description: text("description").notNull().default(""),
    specs: jsonb("specs").$type<Spec[]>().notNull().default([]),
    keywords: text("keywords").notNull().default(""),
    colorName: text("color_name").notNull().default(""),
    colorHex: text("color_hex"),
    // ვარიაციებთან ერთად მთავარი პროდუქტიც არჩევადია (სახელი/ფერი = colorName/colorHex)
    mainOption: boolean("main_option").notNull().default(false),
    // ვარიაციების ღილაკების წინ წარწერა; ცარიელი = „დასახელება“
    optionLabel: text("option_label").notNull().default(""),
    en: en<ProductEn>(),
    seo: seo(),
    featured: boolean("featured").notNull().default(false),
    isNew: boolean("is_new").notNull().default(false),
    published: boolean("published").notNull().default(true),
    inStock: boolean("in_stock").notNull().default(true),
    // null = მარაგი არ აღირიცხება
    stockQty: integer("stock_qty"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: created(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("products_category_idx").on(t.categoryId)],
);

/** ვარიაცია (მაგ. ფერი): ფასი/სურათი ცარიელი = პროდუქტის ფასი/სურათი. */
export const productVariants = pgTable(
  "product_variants",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    colorHex: text("color_hex"),
    sku: text("sku").notNull().default(""),
    price: money("price"),
    oldPrice: money("old_price"),
    image: text("image"),
    // ვარიაციის გალერეა; პირველი = მთავარი (image-ში იგივე ინახება)
    images: jsonb("images").$type<string[]>().notNull().default([]),
    inStock: boolean("in_stock").notNull().default(true),
    stockQty: integer("stock_qty"),
    // ვარიაციის საკუთარი მახასიათებლები: ემატება/ანაცვლებს პროდუქტის მახასიათებლებს
    specs: jsonb("specs").$type<Spec[]>().notNull().default([]),
    // ცარიელი = პროდუქტის აღწერა
    description: text("description").notNull().default(""),
    en: en<VariantEn>(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("variants_product_idx").on(t.productId)],
);

export const brands = pgTable("brands", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  logo: text("logo"),
  showInStrip: boolean("show_in_strip").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const promoCodes = pgTable("promo_codes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  // percent: value = % (1–100); fixed: value = ₾
  kind: text("kind").notNull().default("percent"),
  value: money("value").notNull(),
  minTotal: money("min_total").notNull().default(0),
  // percent: ფასდაკლების ზედა ზღვარი ₾ (null = ზღვრის გარეშე)
  maxDiscount: money("max_discount"),
  maxUses: integer("max_uses"),
  usedCount: integer("used_count").notNull().default(0),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
});

export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  number: text("number").notNull().unique(),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  email: text("email").notNull().default(""),
  delivery: text("delivery").notNull(),
  city: text("city").notNull(),
  address: text("address").notNull().default(""),
  comment: text("comment").notNull().default(""),
  payment: text("payment").notNull(),
  // ონლაინ გადახდა (საქართველოს ბანკი): null = არ საჭიროებს; pending → paid | failed
  paymentStatus: text("payment_status"),
  bogOrderId: text("bog_order_id"),
  items: jsonb("items").$type<OrderLine[]>().notNull(),
  // თანხები თეთრებში
  subtotal: integer("subtotal").notNull(),
  discount: integer("discount").notNull().default(0),
  promoCode: text("promo_code"),
  shipping: integer("shipping").notNull().default(0),
  total: integer("total").notNull(),
  // new → confirmed → delivered | cancelled
  status: text("status").notNull().default("new"),
  createdAt: created(),
});

/** საიტის ტექსტები (ჰედერი, ფუტერი, გვერდები) — ერთი JSON დოკუმენტი სექციაზე. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ადმინიდან შექმნილი გვერდები: /{slug}. body — აბზაცები ცარიელი ხაზით, „## “ სათაური, „- “ სია. */
export const pages = pgTable("pages", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  eyebrow: text("eyebrow").notNull().default(""),
  subtitle: text("subtitle").notNull().default(""),
  image: text("image"),
  body: text("body").notNull().default(""),
  buttonText: text("button_text").notNull().default(""),
  buttonHref: text("button_href").notNull().default(""),
  metaDescription: text("meta_description").notNull().default(""),
  en: en<PageEn>(),
  seo: seo(),
  published: boolean("published").notNull().default(true),
  createdAt: created(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** გადამისამართებები (Rank Math → Redirections). source — მისამართი დომენის გარეშე. */
export const seoRedirects = pgTable("seo_redirects", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  // exact | starts | regex
  matchType: text("match_type").notNull().default("exact"),
  target: text("target").notNull().default(""),
  // 301 | 302 | 307 | 410 | 451
  code: integer("code").notNull().default(301),
  active: boolean("active").notNull().default(true),
  hits: integer("hits").notNull().default(0),
  lastHit: timestamp("last_hit", { withTimezone: true }),
  createdAt: created(),
});

export type RedirectRow = typeof seoRedirects.$inferSelect;
export type PageRow = typeof pages.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type ProductRow = typeof products.$inferSelect;
export type VariantRow = typeof productVariants.$inferSelect;
export type BrandRow = typeof brands.$inferSelect;
export type ShippingClassRow = typeof shippingClasses.$inferSelect;
export type PromoRow = typeof promoCodes.$inferSelect;
export type OrderRow = typeof orders.$inferSelect;
