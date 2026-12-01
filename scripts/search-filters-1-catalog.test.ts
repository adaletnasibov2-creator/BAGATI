/**
 * SEARCH-FILTERS-1 (unit, no database): the catalog query with the new sorts and filters.
 * - the public candidate filter is unchanged without the new filters, and the new terms sit inside it;
 * - price cursors (encode/decode, wrong sort refused);
 * - the exact price-range check uses the card price (campaign > valid manual discount > price);
 * - paging through a price sort with an in-memory client: no duplicate, no gap, both directions;
 * - the in-stock condition is the one shared with the home campaign shelf.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  decodeProductCatalogCursor,
  encodeProductCatalogCursor,
  findPublicProductCatalogPage,
  productInPriceRange,
  publicProductCatalogCandidateWhere,
  type PublicProductCatalogCandidate,
  type PublicProductCatalogClient,
  type PublicProductCatalogQuery,
} from "../lib/public-product-catalog";
import { productInStockWhere, type InStockFieldSource } from "../lib/product-in-stock-where";
import { homepageCampaignProductWhere } from "../lib/homepage-campaign-query";
import type { PublicStoreCandidate } from "../lib/public-store-eligibility";

const now = new Date("2026-12-01T12:00:00Z");
const fields = { inventory: { fields: { reserved: { modelName: "Inventory", name: "reserved", typeName: "Int", isList: false, isEnum: false } } } } as unknown as InStockFieldSource;
const eligibleStore: PublicStoreCandidate = {
  id: "store-1", status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: true,
  city: { isActive: true },
  vendor: { user: { isActive: true }, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Ad", voen: "1234567890", legalAddress: "Ünvan" },
  subscription: null, complimentaryEntitlements: [],
};

test("without the new filters the candidate filter is exactly the previous one (no AND key)", () => {
  const where = publicProductCatalogCandidateWhere({ citySlug: "baki", storeId: "s1", categorySlug: "geyim", query: "x", searchFields: "catalog" }, now);
  // SEARCH-QUALITY-1: the text search is now one AND part (folded columns, lib/product-search-where.ts), not a top-level OR.
  assert.deepEqual(Object.keys(where), ["status", "store", "category", "AND"]);
  assert.deepEqual(where.AND, [{ AND: [{ searchText: { contains: "x" } }] }]);
  assert.equal(where.status, "ACTIVE");
});

test("price range and stock are added inside the public filter (status ACTIVE + store base filter stay)", () => {
  const where = publicProductCatalogCandidateWhere({ minPrice: "10.00", maxPrice: "50.00", inStock: true }, now, fields);
  assert.equal(where.status, "ACTIVE");
  assert.match(JSON.stringify(where.store), /"legalInfoApproved":true/);
  assert.ok(Array.isArray(where.AND) && where.AND.length === 2);
  const [price, stock] = where.AND as Prisma.ProductWhereInput[];
  assert.deepEqual(price, {
    OR: [
      { listPrice: { gte: "10.00", lte: "50.00" } },
      { promotionProducts: { some: { promotion: { isActive: true, startsAt: { lte: now }, endsAt: { gte: now } } } } },
    ],
  });
  assert.deepEqual(stock, productInStockWhere(fields));
  assert.deepEqual(publicProductCatalogCandidateWhere({ maxPrice: "5.00" }, now).AND, [{ OR: [{ listPrice: { lte: "5.00" } }, { promotionProducts: { some: { promotion: { isActive: true, startsAt: { lte: now }, endsAt: { gte: now } } } } }] }]);
  assert.throws(() => publicProductCatalogCandidateWhere({ inStock: true }, now), /PUBLIC_PRODUCT_CATALOG_STOCK_FIELDS_MISSING/);
});

test("the in-stock condition is shared with the home campaign shelf (moved, not copied)", () => {
  const store = { isActive: true };
  // The shelf filter before SEARCH-FILTERS-1, literally.
  const previous = {
    status: "ACTIVE", storeId: "s1", store, OR: [
      { variants: { none: { isActive: true } }, inventory: { some: { variantId: null, quantity: { gt: fields.inventory.fields.reserved } } } },
      { variants: { some: { isActive: true, inventory: { some: { quantity: { gt: fields.inventory.fields.reserved } } } } } },
    ],
  };
  assert.equal(JSON.stringify(homepageCampaignProductWhere(fields, "s1", store)), JSON.stringify(previous));
});

test("price cursors round-trip; malformed prices and a cursor of another sort are refused", async () => {
  for (const sort of ["price_asc", "price_desc"] as const) {
    const encoded = encodeProductCatalogCursor({ sort, price: "12.50", id: "p1" }, "after");
    assert.deepEqual(decodeProductCatalogCursor(encoded), { cursor: { sort, price: "12.50", id: "p1" }, direction: "after", recovery: false });
  }
  for (const p of ["12.5", "abc", "-1.00", "12.500", "1e3", ""]) {
    const raw = Buffer.from(JSON.stringify({ s: "price_asc", d: "after", p, i: "p1", r: false })).toString("base64url");
    assert.equal(decodeProductCatalogCursor(raw), null, p);
  }
  const client: PublicProductCatalogClient<{ id: string }> = { findCandidates: async () => [], findRecords: async () => [] };
  const priceCursor = encodeProductCatalogCursor({ sort: "price_asc", price: "1.00", id: "p" }, "after");
  await assert.rejects(findPublicProductCatalogPage(client, {}, { sort: "price_desc", limit: 10, cursor: priceCursor }), /CURSOR_INVALID/);
});

test("exact price check = the card price: campaign beats manual discount, invalid discount ignored", () => {
  const campaign = { promotion: { id: "c1", storeId: "s1", name: "Kampaniya", startsAt: new Date("2026-11-01T00:00:00Z"), endsAt: new Date("2026-12-31T00:00:00Z"), isActive: true, discountType: "PERCENT", discountValue: "50" } };
  const otherStoreCampaign = { promotion: { ...campaign.promotion, id: "c2", storeId: "s2" } };
  const range = { minPrice: "10.00", maxPrice: "60.00" };
  // listPrice 100 (outside), but the campaign shows 50 -> inside.
  assert.equal(productInPriceRange({ storeId: "s1", price: "100.00", discountPrice: null, promotionProducts: [campaign] }, range, now), true);
  // listPrice 8 (manual discount, outside), campaign from the base price 100 -> 50 inside (campaign replaces the manual discount).
  assert.equal(productInPriceRange({ storeId: "s1", price: "100.00", discountPrice: "8.00", promotionProducts: [campaign] }, range, now), true);
  // A campaign of another store does not apply -> 100 outside.
  assert.equal(productInPriceRange({ storeId: "s1", price: "100.00", discountPrice: null, promotionProducts: [otherStoreCampaign] }, range, now), false);
  // Ended campaign -> manual discount 55 inside; discount >= price ignored -> 70 outside.
  const ended = { promotion: { ...campaign.promotion, endsAt: new Date("2026-11-30T00:00:00Z") } };
  assert.equal(productInPriceRange({ storeId: "s1", price: "100.00", discountPrice: "55.00", promotionProducts: [ended] }, range, now), true);
  assert.equal(productInPriceRange({ storeId: "s1", price: "70.00", discountPrice: "70.00", promotionProducts: [] }, range, now), false);
  // Bounds are inclusive.
  assert.equal(productInPriceRange({ storeId: "s1", price: "10.00", discountPrice: null }, range, now), true);
  assert.equal(productInPriceRange({ storeId: "s1", price: "60.00", discountPrice: null }, range, now), true);
  assert.equal(productInPriceRange({ storeId: "s1", price: "60.01", discountPrice: null }, range, now), false);
  assert.throws(() => productInPriceRange({}, range, now), /PRICE_FIELDS_MISSING/);
});

type Row = { id: string; listPrice: string; price: string; discountPrice: string | null; status: string; storeOk: boolean; createdAt: Date; name: string };

/** In-memory client: applies the price cursor of the query (the last AND term) and the order; counts queries. */
function memoryClient(rows: Row[]) {
  const queries: PublicProductCatalogQuery[] = [];
  const client: PublicProductCatalogClient<{ id: string }> = {
    async findCandidates(query) {
      queries.push(query);
      const [{ listPrice: firstDir }] = query.orderBy as [{ listPrice: "asc" | "desc" }, unknown];
      const sorted = [...rows].sort((a, b) => (Number(a.listPrice) - Number(b.listPrice)) || a.id.localeCompare(b.id));
      if (firstDir === "desc") sorted.reverse();
      const terms = (query.where.AND as Prisma.ProductWhereInput[]).slice(1);
      const filtered = sorted.filter((row) => terms.every((term) => {
        const [byPrice, byTie] = term.OR as [{ listPrice: Record<string, string> }, { listPrice: string; id: Record<string, string> }];
        const [op, value] = Object.entries(byPrice.listPrice)[0];
        const price = Number(row.listPrice), bound = Number(value);
        const [tieOp, tieId] = Object.entries(byTie.id)[0];
        const greater = op === "gt";
        if (greater ? price > bound : price < bound) return true;
        return price === bound && (tieOp === "gt" ? row.id > tieId : row.id < tieId);
      }));
      return filtered.slice(0, query.take).map((row) => ({
        id: row.id, status: row.status, name: row.name, createdAt: row.createdAt, listPrice: row.listPrice,
        store: row.storeOk ? eligibleStore : { ...eligibleStore, isActive: false },
        ...(query.priceCheck ? { storeId: "store-1", price: row.price, discountPrice: row.discountPrice, promotionProducts: [] } : {}),
      }) as PublicProductCatalogCandidate);
    },
    async findRecords(ids) { return ids.map((id) => ({ id })); },
  };
  return { client, queries };
}

