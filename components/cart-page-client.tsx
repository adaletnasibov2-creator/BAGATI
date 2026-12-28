"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { ErrorState } from "@/components/state-panel";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ButtonLink, buttonClass } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { CartCheckoutBar } from "@/components/cart-checkout-bar";
import { SummaryColumn } from "@/components/summary-column";
import { lineTotalCents } from "@/lib/delivery-cents";
import { DELIVERY_TEXT } from "@/lib/delivery-text";
import { notifyCartChanged } from "@/lib/cart-events";
import { formatPrice } from "@/lib/price";
import { isOverStoreGoodsLimitCents, storeGoodsLimitMessage } from "@/lib/payments/store-goods-limit";

type CartItem = {
  id: string; productId: string; variantId: string | null; quantity: number;
  variant: { name: string; options?: Record<string, unknown>; images?: string[] } | null;
  available: number; effectivePrice: string; effectiveBasePrice: string; activePromotionName: string | null;
  purchasable: boolean; unavailableReason: string | null;
  product: { name: string; price: string; images: string[]; store: { id: string; name: string; cityId: string; deliveryRule: string | null; deliveryNote: string | null }; inventory: { variantId: string | null; quantity: number; reserved: number }[] };
};
type Cart = { id: string; items: CartItem[] } | null;
/** Loading and loaded cart share this box: the same padding and a minimum height, so the footer does not jump.
    DESIGN-POLISH-4: on laptops it fills the screen under the header, so the footer is never seen before the cart has arrived. */
const CART_PAGE = "container min-h-[80svh] lg:min-h-[calc(100svh-7rem)] pb-10 pt-5 sm:pt-7 md:pb-14";
// PRICE-SYMBOL-1: "42.90 ₼" from lib/price.ts (was Intl "az-AZ" AZN, whose text differs between browsers).
const money = (value: number) => formatPrice(value);

