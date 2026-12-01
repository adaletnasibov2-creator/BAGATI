/**
 * SEARCH-FILTERS-1 real-database checks. Runs ONLY against the local verify cluster: BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL
 * must point to 127.0.0.1:5433 and a database whose name contains "verify"; the schema parameter is REPLACED by "sf1"
 * (prepared with `prisma migrate deploy` beforehand, this test never creates or drops a schema). Fake data only.
 *
 * 1. migration present: column, function, trigger, index; no row with a wrong "listPrice";
 * 2. trigger on create / createMany / update / raw SQL / direct write / seller edit / admin edit / job-import path;
 * 3. 50 000 generated products: EXPLAIN of the real catalog query uses Product_status_listPrice_id_idx (both price
 *    sorts, with and without a range);
 * 4. paging through every visible product (both price sorts): no duplicate, no gap, same order as a reference query;
 * 5. visibility matrix: DRAFT, ARCHIVED, suspended store, expired subscription, inactive city x every sort x filters;
 * 6. a campaign product: the price filter uses the campaign price, the sort the regular price.
 */
import assert from "node:assert/strict";
import test from "node:test";

const base = process.env.BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL;
const SCHEMA = "sf1";
function scratchUrl(): string | null {
  if (!base) return null;
  const url = new URL(base);
  if (url.hostname !== "127.0.0.1" || url.port !== "5433" || !url.pathname.includes("verify")) throw new Error("refuse: not the 5433 verify database");
  url.searchParams.set("schema", SCHEMA);
  if (url.searchParams.getAll("schema").join() !== SCHEMA) throw new Error("refuse: schema not replaced");
  return url.toString();
}
const databaseUrl = scratchUrl();
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;
const skip = databaseUrl ? false : "BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL is not set (5433 verify cluster only)";

const run = Date.now().toString(36);
const now = new Date();