function makeRows(count: number): Row[] {
  // Many equal prices so the id tie-break matters; some drafts / ineligible stores in between.
  return Array.from({ length: count }, (_, i) => ({
    id: `p${String(i).padStart(3, "0")}`,
    listPrice: (5 + (i % 7)).toFixed(2),
    price: (5 + (i % 7)).toFixed(2),
    discountPrice: null,
    status: i % 11 === 0 ? "DRAFT" : "ACTIVE",
    storeOk: i % 13 !== 0,
    createdAt: new Date(now.getTime() - i * 1000),
    name: `Məhsul ${i}`,
  }));
}

for (const sort of ["price_asc", "price_desc"] as const) {
  test(`${sort}: paging forward then back covers every visible row once, in order (batch 7, page 5)`, async () => {
    const rows = makeRows(60);
    const visible = rows.filter((row) => row.status === "ACTIVE" && row.storeOk)
      .sort((a, b) => (Number(a.listPrice) - Number(b.listPrice)) || a.id.localeCompare(b.id));
    if (sort === "price_desc") visible.reverse();
    const { client, queries } = memoryClient(rows);
    const seen: string[] = [];
    const pages: string[][] = [];
    let cursor: string | undefined;
    let previous: string | null = null;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await findPublicProductCatalogPage(client, {}, { sort, now, limit: 5, batchSize: 7, paginate: true, ...(cursor ? { cursor } : {}) });
      seen.push(...page.items.map((item) => item.id));
      pages.push(page.items.map((item) => item.id));
      previous = page.previousCursor;
      if (!page.hasNext || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
    assert.deepEqual(seen, visible.map((row) => row.id), "no duplicate, no gap, same order");
    assert.ok(queries.every((query) => JSON.stringify(query.where).includes('"listPrice":{"not":null}')), "price sorts skip rows without listPrice");
    assert.ok(queries.every((query) => query.priceCheck === undefined), "no price columns without a price filter");
    // One step back from the last page gives the page before it.
    assert.ok(previous);
    const back = await findPublicProductCatalogPage(client, {}, { sort, now, limit: 5, batchSize: 7, paginate: true, cursor: previous! });
    assert.deepEqual(back.items.map((item) => item.id), pages.at(-2));
  });
}

test("price filter: the client is asked for the price columns and out-of-range rows are dropped in code", async () => {
  const rows = makeRows(30);
  const { client, queries } = memoryClient(rows);
  const page = await findPublicProductCatalogPage(client, { minPrice: "7.00", maxPrice: "8.00" }, { sort: "price_asc", now, limit: 50, paginate: true });
  assert.ok(queries.every((query) => query.priceCheck?.now === now));
  assert.ok(page.items.length > 0);
  for (const item of page.items) {
    const row = rows.find((candidate) => candidate.id === item.id)!;
    assert.ok(Number(row.listPrice) >= 7 && Number(row.listPrice) <= 8, item.id);
  }
  const expected = rows.filter((row) => row.status === "ACTIVE" && row.storeOk && Number(row.price) >= 7 && Number(row.price) <= 8).length;
  assert.equal(page.items.length, expected);
});
