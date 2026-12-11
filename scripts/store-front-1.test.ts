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
import { STORE_RETURNS_PAGE, storeBreadcrumbs, storeDeliveryLine, storeReturnsHref, storeSinceLine, verifiedSellerLine } from "../lib/storefront-facts";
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
  assert.equal(T.since("noyabr 2026"), "BAGATI-da noyabr 2026-dən"); // V3
  assert.equal(T.call, "Zəng et"); // V4
  assert.equal(T.share, "Paylaş"); // V5
  assert.equal(T.linkCopied, "Link kopyalandı"); // V6
  assert.deepEqual(T.social, { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", website: "Vebsayt" }); // V7
  assert.equal(T.returnsAndPayment, "Qaytarılma və ödəniş"); // V8
  assert.equal(T.verifiedSeller("Aysel MMC"), "Satıcı: Aysel MMC · VÖEN təsdiqlənib"); // V9
  assert.deepEqual(T.socialFields, { instagram: "Instagram profili", facebook: "Facebook səhifəsi", tiktok: "TikTok profili", website: "Vebsayt" }); // V10
  assert.equal(T.socialHint, "@ad və ya tam link yazın, məsələn https://instagram.com/magazaniz"); // V11
  assert.equal(T.socialWrongHost("Instagram"), "Bu link Instagram ünvanı deyil."); // V12
  assert.equal(T.mapWrongHost, "Xəritə linki Google, Yandex, Apple və ya OpenStreetMap ünvanı olmalıdır."); // V13
  assert.equal(T.qrTitle, "Mağaza QR kodu"); // V14
  assert.equal(T.qrDownload, "QR kodu yüklə"); // V14
  assert.equal(T.whatsapp, "WhatsApp ilə yaz"); // V15
  assert.deepEqual(Object.keys(T).sort(), [
    "call", "deliveryFree", "deliveryWithThreshold", "linkCopied", "mapWrongHost", "qrDownload", "qrTitle", "returnsAndPayment",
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
  assert.equal(storeSinceLine(new Date("2026-11-15T10:00:00Z")), "BAGATI-da noyabr 2026-dən");
  assert.equal(storeSinceLine(new Date("2026-01-31T20:30:00Z")), "BAGATI-da fevral 2026-dən", "00:30 on 1 February in Baku");
  assert.equal(storeSinceLine(new Date("2025-12-31T19:59:00Z")), "BAGATI-da dekabr 2025-dən");
  assert.equal(storeSinceLine(new Date("2025-12-31T20:00:00Z")), "BAGATI-da yanvar 2026-dən");
  const all = Array.from({ length: 12 }, (_, month) => storeSinceLine(new Date(Date.UTC(2026, month, 10))));
  assert.deepEqual(all.map((line) => line!.split(" ")[1]), ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"]);
  assert.equal(storeSinceLine(null), null);
  assert.equal(storeSinceLine(new Date("not a date")), null);
});

test("returns card: links to the existing delivery and returns page only when it has returns information", () => {
  assert.equal(STORE_RETURNS_PAGE, "/delivery-returns");
  assert.ok(read("app/(customer)/delivery-returns/page.tsx").includes("settings.returnsInfo"), "the target page exists and shows returnsInfo");
  assert.equal(storeReturnsHref("14 gün ərzində qaytarmaq olar."), "/delivery-returns");
  for (const empty of ["", "   ", null, undefined]) assert.equal(storeReturnsHref(empty), null, String(empty));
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

test("trust strip: three cards when all facts exist, nothing at all when none do, no empty card", async () => {
  const StorefrontTrust = await loadTrust();
  const full = renderToStaticMarkup(h(StorefrontTrust, { info: {
    delivery: "Pulsuz çatdırılma", returnsHref: "/delivery-returns", returnsLabel: STOREFRONT_TEXT.returnsAndPayment, verifiedSeller: "Satıcı: A MMC · VÖEN təsdiqlənib",
  } }));
  assert.match(full, /data-store-trust-delivery=""[\s\S]*Pulsuz çatdırılma/);
  assert.match(full, /<a (?=[^>]*data-store-trust-returns="")(?=[^>]*href="\/delivery-returns")[^>]*>[\s\S]*Qaytarılma və ödəniş/);
  assert.match(full, /data-store-trust-seller=""[\s\S]*VÖEN təsdiqlənib/);
  assert.match(full, /grid-cols-\[minmax\(0,1fr\)\]/, "one column on phones without overflow");
  const none = renderToStaticMarkup(h(StorefrontTrust, { info: { delivery: null, returnsHref: null, returnsLabel: STOREFRONT_TEXT.returnsAndPayment, verifiedSeller: null } }));
  assert.equal(none, "");
  const onlyDelivery = renderToStaticMarkup(h(StorefrontTrust, { info: { delivery: "Pulsuz çatdırılma", returnsHref: null, returnsLabel: STOREFRONT_TEXT.returnsAndPayment, verifiedSeller: null } }));
  assert.doesNotMatch(onlyDelivery, /Qaytarılma|Satıcı:|data-store-trust-returns|data-store-trust-seller/);
});

test("store page: trust strip under the header from the store's own fields; since line in the header", async () => {
  const page = read("app/(customer)/stores/[storeId]/page.tsx");
  for (const field of ["deliveryFee: true,", "freeDeliveryThreshold: true,", "createdAt: true,"]) assert.ok(page.includes(field), field);
  assert.match(page, /delivery: storeDeliveryLine\(store\.deliveryFee, store\.freeDeliveryThreshold\),/);
  assert.match(page, /returnsHref: storeReturnsHref\(siteSettings\.returnsInfo\),/);
  assert.match(page, /since: storeSinceLine\(store\.createdAt\),/);
  assert.ok(page.indexOf("<StorefrontTrust") > page.indexOf("} satisfies StorefrontBrand}/>"), "after the header");
  const StorefrontBranding = await loadBranding();
  const base = { id: "s1", name: "Mağaza", logoUrl: null, bannerUrl: null, theme: "forest", cityName: "Bakı", whatsappUrl: null, sellerVerified: false, hasAbout: false, productCount: 1 };
  assert.match(renderToStaticMarkup(h(StorefrontBranding, { store: { ...base, since: "BAGATI-da noyabr 2026-dən" } })), /data-store-since=""[\s\S]*BAGATI-da noyabr 2026-dən/);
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
