/**
 * PILOT-READY-1 items 2 + 3: product page share button and BreadcrumbList JSON-LD (product page and the canonical
 * category page /products?category=). Texts in lib/pilot-ready-text.ts only; no third-party script, no tracking.
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CategoryBreadcrumbs } from "../components/category-breadcrumbs";
import { ProductShareButton } from "../components/product-share-button";
import { categoryBreadcrumbs } from "../lib/category-tree";
import { PILOT_READY_TEXT } from "../lib/pilot-ready-text";
import { cleanShareUrl, productShareLinks, shareProductName } from "../lib/product-share";
import { breadcrumbJsonLd, serializeJsonLd } from "../lib/structured-data";
import { addedVisibleStrings, atItem, itemFiles } from "./pilot-ready-1-helpers";

// The components use the automatic JSX runtime in Next; tsx compiles them with React.createElement.
(globalThis as { React?: typeof React }).React = React;
const h = React.createElement;
const BASE_URL = "https://shopbagati.com";
const at = (path: string) => atItem("share", path);

test("texts: one constants place with exactly the proposed wording", () => {
  assert.deepEqual(PILOT_READY_TEXT, {
    share: "Paylaş",
    shareWhatsApp: "WhatsApp",
    shareTelegram: "Telegram",
    copyLink: "Linki kopyala",
    linkCopied: "Link kopyalandı",
    // STORE-FRONT-1 V15 (owner-approved): the store page's wording; was "WhatsApp-da yaz".
    contactWhatsApp: "WhatsApp ilə yaz",
    contactWhatsAppGreeting: "Salam! Bu məhsulla maraqlanıram:",
    moreFromStore: "Mağazanın digər məhsulları",
    ordersCsv: "Sifarişləri CSV kimi yüklə",
  });
});

test("share links: product name + link only; WhatsApp without a number, Telegram share URL; clean absolute link", () => {
  const url = "https://shopbagati.com/products/p1";
  assert.deepEqual(productShareLinks({ name: "  Qadın   çantası  ", url }), {
    whatsapp: `https://wa.me/?text=${encodeURIComponent("Qadın çantası\nhttps://shopbagati.com/products/p1")}`,
    telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent("Qadın çantası")}`,
  });
  assert.equal(shareProductName("a".repeat(300)).length, 120);
  assert.equal(cleanShareUrl("https://shopbagati.com/products/p1?utm=x#top"), url, "no query, no fragment");
  assert.equal(cleanShareUrl("javascript:alert(1)"), null);
  assert.equal(cleanShareUrl(null), null);
  assert.equal(cleanShareUrl("not a url"), null);
  // A name with & or # cannot break the link: everything after ?text= is one encoded value.
  const tricky = productShareLinks({ name: "A&B #1", url });
  assert.equal(new URL(tricky.whatsapp).searchParams.get("text"), `A&B #1\n${url}`);
  assert.equal(new URL(tricky.telegram).searchParams.get("text"), "A&B #1");
  assert.equal(new URL(tricky.telegram).searchParams.get("url"), url);
});

test("share button: 44 px icon button with an aria-label, closed at first; no script tag, no tracking, no fetch", () => {
  const html = renderToStaticMarkup(h(ProductShareButton, { name: "Çanta", url: "https://shopbagati.com/products/p1" }));
  assert.match(html, /<button[^>]*aria-label="Paylaş"[^>]*title="Paylaş"[^>]*aria-expanded="false"/);
  assert.match(html, /class="grid h-11 w-11 place-items-center rounded-full border border-line bg-white/, "same size and look as the heart");
  assert.doesNotMatch(html, /data-product-share-menu/, "menu closed at first");
  assert.match(html, /<p role="status" aria-live="polite" class="sr-only"><\/p>/, "copy confirmation is announced");
  const source = at("components/product-share-button.tsx");
  assert.doesNotMatch(source, /<script|fetch\(|gtag|fbq|analytics|sendBeacon|localStorage/i);
  assert.match(source, /typeof navigator\.share === "function"/, "Web Share API when available");
  assert.match(source, /error\.name === "AbortError"\) return;/, "cancelling the system sheet does not open the menu");
  assert.match(source, /event\.key === "Escape"\) \{ setOpen\(false\); button\.current\?\.focus\(\); \}/);
  assert.match(source, /target="_blank" rel="noopener noreferrer"/);
  for (const key of ["shareWhatsApp", "shareTelegram", "copyLink", "linkCopied", "share"] as const) assert.ok(source.includes(`T.${key}`), key);
  const purchase = at("components/product-variant-purchase.tsx");
  assert.match(purchase, /<div className="flex shrink-0 items-center gap-2">\r?\n\s*<ProductShareButton name=\{name\} url=\{shareUrl\}\/>\r?\n\s*<FavoriteToggle productId=\{productId\}\/>/);
  assert.match(at("app/(customer)/products/[productId]/page.tsx"), /shareUrl=\{absoluteSiteUrl\(`\/products\/\$\{product\.id\}`\)\}/, "canonical URL from APP_BASE_URL");
});

test("BreadcrumbList: same crumbs as the visible breadcrumb, absolute links, current page without item; none without a base", () => {
  const crumbs = [
    { name: "Ana səhifə", href: "/" },
    { name: "Geyim", href: "/products?category=geyim" },
    { name: "Qadın geyimi", href: "/products?category=qadin-geyimi" },
    { name: "Yay donu </script><script>", href: null },
  ];
  const data = breadcrumbJsonLd(crumbs, BASE_URL);
  assert.deepEqual(data, {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Ana səhifə", item: "https://shopbagati.com/" },
      { "@type": "ListItem", position: 2, name: "Geyim", item: "https://shopbagati.com/products?category=geyim" },
      { "@type": "ListItem", position: 3, name: "Qadın geyimi", item: "https://shopbagati.com/products?category=qadin-geyimi" },
      { "@type": "ListItem", position: 4, name: "Yay donu </script><script>" },
    ],
  });
  const json = serializeJsonLd(data!);
  assert.doesNotMatch(json, /<\/script>/i, "seller text cannot close the script tag");
  assert.deepEqual(JSON.parse(json), data, "valid JSON, same shape");
  assert.equal(breadcrumbJsonLd(crumbs, undefined), null, "no APP_BASE_URL: no absolute URLs, so none");
  assert.equal(breadcrumbJsonLd(crumbs, "ftp://x"), null);
  assert.equal(breadcrumbJsonLd([{ name: "Ana səhifə", href: "/" }], BASE_URL), null, "one crumb is not a trail");
  assert.equal(breadcrumbJsonLd([{ name: "A", href: null }, { name: "B", href: null }], BASE_URL), null, "a middle crumb without a link");
});

test("product page: one crumbs list drives the visible breadcrumb and the JSON-LD; Product JSON-LD unchanged", () => {
  const page = at("app/(customer)/products/[productId]/page.tsx");
  const body = page.slice(page.indexOf("export default async function ProductPage"));
  assert.match(body, /const crumbs: Crumb\[\] = \[\r?\n\s*\{ name: "Ana səhifə", href: "\/" \},/);
  assert.match(body, /publicCategory \? \{ name: publicCategory\.name, href: categoryHref\(publicCategory\.slug\) \} : \{ name: "Məhsullar", href: "\/products" \},/);
  assert.match(body, /\{ name: product\.name, href: null \},/);
  assert.match(body, /\{crumbs\.map\(\(crumb, index\) => <Fragment/);
  assert.match(body, /\{breadcrumbData && <script type="application\/ld\+json" dangerouslySetInnerHTML=\{\{ __html: serializeJsonLd\(breadcrumbData\) \}\}\/>\}/);
  assert.ok(body.indexOf("const breadcrumbData = breadcrumbJsonLd(crumbs);") > body.lastIndexOf("notFound();"));
  assert.match(body, /<script type="application\/ld\+json" dangerouslySetInnerHTML=\{\{ __html: structuredData \}\}\/>/, "Product JSON-LD kept");
  assert.match(body, /const structuredData = serializeJsonLd\(productJsonLd\(\{/);
});

test("category page: the visible breadcrumb gets its BreadcrumbList; previews and /categories do not", () => {
  const crumbs = categoryBreadcrumbs({ name: "Qadın geyimi", slug: "qadin-geyimi" }, { name: "Geyim", slug: "geyim" });
  const previous = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = BASE_URL;
  try {
    const withJson = renderToStaticMarkup(h(CategoryBreadcrumbs, { crumbs, jsonLd: true }));
    const script = withJson.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1];
    assert.ok(script, "JSON-LD rendered");
    assert.deepEqual(JSON.parse(script!), breadcrumbJsonLd(crumbs, BASE_URL));
    assert.match(withJson, /<nav aria-label="Breadcrumb"/);
    assert.doesNotMatch(renderToStaticMarkup(h(CategoryBreadcrumbs, { crumbs })), /ld\+json/, "off by default");
  } finally {
    if (previous === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = previous;
  }
  assert.match(at("app/(customer)/products/(list)/page.tsx"), /<CategoryBreadcrumbs crumbs=\{categoryBreadcrumbs\(selectedCategory\.category, selectedCategory\.parent\)\} className="mb-4" jsonLd \/>/);
  for (const path of ["app/(customer)/categories/page.tsx", "app/storefront-preview/categories/page.tsx"]) assert.doesNotMatch(at(path), /jsonLd/, path);
});

const FILES = [
  "app/(customer)/products/(list)/page.tsx", "app/(customer)/products/[productId]/page.tsx",
  "components/category-breadcrumbs.tsx", "components/product-share-button.tsx", "components/product-variant-purchase.tsx",
  "lib/pilot-ready-text.ts", "lib/product-share.ts", "lib/structured-data.ts",
];
/** Not visible text: class lists, DOM/schema names, the "use client" directive and link rel values. */
const CODE = /^(use client|noopener noreferrer|AbortError|Escape|BreadcrumbList|ListItem|[!a-z0-9\-:[\]_./%(),#&>=+*~ ]+)$/;

test("scope and texts: exact files; the only new visible words are the proposed texts in lib/pilot-ready-text.ts", () => {
  assert.deepEqual(itemFiles("share"), [...FILES, "scripts/pilot-ready-1-share.test.ts", "scripts/seo-1.test.ts"].sort());
  const added = addedVisibleStrings("share", FILES).filter((line) => !CODE.test(line.slice(line.indexOf(": ") + 2)));
  assert.deepEqual(added, [
    "lib/pilot-ready-text.ts: Link kopyalandı",
    "lib/pilot-ready-text.ts: Linki kopyala",
    "lib/pilot-ready-text.ts: Mağazanın digər məhsulları",
    "lib/pilot-ready-text.ts: Paylaş",
    "lib/pilot-ready-text.ts: Salam! Bu məhsulla maraqlanıram:",
    "lib/pilot-ready-text.ts: Sifarişləri CSV kimi yüklə",
    "lib/pilot-ready-text.ts: Telegram",
    "lib/pilot-ready-text.ts: WhatsApp",
    "lib/pilot-ready-text.ts: WhatsApp-da yaz",
  ]);
});
