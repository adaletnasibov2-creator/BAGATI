"use client";

import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { buttonClass } from "@/components/ui/button";
import { qrSvg } from "@/lib/qr-code";
import { STOREFRONT_TEXT } from "@/lib/storefront-text";

/** The public store link the QR code carries: this site's own address + /stores/<id> (the canonical store URL). */
export function storeQrLink(origin: string, storeId: string): string {
  return `${origin.replace(/\/+$/, "")}/stores/${encodeURIComponent(storeId)}`;
}

/** File name of the download: the store's own address part, else its id; letters, digits and "-" only. */
export function storeQrFileName(slug: string | null | undefined, storeId: string): string {
  const base = (slug || storeId).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "magaza";
  return `${base}-qr.svg`;
}

/**
 * STORE-FRONT-1 commit 8: "Mağaza QR kodu" (V14) in the seller profile, for a public store. The QR code is drawn in the
 * browser by the site's own encoder (lib/qr-code.ts: no external service, no new package) and carries only the store
 * link. "QR kodu yüklə" (V14) saves it as an SVG file (sharp at any print size). The link is built after the page has
 * loaded (window.location.origin), so the server and the browser render the same first HTML.
 */
export function VendorStoreQrCard({ storeId, slug }: { storeId: string; slug?: string | null }) {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const svg = useMemo(() => origin ? qrSvg(storeQrLink(origin, storeId), { ecl: "M", title: STOREFRONT_TEXT.qrTitle }) : null, [origin, storeId]);

  function download() {
    if (!svg) return;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const link = document.createElement("a");
    link.href = url; link.download = storeQrFileName(slug, storeId);
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section data-store-qr="" className="rounded-card border border-line bg-white p-5 sm:p-7">
    <h2 className="font-display text-h3 text-fg">{STOREFRONT_TEXT.qrTitle}</h2>
    <div className="mt-4 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
      <div data-store-qr-image="" aria-hidden={svg ? undefined : true} className="h-44 w-44 shrink-0 rounded-control border border-line bg-white p-2 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}/>
      <button type="button" disabled={!svg} onClick={download} className={buttonClass({ variant: "secondary", size: "sm" })}><Download size={16} aria-hidden="true"/>{STOREFRONT_TEXT.qrDownload}</button>
    </div>
  </section>;
}