export function CartPageClient() {
  const [cart, setCart] = useState<Cart>(null), [loading, setLoading] = useState(true), [error, setError] = useState(""), [busy, setBusy] = useState<string | null>(null);
  // EPOINT-B3 (E): the per-store goods limit, sent by /api/cart only while Epoint is enabled (otherwise null: no limit, no text).
  const [goodsLimit, setGoodsLimit] = useState<string | null>(null);
  async function load() {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/cart", { cache: "no-store" }), data = await response.json();
      if (response.status === 401) { location.assign(`/login?next=${encodeURIComponent("/cart")}`); return; }
      if (!response.ok) throw new Error(data.error || "Səbət yüklənmədi.");
      setGoodsLimit(typeof data.storeGoodsLimit === "string" ? data.storeGoodsLimit : null);
      setCart(data.cart); notifyCartChanged(Array.isArray(data.cart?.items) ? data.cart.items.length : 0);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Səbət yüklənmədi."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  // DELIVERY-OUT-OF-PAYMENT-1: totals are the goods only; a store's delivery rule is text. Totals cover every item shown,
  // also unavailable ones, exactly like the checkout page; ordering stays blocked until those are removed or fixed.
  const groups = useMemo(() => {
    const map = new Map<string, { store: CartItem["product"]["store"]; items: CartItem[] }>();
    for (const item of cart?.items ?? []) { const group = map.get(item.product.store.id) ?? { store: item.product.store, items: [] }; group.items.push(item); map.set(item.product.store.id, group); }
    return [...map.values()].map((group): { store: CartItem["product"]["store"]; items: CartItem[]; goodsCents: number } => ({ ...group, goodsCents: group.items.reduce((sum, item) => sum + lineTotalCents(item.effectivePrice, item.quantity), 0) }));
  }, [cart]);
  const totalCents = groups.reduce((sum, group) => sum + group.goodsCents, 0);
  const itemsOrderable = (cart?.items ?? []).every(item => item.purchasable && item.available >= item.quantity);
  const overLimit = groups.some(group => isOverStoreGoodsLimitCents(group.goodsCents, goodsLimit));
  const canCheckout = itemsOrderable && !overLimit;

  async function update(item: CartItem, quantity?: number) {
    setBusy(item.id); setError("");
    try {
      const response = await fetch(`/api/cart/items/${item.id}`, quantity === undefined ? { method: "DELETE" } : { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quantity }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Səbət yenilənmədi."); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Səbət yenilənmədi."); }
    finally { setBusy(null); }
  }

  // Loading: the same heading and a skeleton shaped like the cart (rows + summary), in a box as tall as the loaded page,
  // so nothing jumps when the cart arrives (DESIGN-T6: the old small box caused a layout shift of up to 0.18 at 390 px).
  if (loading) return <div className={CART_PAGE}>
    <p className="text-kicker uppercase text-gold-700">Sifarişə hazırlıq</p>
    <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Səbət</h1>
    <SkeletonRegion label="Səbət yüklənir…" className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-10">
      <div className="space-y-4"><Skeleton rounded="card" className="h-72"/><Skeleton rounded="card" className="h-40"/></div>
      <Skeleton rounded="card" className="h-80"/>
    </SkeletonRegion>
  </div>;
  if (error && !cart) return <div className="container py-12"><ErrorState message={error}/><button type="button" onClick={() => void load()} className={`mt-4 ${buttonClass({ variant: "secondary", size: "sm" })}`}>Yenidən cəhd et</button></div>;
  if (!cart?.items.length) return <div className={CART_PAGE}><h1 className="text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Səbət</h1><EmptyState className="mt-5" icon={<ShoppingBag size={24}/>} title="Səbətiniz boşdur" description="Mağazalara baxın və bəyəndiyiniz məhsulları səbətə əlavə edin." action={<ButtonLink href="/products" size="sm"><ShoppingBag aria-hidden="true" size={17}/> Məhsullara bax</ButtonLink>}/></div>;

  return <div className={CART_PAGE}>
    <p className="text-kicker uppercase text-gold-700">Sifarişə hazırlıq</p>
    <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Səbət <span className="text-base font-normal text-fg-muted">({cart.items.length})</span></h1>
    {error && <div className="mt-5"><ErrorState message={error}/></div>}
    <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-10">
      <div className="min-w-0 space-y-4">{groups.map(group => <section key={group.store.id} data-cart-store="" className="overflow-hidden rounded-card border border-line bg-white">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2 sm:px-5">
          <div className="min-w-0"><p className="text-xs text-fg-muted">Mağaza</p><Link href={`/stores/${group.store.id}`} className={cx("break-words rounded-sm font-semibold text-fg hover:text-primary", focusRing)}>{group.store.name}</Link></div>
          <Link href={`/stores/${group.store.id}`} className={cx("inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-sm text-sm font-medium text-primary hover:text-primary-hover", focusRing)}>Mağazaya bax →</Link>
        </div>
        <ul className="divide-y divide-line">{group.items.map(item => {
          const current = Number(item.effectivePrice) || 0, original = Number(item.effectiveBasePrice) || 0;
          const stock = item.product.inventory.find(row => row.variantId === item.variantId), available = stock ? Math.max(0, stock.quantity - stock.reserved) : 0;
          const image = item.variant?.images?.[0] || item.product.images[0];
          const options = Object.entries(item.variant?.options || {}).map(([key, value]) => `${key}: ${String(value)}`).join(" · ");
          const ok = item.purchasable && item.available >= item.quantity;
          return <li key={item.id} data-cart-item="" className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-3 p-4 sm:grid-cols-[96px_minmax(0,1fr)_auto] sm:items-center sm:gap-5 sm:p-5 lg:max-xl:grid-cols-[80px_minmax(0,1fr)_auto] lg:max-xl:gap-3">
            <Link href={`/products/${item.productId}`} className={cx("flex aspect-[4/5] w-[88px] items-center justify-center self-start overflow-hidden rounded-control bg-surface-sunken text-center text-[11px] text-fg-muted sm:w-24 lg:max-xl:w-20", focusRing)}>{image ? <img src={image} alt={item.product.name} className={cx("h-full w-full object-cover", !ok && "opacity-60")}/> : "Şəkil yoxdur"}</Link>
            <div className="min-w-0">
              <Link href={`/products/${item.productId}`} className={cx("line-clamp-2 break-words rounded-sm text-sm font-medium leading-5 text-fg [overflow-wrap:anywhere] hover:text-primary sm:text-base sm:leading-6", focusRing)}>{item.product.name}</Link>
              {item.variant && <p className="mt-1 text-xs text-fg-muted">{item.variant.name}{options ? ` · ${options}` : ""}</p>}
              {/* DESIGN-POLISH-4: each price is one piece and the two prices stay together; a full line moves them down whole, never a ₼ alone. */}
              <p data-cart-unit-price="" className="mt-2 flex flex-wrap items-baseline gap-x-2 text-sm tabular-nums text-fg-secondary"><span className="whitespace-nowrap">Vahid qiymət: </span><span className="flex flex-wrap items-baseline gap-x-2"><b className={cx("whitespace-nowrap font-semibold", current < original ? "text-sale" : "text-fg")}>{money(current)}</b>{current < original && <span className="whitespace-nowrap text-xs text-fg-muted line-through">{money(original)}</span>}</span></p>
              {item.activePromotionName && <p className="mt-1 text-xs font-medium text-gold-700">Kampaniya · {item.activePromotionName}</p>}
              <p className={cx("mt-1 text-xs", ok ? "text-fg-muted" : "font-medium text-danger")}>{item.purchasable ? `Mövcud stok: ${item.available}` : item.unavailableReason || "Seçilən məhsul və ya variant artıq sifariş üçün mövcud deyil."}</p>
            </div>
            <div className="col-span-2 flex flex-wrap items-center gap-x-1 gap-y-1 sm:hidden"><QuantityControl item={item} available={available} busy={busy === item.id} onUpdate={update}/><RemoveButton item={item} busy={busy === item.id} onUpdate={update}/><p className="ml-auto whitespace-nowrap text-sm font-semibold tabular-nums text-fg">Cəmi: {money(current * item.quantity)}</p></div>
            <div className="hidden items-center gap-2 sm:flex xl:gap-4"><QuantityControl item={item} available={available} busy={busy === item.id} onUpdate={update}/><span className="w-28 whitespace-nowrap lg:max-xl:w-24 text-right font-semibold tabular-nums text-fg">{money(current * item.quantity)}</span><RemoveButton item={item} busy={busy === item.id} onUpdate={update}/></div>
          </li>;
        })}</ul>
        {goodsLimit && isOverStoreGoodsLimitCents(group.goodsCents, goodsLimit) && <p data-cart-store-over-limit="" role="alert" className="border-t border-line bg-danger-subtle px-4 py-3 text-sm font-medium text-danger">{storeGoodsLimitMessage(goodsLimit)}</p>}
        {/* DELIVERY-OUT-OF-PAYMENT-1: the store's own delivery rule and note as information, and its goods total. */}
        <div data-cart-store-delivery="" className="border-t border-line px-4 py-3 text-sm sm:px-5">
          {group.store.deliveryRule && <p data-delivery-rule="" className="text-fg-secondary">{group.store.deliveryRule}</p>}
          {group.store.deliveryNote && <p data-delivery-note="" className="mt-1 whitespace-pre-line break-words text-xs text-fg-muted [overflow-wrap:anywhere]">{group.store.deliveryNote}</p>}
          <p className={cx("flex justify-between gap-3 whitespace-nowrap font-semibold tabular-nums text-fg", (group.store.deliveryRule || group.store.deliveryNote) && "mt-2")}><span>Mağaza cəmi:</span><span>{money(group.goodsCents / 100)}</span></p>
        </div></section>)}</div>
      <SummaryColumn className="h-fit min-w-0 space-y-4">
        <section data-cart-summary="" className="rounded-card border border-line bg-white p-4 sm:p-6">
          <h2 className="text-h3 text-fg">Sifariş xülasəsi</h2>
          <p className="mt-1 text-sm text-fg-muted">{groups.length} mağazadan məhsullar</p>
          <dl className="mt-5 space-y-3 text-sm tabular-nums text-fg-secondary [&_dd]:whitespace-nowrap">
            <div className="flex justify-between gap-3"><dt>Ara cəm</dt><dd className="font-medium text-fg">{money(totalCents / 100)}</dd></div>
            <div className="flex justify-between gap-3"><dt>{DELIVERY_TEXT.summaryLabel}</dt><dd className="font-medium text-fg">{DELIVERY_TEXT.summaryValue}</dd></div>
            <div className="flex justify-between gap-3 border-t border-line pt-4 text-xl font-bold text-fg"><dt>Cəmi</dt><dd>{money(totalCents / 100)}</dd></div>
          </dl>
          <p data-delivery-notice="" className="mt-3 text-xs leading-5 text-fg-muted">{DELIVERY_TEXT.notice}</p>
          <Link data-cart-checkout="" aria-disabled={!canCheckout} href={canCheckout ? "/checkout" : "/cart"} className={`mt-4 whitespace-nowrap aria-disabled:bg-surface-sunken aria-disabled:text-fg-secondary aria-disabled:!opacity-100 aria-disabled:shadow-none ${buttonClass({ size: "lg", fullWidth: true })}`} onClick={event => { if (!canCheckout) event.preventDefault(); }}>Sifarişi rəsmiləşdir</Link>
          {!itemsOrderable && <p role="alert" className="mt-2 text-xs font-medium text-danger">Mövcud olmayan və ya stoku dəyişmiş məhsulları silin və ya miqdarını yeniləyin.</p>}
          <Link href="/products" className={cx("mt-1 flex min-h-11 items-center justify-center rounded-full text-sm font-medium text-fg-secondary hover:text-primary", focusRing)}>Alış-verişə davam et</Link>
        </section>
        <div className="px-1 text-xs leading-5 text-fg-muted">Səbətdəki məhsullar fərqli mağazalara aid ola bilər. Hər mağaza öz məhsullarını ayrıca hazırlayır.</div>
      </SummaryColumn>
    </div>
    {canCheckout && <CartCheckoutBar total={money(totalCents / 100)}/>}
  </div>;
}

/** 44 px stepper: the same PATCH as before; − is disabled at 1, + at the available stock. */
function QuantityControl({ item, available, busy, onUpdate }: { item: CartItem; available: number; busy: boolean; onUpdate: (item: CartItem, quantity?: number) => void }) {
  const step = cx("grid h-11 w-11 place-items-center text-fg transition-colors hover:text-primary disabled:text-fg-muted disabled:opacity-50", focusRing);
  return <div className="flex h-11 items-center rounded-full border border-line-strong bg-white"><button type="button" aria-label="Miqdarı azalt" disabled={busy || item.quantity <= 1} onClick={() => onUpdate(item, item.quantity - 1)} className={cx(step, "rounded-l-full")}><Minus aria-hidden="true" size={15}/></button><span aria-live="polite" className="min-w-8 text-center text-sm font-semibold text-fg">{item.quantity}</span><button type="button" aria-label="Miqdarı artır" disabled={busy || item.quantity >= available} onClick={() => onUpdate(item, item.quantity + 1)} className={cx(step, "rounded-r-full")}><Plus aria-hidden="true" size={15}/></button></div>;
}

function RemoveButton({ item, busy, onUpdate }: { item: CartItem; busy: boolean; onUpdate: (item: CartItem, quantity?: number) => void }) {
  return <button type="button" aria-label="Məhsulu səbətdən sil" onClick={() => void onUpdate(item)} disabled={busy} className={cx("grid h-11 w-11 place-items-center rounded-full text-fg-muted transition-colors hover:bg-danger-subtle hover:text-danger disabled:opacity-50", focusRing)}><Trash2 aria-hidden="true" size={17}/></button>;
}
