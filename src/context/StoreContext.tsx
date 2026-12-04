"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useCatalog } from "@/context/CatalogContext";
import { stripLang } from "@/i18n";
import { useT } from "@/i18n/client";
import { CITIES, indexCatalog, promoDiscount, shippingCost, type CatalogProduct, type City, type Promo } from "@/lib/data";
import { readStoredSelection, resolveStoredSelection, selectionProductIds } from "@/lib/store-selection";

export type InfoKey = "account" | "about" | "delivery" | "warranty" | "payment" | "contact" | "social" | "brands";
export type Modal = null | "cart" | "favorites" | "city" | "clear-cart" | `info:${InfoKey}`;
type Delivery = "courier" | "pickup";
type ToastAction = "cart" | "undo";
type Toast = { text: string; action?: ToastAction; visible: boolean };

export type Totals = {
  list: number; // ძველი ფასებით
  sub: number; // ფასდაკლებით
  sale: number;
  coupon: number;
  after: number;
  shipping: number;
  total: number;
  saved: number;
};

type Store = {
  cart: Record<string, number>;
  favorites: string[];
  city: City;
  delivery: Delivery;
  coupon: string;
  promo: Promo | null;
  cartCount: number;
  totals: Totals;
  ready: boolean;
  restoreError: boolean;
  retryRestore: () => void;
  addToCart: (id: string, qty?: number, notify?: boolean, product?: CatalogProduct) => boolean;
  setQuantity: (id: string, qty: number) => void;
  removeFromCart: (id: string) => void;
  clearCart: () => void;
  isFavorite: (id: string) => boolean;
  toggleFavorite: (id: string, product?: CatalogProduct) => void;
  setCity: (city: City) => void;
  setDelivery: (d: Delivery) => void;
  applyCoupon: (code: string) => Promise<string | null>;
  removeCoupon: () => void;
  modal: Modal;
  openModal: (m: Modal) => void;
  toast: Toast;
  showToast: (text: string, action?: ToastAction) => void;
  hideToast: () => void;
  undoRemove: () => void;
};

