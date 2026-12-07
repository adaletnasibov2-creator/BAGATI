/**
 * SEARCH-QUALITY-1 unit tests (no database): folding, words, endings, the shared where builder evaluated on in-memory
 * rows for every input of the Phase 0 table (§2), the migration's translate() lists pinned to the TS table, the
 * "Ən uyğun" segments and cursor paging (page size 2, forwards and backwards, small scan cap), the typo fallback's
 * pg_trgm check, the /products sort default, the approved texts and the source pins of every search entry point.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import {
  escapeSearchLike,
  foldSearchText,
  SEARCH_FOLD_TABLE,
  SEARCH_MAX_TOKENS,
  searchTokens,
  searchTokenVariants,
  stemSearchToken,
} from "../lib/search-fold";
import {
  matchingBrandIds,
  matchingCategoryIds,
  productSearchWhere,
  relevanceBucketConditions,
  relevanceSearchKey,
  relevanceSegments,
  type SearchNameLookup,
} from "../lib/product-search-where";
import {
  decodeProductCatalogCursor,
  encodeProductCatalogCursor,
  findPublicProductCatalogPage,
  publicProductCatalogCandidateWhere,
  type PublicProductCatalogCandidate,
  type PublicProductCatalogClient,
} from "../lib/public-product-catalog";
import { defaultCatalogSort, normalizeProductCatalogSort, normalizeSearchCatalogSort } from "../lib/catalog-sort";
import { catalogHref, catalogListIndexing, SEARCH_QUALITY_TEXTS } from "../lib/catalog-filters";
import { normalizePublicSearchTerm, PRODUCT_SEARCH_MAX_LENGTH } from "../lib/search-term";
import { findSimilarProductIds, pgTrgmAvailable, setPgTrgmAvailableForTests } from "../lib/product-search-fuzzy";
import { adminProductSearchWhere } from "../lib/admin-list-where";
import { productExportWhere } from "../lib/admin-products-export";

const root = join(__dirname, "..");
const source = (path: string) => readFileSync(join(root, path), "utf8");

// ---------- a tiny evaluator for the Prisma where shapes the builder produces ----------
type Row = { id: string; createdAt: Date; name: string; searchName: string; searchText: string; categoryId: string | null; brandId: string | null };
const unescape = (value: string) => value.replace(/\\([\\%_])/g, "$1");
function compare(left: unknown, right: unknown): number {
  const a = left instanceof Date ? left.getTime() : left as string;
  const b = right instanceof Date ? right.getTime() : right as string;
  return a < b ? -1 : a > b ? 1 : 0;
}
function fieldMatches(value: unknown, condition: unknown): boolean {
  if (condition === null || typeof condition !== "object" || condition instanceof Date) return compare(value, condition) === 0;
  const c = condition as Record<string, unknown>;
  if ("equals" in c && compare(value, c.equals) !== 0) return false;
  if ("in" in c && !(c.in as unknown[]).includes(value)) return false;
  if ("contains" in c && !(typeof value === "string" && value.includes(unescape(c.contains as string)))) return false;
  if ("startsWith" in c && !(typeof value === "string" && value.startsWith(unescape(c.startsWith as string)))) return false;
  if ("gt" in c && !(compare(value, c.gt) > 0)) return false;
  if ("lt" in c && !(compare(value, c.lt) < 0)) return false;
  return true;
}
function matches(where: Prisma.ProductWhereInput | undefined, row: Row): boolean {
  if (!where) return true;
  for (const [key, condition] of Object.entries(where)) {
    if (condition === undefined) continue;
    const parts = (Array.isArray(condition) ? condition : [condition]) as Prisma.ProductWhereInput[];
    if (key === "AND") { if (!parts.every((part) => matches(part, row))) return false; continue; }
    if (key === "OR") { if (!parts.some((part) => matches(part, row))) return false; continue; }
    if (key === "NOT") { if (parts.some((part) => matches(part, row))) return false; continue; }
    if (!(key in row)) throw new Error(`evaluator: unsupported field ${key}`);
    if (!fieldMatches(row[key as keyof Row], condition)) return false;
  }
  return true;
}

let seq = 0;
function row(name: string, extra: { sku?: string; description?: string; categoryId?: string; brandId?: string; minutesAgo?: number } = {}): Row {
  seq += 1;
  return {
    id: `p${String(seq).padStart(3, "0")}`,
    createdAt: new Date(Date.UTC(2026, 11, 1, 12, 0) - (extra.minutesAgo ?? seq) * 60_000),
    name,
    searchName: foldSearchText(name),
    // Same as the trigger: concat_ws(' ', name, sku, left(description, 1000)), folded.
    searchText: foldSearchText([name, extra.sku, extra.description?.slice(0, 1000)].filter((part) => part !== undefined && part !== null).join(" ")),
    categoryId: extra.categoryId ?? null,
    brandId: extra.brandId ?? null,
  };
}

const lookup: SearchNameLookup = {
  categories: [
    { id: "cat-geyim", parentId: null, folded: foldSearchText("Geyim") },
    { id: "cat-koynek", parentId: "cat-geyim", folded: foldSearchText("Köynəklər") },
    { id: "cat-sviter", parentId: "cat-geyim", folded: foldSearchText("Sviterlər") },
    { id: "cat-sirniyyat", parentId: null, folded: foldSearchText("Şirniyyat") },
  ],
  brands: [{ id: "brand-nike", folded: foldSearchText("Nike") }],
};

const catalog: Row[] = [
  row("Köynək", { sku: "koy-001" }),
  row("Qara köynək", { description: "Pambıq, kişi üçün" }),
  row("Ağ kişi köynəyi", { brandId: "brand-nike" }),
  row("KÖYNƏK QADIN"),
  row("Uşaq köynəkləri dəsti"),
  row("Yun kofta", { categoryId: "cat-sviter" }),
  row("Şirniyyat dəsti"),
  row("Qış çəkməsi"),
  row("Çəkmə dəri"),
  row("İlıq şərf"),
  row("ILIQ ŞAL"),
  row("iPhone 15 qabı", { sku: "ip15-case" }),
  row("İPHONE kabel"),
  row("Qırmızı don", { description: "köynək kimi geyilir" }),
  row("Sadə don", { categoryId: "cat-koynek" }),
];
const found = (q: string, options: { fields?: "name" | "catalog"; lookup?: SearchNameLookup } = { fields: "catalog", lookup }) => {
  const where = productSearchWhere(q, options);
  return catalog.filter((product) => matches(where ?? undefined, product)).map((product) => product.name).sort();
};
const sorted = (names: string[]) => [...names].sort();

// ---------- folding ----------
test("fold: Azerbaijani letters, both cases, locale-free, İ / combining dot, spaces", () => {
  assert.equal(foldSearchText("Köynək"), "koynek");
  assert.equal(foldSearchText("KÖYNƏK"), "koynek");
  assert.equal(foldSearchText("ŞİRNİYYAT"), "sirniyyat");
  assert.equal(foldSearchText("Çəkmə"), "cekme");
  assert.equal(foldSearchText("Ağac ĞAĞA"), "agac gaga");
  assert.equal(foldSearchText("İlıq ILIQ ılıq iliq"), "iliq iliq iliq iliq");
  // What PostgreSQL / ICU lower() can leave for "İ": "i" + U+0307. The table removes the dot.
  assert.equal(foldSearchText("i\u0307phone"), "iphone");
  // Decomposed input (C + combining cedilla) is composed first (NFC), then folded.
  assert.equal(foldSearchText("C\u0327əkmə"), "cekme");
  assert.equal(foldSearchText("  köynək \u00A0\t qara  "), "koynek qara");
  assert.equal(foldSearchText(null), "");
  assert.equal(foldSearchText(""), "");
});

test("fold table: one constant, removed characters last, every `from` is one character", () => {
  assert.ok(SEARCH_FOLD_TABLE.every(([from]) => [...from].length === 1));
  const firstRemoved = SEARCH_FOLD_TABLE.findIndex(([, to]) => to === "");
  assert.ok(firstRemoved > 0 && SEARCH_FOLD_TABLE.slice(firstRemoved).every(([, to]) => to === ""));
  assert.ok(SEARCH_FOLD_TABLE.slice(0, firstRemoved).every(([, to]) => [...to].length === 1));
  assert.equal(new Set(SEARCH_FOLD_TABLE.map(([from]) => from)).size, SEARCH_FOLD_TABLE.length);
});

test("migration: bagati_search_fold translate() lists equal SEARCH_FOLD_TABLE (pin)", () => {
  const sql = source("prisma/migrations/20261202120000_product_search_text/migration.sql");
  const match = /translate\(normalize\(coalesce\(value, ''\), NFC\),\r?\n\s*U&'([^']*)',\r?\n\s*U&'([^']*)'\)\), '\\s\+', ' ', 'g'\)\)/.exec(sql);
  assert.ok(match, "translate() call not found");
  const decode = (value: string) => value.replace(/\\([0-9A-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  assert.equal(decode(match[1]), SEARCH_FOLD_TABLE.map(([from]) => from).join(""));
  assert.equal(decode(match[2]), SEARCH_FOLD_TABLE.map(([, to]) => to).join(""));
  assert.doesNotMatch(match[1] + match[2], /[^\\0-9A-F]/, "only \\XXXX escapes");
});

test("migration: additive, trigger like listPrice, set-based backfill, no extension", () => {
  const sql = source("prisma/migrations/20261202120000_product_search_text/migration.sql");
  assert.match(sql, /ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "searchName" TEXT;/);
  assert.match(sql, /ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "searchText" TEXT;/);
  assert.match(sql, /NEW\."searchText" := bagati_search_fold\(concat_ws\(' ', NEW\."name", NEW\."sku", left\(NEW\."description", 1000\)\)\);/);
  assert.match(sql, /BEFORE INSERT OR UPDATE OF "name", "sku", "description", "searchName", "searchText" ON "Product"\r?\n\s*FOR EACH ROW EXECUTE FUNCTION bagati_product_search_text\(\);/);
  assert.match(sql, /UPDATE "Product" SET\r?\n\s*"searchName" = bagati_search_fold\("name"\),\r?\n\s*"searchText" = bagati_search_fold\(concat_ws\(' ', "name", "sku", left\("description", 1000\)\)\)\r?\n\s*WHERE "searchName" IS NULL OR "searchText" IS NULL;/);
  const statements = sql.split(/\r?\n/).filter((line) => !line.trimStart().startsWith("--")).join("\n");
  assert.doesNotMatch(statements, /\b(DROP TABLE|DROP COLUMN|EXTENSION|unaccent|LOOP)\b/i);
  const schema = source("prisma/schema.prisma");
  assert.match(schema, /searchName\s+String\?\r?\n/);
  assert.match(schema, /searchText\s+String\?\r?\n/);
});

// ---------- words ----------
test("words: endings, k/q forms, any order, %/_ only, max words, 120-character limit", () => {
  assert.equal(stemSearchToken("koynekler"), "koynek");
  assert.equal(stemSearchToken("koynekleri"), "koynek");
  assert.equal(stemSearchToken("sviterler"), "sviter");
  assert.equal(stemSearchToken("kisi"), "kisi"); // stem would be shorter than 4 letters
  assert.equal(stemSearchToken("koy-001"), "koy-001"); // not letters only
  assert.deepEqual(searchTokenVariants("koynek"), ["koynek", "koyney"]);
  assert.deepEqual(searchTokenVariants("ayaq"), ["ayaq", "ayag"]);
  assert.deepEqual(searchTokenVariants("kek"), ["kek"]);
  assert.deepEqual(searchTokens("Köynəklər").tokens.map((token) => token.stem), ["koynek"]);
  assert.deepEqual(searchTokens("köynək  qara").tokens.map((token) => token.stem), ["koynek", "qara"]);
  assert.deepEqual(searchTokens("köynək  qara").folded, "koynek qara");
  assert.equal(searchTokens("%").tokens.length, 0);
  assert.equal(searchTokens("_").tokens.length, 0);
  assert.equal(searchTokens("% _ -").tokens.length, 0);
  assert.deepEqual(searchTokens("50%_endirim").tokens.map((token) => token.folded), ["50", "endirim"]);
  assert.equal(searchTokens("a b c d e f g h i j").tokens.length, SEARCH_MAX_TOKENS);
  assert.equal(normalizePublicSearchTerm("k".repeat(121), PRODUCT_SEARCH_MAX_LENGTH).tooLong, true);
  assert.equal(normalizePublicSearchTerm("k".repeat(120), PRODUCT_SEARCH_MAX_LENGTH).value?.length, 120);
  assert.equal(escapeSearchLike("50%_a\\b"), "50\\%\\_a\\\\b");
});

// ---------- every row of Phase 0 §2 ----------
test("§2 inputs: what the shared where finds (buyer pages: folded name + SKU + description, category / brand names)", () => {
  const koynek = ["Köynək", "Qara köynək", "Ağ kişi köynəyi", "KÖYNƏK QADIN", "Uşaq köynəkləri dəsti", "Qırmızı don", "Sadə don"];
  for (const q of ["koynek", "Köynək", "KÖYNƏK", "köynəklər", "koynekler", "köyn"]) assert.deepEqual(found(q), sorted(koynek), q);
  assert.deepEqual(found("köynək qara"), ["Qara köynək"]);
  assert.deepEqual(found("qara köynək"), ["Qara köynək"]);
  assert.deepEqual(found("Koynak"), [], "typo: no plain match (the pg_trgm fallback handles it)");
  assert.deepEqual(found("kynek"), [], "typo: no plain match");
  assert.deepEqual(found("kofta"), ["Yun kofta"]);
  for (const q of ["iliq", "ILIQ", "ılıq", "İlıq"]) assert.deepEqual(found(q), sorted(["İlıq şərf", "ILIQ ŞAL"]), q);
  for (const q of ["iphone", "İPHONE", "IPHONE"]) assert.deepEqual(found(q), sorted(["iPhone 15 qabı", "İPHONE kabel"]), q);
  for (const q of ["sirniyyat", "Şirniyyat"]) assert.deepEqual(found(q), ["Şirniyyat dəsti"], q);
  for (const q of ["cekme", "Çəkmə"]) assert.deepEqual(found(q), sorted(["Çəkmə dəri", "Qış çəkməsi"]), q);
  assert.deepEqual(found("Nike"), ["Ağ kişi köynəyi"], "brand name");
  assert.deepEqual(found("koy-001"), ["Köynək"], "SKU");
  assert.deepEqual(found("ip15"), ["iPhone 15 qabı"], "part of a SKU");
  assert.deepEqual(found("Sviterlər"), ["Yun kofta"], "category name");
  assert.deepEqual(found("geyim"), sorted(["Yun kofta", "Sadə don"]), "a top-level category brings its subcategories");
  assert.deepEqual(found("%"), [], "% is no search word: matches nothing");
  assert.deepEqual(found("_"), []);
  assert.equal(productSearchWhere(""), null);
  assert.equal(productSearchWhere("   "), null);
});

test("§2 inputs: name-only fields (the APIs) and no lookup (seller / admin)", () => {
  assert.deepEqual(found("koynek", { fields: "name" }), sorted(["Köynək", "Qara köynək", "Ağ kişi köynəyi", "KÖYNƏK QADIN", "Uşaq köynəkləri dəsti"]));
  assert.deepEqual(found("koy-001", { fields: "name" }), []);
  assert.deepEqual(found("Nike", { fields: "catalog" }), [], "no lookup: brand names are not matched");
  const where = JSON.stringify(productSearchWhere("koynek", { fields: "catalog" }));
  assert.doesNotMatch(where, /insensitive|"name"|"description"|"sku"/, "only the folded columns, plain LIKE");
});

test("category / brand lookup: word start only, 3+ letters, children of a top-level", () => {
  assert.deepEqual(matchingCategoryIds(lookup, ["koynek", "koyney"]), ["cat-koynek"]);
  assert.deepEqual(matchingCategoryIds(lookup, ["ey"]), []);
  assert.deepEqual(matchingCategoryIds(lookup, ["eyim"]), [], "inside a word, not at its start");
  assert.deepEqual(matchingCategoryIds(lookup, ["gey"]).sort(), ["cat-geyim", "cat-koynek", "cat-sviter"]);
  assert.deepEqual(matchingBrandIds(lookup, ["nik"]), ["brand-nike"]);
  assert.deepEqual(matchingCategoryIds(undefined, ["koynek"]), []);
});

// ---------- "Ən uyğun" ----------
test("relevance buckets: exact > starts with > word start > inside the name > the rest; exclusive", () => {
  const search = searchTokens("koynek");
  const segments = relevanceSegments(search);
  const bucketOf = (product: Row) => segments.findIndex((segment) => matches(segment, product));
  const hits = catalog.filter((product) => matches(productSearchWhere("koynek", { fields: "catalog", lookup })!, product));
  const byName = Object.fromEntries(hits.map((product) => [product.name, bucketOf(product)]));
  assert.deepEqual(byName, {
    "Köynək": 0,
    "KÖYNƏK QADIN": 1,
    "Qara köynək": 2,
    "Ağ kişi köynəyi": 2,
    "Uşaq köynəkləri dəsti": 2,
    "Qırmızı don": 4,
    "Sadə don": 4,
  });
  for (const product of hits) assert.equal(segments.filter((segment) => matches(segment, product)).length, 1, `${product.name} in exactly one bucket`);
  assert.equal(relevanceBucketConditions(search).length, 5);
  // "köynəklər": exact on the stem, starts-with on the full folded word too.
  const plural = relevanceSegments(searchTokens("köynəklər"));
  assert.equal(plural.findIndex((segment) => matches(segment, catalog[0])), 0);
  // in-stock split: 10 segments, in stock first.
  const inStock = { id: { in: ["p001"] } } as Prisma.ProductWhereInput;
  assert.equal(relevanceSegments(search, inStock).length, 10);
});

test("relevance search key: same for equal searches, different otherwise", () => {
  assert.equal(relevanceSearchKey("Köynəklər"), relevanceSearchKey("koynek"));
  assert.notEqual(relevanceSearchKey("koynek"), relevanceSearchKey("kofta"));
  assert.match(relevanceSearchKey("x"), /^[0-9a-f]{8}$/);
});

test("relevance cursor: round trip; bad segment / key / time are rejected", () => {
  const createdAt = new Date("2026-12-01T10:00:00.000Z");
  const encoded = encodeProductCatalogCursor({ sort: "relevance", segment: 3, createdAt, id: "p1", searchKey: "0a1b2c3d" }, "after");
  assert.deepEqual(decodeProductCatalogCursor(encoded), { cursor: { sort: "relevance", segment: 3, createdAt, id: "p1", searchKey: "0a1b2c3d" }, direction: "after", recovery: false });
  const raw = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const ok = { s: "relevance", d: "after", b: 0, t: createdAt.toISOString(), i: "p1", h: "0a1b2c3d", r: false };
  assert.ok(decodeProductCatalogCursor(raw(ok)));
  assert.equal(decodeProductCatalogCursor(raw({ ...ok, b: 10 })), null);
  assert.equal(decodeProductCatalogCursor(raw({ ...ok, b: -1 })), null);
  assert.equal(decodeProductCatalogCursor(raw({ ...ok, b: 1.5 })), null);
  assert.equal(decodeProductCatalogCursor(raw({ ...ok, h: "XYZ" })), null);
  assert.equal(decodeProductCatalogCursor(raw({ ...ok, t: "yesterday" })), null);
});

// ---------- the bucket walk in findPublicProductCatalogPage (fake client, in-memory rows) ----------
function store(): PublicProductCatalogCandidate["store"] {
  return {
    id: "store", status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false, city: { isActive: true },
    vendor: { user: { isActive: true }, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Seller", voen: "1234567890", legalAddress: null },
    subscription: { status: "ACTIVE", currentPeriodStart: null, currentPeriodEnd: null, plan: { isActive: true, slug: "basic" } },
  } as PublicProductCatalogCandidate["store"];
}
function fakeClient(rows: Row[], calls: { n: number }): PublicProductCatalogClient<{ id: string }> {
  return {
    async findCandidates({ where, orderBy, take }) {
      calls.n += 1;
      // AND[0] is the public base filter (status, store eligibility): evaluated by the real code elsewhere; here every
      // row is public, so only the search condition inside it plus the segment and cursor parts are evaluated.
      const [base, ...rest] = (where.AND as Prisma.ProductWhereInput[]);
      const search = ((base as Prisma.ProductWhereInput).AND as Prisma.ProductWhereInput[] | undefined) ?? [];
      const ascending = (orderBy[0] as Record<string, string>).createdAt === "asc";
      return rows
        .filter((product) => search.every((part) => matches(part, product)) && rest.every((part) => matches(part, product)))
        .sort((a, b) => (compare(a.createdAt, b.createdAt) || compare(a.id, b.id)) * (ascending ? 1 : -1))
        .slice(0, take)
        .map((product) => ({ id: product.id, status: "ACTIVE", name: product.name, createdAt: product.createdAt, store: store() }));
    },
    async findRecords(ids) { return ids.map((id) => ({ id })); },
  };
}

test("relevance paging: page size 2 forwards and backwards, no duplicate, no gap, same order as the reference", async () => {
  const q = "koynek";
  const filters = { query: q, searchFields: "catalog" as const, searchLookup: lookup };
  const segments = relevanceSegments(searchTokens(q));
  const hits = catalog.filter((product) => matches(productSearchWhere(q, { fields: "catalog", lookup })!, product));
  const reference = [...hits].sort((a, b) => segments.findIndex((s) => matches(s, a)) - segments.findIndex((s) => matches(s, b))
    || compare(b.createdAt, a.createdAt) || compare(b.id, a.id)).map((product) => product.id);
  assert.equal(reference.length, 7);

  for (const scan of [{ batchSize: 100, maxScanRows: 500 }, { batchSize: 1, maxScanRows: 1 }, { batchSize: 2, maxScanRows: 3 }]) {
    const calls = { n: 0 };
    const client = fakeClient(catalog, calls);
    let cursor: string | undefined;
    const seenForward: string[] = [];
    let last: Awaited<ReturnType<typeof findPublicProductCatalogPage<{ id: string }>>> | null = null;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await findPublicProductCatalogPage(client, filters, { sort: "relevance", limit: 2, paginate: true, ...scan, ...(cursor ? { cursor } : {}) });
      seenForward.push(...page.items.map((item) => item.id));
      if (page.items.length) last = page;
      if (!page.hasNext) break;
      cursor = page.nextCursor!;
    }
    assert.deepEqual(seenForward, reference, `forwards ${JSON.stringify(scan)}`);
    // Backwards from the last page with items, through "previous" links, back to the first product.
    const seenBackward: string[] = last!.items.map((item) => item.id);
    let back = last!;
    for (let guard = 0; guard < 50 && back.hasPrevious && back.previousCursor; guard += 1) {
      back = await findPublicProductCatalogPage(client, filters, { sort: "relevance", limit: 2, paginate: true, ...scan, cursor: back.previousCursor });
      seenBackward.unshift(...back.items.map((item) => item.id));
    }
    assert.deepEqual(seenBackward, reference, `backwards ${JSON.stringify(scan)}`);
  }
});

test("relevance paging: a cursor of another search is invalid; newest without a search is one segment (unchanged)", async () => {
  const client = fakeClient(catalog, { n: 0 });
  const first = await findPublicProductCatalogPage(client, { query: "koynek", searchFields: "catalog" }, { sort: "relevance", limit: 2, paginate: true });
  assert.ok(first.nextCursor);
  await assert.rejects(
    findPublicProductCatalogPage(client, { query: "kofta", searchFields: "catalog" }, { sort: "relevance", limit: 2, paginate: true, cursor: first.nextCursor! }),
    /PUBLIC_PRODUCT_CATALOG_CURSOR_INVALID/,
  );
  // "newest" with a search: no segment conditions are added (one AND part after the base filter at most: the cursor).
  const calls: Prisma.ProductWhereInput[] = [];
  const spy: PublicProductCatalogClient<{ id: string }> = {
    async findCandidates(query) { calls.push(query.where); return []; },
    async findRecords() { return []; },
  };
  await findPublicProductCatalogPage(spy, { query: "koynek", searchFields: "catalog" }, { sort: "newest", limit: 2, paginate: true });
  assert.equal(calls.length, 1);
  assert.equal((calls[0].AND as unknown[]).length, 1);
  // "relevance" walks the 5 segments when nothing matches (no stock fields on this client).
  calls.length = 0;
  await findPublicProductCatalogPage(spy, { query: "koynek", searchFields: "catalog" }, { sort: "relevance", limit: 2, paginate: true });
  assert.equal(calls.length, 5);
});

test("catalog where: the search is one AND part with the folded columns; price / stock / ids stay as before", () => {
  const where = publicProductCatalogCandidateWhere({ query: "Köynək qara", searchFields: "catalog", onlyIds: ["a"] });
  const json = JSON.stringify(where);
  assert.match(json, /"searchText":\{"contains":"koynek"\}/);
  assert.match(json, /"searchText":\{"contains":"koyney"\}/);
  assert.match(json, /"searchText":\{"contains":"qara"\}/);
  assert.match(json, /"id":\{"in":\["a"\]\}/);
  assert.doesNotMatch(json, /"(name|description|sku)":\{"contains"/);
  assert.doesNotMatch(json, /"search(Text|Name)":\{"contains":"[^"]*","mode"/);
  assert.equal(where.OR, undefined);
  // One clock for both: the store filter holds "now", and two calls with their own clock sometimes differed by 1 ms.
  const now = new Date("2026-12-01T10:00:00.000Z");
  assert.equal(JSON.stringify(publicProductCatalogCandidateWhere({}, now)), JSON.stringify(publicProductCatalogCandidateWhere({ query: "" }, now)));
});

// ---------- sorts, links, texts ----------
test("/products sort: relevance is the default only with a search word; other pages never get it", () => {
  assert.equal(normalizeSearchCatalogSort(undefined, true), "relevance");
  assert.equal(normalizeSearchCatalogSort("", true), "relevance");
  assert.equal(normalizeSearchCatalogSort("bogus", true), "relevance");
  assert.equal(normalizeSearchCatalogSort("newest", true), "newest");
  assert.equal(normalizeSearchCatalogSort("price_asc", true), "price_asc");
  assert.equal(normalizeSearchCatalogSort("relevance", false), "newest");
  assert.equal(normalizeSearchCatalogSort("", false), "newest");
  assert.equal(normalizeProductCatalogSort("relevance"), "newest");
  assert.equal(defaultCatalogSort(true), "relevance");
  const filters = { minPrice: null, maxPrice: null, inStock: false };
  assert.equal(catalogHref({ q: "koynek", sort: "relevance", filters }), "/products?q=koynek");
  assert.equal(catalogHref({ q: "koynek", sort: "newest", filters }), "/products?q=koynek&sort=newest");
  assert.equal(catalogHref({ sort: "newest", filters }), "/products");
  assert.equal(catalogListIndexing({ q: "koynek", sort: "relevance", filters }), "search");
  assert.equal(catalogListIndexing({ sort: "newest", filters }), "plain");
});

test("approved texts T1 / T2 (exact)", () => {
  assert.equal(SEARCH_QUALITY_TEXTS.sortRelevance, "Ən uyğun");
  assert.equal(SEARCH_QUALITY_TEXTS.similarHeading("Koynak"), "“Koynak” üçün dəqiq nəticə tapılmadı. Oxşar məhsullar:");
});

// ---------- typo fallback: pg_trgm check ----------
test("pg_trgm check: answer cached, failure = false and not cached, override for tests", async () => {
  setPgTrgmAvailableForTests(null);
  let queries = 0;
  const yes = { $queryRaw: async () => { queries += 1; return [{ ok: true }]; } } as never;
  assert.equal(await pgTrgmAvailable(yes, 1_000), true);
  assert.equal(await pgTrgmAvailable(yes, 2_000), true);
  assert.equal(queries, 1, "cached");
  setPgTrgmAvailableForTests(null);
  const broken = { $queryRaw: async () => { throw new Error("boom"); } } as never;
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await pgTrgmAvailable(broken, 1_000), false); } finally { console.warn = warn; }
  assert.equal(await pgTrgmAvailable(yes, 1_000), true, "the failure was not cached");
  setPgTrgmAvailableForTests(null);
});

test("similar ids: [] without pg_trgm, without words, or on error; ids in the database's order otherwise", async () => {
  let transactions = 0;
  const db = (result: unknown) => ({
    $queryRaw: async () => [{ ok: true }],
    $executeRaw: () => Promise.resolve(0),
    $transaction: async () => { transactions += 1; if (result instanceof Error) throw result; return [0, result]; },
  }) as never;
  setPgTrgmAvailableForTests(false);
  assert.deepEqual(await findSimilarProductIds(db([{ id: "x" }]), "Koynak"), []);
  assert.equal(transactions, 0, "no query without pg_trgm");
  setPgTrgmAvailableForTests(true);
  assert.deepEqual(await findSimilarProductIds(db([{ id: "b" }, { id: "a" }]), "Koynak"), ["b", "a"]);
  assert.deepEqual(await findSimilarProductIds(db([{ id: "x" }]), "%"), []);
  assert.deepEqual(await findSimilarProductIds(db([{ id: "x" }]), "ab"), [], "fewer than 3 letters");
  const warn = console.warn; console.warn = () => {};
  try { assert.deepEqual(await findSimilarProductIds(db(new Error("42883")), "Koynak"), []); } finally { console.warn = warn; }
  setPgTrgmAvailableForTests(null);
});

// ---------- admin / seller ----------
test("admin list + export share one search: folded product text OR escaped store name", () => {
  const where = JSON.stringify(adminProductSearchWhere("Köynək"));
  assert.match(where, /"searchText":\{"contains":"koynek"\}/);
  assert.match(where, /"store":\{"name":\{"contains":"Köynək","mode":"insensitive"\}\}/);
  assert.equal(JSON.stringify(productExportWhere({ q: "Köynək" })), where);
  assert.match(JSON.stringify(adminProductSearchWhere("50%")), /"contains":"50\\\\%","mode":"insensitive"/);
});

// ---------- source pins ----------
function filesUnder(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(join(root, path)).isDirectory() ? filesUnder(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("pins: the folded columns are read only by the search modules and never written by the app", () => {
  const readers = new Set(["lib/product-search-where.ts", "lib/product-search-fuzzy.ts"]);
  for (const file of ["app", "lib", "components"].flatMap(filesUnder)) {
    // Code only: comment lines (//, /*, *) may name the columns.
    const code = source(file).split(/\r?\n/).filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join("\n");
    if (/\bsearch(Name|Text)\b/.test(code)) assert.ok(readers.has(file), `${file} uses searchName/searchText`);
  }
});

test("pins: every product search entry point uses the shared builder (no ILIKE on name / description / sku)", () => {
  const catalogLib = source("lib/public-product-catalog.ts");
  assert.match(catalogLib, /productSearchWhere\(filters\.query, \{ fields: filters\.searchFields === "catalog" \? "catalog" : "name", lookup: filters\.searchLookup \}\)/);
  assert.doesNotMatch(catalogLib, /mode: "insensitive"/);
  const storePage = source("app/(customer)/stores/[storeId]/page.tsx");
  assert.match(storePage, /productSearchWhere\(query, \{ fields: "catalog", lookup: await loadSearchNameLookup\(prisma\) \}\)/);
  assert.match(storePage, /const MAX_STOREFRONT_SEARCH_LENGTH = PRODUCT_SEARCH_MAX_LENGTH;/);
  assert.doesNotMatch(storePage, /description: \{ contains/);
  const vendor = source("app/api/vendor/[storeId]/products/route.ts");
  assert.match(vendor, /productSearchWhere\(q, \{ fields: "catalog" \}\)/);
  assert.doesNotMatch(vendor, /name: \{ contains: q/);
  assert.match(source("app/admin/_sections/products.tsx"), /\.\.\.\(q\?adminProductSearchWhere\(q\):\{\}\)/);
  assert.match(source("lib/admin-products-export.ts"), /\.\.\.\(q \? adminProductSearchWhere\(q\) : \{\}\)/);
  const list = source("app/(customer)/products/(list)/page.tsx");
  assert.match(list, /searchFields: "catalog",\r?\n\s*searchLookup,/);
  assert.match(list, /normalizeSearchCatalogSort\(params\.sort, Boolean\(searchQuery\)\)/);
  assert.match(list, /\{searchQuery && <option value="relevance">\{SEARCH_QUALITY_TEXTS\.sortRelevance\}<\/option>\}/);
  assert.match(list, /findSimilarProductIds\(prisma, searchQuery\)/);
  // Most similar first: ids are read in their similarity order, 48 at a time (not the 48 newest of all similar ids).
  assert.match(list, /const chunk = similarIds\.slice\(start, start \+ 48\);/);
  assert.match(list, /onlyIds: chunk,/);
  assert.match(source("lib/product-search-fuzzy.ts"), /ORDER BY word_similarity\(\$\{needle\}, "searchName"\) DESC, similarity\(\$\{needle\}, "searchName"\) DESC, "createdAt" DESC, "id" DESC/);
  assert.match(list, /SEARCH_QUALITY_TEXTS\.similarHeading\(searchQuery \?\? ""\)/);
  // The two public APIs go through publicProductCatalogCandidateWhere (folded name only).
  assert.match(source("app/api/products/route.ts"), /searchFields: "name" as const/);
  assert.match(source("app/api/products/cursor/route.ts"), /searchFields: "name"/);
});
