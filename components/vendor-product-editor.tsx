"use client";

import { CategoryPicker } from "@/components/category-picker";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import VendorImageUploader from "@/components/vendor-image-uploader";
import VendorVariantMatrixEditor from "@/components/vendor-variant-matrix-editor";
import { VendorProductContents } from "@/components/vendor-product-contents";
import VendorBrandSelector from "@/components/vendor-brand-selector";
import { presentStockQuantity } from "@/lib/stock-quantity";
import { changedStock, variantsWithChangedStock, withoutStockFields } from "@/lib/stock-changes";
import { VARIANTS_FIX_2_TEXT } from "@/lib/variants-fix-2-text";
import { VARIANTS_UX_TEXT } from "@/lib/variants-ux-text";
import { SellerTermsCard } from "@/components/seller-terms-card";
import { VendorPageHeader } from "@/components/vendor-page-header";
import { Badge } from "@/components/ui/badge";
import { productStatusTone } from "@/lib/vendor-status-tone";
import { VendorFormSection, VendorStickyActions, vendorFieldError, vendorHint, vendorInput, vendorLabel, vendorOptional, vendorTextarea } from "@/components/vendor-form";
import { buttonClass, ButtonLink } from "@/components/ui/button";
import { VendorPublishChecklist } from "@/components/vendor-publish-checklist";
import { VendorPlanMeter } from "@/components/vendor-plan-meter";
import { useUnsavedGuard } from "@/components/use-unsaved-guard";
import { fieldForServerError, publishChecklist, readProductForm, SELLER_PANEL_3_TEXT, type ErrorFieldKey } from "@/lib/seller-panel-3";
import { ProductRowActions } from "@/components/product-actions";
import { PRODUCT_LIFECYCLE_TEXT } from "@/lib/product-lifecycle-text";
// VARIANTS-UX-1: the one block for colours, sizes and stock, its checks and the summary in the save bar.
import { focusFirstProblem, OptionSummaryLine, useProductOptions } from "@/components/use-product-options";
import { allOptionsZero, isCodeMessage, optionErrorField, optionProblems, shownInBlock } from "@/lib/variant-form-check";
import { parsePriceInput, PRICE_INPUT_ERROR, PRODUCT_ENTRY_P3_TEXT as P3 } from "@/lib/product-entry-p3";
import { categoryIdRequiresSize, liveProductMissingSize, SIZE_1_TEXT } from "@/lib/size-requirement";
import { needsUntickConfirm, VARIANTS_FIX_1_TEXT } from "@/lib/variants-fix-text";

/** SMALL-FIXES-2 (B): one stable empty list (the colour editor compares photo lists). */
const NO_PHOTOS: readonly string[] = [];

/** The save answer has no order counts: the options keep the ones of the first load (a new option was never ordered). */
type Counted = { variants?: Array<{ id: string; _count?: { orderItems: number } }> };
function withOrderCounts<T extends Counted>(product: T, before: Counted | undefined): T {
  const counts = new Map((before?.variants ?? []).map((variant) => [variant.id, variant._count]));
  return { ...product, variants: (product.variants ?? []).map((variant) => ({ ...variant, _count: variant._count ?? counts.get(variant.id) })) };
}
const productStatusLabels: Record<string, string> = { DRAFT: "Qaralama", ACTIVE: "Aktiv", ARCHIVED: "Arxivdə" };
const box = "rounded-card border border-line bg-white p-5 text-sm text-fg-secondary";
// Which block an error belongs to, so the message shows next to it (the texts and checks are unchanged).
type ErrorField = ErrorFieldKey | null;

/**
 * PRODUCT-ENTRY-P3: the admin product page uses THIS editor (the older admin form was removed). Admin mode reads and
 * saves through the admin routes (GET / PATCH /api/admin/products/<id>; the PATCH never changes the status), uploads
 * to the store's admin assets route and copies through the admin create page. Hidden in admin mode, because the admin
 * page has its own: the page header, the status select (the page's status form and Arxivlə / Aktiv et / Sil buttons),
 * the seller's archive button and lifecycle buttons, the plan meter and the seller-terms card.
 */
