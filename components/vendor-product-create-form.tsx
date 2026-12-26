"use client";

import { CategoryPicker, type PickerCategory } from "@/components/category-picker";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import VendorImageUploader from "@/components/vendor-image-uploader";
import { VendorProductContents } from "@/components/vendor-product-contents";
import VendorVariantMatrixEditor from "@/components/vendor-variant-matrix-editor";
import VendorBrandSelector from "@/components/vendor-brand-selector";
import { presentStockQuantity } from "@/lib/stock-quantity";
import { SellerTermsCard } from "@/components/seller-terms-card";
import { VendorFormSection, VendorStickyActions, vendorFieldError, vendorHint, vendorInput, vendorLabel, vendorNotice, vendorOptional, vendorTextarea } from "@/components/vendor-form";
import { buttonClass } from "@/components/ui/button";
import { VendorPublishChecklist } from "@/components/vendor-publish-checklist";
import { VendorAutoPublishNotice } from "@/components/vendor-first-day";
import { VendorPlanMeter } from "@/components/vendor-plan-meter";
import { useUnsavedGuard } from "@/components/use-unsaved-guard";
import { duplicatePrefill, fieldForServerError, publishChecklist, readProductForm, SELLER_PANEL_3_TEXT, type DuplicateDraft, type ErrorFieldKey } from "@/lib/seller-panel-3";
import { parsePriceInput, PRICE_INPUT_ERROR, PRODUCT_ENTRY_P3_TEXT as P3 } from "@/lib/product-entry-p3";
import { categoryIdRequiresSize } from "@/lib/size-requirement";
// VARIANTS-UX-1: the one block for colours, sizes and stock, its checks and the summary in the save bar.
import { focusFirstProblem, OptionSummaryLine, useProductOptions } from "@/components/use-product-options";
import { allOptionsZero, isCodeMessage, optionErrorField, optionProblems, shownInBlock, type OptionRow } from "@/lib/variant-form-check";
import { VARIANTS_FIX_2_TEXT } from "@/lib/variants-fix-2-text";
import { VARIANTS_UX_TEXT } from "@/lib/variants-ux-text";
import { PHOTOS_VIEW_TEXT } from "@/lib/photos-view-text";

/** SMALL-FIXES-2 (B): one stable empty list (the colour editor compares photo lists). */
const NO_PHOTOS: readonly string[] = [];

type Option = { id: string; name: string };
/**
 * ADMIN-PRODUCTS-3: admin mode (/admin/stores/:id/products/new). Posts to the admin route (always a draft), uploads to
 * the admin store assets route and opens the admin product page. Seller-only parts are hidden: the plan meter, the
 * "Yayımla" button, the publishing / no-category / seller-terms notices. Without `admin` nothing changes for sellers.
 */
type AdminMode = { submitUrl: string; assetsUrl: string; savedUrlPrefix: string; /** PRODUCT-ENTRY-P3: admin copy reads /api/admin/products/<id>. */ copyUrlPrefix?: string };
// Which block an error belongs to, so the message shows next to it (the texts and checks are unchanged).
type ErrorField = ErrorFieldKey | null;
/**
 * SELLER-PANEL-3: photos first; a live "what is missing to publish" list (the server's own rules and messages); errors
 * under the field they belong to; the plan meter; a leave-page guard; and "Surətini yarat" prefill (`copyFrom`).
 * Payload, route, checks and messages are the same as before.
 */
/** FIRST-DAY-1: the server's words for a store that cannot sell yet; null while its answer is still on the way. */
export type SellerSaleState = { awaitingApproval: boolean; hidePlanWording: boolean } | null;

