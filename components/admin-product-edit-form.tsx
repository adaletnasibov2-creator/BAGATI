"use client";

import { CategoryPicker, type PickerCategory } from "@/components/category-picker";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { presentStockQuantity } from "@/lib/stock-quantity";
import VendorImageUploader from "@/components/vendor-image-uploader";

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
    try {
      const response = await fetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values,
          categoryParentId,
          images: values.images,
          price: Number(values.price),
          discountPrice: values.discountPrice === null || values.discountPrice === "" ? null : Number(values.discountPrice),
          variants: values.variants.map(({ reserved: _reserved, ...variant }) => ({
            ...variant,
            price: variant.price === null || variant.price === "" ? null : Number(variant.price),
            discountPrice: variant.discountPrice === null || variant.discountPrice === "" ? null : Number(variant.discountPrice),
          })),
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
      {values.variants.map((variant, index) => <fieldset key={variant.id} className="grid gap-3 rounded-control border border-line p-4 sm:col-span-2 sm:grid-cols-2">
        <legend className="px-1 text-sm font-medium">Variant: {variant.name} · rezerv: {variant.reserved}</legend>
        <label className="grid gap-1 text-sm">Variant adı<input className={input} required maxLength={100} value={variant.name} onChange={(event) => update("variants", values.variants.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} /></label>
        <label className="grid gap-1 text-sm">Variant SKU<input className={input} maxLength={80} value={variant.sku ?? ""} onChange={(event) => update("variants", values.variants.map((item, i) => i === index ? { ...item, sku: event.target.value || null } : item))} /></label>
        <label className="grid gap-1 text-sm">Variant qiyməti (boş = məhsul qiyməti)<input className={input} type="number" min="0.01" step="0.01" value={variant.price ?? ""} onChange={(event) => update("variants", values.variants.map((item, i) => i === index ? { ...item, price: event.target.value || null } : item))} /></label>
        <label className="grid gap-1 text-sm">Variant endirimi<input className={input} type="number" min="0.01" step="0.01" value={variant.discountPrice ?? ""} onChange={(event) => update("variants", values.variants.map((item, i) => i === index ? { ...item, discountPrice: event.target.value || null } : item))} /></label>
        <label className="grid gap-1 text-sm">Variant stoku<input className={input} type="number" min={variant.reserved} step="1" value={variant.quantity} onChange={(event) => { const parsed = presentStockQuantity(event.target.value); if (parsed !== null) update("variants", values.variants.map((item, i) => i === index ? { ...item, quantity: parsed } : item)); }} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={variant.isActive} onChange={(event) => update("variants", values.variants.map((item, i) => i === index ? { ...item, isActive: event.target.checked } : item))} />Variant aktivdir</label>
      </fieldset>)}
      {error && <p role="alert" className="sm:col-span-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="sm:col-span-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      <button disabled={busy} className="w-fit rounded-control bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Gözləyin…" : "Dəyişiklikləri saxla"}</button>
    </form>
  </section>;
}
