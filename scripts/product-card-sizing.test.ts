import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PRODUCT_CARD_IMAGE_SIZES, PRODUCT_GRID_CLASS, PRODUCT_GRID_WITH_SIDEBAR_CLASS, PRODUCT_SHELF_TRACK_CLASS } from "../components/product-layout";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

test("one column rule: 2 / 3 (md) / 4 (lg) / 5 (xl); sidebar pages 3 (lg) / 4 (xl) / 5 (2xl)", () => {
  assert.equal(PRODUCT_GRID_CLASS, "grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5");
  assert.equal(PRODUCT_GRID_WITH_SIDEBAR_CLASS, "grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5");
  // Tailwind only scans app/ and components/: the shared class strings must live there.
  assert.match(read("tailwind.config.ts"), /"\.\/components\/\*\*\/\*\.\{ts,tsx\}"/);
});

test("carousel tracks have a fixed width per breakpoint (2.08 / 3 / 4 / 6), never minmax(0, …) that squeezes cards", () => {
  for (const part of [
    "grid-flow-col", "justify-start",
    "auto-cols-[calc((100%_-_1.25rem)/2.08)]", "sm:auto-cols-[calc((100%_-_2rem)/2.15)]",
    "md:auto-cols-[calc((100%_-_2rem)/3)]", "lg:auto-cols-[calc((100%_-_3rem)/4)]", "xl:auto-cols-[calc((100%_-_5rem)/6)]",
  ]) assert.ok(PRODUCT_SHELF_TRACK_CLASS.split(" ").includes(part), part);
  assert.doesNotMatch(PRODUCT_SHELF_TRACK_CLASS, /minmax\(0/);
  const shelf = read("components/home/product-shelf.tsx");
  assert.match(shelf, /className=\{`\$\{PRODUCT_SHELF_TRACK_CLASS\} overflow-x-auto overscroll-x-contain scroll-smooth snap-x snap-mandatory/);
  assert.match(shelf, /aria-label=\{`\$\{title\}: əvvəlki məhsullar`\}/, "arrows kept");
  assert.match(shelf, /aria-label=\{`\$\{title\}: növbəti məhsullar`\}/);
});

test("every product grid uses the shared classes", () => {
  assert.match(read("components/product-grid.tsx"), /<div className=\{PRODUCT_GRID_CLASS\}>/);
  assert.match(read("components/favorites-client.tsx"), /<div className=\{PRODUCT_GRID_CLASS\}>/);
  assert.match(read("app/(customer)/products/(list)/page.tsx"), /className=\{cx\("mt-4 lg:mt-0", PRODUCT_GRID_WITH_SIDEBAR_CLASS\)\}/);
  for (const path of ["components/product-grid.tsx", "components/favorites-client.tsx", "app/(customer)/products/(list)/page.tsx"]) {
    assert.doesNotMatch(read(path), /grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3/, `${path} has no hand-written product grid`);
  }
});

test("card (DESIGN-PRO-1): no frame, the photo fills a rounded square, two name lines, the store may move to its own line", () => {
  const card = read("components/product-card.tsx");
  assert.match(card, /<article className="bagati-product-card group relative flex h-full min-w-0 flex-col" /, "relative contains sr-only text");
  assert.match(card, /className=\{cx\("relative block aspect-square overflow-hidden rounded-card bg-surface-sunken/);
  assert.match(card, /line-clamp-2 rounded-sm text-sm leading-5/, "DESIGN-POLISH-1B: no reserved second line, so no gap under a short name");
  assert.match(card, /<div className="flex w-full min-w-0 flex-wrap items-center /, "a long store name moves to its own line");
  assert.match(card, /sizes=\{PRODUCT_CARD_IMAGE_SIZES\}/);
  assert.match(PRODUCT_CARD_IMAGE_SIZES, /\(min-width: 1280px\)/);
  const image = read("components/product-card-image.tsx");
  assert.equal((image.match(/object-cover/g) ?? []).length, 2, "both images fill the square (owner decision)");
  assert.doesNotMatch(image, /object-contain| p-2/);
});

test("quick add (owner decision): a round 44 px icon on the photo, still called Səbətə əlavə et; same requests and texts", () => {
  const quickAdd = read("components/quick-add-to-cart.tsx");
  assert.match(quickAdd, /<BagIcon size=\{20\} \/><span className="sr-only">\{busy \? "Əlavə olunur…" : "Səbətə əlavə et"\}<\/span><\/button>/);
  assert.match(quickAdd, /grid h-11 w-11 place-items-center rounded-full[^"]*focus-visible:outline-focus/);
  assert.match(quickAdd, /disabled className="[^"]*">Stokda yoxdur<\/button>/, "sold out stays visible as words");
  assert.match(quickAdd, / : "sr-only"\} role="status" aria-live="polite">\{message\}<\/p>/, "the live region is always there");
  assert.match(quickAdd, /fetch\("\/api\/cart\/items", \{ method: "POST"/);
  assert.match(read("components/product-card.tsx"), /<QuickAddToCart productId=\{id\} stock=\{stock\} \/>\s*<\/div>/, "inside the photo box (position: relative)");
});

test("price hierarchy, tokens, one shared skeleton", () => {
  const card = read("components/product-card.tsx");
  assert.match(card, /text-\[1\.0625rem\] font-bold leading-6 tabular-nums tracking-tight sm:text-lg sm:leading-6", discounted \? "text-sale" : "text-fg"\)\}>\s*\{formatPrice\(price\)\}/, "current price strongest; red only when discounted"); // PRICE-SYMBOL-1: always 2 decimals + ₼ via lib/price.ts
  assert.match(card, /<del className="text-\[0\.75rem\] tabular-nums text-fg-muted sm:text-xs">\s*<span className="sr-only">Əvvəlki qiymət: <\/span>/, "old price smaller, struck through, announced");
  assert.match(card, /cx\(photoBadge, discounted \|\| campaignName \? "bg-sale" : "bg-primary"\)/);
  assert.doesNotMatch(card, /font-serif|font-display|bagati-gold-dark|#[0-9A-Fa-f]{6}/, "no serif and no hard-coded colours in the card");
  for (const path of ["app/(customer)/(home)/loading.tsx", "app/(customer)/products/(list)/loading.tsx"]) {
    assert.match(read(path), /<ProductCardSkeleton key=\{index\} \/>/, `${path} uses the shared skeleton`);
  }
  assert.doesNotMatch(read("app/(customer)/(home)/page.tsx"), /function ProductSpotlight/, "the unused second product card is gone");
});