export default function VendorProductCreateForm({ storeId, categories, brands, canSell, sale, copyFrom, admin }: { storeId: string; categories: PickerCategory[]; brands: Option[]; canSell: boolean; sale?: SellerSaleState; copyFrom?: string | null; admin?: AdminMode }) {
  const [prefill, setPrefill] = useState<DuplicateDraft | null>(null);
  const [prefillReady, setPrefillReady] = useState(!copyFrom);
  // PRODUCT-ENTRY-P3 G5: "Yadda saxla və yenisini əlavə et" saves a draft and opens a fresh, empty form here.
  const [round, setRound] = useState(0);
  const [savedNotice, setSavedNotice] = useState("");
  const copyUrlPrefix = admin?.copyUrlPrefix;
  useEffect(() => {
    if (!copyFrom) return;
    let alive = true;
    void fetch(copyUrlPrefix ? `${copyUrlPrefix}${encodeURIComponent(copyFrom)}` : `/api/vendor/${encodeURIComponent(storeId)}/products/${encodeURIComponent(copyFrom)}`).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json();
      if (alive && result?.product) setPrefill(duplicatePrefill(result.product));
    }).catch(() => undefined).finally(() => { if (alive) setPrefillReady(true); });
    return () => { alive = false; };
  }, [copyFrom, storeId, copyUrlPrefix]);
  if (!prefillReady) return <div className="mt-6 rounded-card border border-line bg-white p-5 text-sm text-fg-secondary">Məhsul məlumatları yüklənir…</div>;
  const savedAndNew = (text: string) => { setPrefill(null); setSavedNotice(text); setRound((value) => value + 1); window.scrollTo({ top: 0 }); };
  return <CreateForm key={`${prefill ? "copy" : "new"}:${round}`} storeId={storeId} categories={categories} brands={brands} canSell={canSell} sale={sale} prefill={prefill} admin={admin} initialMessage={savedNotice} onSavedAndNew={savedAndNew}/>;
}

/** Why "Yayımla" is off: before approval D6; with a free grant the old sentence without its first part; else the old sentence. */
function DraftOnlyNotice({ sale }: { sale?: SellerSaleState }) {
  if (sale === null) return null;
  if (sale?.awaitingApproval) return <VendorAutoPublishNotice className=""/>;
  return <p className={vendorNotice}>{sale?.hidePlanWording ? "Məhsul qaralama kimi saxlanıla bilər, lakin yayımlana bilməz." : "Mağaza, satıcı hesabı və abunəlik aktiv olana qədər məhsul qaralama kimi saxlanıla bilər, lakin yayımlana bilməz."}</p>;
}

