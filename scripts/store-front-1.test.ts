/**
 * STORE-FRONT-1: premium public store page (release-output/seller-ease-audit-1.md Part 3). Owner-approved texts V1-V15
 * live in lib/storefront-text.ts only; every block shows nothing when the store has no data for it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Prisma } from "@prisma/client";
import { PILOT_READY_TEXT } from "../lib/pilot-ready-text";
import { JsonLdScript } from "../components/json-ld-script";
import { storeBreadcrumbs, storeDeliveryLine, storeSinceLine, verifiedSellerLine } from "../lib/storefront-facts";
import { STOREFRONT_TEXT } from "../lib/storefront-text";
import { serializeJsonLd, storeJsonLd } from "../lib/structured-data";

// tsx compiles the components' JSX with the classic runtime, which needs a global React.
(globalThis as { React?: typeof React }).React = React;
const h = React.createElement;
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const loadTrust = async () => (await import("../components/storefront-trust")).default;
const loadBranding = async () => (await import("../components/storefront-branding")).default;

// ---------------------------------------------------------------------------------------------------------------
// Texts

test("texts V1-V15: exactly the owner-approved wording", () => {
  const T = STOREFRONT_TEXT;
  assert.equal(T.deliveryWithThreshold("3.00", "30.00"), "Çatdırılma: 3.00 ₼ · 30.00 ₼-dan pulsuz"); // V1
  assert.equal(T.deliveryFree, "Pulsuz çatdırılma"); // V2
  assert.equal(T.since("noyabr 2026"), "BAGATI-da: noyabr 2026"); // V3 (owner decision: no suffix)
  assert.equal(T.call, "Zəng et"); // V4
  assert.equal(T.share, "Paylaş"); // V5
  assert.equal(T.linkCopied, "Link kopyalandı"); // V6
  assert.deepEqual(T.social, { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", website: "Vebsayt" }); // V7
  // V8 removed (owner rule: no return flow on the site).
  assert.equal(T.verifiedSeller("Aysel MMC"), "Satıcı: Aysel MMC · VÖEN təsdiqlənib"); // V9
  assert.deepEqual(T.socialFields, { instagram: "Instagram profili", facebook: "Facebook səhifəsi", tiktok: "TikTok profili", website: "Vebsayt" }); // V10
  assert.equal(T.socialHint, "@ad və ya tam link yazın, məsələn https://instagram.com/magazaniz"); // V11
  assert.equal(T.socialWrongHost("Instagram"), "Bu link Instagram ünvanı deyil."); // V12
  assert.equal(T.mapWrongHost, "Xəritə linki Google, Yandex, Apple və ya OpenStreetMap ünvanı olmalıdır."); // V13
  assert.equal(T.qrTitle, "Mağaza QR kodu"); // V14
  assert.equal(T.qrDownload, "QR kodu yüklə"); // V14
  assert.equal(T.whatsapp, "WhatsApp ilə yaz"); // V15
  assert.deepEqual(Object.keys(T).sort(), [
    "call", "deliveryFree", "deliveryWithThreshold", "linkCopied", "mapWrongHost", "qrDownload", "qrTitle",
    "share", "since", "social", "socialFields", "socialHint", "socialWrongHost", "verifiedSeller", "whatsapp",
  ]);
});

test("V15: the product page WhatsApp button uses the store page wording", () => {
  assert.equal(PILOT_READY_TEXT.contactWhatsApp, "WhatsApp ilə yaz");
  assert.match(read("components/product-variant-purchase.tsx"), /\{PILOT_READY_TEXT\.contactWhatsApp\}<\/a>\}/);
  assert.match(read("lib/pilot-ready-text.ts"), /^  contactWhatsApp: STOREFRONT_TEXT\.whatsapp,$/m);
});

test("product page map link opens with noopener noreferrer", () => {
  const page = read("app/(customer)/products/[productId]/page.tsx");
  assert.match(page, /\{storeMapUrl && <a href=\{storeMapUrl\} target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(page, /target="_blank" rel="noreferrer"/);
});

// ---------------------------------------------------------------------------------------------------------------
// Trust strip facts

test("delivery line: checkout rule; fee 0 or amount 0 is free; bad values show nothing", () => {
  assert.equal(storeDeliveryLine(new Prisma.Decimal("3"), new Prisma.Decimal("30")), "Çatdırılma: 3.00 ₼ · 30.00 ₼-dan pulsuz");
  assert.equal(storeDeliveryLine("2.5", "45.90"), "Çatdırılma: 2.50 ₼ · 45.90 ₼-dan pulsuz");
  assert.equal(storeDeliveryLine(new Prisma.Decimal("0.00"), new Prisma.Decimal("30.00")), "Pulsuz çatdırılma", "store default fee 0");
  assert.equal(storeDeliveryLine("4", "0"), "Pulsuz çatdırılma", "amount 0: every order reaches it");
  for (const [fee, threshold] of [[null, "30"], ["3", null], ["x", "30"], ["-1", "30"], ["3", "-5"], [undefined, undefined]]) {
    assert.equal(storeDeliveryLine(fee, threshold), null, `${fee}/${threshold}`);
  }
});

test("since line: month and year in Baku time from a fixed list", () => {
  assert.equal(storeSinceLine(new Date("2026-11-15T10:00:00Z")), "BAGATI-da: noyabr 2026");
  assert.equal(storeSinceLine(new Date("2026-01-31T20:30:00Z")), "BAGATI-da: fevral 2026", "00:30 on 1 February in Baku");
  assert.equal(storeSinceLine(new Date("2025-12-31T19:59:00Z")), "BAGATI-da: dekabr 2025");
  assert.equal(storeSinceLine(new Date("2025-12-31T20:00:00Z")), "BAGATI-da: yanvar 2026");
  const all = Array.from({ length: 12 }, (_, month) => storeSinceLine(new Date(Date.UTC(2026, month, 10))));
  assert.deepEqual(all.map((line) => line!.split(" ")[1]), ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"]);
  assert.equal(storeSinceLine(null), null);
  assert.equal(storeSinceLine(new Date("not a date")), null);
});

test("no returns card (owner rule: the site has no return flow): no text, helper, link or settings read for it", () => {
  for (const path of ["lib/storefront-text.ts", "lib/storefront-facts.ts", "components/storefront-trust.tsx", "app/(customer)/stores/[storeId]/page.tsx", "components/storefront-branding.tsx", "components/storefront-contact.tsx"]) {
    const code = read(path).split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(line)).join("\n");
    assert.doesNotMatch(code, /qaytar|returns|delivery-returns|getSiteSettings\(\)\s*;/i, path);
  }
});

test("verified seller line: only for a verified VÖEN with a legal name; never the VÖEN number", () => {
  assert.equal(verifiedSellerLine(true, "  Aysel   Zərgərlik MMC "), "Satıcı: Aysel Zərgərlik MMC · VÖEN təsdiqlənib");
  assert.equal(verifiedSellerLine(false, "Aysel MMC"), null);
  assert.equal(verifiedSellerLine(true, ""), null);
  assert.equal(verifiedSellerLine(true, null), null);
  const page = read("app/(customer)/stores/[storeId]/page.tsx");
  assert.match(page, /verifiedSeller: verifiedSellerLine\(sellerVerified, store\.vendor\.legalName\),/);
  assert.doesNotMatch(read("components/storefront-trust.tsx"), /voen/i, "the strip never receives the number");
});

test("trust strip: two equal cards when both facts exist, one full-width card, nothing when none; no link", async () => {
  const StorefrontTrust = await loadTrust();
  const full = renderToStaticMarkup(h(StorefrontTrust, { info: { delivery: "Pulsuz çatdırılma", verifiedSeller: "Satıcı: A MMC · VÖEN təsdiqlənib" } }));
  assert.match(full, /^<ul data-store-trust="" class="mt-4 grid grid-cols-\[minmax\(0,1fr\)\] gap-3 sm:grid-cols-2">/, "phones: one column; from 640 px: two equal columns");
  assert.match(full, /data-store-trust-delivery=""[\s\S]*Pulsuz çatdırılma/);
  assert.match(full, /data-store-trust-seller=""[\s\S]*VÖEN təsdiqlənib/);
  assert.doesNotMatch(full, /<a |href=|Qaytarılma|ödəniş/);
  assert.equal(full.match(/<li /g)?.length, 2);
  const onlyDelivery = renderToStaticMarkup(h(StorefrontTrust, { info: { delivery: "Pulsuz çatdırılma", verifiedSeller: null } }));
  assert.match(onlyDelivery, /^<ul data-store-trust="" class="mt-4 grid grid-cols-\[minmax\(0,1fr\)\] gap-3 ">/, "a single card spans the row");
  assert.doesNotMatch(onlyDelivery, /Satıcı:|data-store-trust-seller|sm:grid-cols-2/);
  const onlySeller = renderToStaticMarkup(h(StorefrontTrust, { info: { delivery: null, verifiedSeller: "Satıcı: A MMC · VÖEN təsdiqlənib" } }));
  assert.equal(onlySeller.match(/<li /g)?.length, 1);
  assert.equal(renderToStaticMarkup(h(StorefrontTrust, { info: { delivery: null, verifiedSeller: null } })), "");
});

test("store page: trust strip under the header from the store's own fields; since line in the header", async () => {
  const page = read("app/(customer)/stores/[storeId]/page.tsx");
  for (const field of ["deliveryFee: true,", "freeDeliveryThreshold: true,", "createdAt: true,"]) assert.ok(page.includes(field), field);
  assert.match(page, /delivery: storeDeliveryLine\(store\.deliveryFee, store\.freeDeliveryThreshold\),/);
  assert.match(page, /since: storeSinceLine\(store\.createdAt\),/);
  assert.ok(page.indexOf("<StorefrontTrust") > page.indexOf("} satisfies StorefrontBrand}/>"), "after the header");
  const StorefrontBranding = await loadBranding();
  const base = { id: "s1", name: "Mağaza", logoUrl: null, bannerUrl: null, theme: "forest", cityName: "Bakı", whatsappUrl: null, sellerVerified: false, hasAbout: false, productCount: 1 };
  assert.match(renderToStaticMarkup(h(StorefrontBranding, { store: { ...base, since: "BAGATI-da: noyabr 2026" } })), /data-store-since=""[\s\S]*BAGATI-da: noyabr 2026/);
  assert.doesNotMatch(renderToStaticMarkup(h(StorefrontBranding, { store: base })), /data-store-since|BAGATI-da/);
});

// ---------------------------------------------------------------------------------------------------------------
// JSON-LD

const BASE_URL = "https://shopbagati.com";
const fullStore = {
  id: "s1", name: "Aysel Zərgərlik", description: "  Əl işi\n\n zərgərlik ", images: ["/uploads/stores/s1/logo.webp", "/uploads/stores/s1/banner.webp", null],
  address: "Nizami küç. 5, Bakı", cityName: "Bakı", coordinates: { latitude: 40.4, longitude: 49.86 }, telephone: "+994557614332",
  hours: { openingTime: "09:00", closingTime: "18:00" }, base: BASE_URL,
};

test("store JSON-LD: Store with url, images, address, geo, telephone and hours from what the page shows", () => {
  assert.deepEqual(storeJsonLd(fullStore), {
    "@context": "https://schema.org",
    "@type": "Store",
    "@id": "https://shopbagati.com/stores/s1#store",
    name: "Aysel Zərgərlik",
    url: "https://shopbagati.com/stores/s1",
    image: ["https://shopbagati.com/uploads/stores/s1/logo.webp", "https://shopbagati.com/uploads/stores/s1/banner.webp"],
    description: "Əl işi zərgərlik",
    address: { "@type": "PostalAddress", streetAddress: "Nizami küç. 5, Bakı", addressLocality: "Bakı", addressCountry: "AZ" },
    geo: { "@type": "GeoCoordinates", latitude: 40.4, longitude: 49.86 },
    telephone: "+994557614332",
    openingHours: "Mo-Su 09:00-18:00",
  });
});

test("store JSON-LD: empty fields are left out, never empty strings; no base URL -> nothing", () => {
  const bare = storeJsonLd({ id: "s2", name: "Mağaza", description: null, images: [null, null], address: null, cityName: null, coordinates: null, telephone: null, hours: null, base: BASE_URL });
  assert.deepEqual(bare, { "@context": "https://schema.org", "@type": "Store", "@id": "https://shopbagati.com/stores/s2#store", name: "Mağaza", url: "https://shopbagati.com/stores/s2" });
  assert.equal(storeJsonLd({ ...fullStore, base: "" }), null);
  const json = JSON.stringify(storeJsonLd(fullStore));
  assert.doesNotMatch(json, /email|ratingValue|aggregateRating|priceRange|voen/i);
  // Seller text cannot close the script tag.
  const tricky = serializeJsonLd(storeJsonLd({ ...fullStore, name: "</script><script>alert(1)</script>" })!);
  assert.doesNotMatch(tricky, /<\/script>/i);
});

test("store page: Store and BreadcrumbList scripts, built from the page's own values", () => {
  const page = read("app/(customer)/stores/[storeId]/page.tsx");
  assert.match(page, /images: \[publicLogo, publicBanner\],/, "only images the page itself shows");
  assert.match(page, /telephone: phone\?\.e164 \?\? null,/);
  assert.match(page, /const breadcrumbData = breadcrumbJsonLd\(storeBreadcrumbs\(store\.name\)\);/);
  assert.deepEqual(storeBreadcrumbs("Aysel"), [{ name: "Ana səhifə", href: "/" }, { name: "Mağazalar", href: "/stores" }, { name: "Aysel", href: null }]);
  assert.match(page, /<JsonLdScript data=\{storeData\}\/>\n\s*<JsonLdScript data=\{breadcrumbData\}\/>/);
  assert.equal(renderToStaticMarkup(h(JsonLdScript, { data: null })), "");
  assert.equal(renderToStaticMarkup(h(JsonLdScript, { data: { a: "</script>" } })), '<script type="application/ld+json">{"a":"\\u003c/script\\u003e"}</script>');
});

// ---------------------------------------------------------------------------------------------------------------
// Action bar, brand icon, share, contact card

const loadContact = async () => (await import("../components/storefront-contact")).default;
const headerBase = { id: "s1", name: "Aysel Zərgərlik", logoUrl: null, bannerUrl: null, theme: "forest", cityName: "Bakı", sellerVerified: false, hasAbout: false, productCount: 3 };

test("WhatsApp mark: local inline SVG in brand green #25D366, decorative, no external file", async () => {
  const { WhatsAppMark, WHATSAPP_GREEN } = await import("../components/brand-icons");
  assert.equal(WHATSAPP_GREEN, "#25D366");
  const svg = renderToStaticMarkup(h(WhatsAppMark, {}));
  assert.match(svg, /^<svg data-brand-icon="whatsapp" aria-hidden="true" focusable="false"/);
  assert.match(svg, /fill="#25D366"/);
  assert.doesNotMatch(read("components/brand-icons.tsx"), /https?:\/\/|<img|<script|xlink:href/);
  for (const path of ["components/storefront-branding.tsx", "components/storefront-contact.tsx", "components/product-variant-purchase.tsx", "app/(customer)/stores/[storeId]/page.tsx"]) {
    assert.match(read(path), /<WhatsAppMark size=\{\d+\}\/>/, `${path}: same icon`);
  }
  assert.doesNotMatch(read("components/product-variant-purchase.tsx"), /MessageCircle/);
});

test("action bar: every button only when the store has it; 44 px icon buttons with aria labels", async () => {
  const StorefrontBranding = await loadBranding();
  const full = renderToStaticMarkup(h(StorefrontBranding, { store: { ...headerBase, whatsappUrl: "https://wa.me/994557614332?text=x", telHref: "tel:+994557614332", mapLink: "https://maps.google.com/?q=1", shareUrl: "https://shopbagati.com/stores/s1" } }));
  assert.match(full, /data-brand-icon="whatsapp"[\s\S]*WhatsApp ilə yaz/);
  assert.match(full, /<a href="tel:\+994557614332" data-store-call="" aria-label="Zəng et" title="Zəng et" class="grid h-11 w-11 /);
  assert.match(full, /<a href="https:\/\/maps\.google\.com\/\?q=1" target="_blank" rel="noopener noreferrer" data-store-map="" aria-label="Xəritədə aç"/);
  assert.match(full, /<button type="button" data-store-share="" aria-label="Paylaş" title="Paylaş" class="grid h-11 w-11 /);
  const bare = renderToStaticMarkup(h(StorefrontBranding, { store: { ...headerBase, whatsappUrl: null } }));
  assert.doesNotMatch(bare, /data-store-call|data-store-map|data-brand-icon/);
  assert.match(bare, /data-store-share=""/, "sharing needs no store data");
  assert.match(bare, /Mesaj yaz/);
});

test("cover fallback: theme gradient with the store initial, no 'BAGATI MAĞAZASI' label", async () => {
  const StorefrontBranding = await loadBranding();
  const html = renderToStaticMarkup(h(StorefrontBranding, { store: { ...headerBase, whatsappUrl: null } }));
  assert.match(html, /<div aria-hidden="true" data-store-cover-fallback="" class="absolute inset-0 overflow-hidden" style="background-image:linear-gradient\(135deg, #244f45 0%/);
  assert.match(html, /font-display text-\[7rem\][^"]*">A<\/span>/);
  assert.doesNotMatch(read("components/storefront-branding.tsx"), /BAGATI MAĞAZASI/);
});

test("share button: system sheet when available, else copy then 'Link kopyalandı'; canonical URL from the server", async () => {
  const { StoreShareButton } = await import("../components/store-share-button");
  const html = renderToStaticMarkup(h(StoreShareButton, { name: "A", url: "https://shopbagati.com/stores/s1" }));
  assert.match(html, /<span role="status" aria-live="polite" class="sr-only"><\/span>/);
  assert.doesNotMatch(html, /Link kopyalandı/, "nothing copied yet");
  const source = read("components/store-share-button.tsx");
  assert.match(source, /typeof navigator\.share === "function"/);
  assert.match(source, /error\.name === "AbortError"\) return;/);
  assert.match(source, /if \(await copyText\(target\)\) setCopied\(true\);/);
  assert.doesNotMatch(source, /fetch\(|gtag|fbq|analytics|sendBeacon|localStorage/);
  assert.match(read("app/(customer)/stores/[storeId]/page.tsx"), /shareUrl: absoluteSiteUrl\(`\/stores\/\$\{store\.id\}`\),/);
  // The product page button uses the same, unchanged copy helper.
  assert.match(read("components/product-share-button.tsx"), /import \{ copyText \} from "@\/lib\/copy-text";/);
  assert.doesNotMatch(read("components/product-share-button.tsx"), /async function copyText/);
});

test("contact card: the number once, WhatsApp and 'Zəng et' as two buttons; landline gets only 'Zəng et'", async () => {
  const StorefrontContact = await loadContact();
  const info = { storeId: "s1", storeName: "A", description: null, whatsappUrl: "https://wa.me/994557614332?text=x", phoneDisplay: "+994 55 761 43 32", telHref: "tel:+994557614332", address: null, mapLink: null, coordinates: null };
  const html = renderToStaticMarkup(h(StorefrontContact, { info }));
  assert.equal(html.split("+994 55 761 43 32").length - 1, 1, "the number appears once");
  assert.match(html, /data-store-contact-whatsapp=""[^>]*>[\s\S]*?WhatsApp ilə yaz<\/a>/);
  assert.match(html, /<a href="tel:\+994557614332" data-store-contact-call=""[^>]*>[\s\S]*?Zəng et<\/a>/);
  const landline = renderToStaticMarkup(h(StorefrontContact, { info: { ...info, whatsappUrl: null, phoneDisplay: "+994 12 555 12 34", telHref: "tel:+994125551234" } }));
  assert.doesNotMatch(landline, /WhatsApp/);
  assert.match(landline, /Zəng et/);
  const none = renderToStaticMarkup(h(StorefrontContact, { info: { ...info, whatsappUrl: null, phoneDisplay: null, telHref: null } }));
  assert.doesNotMatch(none, /data-store-contact-(phone|whatsapp|call)|Zəng et|wa\.me|tel:/, "no phone row (the message form keeps its own phone field)");
});

// ---------------------------------------------------------------------------------------------------------------
// Sort on change + chips

test("sort: applies on change; the existing button only inside <noscript>; same options and form", async () => {
  const { AutoSubmitSelect } = await import("../components/auto-submit-select");
  const html = renderToStaticMarkup(h(AutoSubmitSelect, { id: "x", name: "sort", defaultValue: "name" }, h("option", { value: "newest" }, "Ən yenilər"), h("option", { value: "name" }, "Ada görə")));
  assert.match(html, /<select id="x" name="sort"><option value="newest">Ən yenilər<\/option><option value="name" selected="">Ada görə<\/option><\/select>/);
  assert.match(read("components/auto-submit-select.tsx"), /onChange=\{\(event\) => event\.currentTarget\.form\?\.requestSubmit\(\)\}/);
  const page = read("app/(customer)/stores/[storeId]/page.tsx");
  assert.match(page, /<AutoSubmitSelect id="store-product-sort" name="sort" defaultValue=\{sort\}/);
  assert.match(page, /<noscript><button className=\{buttonClass\(\{ variant: "secondary", size: "sm" \}\)\}>Tətbiq et<\/button><\/noscript>/);
  for (const option of ['<option value="newest">Ən yenilər</option>', '<option value="name">Ada görə</option>', '<option value="price_asc">{CATALOG_FILTER_TEXTS.sortPriceAsc}</option>', '<option value="price_desc">{CATALOG_FILTER_TEXTS.sortPriceDesc}</option>']) {
    assert.ok(page.includes(option), option);
  }
});

test("price sort chip: from the option texts, styled like the name chip; none for newest or name", async () => {
  const { storeSortChip } = await import("../lib/storefront-facts");
  const { CATALOG_FILTER_TEXTS } = await import("../lib/catalog-filters");
  assert.equal(storeSortChip(CATALOG_FILTER_TEXTS.sortPriceAsc), "Çeşidləmə: ucuzdan bahaya");
  assert.equal(storeSortChip(CATALOG_FILTER_TEXTS.sortPriceDesc), "Çeşidləmə: bahadan ucuza");
  const page = read("app/(customer)/stores/[storeId]/page.tsx");
  assert.match(page, /const priceSortLabel = sort === "price_asc" \? CATALOG_FILTER_TEXTS\.sortPriceAsc : sort === "price_desc" \? CATALOG_FILTER_TEXTS\.sortPriceDesc : null;/);
  assert.match(page, /\{priceSortLabel && <span data-store-price-sort-chip="" className="rounded-full bg-primary-subtle px-3 py-1 text-fg-body">\{storeSortChip\(priceSortLabel\)\}<\/span>\}/);
});

// ---------------------------------------------------------------------------------------------------------------
// /stores list

test("store card: verified badge only when verified, product count only when known; no 'Aktiv mağaza'", async () => {
  const { StoreCard } = await import("../components/store-card");
  const { STORE_CARD_TEXT } = await import("../lib/storefront-facts");
  assert.deepEqual([STORE_CARD_TEXT.verified, STORE_CARD_TEXT.productCount(12)], ["Təsdiqlənmiş satıcı", "12 yayımlanmış məhsul"], "existing store page texts");
  const full = renderToStaticMarkup(h(StoreCard, { id: "s1", name: "Aysel", city: "Bakı", productCount: 12, verified: true }));
  assert.match(full, /data-store-card-verified=""[\s\S]*Təsdiqlənmiş satıcı/);
  assert.match(full, /data-store-card-count=""[\s\S]*12 yayımlanmış məhsul/);
  const zero = renderToStaticMarkup(h(StoreCard, { id: "s1", name: "Aysel", city: "Bakı", productCount: 0 }));
  assert.match(zero, /0 yayımlanmış məhsul/);
  const bare = renderToStaticMarkup(h(StoreCard, { id: "s1", name: "Aysel", city: "Bakı" }));
  assert.doesNotMatch(bare, /Təsdiqlənmiş|yayımlanmış|data-store-card-|Aktiv mağaza/);
  assert.match(bare, /Bakı/);
});

type FakeCall = { model: string; args: unknown };
function fakeDb(options: { counts?: { storeId: string; _count: { _all: number } }[] | Error; owners?: { id: string; vendor: { voen: string | null; user: { id: string } } }[] | Error; verifiedUsers?: string[] | Error }) {
  const calls: FakeCall[] = [];
  const answer = <T,>(value: T | Error | undefined, fallback: T) => value instanceof Error ? Promise.reject(value) : Promise.resolve(value ?? fallback);
  return {
    calls,
    db: {
      product: { groupBy: (args: unknown) => { calls.push({ model: "product.groupBy", args }); return answer(options.counts, []); } },
      store: { findMany: (args: unknown) => { calls.push({ model: "store.findMany", args }); return answer(options.owners, []); } },
      sellerVoenVerification: { findMany: (args: unknown) => { calls.push({ model: "sellerVoenVerification.findMany", args }); return answer(options.verifiedUsers instanceof Error ? options.verifiedUsers : (options.verifiedUsers ?? []).map((userId) => ({ userId })), []); } },
    } as never,
  };
}

test("card facts: one count query and one owner query for the page; verified from active verifications only", async () => {
  const { loadStoreCardFacts } = await import("../lib/store-card-facts");
  const { db, calls } = fakeDb({
    counts: [{ storeId: "a", _count: { _all: 5 } }],
    owners: [{ id: "a", vendor: { voen: "1234567891", user: { id: "u1" } } }, { id: "b", vendor: { voen: "1234567892", user: { id: "u2" } } }],
    verifiedUsers: ["u2"],
  });
  const facts = await loadStoreCardFacts(db, ["a", "b"], new Date("2026-12-12T10:00:00Z"));
  assert.deepEqual(Object.fromEntries(facts), { a: { productCount: 5, verified: false }, b: { productCount: 0, verified: true } });
  assert.deepEqual(calls.map((call) => call.model), ["product.groupBy", "store.findMany", "sellerVoenVerification.findMany"]);
  const groupBy = calls[0].args as { by: string[]; where: { status: string } };
  assert.deepEqual(groupBy.by, ["storeId"]);
  assert.equal(groupBy.where.status, "ACTIVE", "published products only (store page rule)");
  assert.match(JSON.stringify(calls[2].args), /"revokedAt":null/);
  assert.deepEqual(Object.fromEntries(await loadStoreCardFacts(db, [])), {}, "no stores: no query");
});

test("card facts: fail closed: errors hide the count and never mark a store verified", async () => {
  const { loadStoreCardFacts } = await import("../lib/store-card-facts");
  const broken = fakeDb({ counts: new Error("db"), owners: new Error("db") });
  assert.deepEqual(Object.fromEntries(await loadStoreCardFacts(broken.db, ["a"])), { a: { productCount: null, verified: false } });
  const badVerify = fakeDb({ counts: [], owners: [{ id: "a", vendor: { voen: "1234567891", user: { id: "u1" } } }], verifiedUsers: new Error("db") });
  assert.deepEqual(Object.fromEntries(await loadStoreCardFacts(badVerify.db, ["a"])), { a: { productCount: 0, verified: false } });
});

test("/stores page: tokens, shared control and buttons with focus ring, new empty state, same texts and data path", () => {
  const page = read("app/(customer)/stores/page.tsx");
  assert.doesNotMatch(page, /text-emerald|text-ink|bg-ink|text-muted|outline-none|focus:border-emerald|components\/state-panel/);
  assert.match(page, /<p className="text-kicker uppercase text-gold-700">Yerli mağazalar<\/p><h1 className="mt-2 font-display text-h1 text-fg">Mağazaları kəşf et<\/h1>/);
  assert.match(page, /className=\{cx\(controlClass\(\), "min-w-0 flex-1"\)\}/);
  assert.match(page, /<button className=\{buttonClass\(\)\}>Axtar<\/button>/);
  assert.match(page, /import \{ EmptyState \} from "@\/components\/ui\/empty-state";/);
  assert.match(page, /<EmptyState className="border-dashed" icon=\{<Store size=\{26\}\/>\} title=\{q \|\| city \? "Uyğun mağaza tapılmadı" : "Hazırda ictimai mağaza yoxdur"\} description=\{/);
  assert.match(page, /grid grid-cols-\[minmax\(0,1fr\)\] gap-4 sm:grid-cols-2 lg:grid-cols-3/, "no overflow at 375 px");
  assert.match(page, /const facts = await loadStoreCardFacts\(prisma, stores\.map\(\(store\) => store\.id\)\);/);
  for (const text of ["Mağaza axtar", "Xəritədə bax", "{stores.length} mağaza", "← Əvvəlki mağazalar", "Daha çox mağaza →", "Bütün uyğun mağazalar göstərildi", "Axtarış sözünü və ya şəhəri dəyişərək yenidən yoxlayın."]) {
    assert.ok(page.includes(text), text);
  }
});
