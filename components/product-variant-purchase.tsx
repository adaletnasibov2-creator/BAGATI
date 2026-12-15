"use client";

import { DELIVERY_TEXT } from "@/lib/delivery-text";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { ChevronRight, MapPin, Minus, PackageCheck, Plus, ShoppingBag, Store, Truck } from "lucide-react";
import { WhatsAppMark } from "@/components/brand-icons";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import ProductGallery from "@/components/product-gallery";
import { FavoriteToggle } from "@/components/favorite-toggle";
import { ProductShareButton } from "@/components/product-share-button";
import { getProductDiscount } from "@/lib/product-card-pricing";
import { addRememberedCartItem, browserSessionStorage, rememberPendingCartAdd } from "@/lib/pending-cart-add";
import { notifyCartChanged } from "@/lib/cart-events";
import { PILOT_READY_TEXT } from "@/lib/pilot-ready-text";
import { chipState, chooseOption, colourRow, firstMissingAxis, galleryFor, initialSelection, showsVariantPhotos, variantAxes, variantFromPrice, variantFromPriceText, variantValueOf } from "@/lib/product-variant-display";

type Variant = { id: string; name: string; options: Record<string, unknown>; isActive: boolean; images: string[]; available: number; basePrice: string; unitPrice: string; campaignName: string | null };
type Axis = { name: string; values: string[] };
/** SIGNUP-EASY-1 R6: after this message the status line also links to the cart ("Səbətə keç", the checkout's wording). */
const ADDED_TO_CART_MESSAGE = "Məhsul səbətə əlavə edildi.";
/** SIGNUP-EASY-2 T3: the item a guest chose before signing in was added after the login (also links to the cart). */
export const PENDING_CART_ADDED_MESSAGE = "Seçdiyiniz məhsul səbətə əlavə edildi.";
// SELLER-VARIANTS-1: option groups (active variants only, colour then size first) and the gallery choice live in
// lib/product-variant-display.ts (pure, tested); the legacy "Seçim" rule is unchanged.
const valueOf = (variant: Variant, axis: string) => variantValueOf(variant, axis);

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
  store: { id: string; name: string; city: string; deliveryRule: string | null; deliveryNote: string | null };
  category: { name: string; href: string } | null;
  sku: string | null;
  /** SIGNUP-EASY-2: true only for a signed-in CUSTOMER (server-decided); only then is a remembered item added. */
  viewerIsCustomer?: boolean;
  /** PILOT-READY-1: the page's canonical URL for the share button (null without APP_BASE_URL: it uses the address bar). */
  shareUrl?: string | null;
  /** PILOT-READY-1: wa.me link to the store (built on the server from its public mobile number); null hides the button. */
  storeWhatsAppUrl?: string | null;
};

