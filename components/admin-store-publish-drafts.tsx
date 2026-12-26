"use client";

/**
 * ADMIN-PRODUCTS-1: "Hazır qaralamaları yayımla" on /admin/stores/<id>. Owner-approved button and confirm texts; the
 * busy text, the fallback error and the result (AdminStoreProductPublishingResult) are the existing activation texts.
 */
import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import type { ProductPublicationResult } from "@/lib/admin-store-product-publishing";
import AdminStoreProductPublishingResult from "@/components/admin-store-product-publishing-result";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { buttonClass } from "@/components/admin-ui/styles";

export default function AdminStorePublishDrafts({ storeId }: { storeId: string }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ProductPublicationResult | null>(null);

  async function publish() {
    if (busy || !await confirm("Mağazanın yayımlanmağa hazır qaralamaları saytda görünəcək. Davam edək?")) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}/publish-drafts`, { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Qaralama məhsulları yoxlamaq mümkün olmadı.");
      await freshPage();
      setResult(body.products ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Qaralama məhsulları yoxlamaq mümkün olmadı.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="grid gap-2">{dialog}
    <button type="button" disabled={busy} onClick={() => void publish()} className={buttonClass("primary")}>{busy ? "Gözləyin…" : "Hazır qaralamaları yayımla"}</button>
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    <AdminStoreProductPublishingResult result={result}/>
  </div>;
}
