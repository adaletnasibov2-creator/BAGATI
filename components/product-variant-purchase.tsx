"use client";

import { DELIVERY_TEXT } from "@/lib/delivery-text";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { Check, Minus, Plus, ShoppingBag, Truck } from "lucide-react";
import { WhatsAppMark } from "@/components/brand-icons";
import { buttonClass } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import ProductGallery from "@/components/product-gallery";
import { FavoriteToggle } from "@/components/favorite-toggle";
import { ProductShareButton } from "@/components/product-share-button";
import { discountBadgeLabel, getProductDiscount } from "@/lib/product-card-pricing";
import { addRememberedCartItem, browserSessionStorage, rememberPendingCartAdd } from "@/lib/pending-cart-add";
import { notifyCartChanged } from "@/lib/cart-events";
import { PILOT_READY_TEXT } from "@/lib/pilot-ready-text";
import { VARIANTS_FIX_3_TEXT as T3 } from "@/lib/variants-fix-3-text";
import { chipState, chooseOption, colourCards, firstMissingAxis, galleryFor, initialSelection, opensWithMainPhotos, shownValues, variantAxes, variantFromPrice, variantFromPriceText, variantOfSelection } from "@/lib/product-variant-display";

type Variant = { id: string; name: string; options: Record<string, unknown>; isActive: boolean; images: string[]; available: number; basePrice: string; unitPrice: string; campaignName: string | null };
type Axis = { name: string; values: string[] };
/** SIGNUP-EASY-1 R6: after this message the status line also links to the cart ("Səbətə keç", the checkout's wording). */
const ADDED_TO_CART_MESSAGE = "Məhsul səbətə əlavə edildi.";
/** SIGNUP-EASY-2 T3: the item a guest chose before signing in was added after the login (also links to the cart). */
export const PENDING_CART_ADDED_MESSAGE = "Seçdiyiniz məhsul səbətə əlavə edildi.";
/** A buy button that cannot be used is grey and still readable. */
const GREY_WHEN_OFF = "disabled:bg-surface-sunken disabled:text-fg-secondary disabled:!opacity-100 disabled:shadow-none";
// SELLER-VARIANTS-1: option groups (active variants only, colour then size first) and the gallery choice live in
// lib/product-variant-display.ts (pure, tested); the legacy "Seçim" rule is unchanged.

/** DESIGN-POLISH-3: may the buy box stay in view while the photo and the description scroll? Only when all of it fits on the screen
    under the folded header (64 px), with 16 px above and below. app/globals.css places it ([data-buy-box]). */
export const buyBoxFits = (height: number, screen: number) => screen >= height + 64 + 2 * 16;

type ProductVariantPurchaseProps = {
  productId: string;
  name: string;
  productImages: string[];
  variants: Variant[];
  hasVariants: boolean;
  stock: number;
  basePrice: string;
  unitPrice: string;
  campaignName: string | null;
  /** The store's own delivery words, in the delivery box. The store itself stands in the page's block (underBox). */
  store: { deliveryRule: string | null; deliveryNote: string | null };
  category: { name: string; href: string } | null;
  sku: string | null;
  /** SIGNUP-EASY-2: true only for a signed-in CUSTOMER (server-decided); only then is a remembered item added. */
  viewerIsCustomer?: boolean;
  /** PILOT-READY-1: the page's canonical URL for the share button (null without APP_BASE_URL: it uses the address bar). */
  shareUrl?: string | null;
  /** PILOT-READY-1: wa.me link to the store (built on the server from its public mobile number); null hides the button. */
  storeWhatsAppUrl?: string | null;
  /** DESIGN-PRO-1 phase 2: the line under the name (stars), made by the page; nothing without a real one. */
  underName?: ReactNode;
  /** The page's store block: right under the buy box. */
  underBox?: ReactNode;
  /** The page's description block: under the photo on laptops, after the store block on phones. */
  children?: ReactNode;
};