/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma rows in a throwaway fixture */
test("SEARCH-FILTERS-1 on the 5433 verify database (schema sf1)", { skip, timeout: 900_000 }, async (t) => {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
  (globalThis as any).prisma = prisma;
  const catalog = await import("../lib/public-product-catalog");
  const { resolvePublicStoreEligibility } = await import("../lib/store-eligibility");
  const { updateVendorProduct, vendorProductPatchSchema } = await import("../lib/vendor-product-patch");
  const { handleAdminProductUpdate } = await import("../lib/admin-product-update");
  const { persistCatalogImportChunk } = await import("../lib/catalog-import-persistence");
  const listPriceOf = async (id: string) => String((await prisma.product.findUniqueOrThrow({ where: { id }, select: { listPrice: true } })).listPrice);

  try {
    const [where] = await prisma.$queryRaw<Array<{ db: string; port: number; schema: string }>>`SELECT current_database() AS db, inet_server_port() AS port, current_schema() AS schema`;
    assert.ok(where.db.includes("verify") && Number(where.port) === 5433 && where.schema === SCHEMA, JSON.stringify(where));

    await t.test("1. migration objects exist and every row has the right listPrice", async () => {
      const [objects] = await prisma.$queryRaw<any[]>`SELECT
        (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = ${SCHEMA} AND table_name = 'Product' AND column_name = 'listPrice') AS col,
        (SELECT count(*)::int FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ${SCHEMA} AND tg.tgname = 'Product_listPrice_trigger') AS trg,
        (SELECT count(*)::int FROM pg_indexes WHERE schemaname = ${SCHEMA} AND indexname = 'Product_status_listPrice_id_idx') AS idx,
        (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ${SCHEMA} AND p.proname = 'bagati_product_list_price') AS fn`;
      assert.deepEqual(objects, { col: 1, trg: 1, idx: 1, fn: 1 });
      const [wrong] = await prisma.$queryRaw<any[]>`SELECT count(*)::int AS n FROM "Product" WHERE "listPrice" IS DISTINCT FROM (CASE WHEN "discountPrice" IS NOT NULL AND "discountPrice" > 0 AND "discountPrice" < "price" THEN "discountPrice" ELSE "price" END)`;
      assert.equal(wrong.n, 0);
    });

    // ---------- fixture ----------
    const city = await prisma.city.create({ data: { name: `SF1 Şəhər ${run}`, slug: `sf1-seher-${run}` } });
    const deadCity = await prisma.city.create({ data: { name: `SF1 Bağlı ${run}`, slug: `sf1-bagli-${run}`, isActive: false } });
    const top = await prisma.category.create({ data: { name: `SF1 Matris ${run}`, slug: `sf1-matris-${run}`, sortOrder: 900 } });
    const bulkCategory = await prisma.category.create({ data: { name: `SF1 Toplu ${run}`, slug: `sf1-toplu-${run}`, sortOrder: 901 } });
    const plan = await prisma.subscriptionPlan.upsert({ where: { slug: "basic" }, update: {}, create: { name: "Basic", slug: "basic", monthlyPrice: "29.00" } });
    const admin = await prisma.user.create({ data: { email: `admin-${run}@sf1.invalid`, passwordHash: "x", role: "ADMIN", emailVerifiedAt: now } });
    let voen = Number(String(Date.now()).slice(-9));
    async function store(key: string, opts: { status?: string; cityId?: string; periodEnd?: Date } = {}) {
      const user = await prisma.user.create({ data: { email: `seller-${key}-${run}@sf1.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: now, vendorProfile: { create: { displayName: `SF1 ${key}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `SF1 ${key}`, voen: String(1_000_000_000 + (voen++ % 900_000_000)), legalAddress: "Ünvan" } } }, include: { vendorProfile: true } });
      const created = await prisma.store.create({ data: { vendorId: user.vendorProfile!.id, cityId: opts.cityId ?? city.id, name: `SF1 ${key} ${run}`, slug: `sf1-${key}-${run}`, status: (opts.status ?? "ACTIVE") as any, origin: "SELLER_SUBMITTED", isActive: true, legalInfoApproved: true } });
      await prisma.storeSubscription.create({ data: { storeId: created.id, planId: plan.id, status: "ACTIVE", startedAt: new Date(now.getTime() - 40 * 86_400_000), currentPeriodStart: new Date(now.getTime() - 40 * 86_400_000), currentPeriodEnd: opts.periodEnd ?? new Date(now.getTime() + 30 * 86_400_000), accessSource: "ADMIN_MANUAL", grantedByAdminId: admin.id, grantReason: "SF1 scratch" } });
      return { store: created, userId: user.id };
    }
    const E = await store("e");
    const suspended = await store("s", { status: "SUSPENDED" });
    const expired = await store("x", { periodEnd: new Date(now.getTime() - 86_400_000) });
    const closedCity = await store("c", { cityId: deadCity.id });
    let seq = 0;
    async function product(storeId: string, opts: { price: string; discount?: string | null; status?: string; stock?: number; categoryId?: string; name?: string }) {
      seq += 1;
      return prisma.product.create({ data: {
        storeId, categoryId: opts.categoryId ?? top.id, name: opts.name ?? `SF1M ${run} ${seq}`, slug: `sf1m-${run}-${seq}`,
        price: opts.price, discountPrice: opts.discount ?? null, status: (opts.status ?? "ACTIVE") as any,
        inventory: { create: { quantity: opts.stock ?? 5, reserved: 0 } },
      }, select: { id: true } });
    }

    await t.test("2. trigger: create, createMany, update, raw SQL, direct write, seller edit, admin edit, job import", async () => {
      const a = await product(E.store.id, { price: "20.00", discount: "15.00", status: "DRAFT" });
      assert.equal(await listPriceOf(a.id), "15", "create with a valid discount");
      const b = await product(E.store.id, { price: "20.00", discount: "25.00", status: "DRAFT" });
      assert.equal(await listPriceOf(b.id), "20", "discount >= price is ignored");
      await prisma.product.createMany({ data: [
        { storeId: E.store.id, name: `SF1CM ${run} 1`, slug: `sf1cm-${run}-1`, price: "9.90", discountPrice: "0", status: "DRAFT" },
        { storeId: E.store.id, name: `SF1CM ${run} 2`, slug: `sf1cm-${run}-2`, price: "9.90", discountPrice: "4.50", status: "DRAFT" },
      ] });
      const many = await prisma.product.findMany({ where: { slug: { startsWith: `sf1cm-${run}-` } }, orderBy: { slug: "asc" }, select: { listPrice: true } });
      assert.deepEqual(many.map((row) => String(row.listPrice)), ["9.9", "4.5"], "createMany (zero discount ignored)");
      await prisma.product.update({ where: { id: a.id }, data: { price: "12.00" } });
      assert.equal(await listPriceOf(a.id), "12", "update price below the discount");
      await prisma.product.update({ where: { id: a.id }, data: { discountPrice: null, price: "30.00" } });
      assert.equal(await listPriceOf(a.id), "30", "discount removed");
      await prisma.product.update({ where: { id: a.id }, data: { name: `SF1M ${run} renamed` } });
      assert.equal(await listPriceOf(a.id), "30", "unrelated update keeps it");
      await prisma.$executeRaw`UPDATE "Product" SET "listPrice" = 1 WHERE "id" = ${a.id}`;
      assert.equal(await listPriceOf(a.id), "30", "a direct write is overwritten by the trigger");
      await prisma.$executeRaw`UPDATE "Product" SET "discountPrice" = 21.5 WHERE "id" = ${a.id}`;
      assert.equal(await listPriceOf(a.id), "21.5", "raw SQL update");
      const rawId = `sf1raw-${run}`;
      await prisma.$executeRaw`INSERT INTO "Product" ("id","storeId","name","slug","price","discountPrice","status","images","updatedAt") VALUES (${rawId}, ${E.store.id}, ${"SF1 raw " + run}, ${"sf1-raw-" + run}, 50, 45, 'DRAFT', '{}', now())`;
      assert.equal(await listPriceOf(rawId), "45", "raw SQL insert");

      // Seller edit (the real lib function, DRAFT stays DRAFT).
      const sellerBody = { name: `SF1M ${run} seller`, description: null, sku: null, price: 40, discountPrice: 35, categoryId: top.id, brandId: null, images: [], status: "DRAFT", quantity: 5, lowStockThreshold: 1 };
      await prisma.$transaction((tx) => updateVendorProduct(tx, { storeId: E.store.id, productId: b.id, values: vendorProductPatchSchema.parse(sellerBody), isOwnedImage: () => true, actorUserId: E.userId }));
      assert.equal(await listPriceOf(b.id), "35", "seller edit");
      // Admin edit (the real handler with injected deps).
      const { status: _status, ...adminBody } = sellerBody; void _status;
      const response = await handleAdminProductUpdate(b.id, { requireAdmin: async () => ({ id: admin.id }), csrf: () => null, readBody: async () => ({ body: { ...adminBody, price: 60, discountPrice: 55 } }), db: prisma, isOwnedImage: () => true, onSaved: () => undefined });
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      assert.equal(await listPriceOf(b.id), "55", "admin edit");
      // Job import path (createMany + raw UPDATE ... FROM VALUES).
      const importRow = (product: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ index: 2, status: "VALID", errors: [], warnings: [], action: "create", product: { name: `SF1JI ${run}`, sku: null, description: null, price: 70, discountPrice: 60, categoryId: top.id, brandId: null, quantity: 3, lowStockThreshold: 1, variants: [], images: [], ...product }, ...extra }) as any;
      const created = await prisma.$transaction((tx) => persistCatalogImportChunk({ tx, storeId: E.store.id, actorUserId: E.userId, rows: [importRow({})] }));
      const importedId = [...created.productIds.values()][0];
      assert.equal(await listPriceOf(importedId), "60", "job import create");
      await prisma.$transaction((tx) => persistCatalogImportChunk({ tx, storeId: E.store.id, actorUserId: E.userId, rows: [importRow({ price: 80, discountPrice: null }, { action: "update", existingId: importedId })] }));
      assert.equal(await listPriceOf(importedId), "80", "job import raw update");
      await prisma.product.deleteMany({ where: { id: { in: [a.id, b.id, rawId, importedId] } } });
      await prisma.product.deleteMany({ where: { slug: { startsWith: `sf1cm-${run}-` } } });
    });

    // Visibility matrix rows (ACTIVE in the eligible store, plus everything that must stay hidden).
    const visibleIds = new Set<string>();
    const hiddenIds = new Set<string>();
    for (const [price, discount, stock] of [["10.00", null, 5], ["25.00", "19.99", 0], ["40.00", null, 2], ["40.00", null, 0], ["99.00", "60.00", 1]] as const) {
      visibleIds.add((await product(E.store.id, { price, discount, stock })).id);
    }
    hiddenIds.add((await product(E.store.id, { price: "30.00", status: "DRAFT" })).id);
    hiddenIds.add((await product(E.store.id, { price: "30.00", status: "ARCHIVED" })).id);
    for (const other of [suspended, expired, closedCity]) hiddenIds.add((await product(other.store.id, { price: "30.00" })).id);
    // Campaign: base 100 (listPrice 100), campaign -50 % -> shown 50.
    const campaignProduct = await product(E.store.id, { price: "100.00", stock: 4 });
    visibleIds.add(campaignProduct.id);
    await prisma.promotion.create({ data: { storeId: E.store.id, name: `SF1 kampaniya ${run}`, startsAt: new Date(now.getTime() - 3_600_000), endsAt: new Date(now.getTime() + 7 * 86_400_000), isActive: true, discountType: "PERCENT", discountValue: "50", products: { create: [{ productId: campaignProduct.id }] } } });

    async function allPages(filters: Record<string, unknown>, sort: "newest" | "name" | "price_asc" | "price_desc", limit = 48) {
      const client = catalog.createPrismaPublicProductCatalogSelectClient(prisma, { id: true } as const);
      const ids: string[] = [];
      let cursor: string | undefined;
      for (let guard = 0; guard < 5_000; guard += 1) {
        const page = await catalog.findPublicProductCatalogPage(client, filters as any, { sort, now, limit, paginate: true, allowMissingRecords: true, ...(cursor ? { cursor } : {}) });
        ids.push(...page.items.map((item) => item.id));
        if (!page.hasNext || !page.nextCursor) return ids;
        cursor = page.nextCursor;
      }
      throw new Error("too many pages");
    }

    await t.test("5. visibility matrix: hidden rows never appear, for every sort and filter", async () => {
      for (const sort of ["newest", "name", "price_asc", "price_desc"] as const) {
        for (const filters of [
          {}, { minPrice: "1.00", maxPrice: "1000.00" }, { inStock: true }, { minPrice: "20.00", inStock: true },
          { query: `SF1M ${run}`, searchFields: "catalog" }, { storeId: suspended.store.id }, { storeId: expired.store.id }, { storeId: closedCity.store.id }, { citySlug: deadCity.slug },
        ]) {
          const ids = await allPages({ categorySlug: top.slug, ...filters }, sort);
          for (const id of ids) assert.ok(!hiddenIds.has(id), `${sort} ${JSON.stringify(filters)}: hidden ${id} shown`);
          assert.equal(new Set(ids).size, ids.length, "no duplicate");
          if (Object.keys(filters).length === 0) assert.deepEqual(new Set(ids), visibleIds, `${sort}: every visible row`);
        }
      }
      // Stock filter: only rows a buyer can add (stock 0 rows out).
      const inStock = await allPages({ categorySlug: top.slug, inStock: true }, "price_asc");
      assert.equal(inStock.length, 4);
      // Ineligible stores as a filter give nothing.
      assert.deepEqual(await allPages({ storeId: suspended.store.id }, "price_asc"), []);
    });

    await t.test("6. campaign product: filtered by its campaign price (50), sorted by its regular price (100)", async () => {
      assert.ok((await allPages({ categorySlug: top.slug, minPrice: "40.00", maxPrice: "60.00" }, "price_asc")).includes(campaignProduct.id));
      assert.ok(!(await allPages({ categorySlug: top.slug, minPrice: "90.00", maxPrice: "200.00" }, "price_asc")).includes(campaignProduct.id));
      const ordered = await allPages({ categorySlug: top.slug }, "price_asc");
      assert.equal(ordered.at(-1), campaignProduct.id, "listPrice 100 is the highest in the matrix");
      // A manual discount: 99 -> 60 counts as 60.
      assert.equal((await allPages({ categorySlug: top.slug, minPrice: "60.00", maxPrice: "60.00" }, "newest")).length, 1);
    });

    // ---------- 50 000 generated products in one more eligible store ----------
    const bulk = await store("b");
    await prisma.$executeRaw`INSERT INTO "Product" ("id","storeId","categoryId","name","slug","price","discountPrice","status","images","createdAt","updatedAt")
      SELECT ${"sf1b-" + run + "-"} || g, ${bulk.store.id}, ${bulkCategory.id}, ${"SF1 toplu " + run + " "} || g, ${"sf1b-" + run + "-"} || g,
             (1 + (g % 5000))::numeric(12,2) + 0.99,
             CASE WHEN g % 10 = 0 THEN (g % 5000)::numeric(12,2) + 0.49 ELSE NULL END,
             (CASE WHEN g % 97 = 0 THEN 'DRAFT' ELSE 'ACTIVE' END)::"ProductStatus", '{}', now() - (g || ' seconds')::interval, now()
      FROM generate_series(1, 50000) AS g`;
    await prisma.$executeRawUnsafe('ANALYZE "Product"');

    await t.test("3. EXPLAIN of the real catalog query uses Product_status_listPrice_id_idx", async () => {
      const logged: Array<{ query: string; params: string }> = [];
      const logClient = new PrismaClient({ datasources: { db: { url: databaseUrl! } }, log: [{ emit: "event", level: "query" }] });
      logClient.$on("query", (event) => { logged.push({ query: event.query, params: event.params }); });
      try {
        for (const sort of ["price_asc", "price_desc"] as const) {
          for (const filters of [{}, { minPrice: "100.00", maxPrice: "200.00" }]) {
            logged.length = 0;
            await catalog.findPublicProductCatalogPage(catalog.createPrismaPublicProductCatalogSelectClient(logClient, { id: true } as const), filters, { sort, now, limit: 48, paginate: true, allowMissingRecords: true });
            const candidate = logged.find((entry) => /ORDER BY .*"listPrice"/.test(entry.query));
            assert.ok(candidate, "candidate query captured");
            const values = JSON.parse(candidate.params) as unknown[];
            let sql = candidate.query;
            values.forEach((value, index) => {
              const literal = value === null ? "NULL" : `'${String(value instanceof Date ? value.toISOString() : value).replace(/'/g, "''")}'`;
              sql = sql.replace(new RegExp(`\\$${index + 1}(?!\\d)`, "g"), literal);
            });
            const plan = (await prisma.$queryRawUnsafe<any[]>(`EXPLAIN (ANALYZE, COSTS OFF) ${sql}`)).map((row) => String(Object.values(row)[0]));
            const text = plan.join("\n");
            console.log(`EXPLAIN ${sort} ${JSON.stringify(filters)}:\n  ${plan.filter((line) => /Scan|Sort|Limit|Execution/.test(line)).map((line) => line.trim()).join("\n  ")}`);
            assert.match(text, /Product_status_listPrice_id_idx/, `${sort} ${JSON.stringify(filters)}`);
          }
        }
      } finally {
        await logClient.$disconnect();
      }
    });

    await t.test("4. paging through every visible product: no duplicate, no gap, reference order", async () => {
      const stores = await prisma.store.findMany({ select: { id: true } });
      const eligible = [...await resolvePublicStoreEligibility(stores.map((row) => row.id), prisma)];
      for (const sort of ["price_asc", "price_desc"] as const) {
        const started = performance.now();
        const ids = await allPages({}, sort);
        const reference = await prisma.product.findMany({
          where: { status: "ACTIVE", storeId: { in: eligible }, listPrice: { not: null } },
          orderBy: sort === "price_asc" ? [{ listPrice: "asc" }, { id: "asc" }] : [{ listPrice: "desc" }, { id: "desc" }],
          select: { id: true },
        });
        console.log(`paging ${sort}: ${ids.length} products in ${Math.round(performance.now() - started)} ms`);
        assert.equal(new Set(ids).size, ids.length, "no duplicate");
        assert.ok(ids.length > 49_000, String(ids.length));
        assert.deepEqual(ids, reference.map((row) => row.id), "same order as the reference, no gap");
      }
      const bulkDrafts = await prisma.product.count({ where: { storeId: bulk.store.id, status: "DRAFT" } });
      assert.ok(bulkDrafts > 500, "drafts were generated and skipped");
    });
  } finally {
    await prisma.$disconnect();
  }
});