function CreateForm({ storeId, categories, brands, canSell, sale, prefill, admin, initialMessage = "", onSavedAndNew }: { storeId: string; categories: PickerCategory[]; brands: Option[]; canSell: boolean; sale?: SellerSaleState; prefill: DuplicateDraft | null; admin?: AdminMode; initialMessage?: string; onSavedAndNew: (message: string) => void }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [publish, setPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errorField, setErrorField] = useState<ErrorField>(null);
  const [message, setMessage] = useState(initialMessage);
  const [termsRequired, setTermsRequired] = useState(false);
  const [categoryId, setCategoryId] = useState(prefill?.categoryId ?? "");
  const [brandId, setBrandId] = useState(prefill?.brandId ?? "");
  // SMALL-FIXES-2 (B): "Şəkillər" as the seller changes them (null = not touched yet: the prefilled photos).
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [blockers, setBlockers] = useState<string[]>([]);
  const [serverBlockers, setServerBlockers] = useState<string[]>([]);
  const [dirty, setDirty] = useState(Boolean(prefill));
  const options = useProductOptions(), { readView } = options;
  useUnsavedGuard(dirty || options.uploading);

  // Re-read the form after React has applied the change (the variant editor writes a hidden JSON input).
  // VARIANTS-UX-1: once, shortly after the last change (one typed digit used to re-read the whole form three times).
  const rereadTimer = useRef(0);
  const recompute = useCallback(() => {
    window.clearTimeout(rereadTimer.current);
    rereadTimer.current = window.setTimeout(() => {
      if (!formRef.current) return;
      const form = new FormData(formRef.current);
      readView(form);
      setBlockers(publishChecklist(readProductForm(form, { categoryActive: (id) => categories.find((item) => item.id === id)?.isActive !== false, categoryRequiresSize: (id) => categoryIdRequiresSize(categories, id) })));
    }, 80);
  }, [categories, readView]);
  useEffect(() => { recompute(); }, [recompute, categoryId]);
  const onEdit = () => { setDirty(true); setServerBlockers([]); recompute(); };
  // A message about the options is old news as soon as the options change (the red fields correct themselves).
  const optionsErrorShown = useRef(false);
  useEffect(() => { optionsErrorShown.current = errorField === "variants"; }, [errorField]);
  const onOptionsChanged = useCallback(() => { setDirty(true); setServerBlockers([]); if (optionsErrorShown.current) { setError(""); setErrorField(null); } recompute(); }, [recompute]);
  const flushOptions = useRef<(() => boolean) | null>(null);
  // SMALL-FIXES-3: true from the request until an error answer. After a good save it stays true (and the buttons stay
  // off) until this form leaves the screen, however slow the product's page is: a second press cannot create a second one.
  const sending = useRef(false);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => { void submit(event).finally(() => focusFirstProblem(formRef.current)); };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    // VARIANTS-UX-1: a photo is still uploading (the buttons are off too); a colour or size typed but not added yet is added first.
    if (options.uploading || flushOptions.current?.() === false) return;
    setBusy(true); setError(""); setErrorField(null); setMessage(""); setServerBlockers([]);
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const form = new FormData(event.currentTarget);
    const shouldPublish = submitter?.value === "publish";
    const saveAndNew = submitter?.value === "draft-new";
    let variants: OptionRow[];
    try { variants = JSON.parse(String(form.get("variants") || "[]")); }
    catch { setError("Variant məlumatlarının formatı yanlışdır."); setErrorField("variants"); setBusy(false); return; }
    const variantsEnabled = form.get("variantsEnabled") === "true";
    // PRODUCT-ENTRY-P3: prices are text ("12,50" or "12.50"); an unreadable or ambiguous one ("1,250") gets E7.
    const price = parsePriceInput(form.get("price"));
    const discountPrice = parsePriceInput(form.get("discountPrice"));
    if (price === null || Number.isNaN(price) || (discountPrice !== null && Number.isNaN(discountPrice))) { setError(PRICE_INPUT_ERROR); setErrorField("price"); setBusy(false); return; }
    // VARIANTS-UX-1: nothing chosen, no size in a size category (V19), an empty stock (V20) or a wrong extra field: the
    // block shows the wrong fields in red. With options the product has no own stock, so it is neither asked nor sent.
    const problem = variantsEnabled ? optionProblems(variants, { mainPrice: price, needsSize: categoryIdRequiresSize(categories, categoryId) }).text : null;
    if (problem) { setError(problem); setErrorField("variants"); options.setShowProblems(true); setBusy(false); return; }
    const quantity = presentStockQuantity(form.get("quantity"));
    const lowStockThreshold = presentStockQuantity(form.get("lowStockThreshold"));
    if (!variantsEnabled && (quantity === null || lowStockThreshold === null)) { setError("İlkin stok və az stok həddi tam ədəd olmalıdır. Boş sahə 0 kimi saxlanmır; sıfır yazıla bilər."); setErrorField("stock"); setBusy(false); return; }
    // VARIANTS-FIX-2: nothing to sell is not published (T4); a draft can still be saved.
    if (shouldPublish && (variantsEnabled ? allOptionsZero(variants) : quantity === 0)) { setError(VARIANTS_FIX_2_TEXT.publishWithoutStock); setErrorField(variantsEnabled ? "variants" : "stock"); setBusy(false); return; }
    const payload = {
      name: form.get("name"), sku: form.get("sku") || null, description: form.get("description") || null,
      categoryId: form.get("categoryId") || null, categoryParentId: form.get("categoryParentId") || null, brandId: form.get("brandId") || null,
      price, discountPrice,
      ...(variantsEnabled ? {} : { quantity, lowStockThreshold }),
      images: String(form.get("images") || "").split(/\n|,/).map(value => value.trim()).filter(Boolean),
      status: shouldPublish && !admin ? "ACTIVE" : "DRAFT",
      variantsEnabled,
      variants,
    };
    sending.current = true;
    try {
      const response = await fetch(admin?.submitUrl ?? `/api/vendor/${storeId}/products`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) {
        if (result.code === "SELLER_TERMS_REQUIRED") setTermsRequired(true);
        if (Array.isArray(result.blockers)) setServerBlockers(result.blockers.filter((item: unknown): item is string => typeof item === "string"));
        const text = result.error || "Məhsul yadda saxlanmadı.";
        setErrorField(optionErrorField(text, variants, variantsEnabled) ?? fieldForServerError(text));
        throw new Error(text);
      }
      setDirty(false);
      // G5: the draft is saved; a fresh form opens on this page with the saved line on top.
      if (saveAndNew) { onSavedAndNew("Məhsul qaralama kimi saxlanıldı."); return; }
      setMessage(shouldPublish ? "Məhsul yayımlandı." : "Məhsul qaralama kimi saxlanıldı.");
      router.replace(admin ? `${admin.savedUrlPrefix}${encodeURIComponent(result.product.id)}` : `/vendor/${storeId}/products/${result.product.id}`); router.refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Məhsul yadda saxlanmadı."); sending.current = false; setBusy(false); }
  }

  const inlineError = (field: ErrorFieldKey) => error && errorField === field ? <p role="alert" className={vendorFieldError}>{error}</p> : null;
  return <form ref={formRef} onSubmit={onSubmit} onInput={onEdit} onChange={onEdit} onClick={recompute} className="mt-6 grid gap-5">
    {!admin && <VendorPlanMeter storeId={storeId} onOptions={options.setPlan}/>}
    {prefill && <p role="status" className={vendorNotice}>{SELLER_PANEL_3_TEXT.duplicateNotice(prefill.sourceName)}</p>}
    <VendorFormSection eyebrow="Məhsul kartı" title="Ümumi məlumat" bodyClassName="sm:grid-cols-2">
      <label className={`${vendorLabel} sm:col-span-2`}>Məhsul adı<input name="name" required minLength={2} maxLength={160} defaultValue={prefill?.name ?? ""} aria-invalid={errorField === "name" || undefined} className={vendorInput}/>{inlineError("name")}</label>
      <label className={vendorLabel}><span>{P3.sku} <span className={vendorOptional}>(istəyə bağlı)</span></span><input name="sku" maxLength={80} aria-invalid={errorField === "sku" || undefined} className={vendorInput} placeholder="Boş saxlaya bilərsiniz"/><span className={vendorHint}>Bu kod mağazanızdakı məhsulları ayırmağa kömək edir; barkod deyil. Boş qoysanız sistem avtomatik yaradacaq.</span>{inlineError("sku")}</label>
      <div className="grid min-w-0 content-start gap-1.5"><VendorBrandSelector brands={brands} value={brandId} onChange={(value) => { setBrandId(value); onEdit(); }}/>{inlineError("brand")}</div>
      <div className="grid min-w-0 content-start gap-1.5 sm:col-span-2"><CategoryPicker categories={categories} initialId={prefill?.categoryId ?? null} name appearance="vendor" onChange={(choice) => { setCategoryId(choice.categoryId ?? ""); onEdit(); }} />{inlineError("category")}</div>
      <label className={`${vendorLabel} sm:col-span-2`}>Təsvir<textarea name="description" maxLength={5000} rows={4} defaultValue={prefill?.description ?? ""} className={vendorTextarea}/></label>
      {!categories.length && !admin && <p className={`${vendorNotice} sm:col-span-2`}>Aktiv kateqoriya yoxdur. Kateqoriya yaratmaq üçün adminlə əlaqə saxlayın. Məhsulu qaralama kimi saxlaya bilərsiniz.</p>}
    </VendorFormSection>
    {/* PRODUCT-FORM-SIMPLE-1: right after the product's own fields, the only place that asks for colour, size and stock.
        PRODUCT-FORM-SIMPLE-2 (owner, 2026-12-16): one order: 1 general, 2 the main product (VARIANTS-FIX-3: its colour,
        photos, sizes and stock in one card), 3 other colours, 4 what the form holds now, 5 price, 6 save / publish. */}
    <VendorVariantMatrixEditor storeId={storeId} productPhotos={photos ?? prefill?.images ?? NO_PHOTOS} name="variants" initial={prefill?.variants ?? []} categoryName={categories.find(item => item.id === categoryId)?.name || ""} error={shownInBlock(error) ? null : inlineError("variants")} ownError={inlineError("stock")} assetsUrl={admin?.assetsUrl} requiresSize={categoryIdRequiresSize(categories, categoryId)} showProblems={options.showProblems} mainPrice={options.mainPrice} plan={admin ? null : options.plan} onChanged={onOptionsChanged} onUploading={options.onUploading} codeTaken={errorField === "variants" && isCodeMessage(error)} flushRef={flushOptions}
      photos={<div className="grid min-w-0 gap-2"><VendorImageUploader storeId={storeId} label="Şəkillər" initialUrls={photos ?? prefill?.images ?? []} coverAction onChange={(urls) => { setPhotos(urls); onEdit(); }} endpointUrl={admin?.assetsUrl} onUploading={options.onUploading}/><p className={vendorHint}>{PHOTOS_VIEW_TEXT.orderHint}</p></div>}/>
    {options.contents && <VendorProductContents product={options.contents}/>}
    <VendorFormSection title={P3.priceSection} bodyClassName="sm:grid-cols-2">
      <label className={vendorLabel}>{P3.price}<input name="price" type="text" required inputMode="decimal" autoComplete="off" defaultValue={prefill?.price ?? ""} aria-invalid={errorField === "price" || undefined} className={vendorInput}/></label>
      <label className={vendorLabel}>{P3.discountPrice}<input name="discountPrice" type="text" inputMode="decimal" autoComplete="off" defaultValue={prefill?.discountPrice ?? ""} aria-invalid={errorField === "price" || undefined} className={vendorInput}/></label>
      <p className={`${vendorHint} sm:col-span-2`}>Endirimli qiymət əsas qiymətdən aşağı olmalıdır.</p>
      {inlineError("price") && <div className="sm:col-span-2">{inlineError("price")}</div>}
    </VendorFormSection>
    {!canSell && !admin && <DraftOnlyNotice sale={sale}/>}
    {termsRequired && !admin && <SellerTermsCard compact onAccepted={() => { setTermsRequired(false); setError(""); }}/>}
    <VendorPublishChecklist blockers={blockers} serverBlockers={serverBlockers} awaitingApproval={!admin && Boolean(sale?.awaitingApproval)}/>
    <VendorStickyActions admin={Boolean(admin)} summary={options.summary && <OptionSummaryLine summary={options.summary}/>} status={<>{error && !errorField && <p role="alert" className={vendorFieldError}>{error}</p>}{error && errorField && <p aria-hidden="true" className="text-sm font-medium text-danger">{error}</p>}{message && <p role="status" className="rounded-control bg-primary-subtle px-3 py-2 text-sm font-medium text-primary">{message}</p>}{options.uploading && <p role="status" className="text-sm font-medium text-gold-700">{VARIANTS_UX_TEXT.uploading}</p>}{dirty && !error && !message && !options.uploading && <p data-vendor-unsaved="" className="text-sm font-medium text-gold-700">{SELLER_PANEL_3_TEXT.unsaved}</p>}</>}>
      <button type="submit" name="intent" value="draft" disabled={busy || options.uploading} onClick={() => setPublish(false)} className={buttonClass({ variant: "secondary", size: "sm" })}>{busy && !publish ? "Saxlanılır…" : "Qaralama saxla"}</button>
      {/* PRODUCT-ENTRY-P3 G5 (seller and admin): saves a draft, then a fresh empty form on this page. */}
      <button type="submit" name="intent" value="draft-new" disabled={busy || options.uploading} onClick={() => setPublish(false)} className={buttonClass({ variant: "secondary", size: "sm" })}>{P3.saveAndNew}</button>
      {!admin && <button type="submit" name="intent" value="publish" disabled={busy || options.uploading || !canSell || !categories.length} onClick={() => setPublish(true)} className={buttonClass({ size: "sm" })}>{busy && publish ? "Yayımlanır…" : "Yayımla"}</button>}
    </VendorStickyActions>
  </form>;
}