export default function ProductVariantPurchase({ productId, name, productImages, variants, hasVariants, stock, basePrice, unitPrice, campaignName, store, category, sku, viewerIsCustomer = false, shareUrl = null, storeWhatsAppUrl = null, underName = null, underBox = null, children = null }: ProductVariantPurchaseProps) {
  const axes = useMemo<Axis[]>(() => variantAxes(variants), [variants]);
  // VARIANTS-FIX-2: the page opens with the first colour in stock chosen; the size is the buyer's tap (lib rules, tested).
  const [selection, setSelection] = useState<Record<string, string>>(() => initialSelection(axes, variants, productImages[0]));
  const [quantity, setQuantity] = useState(1), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const router = useRouter(), pathname = usePathname();
  const selectedVariant = hasVariants ? variantOfSelection(variants, axes, selection) : null;
  const allSoldOut = hasVariants && !variants.some(variant => variant.isActive && variant.available > 0);
  const selectedStock = hasVariants ? selectedVariant?.available ?? 0 : stock;
  const currentBase = hasVariants ? selectedVariant?.basePrice ?? basePrice : basePrice;
  const currentPrice = hasVariants ? selectedVariant?.unitPrice ?? unitPrice : unitPrice;
  const currentCampaign = hasVariants ? selectedVariant?.campaignName ?? null : campaignName;
  // The main product photos first; the chosen option's photos replace them after the buyer's first pick. VARIANTS-FIX-3: at
  // once when the main photo shows a colour that is sold out, so the photo is always of the chosen colour.
  const [pickedAny, setPickedAny] = useState(() => !opensWithMainPhotos(axes, variants, selection, productImages[0]));
  const gallery = galleryFor({ variants, axes, selection, selectedVariant, productImages, buyerPicked: pickedAny });
  const selectedImages = gallery.images;
  // VARIANT-CHECK-1 F6: before a complete choice, the lowest price with text V2 when the active in-stock variants' prices differ.
  const fromPrice = hasVariants ? variantFromPrice(variants, Boolean(selectedVariant)) : null;
  const { discounted, percentOff } = getProductDiscount(currentPrice, currentBase);
  const priceIsDiscounted = !fromPrice && discounted;
  const maxQuantity = Math.min(selectedStock, 50);

  function choose(axis: string, value: string) {
    setSelection(chooseOption({ variants, axes, selection, axis, value })); setQuantity(1); setMessage("");
    setPickedAny(true);
  }

  // CUSTOMER-GALLERY-1: with a choice still missing, the phone buy bar takes the buyer to that option group (and focuses
  // its first button) instead of being greyed out.
  const groups = useRef<(HTMLFieldSetElement | null)[]>([]);
  const missingAxis = hasVariants ? firstMissingAxis(variants, axes, selection) : null;
  function goToMissingChoice(index: number) {
    const group = groups.current[index];
    if (!group) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    group.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    group.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }

  async function add() {
    if (hasVariants && (!selectedVariant || !selectedVariant.isActive || selectedVariant.available < 1)) { setMessage("Zəhmət olmasa stokda olan variantı seçin."); return; }
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/cart/items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId, ...(selectedVariant ? { variantId: selectedVariant.id } : {}), quantity }) });
      const result = await response.json();
      if (response.status === 401) {
        // SIGNUP-EASY-2: remember the choice in this tab (no URL parameter); added once after the login.
        rememberPendingCartAdd(browserSessionStorage(), { productId, ...(selectedVariant ? { variantId: selectedVariant.id } : {}), quantity });
        router.push(`/login?next=${encodeURIComponent(pathname)}`); return;
      }
      if (!response.ok) { setMessage(result.error || "Məhsulu səbətə əlavə etmək mümkün olmadı."); return; }
      notifyCartChanged(); setMessage(ADDED_TO_CART_MESSAGE); router.refresh();
    } catch { setMessage("Bağlantı xətası. Yenidən cəhd edin."); }
    finally { setBusy(false); }
  }

  // SIGNUP-EASY-2: the remembered item for THIS product, once, only for a signed-in customer. addRememberedCartItem
  // removes it before the request, so a refresh, the back button or a second effect run cannot add it again.
  const pendingHandled = useRef(false);
  useEffect(() => {
    if (!viewerIsCustomer || pendingHandled.current) return;
    pendingHandled.current = true;
    void addRememberedCartItem({
      storage: browserSessionStorage(),
      productId,
      viewerIsCustomer,
      post: async body => {
        const response = await fetch("/api/cart/items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const result = await response.json().catch(() => ({}));
        return { ok: response.ok, status: response.status, error: result.error };
      },
    }).then(outcome => {
      if (!outcome) return;
      if (outcome.kind === "added") { notifyCartChanged(); setMessage(PENDING_CART_ADDED_MESSAGE); router.refresh(); return; }
      setMessage(outcome.kind === "network" ? "Bağlantı xətası. Yenidən cəhd edin." : outcome.serverError || "Məhsulu səbətə əlavə etmək mümkün olmadı.");
    });
  }, [viewerIsCustomer, productId, router]);

  const canAdd = !(busy || (hasVariants && !selectedVariant) || selectedStock < 1);
  const stockText = allSoldOut ? "Tükənib" : hasVariants && missingAxis !== null ? T3.choose(axes[missingAxis].name) : hasVariants && !selectedVariant ? "Bu seçim mövcud deyil." : selectedStock > 0 ? `Stokda ${selectedStock} ədəd` : "Tükənib";
  const setClampedQuantity = (value: number) => setQuantity(Number.isFinite(value) ? Math.max(1, Math.min(maxQuantity || 1, Math.floor(value))) : 1);
  /** The message with the way to the cart after an item was added. */
  const messageLine = <>{message}{(message === ADDED_TO_CART_MESSAGE || message === PENDING_CART_ADDED_MESSAGE) && <> <Link href="/cart" className="underline underline-offset-4">Səbətə keç</Link></>}</>;
  const addLabel = busy ? "Əlavə olunur…" : "Səbətə əlavə et";
  /** SMALL-FIXES-3: the phone bar's button says "Tükənib" when nothing can be bought at all (it is off then, as before). */
  const barLabel = allSoldOut || (!hasVariants && stock < 1) ? "Tükənib" : addLabel;
  /** CUSTOMER-GALLERY-1: one option button; a sold-out value is struck through ("Tükənib" for screen readers only). */
  const optionChip = (axis: string, value: string, state: { selected: boolean; soldOut: boolean; disabled: boolean }) => <button key={value} type="button" disabled={state.disabled} aria-pressed={state.selected} onClick={() => choose(axis, value)} className={cx("min-h-12 min-w-14 rounded-control border px-4 py-2 text-base font-semibold transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:border-dashed disabled:text-fg-muted disabled:opacity-60", focusRing, state.selected ? "border-primary bg-primary text-white" : "border-line-strong bg-white text-fg hover:border-primary hover:text-primary")}><span className={state.soldOut ? "line-through decoration-2" : undefined}>{value}</span>{state.soldOut && <span className="sr-only"> · Tükənib</span>}</button>;
  const price = <>
    <span className={cx("text-[1.75rem] font-bold leading-none tabular-nums tracking-tight sm:text-[2rem]", priceIsDiscounted ? "text-sale" : "text-fg")}>{fromPrice ? variantFromPriceText(fromPrice) : <>{priceIsDiscounted ? currentPrice : currentBase} ₼</>}</span>
    {priceIsDiscounted && <span className="text-sm tabular-nums text-fg-muted line-through sm:text-base">{currentBase} ₼</span>}
  </>;

  // Mobile buy bar: rendered into the sticky slot at the end of the product page (app/(customer)/products/[productId]),
  // which reserves its height, so nothing moves when it appears and it never covers the footer.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.getElementById(PRODUCT_BUY_BAR_SLOT_ID)); }, []);

  // Measured again whenever the box or the window changes its size. Written straight to the element: it is look only.
  const buyBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = buyBox.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const measure = () => { box.dataset.buyBox = buyBoxFits(box.offsetHeight, window.innerHeight) ? "fits" : "tall"; };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  // The room for the thumbnails is the same for every choice of this product, so the photo never moves from colour to colour.
  const thumbnails = productImages.length > 1 || variants.some(variant => variant.images.length > 1);

  // DESIGN-PRO-1 phase 2: from 1024 px the photo and the description (children) share the left column; the buy box and the store
  // block (underBox) share the right one. The second row takes the rest of the height, so no empty area opens under the photo.
  // Phones: photo, buy box, store, description.
  return <div data-product-columns={thumbnails ? "thumbnails" : ""} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-y-5 sm:gap-y-7 lg:grid-cols-[min(53%,var(--gallery-width))_minmax(380px,1fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-10 xl:gap-x-14">
    <div className="relative min-w-0 lg:col-start-1 lg:row-start-1">
      <ProductGallery key={gallery.key} images={selectedImages} name={name}/>
      {productImages.length > 1 && <p className="mt-2 text-xs text-fg-muted">Şəkillərə toxunaraq digər görünüşlərə baxın</p>}
      {/* PILOT-READY-1: the share button beside the heart (same 44 px round button); both stand on the photo. */}
      <div className="absolute right-0 top-3 z-10 flex flex-col gap-2 sm:right-3">
        <FavoriteToggle productId={productId}/>
        <ProductShareButton name={name} url={shareUrl}/>
      </div>
    </div>
    <div ref={buyBox} data-buy-box="" className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
    <section aria-labelledby="product-title">
      {category && <Link href={category.href} className={cx("rounded-sm text-kicker uppercase text-gold-700 hover:text-primary max-sm:hidden", focusRing)}>{category.name}</Link>}
      <h1 id="product-title" className={cx("break-words font-semibold leading-[1.3] tracking-tight text-fg [overflow-wrap:anywhere] sm:mt-1.5", name.length > 60 ? "text-base min-[360px]:text-lg lg:text-xl" : "text-xl min-[360px]:text-[1.5rem] lg:text-[1.75rem]")}>{name}</h1>
      {underName && <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">{underName}</div>}

      <div data-product-price="" className="mt-4">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
          {price}
          {priceIsDiscounted && <span className="rounded-md bg-sale px-2 py-1 text-sm font-bold leading-none text-white">{discountBadgeLabel(percentOff)}</span>}
          {priceIsDiscounted && currentCampaign && <span className="min-w-0 break-words text-sm font-medium text-sale">Kampaniya: {currentCampaign}</span>}
        </div>
      </div>

      {/* CUSTOMER-GALLERY-1: option groups (colours as photo cards, then sizes). DESIGN-PRO-1 phase 2: the price comes first. */}
      {hasVariants && axes.map((axis, axisIndex) => {
        // VARIANTS-FIX-2: only real colours, and only the values that exist with the chosen colour; an empty group is not shown.
        const shown = shownValues({ variants, axes, axisIndex, selection });
        if (!shown.length) return null;
        const cards = axisIndex === 0 ? colourCards({ variants, axes, selection }) : null;
        return <fieldset key={axis.name} ref={node => { groups.current[axisIndex] = node; }} className="mt-6 scroll-mt-24">
          <legend className="text-base text-fg-secondary">{selection[axis.name] ? <>{T3.chosen(axis.name)} <b className="font-semibold text-fg">{selection[axis.name]}</b></> : <b className="font-semibold text-fg">{T3.choose(axis.name)}</b>}</legend>
          <div className={cx("mt-3 flex flex-wrap items-start", cards ? "gap-3" : "gap-2.5")}>{cards ? cards.map(card => card.image
            ? <button key={card.value} type="button" disabled={card.disabled} aria-pressed={card.selected} onClick={() => choose(axis.name, card.value)} className={cx("flex w-[6.25rem] flex-col overflow-hidden rounded-card border-2 bg-white text-sm font-medium transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:border-dashed disabled:text-fg-muted disabled:opacity-60", focusRing, card.selected ? "border-primary text-primary ring-2 ring-brand-100" : "border-line text-fg hover:border-brand-300")}>
                <span className="relative block h-[7.5rem] w-full bg-surface-sunken"><Image src={card.image} alt="" fill sizes="100px" unoptimized={/^https?:\/\//i.test(card.image)} className={cx("object-cover", card.soldOut && "grayscale")}/>{card.selected && <span aria-hidden="true" className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-primary text-white"><Check size={14}/></span>}</span>
                <span className={cx("line-clamp-3 w-full break-words px-1 py-2 text-center leading-5", card.soldOut && "line-through decoration-2")}>{card.value}</span>{card.soldOut && <span className="sr-only"> · Tükənib</span>}
              </button>
            : optionChip(axis.name, card.value, card))
            : shown.map(value => optionChip(axis.name, value, chipState({ variants, axes, axisIndex, value, selection })))}</div>
        </fieldset>;
      })}

      <div className="mt-6 flex items-center gap-4">
        <div className="flex h-12 shrink-0 items-center rounded-full border border-line-strong bg-white">
          <button type="button" aria-label="Miqdarı azalt" disabled={quantity <= 1} onClick={() => setClampedQuantity(quantity - 1)} className={cx("grid h-12 w-11 place-items-center rounded-l-full text-fg transition-colors hover:text-primary disabled:text-fg-muted disabled:opacity-50", focusRing)}><Minus aria-hidden="true" size={16}/></button>
          <label className="sr-only" htmlFor="product-quantity">Miqdar</label>
          <input id="product-quantity" type="number" inputMode="numeric" min={1} max={Math.max(maxQuantity, 1)} step={1} value={quantity} onChange={event => setClampedQuantity(event.currentTarget.valueAsNumber)} className={cx("h-10 w-12 border-0 bg-transparent text-center text-base font-semibold text-fg [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none", focusRing)}/>
          <button type="button" aria-label="Miqdarı artır" disabled={quantity >= Math.max(maxQuantity, 1)} onClick={() => setClampedQuantity(quantity + 1)} className={cx("grid h-12 w-11 place-items-center rounded-r-full text-fg transition-colors hover:text-primary disabled:text-fg-muted disabled:opacity-50", focusRing)}><Plus aria-hidden="true" size={16}/></button>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {(!hasVariants || selectedVariant || allSoldOut) && <span aria-hidden="true" className={cx("h-2.5 w-2.5 shrink-0 rounded-full", selectedStock > 0 ? "bg-primary" : "bg-danger")}/>}
          <p className={cx("min-w-0 text-sm font-medium", selectedStock > 0 ? "text-primary" : "text-fg-secondary")} aria-live="polite">{stockText}</p>
        </div>
      </div>
      {/* VARIANTS-FIX-3: one buy button per screen: this one from 1024 px, the bar at the bottom below that (it also has the message). */}
      <div className="max-lg:hidden">
        <button type="button" onClick={() => void add()} disabled={!canAdd} className={cx(buttonClass({ size: "lg", fullWidth: true }), "mt-4 whitespace-nowrap", GREY_WHEN_OFF)}><ShoppingBag aria-hidden="true" size={18}/>{addLabel}</button>
        {message && <p role="status" className="mt-3 rounded-control bg-primary-subtle px-3 py-2 text-sm font-medium text-primary">{messageLine}</p>}
      </div>

      {/* VARIANTS-FIX-3: everything about delivery in one box. */}
      <div data-delivery-box="" className="mt-6 rounded-card bg-primary-subtle p-4">
        <div className="flex items-start gap-3">
          <Truck aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-primary"/>
          <div className="min-w-0 text-sm leading-6 text-fg-secondary">
            {store.deliveryRule && <p data-delivery-rule="" className="mb-1.5 text-body font-semibold text-fg">{store.deliveryRule}</p>}
            <p data-delivery-notice="">{DELIVERY_TEXT.notice}</p>
            {store.deliveryNote && <p data-delivery-note="" className="mt-1.5 whitespace-pre-line break-words [overflow-wrap:anywhere]">{store.deliveryNote}</p>}
            <Link href="/delivery-returns" className={cx("mt-1 inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover", focusRing)}><span>Çatdırılma şərtləri</span></Link>
          </div>
        </div>
      </div>
    </section>
    {underBox}
    {storeWhatsAppUrl && <a href={storeWhatsAppUrl} target="_blank" rel="noopener noreferrer" data-store-whatsapp="" className={cx(buttonClass({ variant: "secondary", size: "md", fullWidth: true }), "mt-3")}><WhatsAppMark size={20}/>{PILOT_READY_TEXT.contactWhatsApp}</a>}
    {sku && <p className="mt-3 break-words text-xs text-fg-muted">SKU: {sku}</p>}
    </div>
    {children && <div className="min-w-0 lg:col-start-1 lg:row-start-2">{children}</div>}
    {slot && createPortal(<div data-product-buy-bar="" className="flex items-center gap-3">
      <div className="min-w-0 flex-1"><p className="flex flex-wrap items-baseline gap-x-2 leading-tight"><span className={cx("text-lg font-bold tabular-nums", priceIsDiscounted ? "text-sale" : "text-fg")}>{fromPrice ? variantFromPriceText(fromPrice) : <>{priceIsDiscounted ? currentPrice : currentBase} ₼</>}</span>{priceIsDiscounted && <span className="text-xs text-fg-muted line-through">{currentBase} ₼</span>}</p>{message ? <p role="status" className="mt-0.5 text-xs font-medium leading-4 text-primary">{messageLine}</p> : <p className="truncate text-sm text-fg-muted">{stockText}</p>}</div>
      <button type="button" onClick={() => missingAxis === null ? void add() : goToMissingChoice(missingAxis)} disabled={allSoldOut || (missingAxis === null && !canAdd)} className={cx(buttonClass({ size: "md" }), "shrink-0 whitespace-nowrap max-[359px]:px-4 max-[359px]:text-sm", GREY_WHEN_OFF)}><ShoppingBag aria-hidden="true" size={17}/>{barLabel}</button>
    </div>, slot)}
  </div>;
}

/** The page renders an element with this id (sticky, height reserved); the buy bar is portalled into it on mobile. */
export const PRODUCT_BUY_BAR_SLOT_ID = "product-buy-bar-slot";