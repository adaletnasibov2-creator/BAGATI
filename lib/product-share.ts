/**
 * PILOT-READY-1 item 2: share links for a product page. Pure, unit-tested; used by components/product-share-button.tsx.
 * No third-party script and no tracking: plain https links that open WhatsApp or Telegram with the text filled in.
 * The shared text is the product name and the page link (nothing else).
 */

/** The product name as one short line (spaces collapsed, at most 120 characters). */
export function shareProductName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 120);
}

/** The page link to share: an absolute http(s) URL without query or fragment, or null when it is not one. */
export function cleanShareUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

/** WhatsApp (wa.me without a number: the person picks the chat) and Telegram share links. */
export function productShareLinks(input: { name: string; url: string }): { whatsapp: string; telegram: string } {
  const name = shareProductName(input.name);
  return {
    whatsapp: `https://wa.me/?text=${encodeURIComponent(`${name}\n${input.url}`)}`,
    telegram: `https://t.me/share/url?url=${encodeURIComponent(input.url)}&text=${encodeURIComponent(name)}`,
  };
}