export type AdminEditorMode = { loadUrl: string; saveUrl: string; assetsUrl: string; duplicateHref: string };

/**
 * SELLER-PANEL-3: same fields, payload, route and messages as before; photos first, the live "what is missing to
 * publish" list (server rules and messages), errors under their field, the plan meter, a leave-page guard and
 * "Surətini yarat" (opens the add form pre-filled; nothing is saved until the seller saves it).
 */
export default function VendorProductEditor({ storeId, productId, admin }: { storeId: string; productId: string; admin?: AdminEditorMode }) {
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  // SMALL-FIXES-2 (B): "Şəkillər" as the seller changes them (null = not touched yet: the saved photos).
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [errorField, setErrorField] = useState<ErrorField>(null);
  const [message, setMessage] = useState("");
  const [termsRequired, setTermsRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blockers, setBlockers] = useState<string[]>([]);
  const [serverBlockers, setServerBlockers] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [orderCount, setOrderCount] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const options = useProductOptions(), { readView } = options;
  useUnsavedGuard(dirty || options.uploading);
  const url = `/api/vendor/${storeId}/products/${productId}`;
  const loadUrl = admin?.loadUrl ?? url;
  useEffect(() => { void fetch(loadUrl, { cache: "no-store" }).then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error || "Məhsul tapılmadı"); setData(result); }).catch(reason => setError(reason instanceof Error ? reason.message : "Məhsul yüklənmədi")); }, [loadUrl, reloadKey]);
  // PRODUCT-LIFECYCLE-1: the delete dialog needs the server's order count (T11 / T12); kept from the first load because
  // the save answer carries no count.
  useEffect(() => { const count = data?.product?._count?.orderItems; if (typeof count === "number") setOrderCount(count); }, [data]);

  const reserved = (data?.product?.inventory ?? []).find((item: any) => item.variantId === null)?.reserved ?? 0;
  // VARIANTS-UX-1: once, shortly after the last change (one typed digit used to re-read the whole form three times).
  const rereadTimer = useRef(0);
  const recompute = useCallback(() => {
    window.clearTimeout(rereadTimer.current);
    rereadTimer.current = window.setTimeout(() => {
      if (!formRef.current || !data) return;
      const form = new FormData(formRef.current);
      readView(form);
      setBlockers(publishChecklist(readProductForm(form, { categoryActive: (id) => data.categories.find((category: any) => category.id === id)?.isActive !== false, categoryRequiresSize: (id) => categoryIdRequiresSize(data.categories, id), reserved, live: data.product.status === "ACTIVE" })));
    }, 80);
  }, [data, reserved, readView]);
  useEffect(() => { recompute(); }, [recompute]);
  const onEdit = () => { setDirty(true); setServerBlockers([]); recompute(); };
  // A message about the options is old news as soon as the options change (the red fields correct themselves).
  const optionsErrorShown = useRef(false);
  useEffect(() => { optionsErrorShown.current = errorField === "variants"; }, [errorField]);
  const onOptionsChanged = useCallback(() => { setDirty(true); setServerBlockers([]); if (optionsErrorShown.current) { setError(""); setErrorField(null); } recompute(); }, [recompute]);
  const flushOptions = useRef<(() => boolean) | null>(null);
  // VARIANTS-SIMPLE-1: the one question about options with stock or old orders that this save would hide.
  const confirmHidden = useRef<(() => Promise<boolean>) | null>(null);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => { void save(event).finally(() => focusFirstProblem(formRef.current)); };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // VARIANTS-UX-1: a photo is still uploading (the button is off too); a colour or size typed but not added yet is added first.
    if (options.uploading || flushOptions.current?.() === false) return;
    setBusy(true); setError(""); setErrorField(null); setMessage(""); setServerBlockers([]);
    const form = Object.fromEntries(new FormData(event.currentTarget).entries());
    let variants:any[]=[];try{variants=JSON.parse(String(form.variants||"[]"))}catch{setError("Variant məlumatlarının formatı yanlışdır.");setErrorField("variants");setBusy(false);return}const variantsEnabled=String(form.variantsEnabled)==="true";
    // PRODUCT-ENTRY-P3: prices are text ("12,50" or "12.50"); an unreadable or ambiguous one ("1,250") gets E7.
    const price = parsePriceInput(form.price);
    const discountPrice = parsePriceInput(form.discountPrice);
    if (price === null || Number.isNaN(price) || (discountPrice !== null && Number.isNaN(discountPrice))) { setError(PRICE_INPUT_ERROR); setErrorField("price"); setBusy(false); return; }
    // VARIANTS-UX-1: nothing chosen, an empty stock (V20) or a wrong extra field: the block shows the wrong fields in red.
    // A saved product without a size can still be saved here (V19 is only for a new product).
    const problem = variantsEnabled ? optionProblems(variants, { mainPrice: price, needsSize: false }).text : null;
    if (problem) { setError(problem); setErrorField("variants"); options.setShowProblems(true); setBusy(false); return; }
    const quantity = presentStockQuantity(form.quantity);
    const lowStockThreshold = presentStockQuantity(form.lowStockThreshold);
    // VARIANTS-SIMPLE-2: with options the form has this field only while the first stock is shown ("Əvvəlki say").
    if ((!variantsEnabled || "quantity" in form) && quantity === null) { setError("Stok miqdarı boş qala bilməz. Sıfır yazmaq olar, boş sahə isə mövcud stoku silmir."); setErrorField("stock"); setBusy(false); return; }
    if (!variantsEnabled && lowStockThreshold === null) { setError("Az stok həddi tam ədəd olmalıdır."); setErrorField("stock"); setBusy(false); return; }
    // VARIANTS-FIX-1 F2 (T1): unticking a product that sells in options switches them all off; asked once the form is
    // otherwise valid (so the seller is not asked and then told to type the stock), right before the request.
    if (needsUntickConfirm(data?.product?.variants ?? [], variantsEnabled) && !window.confirm(VARIANTS_FIX_1_TEXT.untickConfirm)) { setBusy(false); return; }
    // VARIANTS-FIX-2: the seller publishes it here (status "Aktiv") with nothing to sell: refused (T4). A live product that is
    // sold out stays live and can be saved.
    if (!admin && form.status === "ACTIVE" && data?.product?.status !== "ACTIVE" && (variantsEnabled ? allOptionsZero(variants) : quantity === 0)) { setError(VARIANTS_FIX_2_TEXT.publishWithoutStock); setErrorField(variantsEnabled ? "variants" : "stock"); setBusy(false); return; }
    if (variantsEnabled && (await confirmHidden.current?.()) === false) { setBusy(false); return; }
    const images = String(form.images || "").split(/\n|,/).map(value => value.trim()).filter(Boolean);
    // VARIANTS-UX-1 commit 2: only a stock that was changed on this page is sent, with the number the page showed, so a
    // sale made meanwhile is never overwritten. SELLER-SAVE-1: an empty stock field is never sent.
    const ownStock = (data?.product?.inventory ?? []).find((item: { variantId: string | null; quantity: number }) => item.variantId === null)?.quantity;
    const stock = { ...changedStock(quantity, ownStock), ...(lowStockThreshold !== null ? { lowStockThreshold } : {}) };
    variants = variantsWithChangedStock(variants, data?.product?.variants ?? []);
    // Admin: exactly the fields the admin PATCH accepts (strict; no status: the admin page changes the status).
    const payload = admin
      ? { name: String(form.name || ""), description: String(form.description || "") || null, sku: String(form.sku || "").trim() || null, price, discountPrice, categoryId: form.categoryId || null, categoryParentId: form.categoryParentId || null, brandId: form.brandId || null, images, variantsEnabled, variants, ...stock }
      : { ...withoutStockFields(form), sku: String(form.sku || "").trim() || null, price, discountPrice, categoryId: form.categoryId || null, brandId: form.brandId || null, images, variantsEnabled, variants, ...stock };
    try {
      const response = await fetch(admin?.saveUrl ?? url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json();
      // The admin route never answers this code; the card is hidden in admin mode anyway.
      if (!response.ok && result.code === "SELLER_TERMS_REQUIRED") setTermsRequired(true);
      // The seller route answers `blockers`; the admin route answers `reasons` (an active product that would break).
      const reasons = Array.isArray(result.blockers) ? result.blockers : Array.isArray(result.reasons) ? result.reasons : null;
      if (!response.ok && reasons) setServerBlockers(reasons.filter((item: unknown): item is string => typeof item === "string"));
      if (!response.ok) { const text = result.error === "Məhsul yenilənə bilmədi" ? "Bu məhsulu yeniləmək mümkün olmadı. Məlumatları yoxlayın." : result.error || "Məhsul yenilənmədi"; setErrorField(text === VARIANTS_UX_TEXT.stockChanged ? (variantsEnabled ? "variants" : "stock") : optionErrorField(text, variants, variantsEnabled) ?? fieldForServerError(text)); throw new Error(text); }
      setDirty(false); options.setShowProblems(false); setMessage("Məhsul məlumatları yadda saxlanıldı.");
      if (admin) { setReloadKey((key) => key + 1); router.refresh(); }
      else setData((current:any)=>({...current,product:withOrderCounts(result.product,current.product)}));
    }
    catch(reason) { setError(reason instanceof Error ? reason.message : "Məhsul yenilənmədi"); }
    finally { setBusy(false); }
  }

  async function archive() {
    if (!window.confirm("Məhsul arxivlənsin? Müştərilər onu artıq mağazada görməyəcək.")) return;
    setBusy(true); setError(""); setErrorField(null);
    try { const response = await fetch(url, { method: "DELETE" }); const result = await response.json(); if (!response.ok) throw new Error(result.error || "Məhsul arxivlənmədi"); setMessage("Məhsul arxivləndi."); setData((current:any)=>({...current,product:{...current.product,status:"ARCHIVED"}})); }
    catch(reason) { setError(reason instanceof Error ? reason.message : "Məhsul arxivlənmədi"); }
    finally { setBusy(false); }
  }

  if (error&&!data) return <div role="alert" className={box}>{error}</div>;
  if (!data) return <div className={box}>Məhsul məlumatları yüklənir…</div>;
  const product=data.product;
  // The product's own stock row (none = empty field: switching the options off needs a typed stock, VARIANTS-FIX-1 D2).
  const ownRow = (product.inventory ?? []).find((item: { variantId: string | null; quantity: number; lowStockThreshold: number }) => item.variantId === null);
  const inlineError = (field: ErrorFieldKey) => error && errorField === field ? <p role="alert" className={vendorFieldError}>{error}</p> : null;
  // SIZE-1 S5: a LIVE product in a size category without a size (saved state: the saved category, saved variants).
  // Badge only; nothing is hidden or blocked. The admin page shows it in its own header.
  const sizeMissing = !admin && liveProductMissingSize({ status: product.status, category: { requiresSize: categoryIdRequiresSize(data.categories, product.category?.id ?? null) }, variants: product.variants || [] });
  const duplicateHref = admin?.duplicateHref ?? `/vendor/${storeId}/products/new?copy=${encodeURIComponent(product.id)}`;
  return <div>{admin
    ? <div className="flex justify-end"><ButtonLink href={duplicateHref} variant="secondary" size="sm">{SELLER_PANEL_3_TEXT.duplicate}</ButtonLink></div>
    : <VendorPageHeader back={<Link href={`/vendor/${storeId}/products`} className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:text-primary-hover">← Məhsullara qayıt</Link>} eyebrow="MƏHSUL İDARƏETMƏSİ" title="Məhsulu redaktə et" description={<>Məhsul kodu: {product.sku||"Sistem özü yaradacaq"}</>} action={<><Badge tone={productStatusTone(product.status)} size="md">Status: {productStatusLabels[product.status] ?? product.status}</Badge>{sizeMissing&&<Badge tone="gold" size="md" data-size-missing="">{SIZE_1_TEXT.badge}</Badge>}<ButtonLink href={duplicateHref} variant="secondary" size="sm">{SELLER_PANEL_3_TEXT.duplicate}</ButtonLink></>}/>}
    <form ref={formRef} key={String(product.updatedAt ?? product.id)} onSubmit={onSubmit} onInput={onEdit} onChange={onEdit} onClick={recompute} className={admin ? "mt-4 grid gap-5" : "mt-6 grid gap-5"}>
      {/* PRODUCT-FORM-SIMPLE-2 (T3/T4): what the SAVED product has, on top, so a mix-up is seen at once after a save. */}
      <VendorProductContents product={product}/>
      {!admin && <VendorPlanMeter storeId={storeId} onOptions={options.setPlan}/>}
      <VendorFormSection eyebrow="Məhsul kartı" title="Ümumi məlumat" bodyClassName="sm:grid-cols-2">
        <label className={`${vendorLabel} sm:col-span-2`}>Məhsul adı<input name="name" required minLength={2} maxLength={160} defaultValue={product.name} aria-invalid={errorField==="name"||undefined} className={vendorInput}/>{inlineError("name")}</label>
        <label className={vendorLabel}><span>{P3.sku} <span className={vendorOptional}>(istəyə bağlı)</span></span><input name="sku" maxLength={80} defaultValue={product.sku||""} aria-invalid={errorField==="sku"||undefined} className={vendorInput}/><span className={vendorHint}>Stok və satış izləməsi üçün unikal məhsul kodudur. Variantlı məhsullarda hər variantın ayrıca kodu ola bilər.</span>{inlineError("sku")}</label>
        {!admin && <label className={vendorLabel}>Status<select name="status" defaultValue={product.status} className={vendorInput}><option value="DRAFT">Qaralama</option><option value="ACTIVE">Aktiv</option><option value="ARCHIVED">Arxiv</option></select></label>}
        <div className="grid min-w-0 content-start gap-1.5"><VendorBrandSelector brands={data.brands} value={product.brandId||""} onChange={brandId=>{setData((current:any)=>({...current,product:{...current.product,brandId}}));onEdit()}}/>{inlineError("brand")}</div>
        <div className="grid min-w-0 content-start gap-1.5 sm:col-span-2"><CategoryPicker categories={data.categories} initialId={data.product.categoryId||null} name appearance="vendor" onChange={(choice)=>{setData((current:any)=>({...current,product:{...current.product,categoryId:choice.categoryId}}));onEdit()}}/>{inlineError("category")}</div>
        <label className={`${vendorLabel} sm:col-span-2`}>Təsvir<textarea name="description" rows={4} defaultValue={product.description||""} className={vendorTextarea}/></label>
      </VendorFormSection>
      {/* PRODUCT-FORM-SIMPLE-1: right after the product's own fields, the only place that asks for colour, size and stock. */}
      <VendorVariantMatrixEditor key={`${product.id}:${product.updatedAt}`} productPhotos={photos ?? product.images ?? NO_PHOTOS} storeId={storeId} initial={product.variants||[]} ownStock={{ quantity: String(ownRow?.quantity ?? ""), threshold: String(ownRow?.lowStockThreshold ?? 5) }} categoryName={data.categories.find((category:any)=>category.id===product.categoryId)?.name||""} error={shownInBlock(error) ? null : inlineError("variants")} ownError={inlineError("stock")} assetsUrl={admin?.assetsUrl} requiresSize={categoryIdRequiresSize(data.categories, product.categoryId)} isNew={false} showProblems={options.showProblems} mainPrice={options.mainPrice} plan={admin ? null : options.plan} onChanged={onOptionsChanged} onUploading={options.onUploading} codeTaken={errorField === "variants" && isCodeMessage(error)} flushRef={flushOptions} hideRef={confirmHidden}/>
      {/* PRODUCT-FORM-SIMPLE-2: photos after colour, sizes and stock, before the price (the same order as the new-product form). */}
      <VendorFormSection title="Şəkillər"><VendorImageUploader key={product.id} storeId={storeId} initialUrls={product.images||[]} coverAction onChange={(urls) => { setPhotos(urls); onEdit(); }} endpointUrl={admin?.assetsUrl} onUploading={options.onUploading}/></VendorFormSection>
      <VendorFormSection title={P3.priceSection} bodyClassName="sm:grid-cols-2">
        <label className={vendorLabel}>{P3.price}<input name="price" required type="text" inputMode="decimal" autoComplete="off" defaultValue={String(Number(product.price))} aria-invalid={errorField==="price"||undefined} className={vendorInput}/></label>
        <label className={vendorLabel}>{P3.discountPrice}<input name="discountPrice" type="text" inputMode="decimal" autoComplete="off" defaultValue={product.discountPrice?String(Number(product.discountPrice)):""} aria-invalid={errorField==="price"||undefined} className={vendorInput}/></label>
        {inlineError("price") && <div className="sm:col-span-2">{inlineError("price")}</div>}
      </VendorFormSection>
      {termsRequired&&!admin&&<SellerTermsCard compact onAccepted={()=>{setTermsRequired(false);setError("")}}/>}
      <VendorPublishChecklist blockers={blockers} serverBlockers={serverBlockers} awaitingApproval={!admin && data.awaitingApproval === true}/>
      <VendorStickyActions admin={Boolean(admin)} summary={options.summary && <OptionSummaryLine summary={options.summary}/>} status={<>{error&&!errorField&&<p role="alert" className={vendorFieldError}>{error}</p>}{error&&errorField&&<p aria-hidden="true" className="text-sm font-medium text-danger">{error}</p>}{message&&<p role="status" className="rounded-control bg-primary-subtle px-3 py-2 text-sm font-medium text-primary">{message}</p>}{options.uploading&&<p role="status" className="text-sm font-medium text-gold-700">{VARIANTS_UX_TEXT.uploading}</p>}{dirty&&!error&&!message&&!options.uploading&&<p data-vendor-unsaved="" className="text-sm font-medium text-gold-700">{SELLER_PANEL_3_TEXT.unsaved}</p>}</>}>
        {!admin&&product.status!=="ARCHIVED"&&<button type="button" disabled={busy} onClick={()=>void archive()} className={`${buttonClass({ variant: "ghost", size: "sm" })} text-danger hover:bg-danger-subtle`}>Məhsulu arxivlə</button>}
        {!admin&&<ProductRowActions actionsUrl={`/api/vendor/${storeId}/products/actions`} product={{ id: product.id, status: product.status, orderCount }} deletedHref={`/vendor/${storeId}/products`} labels={{ activate: PRODUCT_LIFECYCLE_TEXT.reactivate, remove: PRODUCT_LIFECYCLE_TEXT.removeProduct }} hideArchive showActivate={product.status === "ARCHIVED"} onOutcome={(outcome) => { setErrorField(null); if (outcome.ok) { setError(""); setMessage(outcome.text); } else { setMessage(""); setError([outcome.text, ...(outcome.reasons ?? [])].filter(Boolean).join(" ")); } }} onDone={() => { setDirty(false); setReloadKey((key) => key + 1); }}/>}
        <button disabled={busy||options.uploading} className={buttonClass({ size: "sm" })}>{busy?"Yadda saxlanılır…":"Dəyişiklikləri yadda saxla"}</button>
      </VendorStickyActions>
    </form>
  </div>;
}
