"use client";

import { useEffect, useState } from "react";
import { Check, Share2 } from "lucide-react";
import { cx, focusRing } from "@/components/ui/cx";
import { copyText } from "@/lib/copy-text";
import { cleanShareUrl } from "@/lib/product-share";
import { STOREFRONT_TEXT } from "@/lib/storefront-text";

const COPIED_MS = 2000;

/**
 * STORE-FRONT-1: "Paylaş" (V5) in the store page action bar, a 44 px icon button. The system share sheet where the
 * browser has the Web Share API; otherwise (or when it fails) the link is copied and "Link kopyalandı" (V6) shows for
 * two seconds. The link is the canonical store URL from the server (APP_BASE_URL), else the current address without
 * query or fragment. No third-party script, no tracking.
 */
export function StoreShareButton({ name, url, className }: { name: string; url: string | null; className?: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function onShare() {
    const target = cleanShareUrl(url) ?? cleanShareUrl(window.location.href) ?? window.location.href;
    const data = { title: name, text: name, url: target };
    if (typeof navigator.share === "function" && (typeof navigator.canShare !== "function" || navigator.canShare(data))) {
      try { await navigator.share(data); return; }
      catch (error) { if (error instanceof DOMException && error.name === "AbortError") return; }
    }
    if (await copyText(target)) setCopied(true);
  }

  return <span className="relative inline-flex">
    <button type="button" data-store-share="" aria-label={STOREFRONT_TEXT.share} title={STOREFRONT_TEXT.share} onClick={() => void onShare()} className={cx(className, focusRing)}>
      {copied ? <Check size={18} aria-hidden="true"/> : <Share2 size={18} aria-hidden="true"/>}
    </button>
    {copied && <span aria-hidden="true" className="absolute right-0 top-full z-20 mt-2 whitespace-nowrap rounded-control bg-surface-inverse px-3 py-1.5 text-xs font-medium text-white shadow-card">{STOREFRONT_TEXT.linkCopied}</span>}
    <span role="status" aria-live="polite" className="sr-only">{copied ? STOREFRONT_TEXT.linkCopied : ""}</span>
  </span>;
}