const Ctx = createContext<Store | null>(null);
const STORAGE_KEY = "express-mix-store-v2";
export const MAX_QTY = 99;
const clampQty = (n: number) => Math.max(1, Math.min(MAX_QTY, Number.isFinite(n) ? Math.trunc(n) : 1));

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { line, byId, defaultKey, registerProducts, loadProducts } = useCatalog();
  const t = useT();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [favorites, setFavorites] = useState<string[]>([]);
  const [city, setCity] = useState<City>("tbilisi");
  const [delivery, setDelivery] = useState<Delivery>("courier");
  const [promo, setPromo] = useState<Promo | null>(null);
  const coupon = promo?.code ?? "";
  const [loaded, setLoaded] = useState(false);
  const [restoreError, setRestoreError] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [modal, setModal] = useState<Modal>(null);
  const [toast, setToast] = useState<Toast>({ text: "", visible: false });
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastRemoved = useRef<{ id: string; qty: number } | null>(null);

  // localStorage-დან აღდგენა მხოლოდ კლიენტზე, mount-ის შემდეგ (hydration-ის შესაბამისად)
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      let saved;
      try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch { saved = {}; }
      try {
        const selection = readStoredSelection(saved);
        const products = await loadProducts(selectionProductIds(selection));
        if (cancelled) return;
        const clean = resolveStoredSelection(selection, products);
        // Preserve anything added while the saved selection was being fetched.
        setCart((current) => ({ ...clean.cart, ...current }));
        setFavorites((current) => [...new Set([...clean.favorites, ...current])]);
        if (saved?.city in CITIES) setCity(saved.city);
        if (saved?.delivery === "pickup") setDelivery("pickup");
        if (saved?.promo && typeof saved.promo.code === "string") setPromo(saved.promo as Promo);
        setRestoreError(false);
        setLoaded(true);
      } catch {
        if (!cancelled) setRestoreError(true);
      }
    }
    void restore();
    return () => { cancelled = true; };
  }, [loadProducts, restoreAttempt]);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ cart, favorites, city, delivery, promo }));
    } catch {}
  }, [cart, favorites, city, delivery, promo, loaded]);

  const showToast = useCallback((text: string, action?: ToastAction) => {
    clearTimeout(toastTimer.current);
    setToast({ text, action, visible: true });
    toastTimer.current = setTimeout(() => setToast((t) => ({ ...t, visible: false })), 4200);
  }, []);
  const hideToast = useCallback(() => setToast((t) => ({ ...t, visible: false })), []);

  const addToCart = useCallback(
    (key: string, qty = 1, notify = true, product?: CatalogProduct) => {
      const selected = product ? indexCatalog({ products: [product], categories: [], brands: [] }) : null;
      // პროდუქტის id ვარიაციის გარეშე (ბარათიდან) → ნაგულისხმევი ვარიაცია
      const p = selected?.byId.get(key) ?? byId.get(key);
      const resolveLine = selected?.line ?? line;
      const id = !resolveLine(key) && p ? defaultKey(p) : key;
      const l = resolveLine(id);
      if (!l) return false;
      if (!l.inStock) {
        showToast(t("პროდუქტი ამჟამად არ არის მარაგში."));
        return false;
      }
      const before = cart[id] || 0;
      if (before >= MAX_QTY) {
        showToast(t("მაქსიმალური რაოდენობაა 99."));
        return false;
      }
      if (product) registerProducts([product]);
      setCart((c) => ({ ...c, [id]: Math.min(MAX_QTY, (c[id] || 0) + clampQty(qty)) }));
      if (notify) {
        // კალათის გვერდის გარეთ მარჯვნიდან იხსნება გვერდითა კალათა
        if (before + qty > MAX_QTY) showToast(t("რაოდენობა შეიზღუდა 99 ერთეულამდე."));
        else if (stripLang(window.location.pathname) === "/cart") showToast(t("პროდუქტი დაემატა კალათაში"));
        else setModal("cart");
      }
      return true;
    },
    [cart, showToast, line, byId, defaultKey, registerProducts, t],
  );

  const setQuantity = useCallback((id: string, qty: number) => {
    setCart((c) => (c[id] ? { ...c, [id]: clampQty(qty) } : c));
  }, []);

  const removeFromCart = useCallback(
    (id: string) => {
      if (!cart[id]) return;
      lastRemoved.current = { id, qty: cart[id] };
      setCart((c) => {
        const copy = { ...c };
        delete copy[id];
        return copy;
      });
      showToast(t("პროდუქტი ამოღებულია კალათიდან"), "undo");
    },
    [cart, showToast, t],
  );

  const undoRemove = useCallback(() => {
    const item = lastRemoved.current;
    if (!item) return;
    lastRemoved.current = null;
    setCart((c) => ({ ...c, [item.id]: item.qty }));
    hideToast();
  }, [hideToast]);

  const toggleFavorite = useCallback(
    (id: string, product?: CatalogProduct) => {
      if (product) registerProducts([product]);
      const had = favorites.includes(id);
      setFavorites((f) => (had ? f.filter((x) => x !== id) : [...f, id]));
      showToast(had ? t("პროდუქტი ამოღებულია ფავორიტებიდან") : t("პროდუქტი დაემატა ფავორიტებში"));
    },
    [favorites, showToast, registerProducts, t],
  );

  /** აბრუნებს შეცდომის ტექსტს ან null-ს წარმატებისას */
  const applyCoupon = useCallback(
    async (code: string) => {
      const c = code.trim().toUpperCase();
      if (!c) return t("შეიყვანეთ პრომოკოდი.");
      try {
        const res = await fetch("/api/promo?code=" + encodeURIComponent(c));
        const data = await res.json();
        if (!res.ok) return data.error ? t(data.error as string) : t("პრომოკოდი არ მოიძებნა.");
        setPromo(data as Promo);
        showToast(t("პრომოკოდი {code} გამოყენებულია.", { code: c }));
        return null;
      } catch {
        return t("კავშირის შეცდომა. სცადეთ ხელახლა.");
      }
    },
    [showToast, t],
  );

  const cartCount = Object.values(cart).reduce((s, n) => s + n, 0);

  const totals = useMemo<Totals>(() => {
    const lines = Object.entries(cart).flatMap(([id, q]) => {
      const l = line(id);
      return l ? [{ l, q }] : [];
    });
    const list = lines.reduce((n, { l, q }) => n + Math.round(l.oldPrice * 100) * q, 0);
    const sub = lines.reduce((n, { l, q }) => n + Math.round(l.price * 100) * q, 0);
    const couponOff = promoDiscount(promo, sub);
    const after = sub - couponOff;
    const shipItems = lines.map(({ l, q }) => ({ ship: l.product.ship, qty: q }));
    const shipping = shippingCost(city, shipItems, delivery === "courier");
    return { list, sub, sale: list - sub, coupon: couponOff, after, shipping, total: after + shipping, saved: list - sub + couponOff };
  }, [cart, promo, delivery, city, line]);

  return (
    <Ctx.Provider
      value={{
        cart,
        favorites,
        city,
        delivery,
        coupon,
        promo,
        cartCount,
        totals,
        ready: loaded,
        restoreError,
        retryRestore: () => { setRestoreError(false); setRestoreAttempt((n) => n + 1); },
        addToCart,
        setQuantity,
        removeFromCart,
        clearCart: () => {
          setCart({});
          setPromo(null);
        },
        isFavorite: (id) => favorites.includes(id),
        toggleFavorite,
        setCity,
        setDelivery,
        applyCoupon,
        removeCoupon: () => setPromo(null),
        modal,
        openModal: setModal,
        toast,
        showToast,
        hideToast,
        undoRemove,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStore must be used inside StoreProvider");
  return ctx;
}
