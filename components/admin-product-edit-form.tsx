"use client";

import { CategoryPicker, type PickerCategory } from "@/components/category-picker";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { presentStockQuantity } from "@/lib/stock-quantity";
import VendorImageUploader from "@/components/vendor-image-uploader";
import VendorVariantMatrixEditor from "@/components/vendor-variant-matrix-editor";

type ProductEditValues = {
  name: string;
  description: string | null;
  sku: string | null;
  categoryId: string | null;
  brandId: string | null;
  price: string;
  discountPrice: string | null;
  images: string[];
  quantity: number;
  lowStockThreshold: number;
  variants: {
    id: string;
    name: string;
    sku: string | null;
    isActive: boolean;
    price: string | null;
    discountPrice: string | null;
    quantity: number;
    lowStockThreshold: number;
    reserved: number;
    /** SELLER-VARIANTS-3: what the shared colour x size editor reads (options, photos, stock row). */
    options?: unknown;
    images?: string[];
    inventory?: { quantity: number; lowStockThreshold: number }[];
  }[];
};
type Option = { id: string; name: string };

export default function AdminProductEditForm({ productId, storeId, initial, categories, brands }: {
  productId: string;
  /** ADMIN-PRODUCTS-2: the product's own store; images upload to /api/admin/stores/<storeId>/assets. */
  storeId: string;
  initial: ProductEditValues;
  categories: PickerCategory[];
  brands: Option[];
}) {
  const [values, setValues] = useState(initial);
  const [categoryParentId, setCategoryParentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const router = useRouter();
  const input = "w-full rounded-control border border-line-strong bg-white px-3 py-2.5 text-sm";

  function update<K extends keyof ProductEditValues>(key: K, value: ProductEditValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    // SELLER-VARIANTS-3: the variants come from the shared editor's hidden inputs, as in the seller forms (same checks
    // and texts); the server adds / switches off / switches on variants with the seller's rules.
    const form = new FormData(event.currentTarget);
    let variants: { quantity?: unknown; lowStockThreshold?: unknown }[];
    try { variants = JSON.parse(String(form.get("variants") || "[]")); }
    catch { setError("Variant məlumatlarının formatı yanlışdır."); setBusy(false); return; }
    const variantsEnabled = form.get("variantsEnabled") === "true";
    if (variantsEnabled && !variants.length) { setError("Ən azı bir rəng və ya ölçü seçin."); setBusy(false); return; }
    if (variantsEnabled && variants.some((variant) => presentStockQuantity(variant.quantity) === null)) { setError("Hər variantın stoku tam ədəd olmalıdır. Boş sahə 0 kimi saxlanmır."); setBusy(false); return; }
    const { variants: _variants, ...productValues } = values;
    void _variants;
    try {
      const response = await fetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...productValues,
          categoryParentId,
          images: values.images,
          price: Number(values.price),
          discountPrice: values.discountPrice === null || values.discountPrice === "" ? null : Number(values.discountPrice),
          variantsEnabled,
          variants,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Məhsul yadda saxlanılmadı.");
      setMessage(result.message || "Məhsul yadda saxlanıldı.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Məhsul yadda saxlanılmadı.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="mb-5 rounded-card border border-line bg-white p-5">
    <h2 className="font-semibold">Məhsul məlumatlarını redaktə et</h2>
    <p className="mt-1 text-sm text-fg-secondary">Şəkillər yalnız bu mağazaya aid yüklənmiş resurslardan seçilə bilər. Sifariş tarixçəsi dəyişdirilmir.</p>
    <form onSubmit={submit} className="mt-4 grid gap-4 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">Məhsul adı<input className={input} required maxLength={160} value={values.name} onChange={(event) => update("name", event.target.value)} /></label>
      <label className="grid gap-1 text-sm">SKU<input className={input} maxLength={80} value={values.sku ?? ""} onChange={(event) => update("sku", event.target.value || null)} /></label>
      <CategoryPicker categories={categories} initialId={initial.categoryId} onChange={(choice) => { update("categoryId", choice.categoryId); setCategoryParentId(choice.parentId); }} />
      <label className="grid gap-1 text-sm">Brend<select className={input} value={values.brandId ?? ""} onChange={(event) => update("brandId", event.target.value || null)}><option value="">Seçilməyib</option>{brands.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Qiymət (AZN)<input className={input} type="number" min="0.01" step="0.01" required value={values.price} onChange={(event) => update("price", event.target.value)} /></label>
      <label className="grid gap-1 text-sm">Endirim qiyməti (AZN)<input className={input} type="number" min="0.01" step="0.01" value={values.discountPrice ?? ""} onChange={(event) => update("discountPrice", event.target.value || null)} /></label>
      <label className="grid gap-1 text-sm sm:col-span-2">Təsvir<textarea className={input} rows={4} maxLength={5000} value={values.description ?? ""} onChange={(event) => update("description", event.target.value || null)} /></label>
      <div className="sm:col-span-2"><VendorImageUploader storeId={storeId} endpointUrl={`/api/admin/stores/${encodeURIComponent(storeId)}/assets`} initialUrls={initial.images} name={null} coverAction onChange={(urls) => update("images", urls)} /></div>
      <label className="grid gap-1 text-sm">Stok<input className={input} type="number" min="0" step="1" value={values.quantity} onChange={(event) => { const parsed = presentStockQuantity(event.target.value); if (parsed !== null) update("quantity", parsed); }} /></label>
      <label className="grid gap-1 text-sm">Az stok həddi<input className={input} type="number" min="0" step="1" value={values.lowStockThreshold} onChange={(event) => { const parsed = presentStockQuantity(event.target.value); if (parsed !== null) update("lowStockThreshold", parsed); }} /></label>
      {/* SELLER-VARIANTS-3: the seller's colour x size editor (advanced mode for other options), admin photo route. */}
      <div className="sm:col-span-2"><VendorVariantMatrixEditor storeId={storeId} initial={initial.variants} assetsUrl={`/api/admin/stores/${encodeURIComponent(storeId)}/assets`} /></div>
      {error && <p role="alert" className="sm:col-span-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="sm:col-span-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      <button disabled={busy} className="w-fit rounded-control bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Gözləyin…" : "Dəyişiklikləri saxla"}</button>
    </form>
  </section>;
}