export default function ProductVariantPurchase({ productId, name, productImages, variants, hasVariants, stock, basePrice, unitPrice, campaignName, store, category, sku, viewerIsCustomer = false, shareUrl = null, storeWhatsAppUrl = null }: ProductVariantPurchaseProps) {
  const axes = useMemo<Axis[]>(() => variantAxes(variants), [variants]);
  const initialVariant = variants.find(variant => variant.isActive && variant.available > 0) || variants.find(variant => variant.isActive) || variants[0];
  // CUSTOMER-GALLERY-2: the page opens on the main-product card (no colour chosen); other groups start as before.
  const [selection, setSelection] = useState<Record<string, string>>(() => initialSelection(axes, initialVariant));
  const [quantity, setQuantity] = useState(1), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const router = useRouter(), pathname = usePathname();
  const matching = (variant: Variant, selected: Record<string, string>) => axes.every(axis => !selected[axis.name] || valueOf(variant, axis.name) === selected[axis.name]);
  const complete = !hasVariants || axes.every(axis => Boolean(selection[axis.name]));
  const selectedVariant = hasVariants && complete ? variants.find(variant => matching(variant, selection)) || null : null;
  const selectedStock = hasVariants ? selectedVariant?.available ?? 0 : stock;
  const currentBase = hasVariants ? selectedVariant?.basePrice ?? basePrice : basePrice;
  const currentPrice = hasVariants ? selectedVariant?.unitPrice ?? unitPrice : unitPrice;
  const currentCampaign = hasVariants ? selectedVariant?.campaignName ?? null : campaignName;
  // CUSTOMER-GALLERY-1/2: the main product photos first; a chosen colour shows its photos, the main card brings the main
  // photos back. Without a colour group, variant photos replace the main ones after the buyer's first pick.
  const [pickedAny, setPickedAny] = useState(false);
  const gallery = galleryFor({ variants, axes, selection, selectedVariant, productImages, buyerPicked: showsVariantPhotos(axes, selection, pickedAny) });
  const selectedImages = gallery.images;
  // VARIANT-CHECK-1 F6: before a complete choice, the lowest price with text V2 when the active in-stock variants' prices differ.
  const fromPrice = hasVariants ? variantFromPrice(variants, complete) : null;
  const { discounted } = getProductDiscount(currentPrice, currentBase);
  const priceIsDiscounted = !fromPrice && discounted;
  const maxQuantity = Math.min(selectedStock, 50);

  function choose(axis: string, value: string) {
    // CUSTOMER-GALLERY-2: lib rule (tested): the main card or the chosen colour again clears the colour; otherwise as before.
    setSelection(chooseOption({ variants, axes, selection, axis, value })); setQuantity(1); setMessage("");
    setPickedAny(true);
  }

  // CUSTOMER-GALLERY-1: with a choice still missing, the phone buy bar takes the buyer to that option group (and focuses
  // its first button) instead of being greyed out.
  const groups = useRef<(HTMLFieldSetElement | null)[]>([]);
  const missingAxis = hasVariants ? firstMissingAxis(axes, selection) : null;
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

  const canAdd = !(busy || (hasVariants && (!complete || !selectedVariant || !selectedVariant.isActive || selectedStock < 1)) || selectedStock < 1);
  const stockText = hasVariants && !complete ? "Əvvəlcə variant seçimlərini tamamlayın." : hasVariants && !selectedVariant ? "Bu seçim mövcud deyil." : selectedStock > 0 ? `Stokda ${selectedStock} ədəd` : "Tükənib";
  const setClampedQuantity = (value: number) => setQuantity(Number.isFinite(value) ? Math.max(1, Math.min(maxQuantity || 1, Math.floor(value))) : 1);
  const addLabel = busy ? "Əlavə olunur…" : "Səbətə əlavə et";
  /** CUSTOMER-GALLERY-1: one option button; a sold-out value is struck through ("Tükənib" for screen readers only). */
  const optionChip = (axis: string, value: string, state: { selected: boolean; soldOut: boolean; disabled: boolean }, label = value) => <button key={value || "main"} type="button" disabled={state.disabled} aria-pressed={state.selected} onClick={() => choose(axis, value)} className={cx("min-h-11 rounded-full border px-4 py-2 text-sm font-medium transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:border-dashed disabled:text-fg-muted disabled:opacity-60", focusRing, state.selected ? "border-primary bg-primary text-white" : "border-line-strong bg-white text-fg hover:border-primary hover:text-primary")}><span className={state.soldOut ? "line-through decoration-2" : undefined}>{label}</span>{state.soldOut && <span className="sr-only"> · Tükənib</span>}</button>;
  const price = <>
    <span className="text-[1.75rem] font-semibold leading-none tracking-tight text-fg sm:text-[2rem]">{fromPrice ? variantFromPriceText(fromPrice) : <>{priceIsDiscounted ? currentPrice : currentBase} ₼</>}</span>
    {priceIsDiscounted && <span className="text-base text-fg-muted line-through">{currentBase} ₼</span>}
  </>;

  // Mobile buy bar: rendered into the sticky slot at the end of the product page (app/(customer)/products/[productId]),
  // which reserves its height, so nothing moves when it appears and it never covers the footer.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.getElementById(PRODUCT_BUY_BAR_SLOT_ID)); }, []);

  return <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(360px,.9fr)] lg:items-start lg:gap-10">
    <div className="min-w-0 lg:sticky lg:top-6">
      <ProductGallery key={gallery.key} images={selectedImages} name={name}/>
      {productImages.length > 1 && <p className="mt-2 text-center text-xs text-fg-muted">Şəkillərə toxunaraq digər görünüşlərə baxın</p>}
    </div>
    <section className="min-w-0 rounded-feature border border-line bg-white p-5 shadow-card sm:p-7" aria-labelledby="product-title">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {category && <Link href={category.href} className={cx("rounded-sm text-kicker uppercase text-gold-700 hover:text-primary", focusRing)}>{category.name}</Link>}
          <h1 id="product-title" className="mt-2 break-words font-display text-h1 text-fg">{name}</h1>
        </div>
        {/* PILOT-READY-1: the share button beside the heart (same 44 px round button). */}
        <div className="flex shrink-0 items-center gap-2">
          <ProductShareButton name={name} url={shareUrl}/>
          <FavoriteToggle productId={productId}/>
        </div>
      </div>
      {sku && <p className="mt-2 text-xs text-fg-muted">SKU: {sku}</p>}

      {/* CUSTOMER-GALLERY-1: option groups right under the name (colours as photo cards, then sizes), above the price. */}
      {hasVariants && axes.map((axis, axisIndex) => {
        // CUSTOMER-GALLERY-2: the colour row starts with the main-product card (main photo, product name), then the colours.
        const cards = axisIndex === 0 ? colourRow({ variants, axes, selection, productImages }) : null;
        return <fieldset key={axis.name} ref={node => { groups.current[axisIndex] = node; }} className="mt-5 scroll-mt-24">
          <legend className="text-sm font-semibold text-fg">{axis.name} seçin{selection[axis.name] ? <span className="font-normal text-fg-muted"> · {selection[axis.name]}</span> : ""}</legend>
          <div className="mt-2.5 flex flex-wrap items-start gap-2">{cards ? cards.map(card => card.image
            ? <button key={card.value || "main"} type="button" disabled={card.disabled} aria-pressed={card.selected} onClick={() => choose(axis.name, card.value)} className={cx("flex w-[5.25rem] flex-col items-center gap-1.5 rounded-card border-2 bg-white p-1.5 text-xs font-medium text-fg transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:border-dashed disabled:text-fg-muted disabled:opacity-60", focusRing, card.selected ? "border-primary" : "border-line hover:border-brand-300")}>
                <span className="relative block aspect-square w-full overflow-hidden rounded-control bg-surface-sunken"><Image src={card.image} alt="" fill sizes="80px" unoptimized={/^https?:\/\//i.test(card.image)} className={cx("object-contain p-0.5", card.soldOut && "grayscale")}/></span>
                <span className={cx("w-full truncate text-center", card.soldOut && "line-through decoration-2")}>{card.kind === "main" ? name : card.value}</span>{card.soldOut && <span className="sr-only"> · Tükənib</span>}
              </button>
            : optionChip(axis.name, card.value, card, card.kind === "main" ? name : card.value))
            : axis.values.map(value => optionChip(axis.name, value, chipState({ variants, axes, axisIndex, value, selection })))}</div>
        </fieldset>;
      })}
      {hasVariants && selectedVariant && <p className="mt-2 text-xs text-fg-muted">{selectedVariant.name}</p>}

      <div className="mt-5 border-y border-line py-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
          {price}
          {priceIsDiscounted && <Badge tone="gold" size="md">{currentCampaign ? `Kampaniya: ${currentCampaign}` : "Endirim"}</Badge>}
        </div>
        <p data-delivery-notice="" className="mt-2 text-xs leading-5 text-fg-muted">{DELIVERY_TEXT.notice}</p>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="flex h-12 shrink-0 items-center rounded-full border border-line-strong bg-white">
          <button type="button" aria-label="Miqdarı azalt" disabled={quantity <= 1} onClick={() => setClampedQuantity(quantity - 1)} className={cx("grid h-12 w-11 place-items-center rounded-l-full text-fg transition-colors hover:text-primary disabled:text-fg-muted disabled:opacity-50", focusRing)}><Minus aria-hidden="true" size={16}/></button>
          <label className="sr-only" htmlFor="product-quantity">Miqdar</label>
          <input id="product-quantity" type="number" inputMode="numeric" min={1} max={Math.max(maxQuantity, 1)} step={1} value={quantity} onChange={event => setClampedQuantity(event.currentTarget.valueAsNumber)} className={cx("h-10 w-12 border-0 bg-transparent text-center text-base font-semibold text-fg [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none", focusRing)}/>
          <button type="button" aria-label="Miqdarı artır" disabled={quantity >= Math.max(maxQuantity, 1)} onClick={() => setClampedQuantity(quantity + 1)} className={cx("grid h-12 w-11 place-items-center rounded-r-full text-fg transition-colors hover:text-primary disabled:text-fg-muted disabled:opacity-50", focusRing)}><Plus aria-hidden="true" size={16}/></button>
        </div>
        <button type="button" onClick={() => void add()} disabled={!canAdd} className={cx(buttonClass({ size: "lg" }), "min-w-0 flex-1")}><ShoppingBag aria-hidden="true" size={18}/>{addLabel}</button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(!hasVariants || selectedVariant) && <span aria-hidden="true" className={cx("h-2.5 w-2.5 shrink-0 rounded-full", selectedStock > 0 ? "bg-primary" : "bg-danger")}/>}
        <p className={cx("text-sm font-medium", selectedStock > 0 ? "text-primary" : "text-fg-secondary")} aria-live="polite">{stockText}</p>
      </div>
      {message && <p role="status" className="mt-3 rounded-control bg-primary-subtle px-3 py-2 text-sm font-medium text-primary">{message}{(message === ADDED_TO_CART_MESSAGE || message === PENDING_CART_ADDED_MESSAGE) && <> <Link href="/cart" className="underline underline-offset-4">Səbətə keç</Link></>}</p>}

      <Link href={`/stores/${store.id}`} className={cx("mt-6 flex min-h-14 items-center gap-3 rounded-card border border-line bg-surface-page px-4 py-3 transition-colors hover:border-brand-300 hover:bg-primary-subtle", focusRing)}>
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-primary ring-1 ring-inset ring-brand-100"><Store size={18}/></span>
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-fg">{store.name}</span><span className="flex items-center gap-1 text-xs text-fg-muted"><MapPin aria-hidden="true" size={13} className="shrink-0"/>{store.city}</span></span>
        <ChevronRight aria-hidden="true" size={18} className="shrink-0 text-fg-muted"/>
      </Link>
      {storeWhatsAppUrl && <a href={storeWhatsAppUrl} target="_blank" rel="noopener noreferrer" data-store-whatsapp="" className={cx(buttonClass({ variant: "secondary", size: "md", fullWidth: true }), "mt-3")}><WhatsAppMark size={20}/>{PILOT_READY_TEXT.contactWhatsApp}</a>}
      <div className="mt-4 grid gap-3 text-sm text-fg-secondary">
        {(store.deliveryRule || store.deliveryNote) && <div className="flex items-start gap-3"><Truck aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-primary"/><div className="min-w-0">{store.deliveryRule && <p data-delivery-rule="">{store.deliveryRule}</p>}{store.deliveryNote && <p data-delivery-note="" className={cx("whitespace-pre-line break-words text-xs text-fg-muted [overflow-wrap:anywhere]", store.deliveryRule && "mt-1")}>{store.deliveryNote}</p>}</div></div>}
        <Link href="/delivery-returns" className={cx("flex min-h-11 items-center gap-3 rounded-control font-medium text-primary hover:text-primary-hover", focusRing)}><PackageCheck aria-hidden="true" size={18} className="shrink-0"/><span>Çatdırılma şərtləri</span></Link>
      </div>
    </section>
    {slot && createPortal(<div data-product-buy-bar="" className="flex items-center gap-3">
      <div className="min-w-0 flex-1"><p className="flex flex-wrap items-baseline gap-x-2 leading-tight"><span className="text-lg font-semibold text-fg">{fromPrice ? variantFromPriceText(fromPrice) : <>{priceIsDiscounted ? currentPrice : currentBase} ₼</>}</span>{priceIsDiscounted && <span className="text-xs text-fg-muted line-through">{currentBase} ₼</span>}</p><p className="truncate text-xs text-fg-muted">{stockText}</p></div>
      <button type="button" onClick={() => missingAxis === null ? void add() : goToMissingChoice(missingAxis)} disabled={missingAxis === null && !canAdd} className={cx(buttonClass({ size: "md" }), "shrink-0")}><ShoppingBag aria-hidden="true" size={17}/>{addLabel}</button>
    </div>, slot)}
  </div>;
}

/** The page renders an element with this id (sticky, height reserved); the buy bar is portalled into it on mobile. */
export const PRODUCT_BUY_BAR_SLOT_ID = "product-buy-bar-slot";