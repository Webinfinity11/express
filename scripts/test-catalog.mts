import { packCards, readCards } from "../src/lib/catalog-pack";
import { unpackCards } from "../src/lib/catalog-unpack";
import assert from "node:assert/strict";
import test from "node:test";
import { indexCatalog, shippingCost, toCatalogProduct, type Catalog, type Product } from "../src/lib/data";
import { isCartKey, MAX_SELECTION, selectCatalogProducts } from "../src/lib/catalog-selection";
import { ALL_PRODUCTS_TAG, CATALOG_STRUCTURE_TAG, CATALOG_TAG, changedProductTags, productSlugTag, productTag } from "../src/lib/catalog-tags";
import { readStoredSelection, resolveStoredSelection, selectionProductIds } from "../src/lib/store-selection";

function product(id = 1, overrides: Partial<Product> = {}): Product {
  return {
    id: String(id), slug: `product-${id}`, sku: `SKU-${id}`, name: `Franko ${id}`, label: "", category: "kitchen", brand: "Franko", brandLogo: null,
    price: 120, oldPrice: 150, image: "/image.webp", gallery: ["/image.webp", "/other.webp"], video: null, scene: "/scene.webp", color: "White", tone: "#fff", hasTone: true,
    subtitle: "Detail subtitle", desc: "Long product detail. ".repeat(200), specs: [["Power", "1000 W"]], featured: true, isNew: false, inStock: true, keywords: "kitchen",
    mainOption: false, optionLabel: "Color", ownInStock: true, ship: { code: "M", tbilisi: 10, regions: 20 },
    variants: [{ id: "11", name: "Black", colorHex: "#000", sku: "VARIANT-11", price: 135, oldPrice: 160, image: "/black.webp", images: ["/black.webp"], inStock: true, specs: [["Color", "Black"]], desc: "Variant description" }],
    ...overrides,
  };
}

const catalog = (products: Product[]): Catalog => ({ products, categories: [], brands: [] });

test("card payload omits detail text and galleries while preserving variant prices, filters and delivery", () => {
  const p = product();
  const compact = toCatalogProduct(p);
  assert.ok(!("desc" in compact) && !("gallery" in compact) && !("scene" in compact));
  assert.ok(!("desc" in compact.variants[0]) && !("images" in compact.variants[0]));
  const full = indexCatalog(catalog([p]));
  const small = indexCatalog({ products: [compact], categories: [], brands: [] });
  assert.equal(full.defaultKey(p), small.defaultKey(compact));
  for (const key of ["1", "1:11", "1:999"]) {
    const a = full.line(key);
    const b = small.line(key);
    assert.equal(a?.price, b?.price);
    assert.equal(a?.oldPrice, b?.oldPrice);
    assert.equal(a?.sku, b?.sku);
    assert.equal(a?.inStock, b?.inStock);
  }
  assert.deepEqual(compact.specs, p.specs);
  assert.equal(shippingCost("regions", [{ ship: compact.ship, qty: 2 }], true), 2000);
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < Buffer.byteLength(JSON.stringify(p)) / 3);
});

test("search retains Georgian transliteration and returns at most six matching cards", () => {
  const result = selectCatalogProducts(catalog(Array.from({ length: 20 }, (_, i) => product(i + 1))), { query: "ფრანკო" });
  assert.equal(result.length, 6);
  assert.ok(result.every((p) => p.brand === "Franko" && !("desc" in p)));
  assert.equal(selectCatalogProducts(catalog([product()]), { query: " " }).length, 0);
});

test("a restored selection fetches only its requested IDs and caps one response", () => {
  const products = Array.from({ length: 150 }, (_, i) => product(i + 1));
  assert.deepEqual(selectCatalogProducts(catalog(products), { ids: ["2", "9", "500"] }).map((p) => p.id), ["2", "9"]);
  assert.equal(selectCatalogProducts(catalog(products), { ids: products.map((p) => p.id) }).length, MAX_SELECTION);
});

test("recommendations exclude cart items, prefer the current category and remain bounded", () => {
  const products = [product(1), product(2, { category: "other" }), product(3), product(4), product(5), product(6)];
  const found = selectCatalogProducts(catalog(products), { category: "kitchen", exclude: ["1", "3"] });
  assert.deepEqual(found.map((p) => p.id), ["4", "5", "6", "2"]);
});

test("saved carts and favorites survive catalog-free startup and resolve after the successful fetch", () => {
  const saved = readStoredSelection({ cart: { "1:11": 2, "2": 500, "9": 1, "bad": 4, "1:11:12": 1, "3": -1 }, favorites: ["1", "2", "9", "1", null] });
  assert.deepEqual(saved.cart, { "1:11": 2, "2": 99, "9": 1 });
  assert.deepEqual(selectionProductIds(saved).sort(), ["1", "2", "9"]);
  assert.ok(isCartKey("1:11") && !isCartKey("1::11"));
  const resolved = resolveStoredSelection(saved, [toCatalogProduct(product()), toCatalogProduct(product(2, { variants: [] }))]);
  assert.deepEqual(resolved, { cart: { "1:11": 2, "2": 99 }, favorites: ["1", "2"] });
  // Resolution does not mutate storage: callers can safely retry after a failed request.
  assert.equal(saved.cart["9"], 1);
});

test("an individual edit expires its ID, old/new slug and lists without expiring other detail pages", () => {
  const tags = changedProductTags(7, "old-slug", "new-slug", "new-slug");
  assert.deepEqual(tags, [CATALOG_TAG, productTag(7), productSlugTag("old-slug"), productSlugTag("new-slug")]);
  assert.ok(!tags.includes(ALL_PRODUCTS_TAG) && !tags.includes(CATALOG_STRUCTURE_TAG) && !tags.includes(productTag(8)));
  assert.ok(productSlugTag("ქართული-დასახელება".repeat(30)).length <= 256);
  assert.notEqual(productSlugTag("a"), productSlugTag("b"));
});

test("compressed cards round-trip across server and browser without exposing detail fields", () => {
  const rows = [product(1, { name: "მაცივარი ❄️", price: 0, oldPrice: 349.99 }), product(2)];
  const cards = packCards(rows);
  const expected = rows.map(toCatalogProduct);
  assert.deepEqual(readCards("ka", cards), expected);
  assert.deepEqual(unpackCards(cards), expected);
  assert.deepEqual(unpackCards(packCards([])), []);
  const changed = packCards([product(1, { price: 49.99, inStock: false, ownInStock: false })]);
  assert.equal(readCards("ka", changed)[0].price, 49.99);
  assert.equal(readCards("ka", changed)[0].inStock, false);
  assert.deepEqual(readCards("en", cards), expected);
  assert.deepEqual(readCards("ka", cards), expected);
});

import { isCatalogPath } from "../src/i18n/index";
test("catalog prefetch guard handles both localized and plain links", () => {
  for (const path of ["/products", "/en/products?category=kitchen", "/en/product/42", "/product/42", "/products#grid"]) {
    assert.equal(isCatalogPath(path), true, path);
  }
  for (const path of ["/en", "/cart", "/products-news", "/en/contact", "/api/products"]) {
    assert.equal(isCatalogPath(path), false, path);
  }
});
