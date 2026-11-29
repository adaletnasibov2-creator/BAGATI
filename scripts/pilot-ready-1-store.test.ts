/**
 * PILOT-READY-1 items 4 + 6: product page "WhatsApp-da yaz" to the store (store page rules, mobile only, built on the
 * server) and "Mağazanın digər məhsulları" (up to 8 other ACTIVE products of the same, already-eligible store; one
 * indexed query; shared product card and shelf; hidden when empty).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { buildProductWhatsAppUrl, buildWhatsAppUrl } from "../lib/az-phone";
import { PILOT_READY_TEXT } from "../lib/pilot-ready-text";
import { productListCardSelect } from "../lib/product-card-select";
import { loadMoreFromStore, MORE_FROM_STORE_LIMIT, moreFromStoreArgs, moreFromStoreCards } from "../lib/store-more-products";
import { addedVisibleStrings, atItem, itemFiles, read } from "./pilot-ready-1-helpers";

const at = (path: string) => atItem("store", path);
const NOW = new Date("2026-11-30T10:00:00.000Z");
const URL_ = "https://shopbagati.com/products/p1";

test("WhatsApp link: store page rule (valid AZ mobile only), greeting + product name + page link on their own lines", () => {
  const url = buildProductWhatsAppUrl("055 761 43 32", { name: "  Qadın   çantası ", url: URL_ });
  assert.equal(url, `https://wa.me/994557614332?text=${encodeURIComponent(`Salam! Bu məhsulla maraqlanıram:\nQadın çantası\n${URL_}`)}`);
  assert.equal(new URL(url!).searchParams.get("text"), `${PILOT_READY_TEXT.contactWhatsAppGreeting}\nQadın çantası\n${URL_}`);
  // Same number as the store page's button for the same stored phone.
  assert.equal(new URL(url!).pathname, new URL(buildWhatsAppUrl("+994557614332", "X")!).pathname);
  assert.equal(buildProductWhatsAppUrl("+994557614332", { name: "A", url: null }), `https://wa.me/994557614332?text=${encodeURIComponent(`${PILOT_READY_TEXT.contactWhatsAppGreeting}\nA`)}`, "no base URL: no link line");
  assert.equal(buildProductWhatsAppUrl("012 555 12 34", { name: "A", url: URL_ }), null, "landline: no WhatsApp (as on the store page)");
  for (const phone of [null, undefined, "", "abc", "+7 999 123 45 67"]) assert.equal(buildProductWhatsAppUrl(phone, { name: "A", url: URL_ }), null, String(phone));
  assert.equal(new URL(buildProductWhatsAppUrl("0557614332", { name: "x".repeat(300), url: null })!).searchParams.get("text")!.split("\n")[1].length, 120);
});

test("WhatsApp button: built on the server from the public store number; the browser gets only the link; hidden without it", () => {
  const page = at("app/(customer)/products/[productId]/page.tsx");
  assert.match(page, /const storeWhatsAppUrl = buildProductWhatsAppUrl\(product\.store\.contactPhone, \{ name: product\.name, url: productUrl \}\);/);
  assert.match(page, /storeWhatsAppUrl=\{storeWhatsAppUrl\}/);
  assert.equal(page.match(/contactPhone/g)?.length, 3, "type, select, one use: never passed to a component or rendered");
  const storeProp = page.slice(page.indexOf("store={{"), page.indexOf("}}", page.indexOf("store={{")));
  assert.doesNotMatch(storeProp, /contactPhone|phone/i, "the client store object has no phone");
  // The store page shows this same field publicly (no contactEmail anywhere).
  assert.match(read("app/(customer)/stores/[storeId]/page.tsx"), /contactPhone: true,/);
  assert.doesNotMatch(page, /contactEmail/);
  const purchase = at("components/product-variant-purchase.tsx");
  assert.match(purchase, /\{storeWhatsAppUrl && <a href=\{storeWhatsAppUrl\} target="_blank" rel="noopener noreferrer" data-store-whatsapp="" className=\{cx\(buttonClass\(\{ variant: "secondary", size: "md", fullWidth: true \}\), "mt-3"\)\}><MessageCircle aria-hidden="true" size=\{18\}\/>\{PILOT_READY_TEXT\.contactWhatsApp\}<\/a>\}/);
  assert.match(purchase, /storeWhatsAppUrl = null \}: ProductVariantPurchaseProps\)/, "default: no button");
});

test("more from this store: one query, same store, ACTIVE only, not the current product, newest first, at most 8, card columns only", () => {
  const args = moreFromStoreArgs({ storeId: "s1", productId: "p1" }, NOW);
  assert.deepEqual(args.where, { storeId: "s1", status: "ACTIVE", id: { not: "p1" } });
  assert.deepEqual(args.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.equal(args.take, 8);
  assert.equal(MORE_FROM_STORE_LIMIT, 8);
  assert.deepEqual(args.select, productListCardSelect(NOW), "the /products card select (no description, no specs)");
  assert.match(read("prisma/schema.prisma"), /@@index\(\[storeId, status, createdAt\(sort: Desc\), id\(sort: Desc\)\]\)/, "served by the listing index");
  // Store eligibility: only called after the page's own store check for this store.
  const page = at("app/(customer)/products/[productId]/page.tsx");
  const body = page.slice(page.indexOf("export default async function ProductPage"));
  assert.ok(body.indexOf("loadMoreFromStore(prisma, { storeId: product.store.id, productId: product.id }, now)") > body.lastIndexOf("notFound();"));
  assert.ok(body.indexOf("loadMoreFromStore(") > body.indexOf("if (!eligibleStoreIds.has(product.store.id)) notFound();"));
  assert.equal(body.match(/loadMoreFromStore\(/g)?.length, 1);
});

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, storeId: "s1", name: `Məhsul ${id}`, price: new Prisma.Decimal("50.00"), discountPrice: null, images: [`/uploads/vendors/s1/${id}.webp`, `/uploads/vendors/s1/${id}-2.webp`],
  store: { id: "s1", name: "Aysel Home" }, inventory: [{ variantId: null, quantity: 5, reserved: 1 }], variants: [], promotionProducts: [], ...extra,
});

test("cards: the /products list values (discount, stock, in-stock variants); one findMany with the args above", async () => {
  const calls: unknown[] = [];
  const db = { product: { findMany: async (args: unknown) => { calls.push(args); return [
    row("a"),
    row("b", { discountPrice: new Prisma.Decimal("40.00"), images: [] }),
    row("c", { inventory: [], variants: [{ id: "v1", isActive: true, inventory: [{ quantity: 2, reserved: 0 }] }, { id: "v2", isActive: true, inventory: [{ quantity: 1, reserved: 1 }] }] }),
  ] as never; } } };
  const cards = await loadMoreFromStore(db, { storeId: "s1", productId: "p1" }, NOW);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], moreFromStoreArgs({ storeId: "s1", productId: "p1" }, NOW));
  assert.deepEqual(cards, [
    { id: "a", name: "Məhsul a", price: "50.00", originalPrice: null, store: "Aysel Home", storeHref: "/stores/s1", campaignName: null, image: "/uploads/vendors/s1/a.webp", secondaryImage: "/uploads/vendors/s1/a-2.webp", stock: 4 },
    { id: "b", name: "Məhsul b", price: "40.00", originalPrice: "50.00", store: "Aysel Home", storeHref: "/stores/s1", campaignName: null, image: null, secondaryImage: null, stock: 4 },
    { id: "c", name: "Məhsul c", price: "50.00", originalPrice: null, store: "Aysel Home", storeHref: "/stores/s1", campaignName: null, image: "/uploads/vendors/s1/c.webp", secondaryImage: "/uploads/vendors/s1/c-2.webp", stock: 2, variantCount: 1 },
  ]);
  assert.deepEqual(moreFromStoreCards([], NOW), []);
});

test("row: the shared shelf and card, store name as kicker, 'Hamısına bax' to the store page, nothing when empty", () => {
  const section = at("components/store-more-products.tsx");
  assert.match(section, /if \(!cards\.length\) return null;/);
  assert.match(section, /<ProductShelf id="store-more-products" eyebrow=\{storeName\} title=\{PILOT_READY_TEXT\.moreFromStore\} href=\{`\/stores\/\$\{storeId\}`\} actionLabel="Hamısına bax" className="mt-10">/);
  assert.match(section, /<div key=\{card\.id\} className="min-w-0 snap-start">\r?\n\s*<ProductCard /, "the home shelf's card wrapper");
  assert.ok(read("app/(customer)/(home)/page.tsx").includes('actionLabel="Hamısına bax"'), "existing link text");
  const shelf = at("components/home/product-shelf.tsx");
  assert.match(shelf, /className = "container py-8 sm:py-10" \}: ProductShelfProps\)/, "home shelves keep their box");
  assert.match(shelf, /<section className=\{className\} aria-labelledby=\{`\$\{id\}-title`\}>/);
  assert.match(at("app/(customer)/products/[productId]/page.tsx"), /<StoreMoreProducts storeId=\{product\.store\.id\} storeName=\{product\.store\.name\} cards=\{moreFromStore\}\/>/);
});

const FILES = [
  "app/(customer)/products/[productId]/page.tsx", "components/home/product-shelf.tsx", "components/product-variant-purchase.tsx",
  "components/store-more-products.tsx", "lib/az-phone.ts", "lib/store-more-products.ts",
];
/** Not visible text: class lists, the link rel value, and "): Promise" (a TypeScript generic the JSX pattern picks up). */
const CODE = /^(min-w-0 snap-start|mt-3|mt-10|noopener noreferrer|container py-8 sm:py-10|\): Promise)$/;

test("scope and texts: exact files; no new visible words (they come from lib/pilot-ready-text.ts; 'Hamısına bax' exists)", () => {
  assert.deepEqual(itemFiles("store"), [...FILES, "scripts/delivery-location-routes.test.ts", "scripts/pilot-ready-1-store.test.ts"].sort());
  const added = addedVisibleStrings("store", FILES).filter((line) => !CODE.test(line.slice(line.indexOf(": ") + 2)));
  assert.deepEqual(added, ["components/store-more-products.tsx: Hamısına bax"], "the home shelves' existing link text");
});
