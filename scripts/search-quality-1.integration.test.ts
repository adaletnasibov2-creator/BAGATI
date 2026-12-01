/**
 * SEARCH-QUALITY-1 real-database checks. Runs ONLY against the local verify cluster: BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL
 * must point to 127.0.0.1:5433 and a database whose name contains "verify"; the schema parameter is REPLACED by "sq1"
 * (prepared with `prisma migrate deploy` beforehand; this test never creates or drops a schema or an extension).
 * Fake data only. SQ1_EXPECT_TRGM=1 when pg_trgm (+ the two GIN indexes of release-output trgm.sql) was installed in
 * schema sq1 for this run, 0 (default) when it is absent: the same code must be correct in both cases.
 *
 * 1. migration objects; SQL bagati_search_fold() == lib/search-fold.ts foldSearchText() on tricky inputs;
 * 2. trigger: create / createMany / update name, sku, description / raw SQL insert / an app write of the columns is
 *    overwritten / description cut at 1000; the migration's backfill statement fills NULL rows;
 * 3. every Phase 0 §2 input through the real catalog filter (PostgreSQL LIKE on the folded columns);
 * 4. "Ən uyğun" paging (10 segments with the stock split): page size 2 forwards and backwards, plain and with a small
 *    scan cap, with and without a price filter: no duplicate, no gap, same order as a per-segment reference query;
 * 5. typo fallback: pg_trgm check, similar ids for "Koynak" / "kynek" (or none without pg_trgm), check forced off;
 * 6. with pg_trgm: both GIN indexes exist and the planner can use them (enable_seqscan off).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const base = process.env.BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL;
const SCHEMA = "sq1";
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
const expectTrgm = process.env.SQ1_EXPECT_TRGM === "1";

const run = Date.now().toString(36);
const now = new Date();

/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma rows in a throwaway fixture */
test(`SEARCH-QUALITY-1 on the 5433 verify database (schema sq1, pg_trgm ${expectTrgm ? "installed" : "absent"})`, { skip, timeout: 600_000 }, async (t) => {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
  (globalThis as any).prisma = prisma;
  const catalog = await import("../lib/public-product-catalog");
  const { foldSearchText, searchTokens } = await import("../lib/search-fold");
  const { relevanceSegments, relevanceSearchKey } = await import("../lib/product-search-where");
  const { readSearchNameLookup } = await import("../lib/search-name-lookup");
  const { productInStockWhere } = await import("../lib/product-in-stock-where");
  const fuzzy = await import("../lib/product-search-fuzzy");
  const { adminProductSearchWhere } = await import("../lib/admin-list-where");

  try {
    const [where] = await prisma.$queryRaw<Array<{ db: string; port: number; schema: string }>>`SELECT current_database() AS db, inet_server_port() AS port, current_schema() AS schema`;
    assert.ok(where.db.includes("verify") && Number(where.port) === 5433 && where.schema === SCHEMA, JSON.stringify(where));

    await t.test("1. migration objects; SQL fold equals the TS fold", async () => {
      const [objects] = await prisma.$queryRaw<any[]>`SELECT
        (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = ${SCHEMA} AND table_name = 'Product' AND column_name IN ('searchName', 'searchText')) AS cols,
        (SELECT count(*)::int FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ${SCHEMA} AND tg.tgname = 'Product_searchText_trigger') AS trg,
        (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ${SCHEMA} AND p.proname IN ('bagati_search_fold', 'bagati_product_search_text')) AS fns`;
      assert.deepEqual(objects, { cols: 2, trg: 1, fns: 2 });
      // Azerbaijani letters and ASCII: identical in every locale (the table maps them before lower()).
      const inputs = ["Köynək", "KÖYNƏK İLIQ ILIQ", "İlıq şərf", "i̇phone", "Çəkmə", "ŞİRNİYYAT  dəsti", "  a b\tc  ", "Ağac ĞAĞA", "ÖÜ öü", "koy-001", "50% _x_", ""];
      for (const input of inputs) {
        const [row] = await prisma.$queryRaw<Array<{ folded: string }>>`SELECT bagati_search_fold(${input}) AS folded`;
        assert.equal(row.folded, foldSearchText(input), JSON.stringify(input));
      }
      // Other scripts (Cyrillic): lower() follows the database's LC_CTYPE. A UTF-8 ctype (production: C.UTF-8) lowers
      // them like JavaScript; a plain "C" ctype leaves them as typed. Recorded, not assumed.
      const [ctype] = await prisma.$queryRaw<Array<{ ctype: string; unicode: boolean; folded: string }>>`SELECT (SELECT datctype FROM pg_database WHERE datname = current_database()) AS ctype, lower('Ж') = 'ж' AS unicode, bagati_search_fold('Rus: Рубашка') AS folded`;
      console.log(`# verify cluster lc_ctype=${ctype.ctype} unicode lower=${ctype.unicode}`);
      assert.equal(ctype.folded, ctype.unicode ? foldSearchText("Rus: Рубашка") : "rus: Рубашка");
    });

    // ---------- fixture ----------
    const city = await prisma.city.create({ data: { name: `SQ1 Şəhər ${run}`, slug: `sq1-seher-${run}` } });
    const plan = await prisma.subscriptionPlan.upsert({ where: { slug: "basic" }, update: {}, create: { name: "Basic", slug: "basic", monthlyPrice: "29.00" } });
    const admin = await prisma.user.create({ data: { email: `admin-${run}@sq1.invalid`, passwordHash: "x", role: "ADMIN", emailVerifiedAt: now } });
    let voen = Number(String(Date.now()).slice(-9));
    async function store(key: string, status = "ACTIVE") {
      const user = await prisma.user.create({ data: { email: `seller-${key}-${run}@sq1.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: now, vendorProfile: { create: { displayName: `SQ1 ${key}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `SQ1 ${key}`, voen: String(1_000_000_000 + (voen++ % 900_000_000)), legalAddress: "Ünvan" } } }, include: { vendorProfile: true } });
      const created = await prisma.store.create({ data: { vendorId: user.vendorProfile!.id, cityId: city.id, name: `SQ1 ${key} ${run}`, slug: `sq1-${key}-${run}`, status: status as any, origin: "SELLER_SUBMITTED", isActive: true, legalInfoApproved: true } });
      await prisma.storeSubscription.create({ data: { storeId: created.id, planId: plan.id, status: "ACTIVE", startedAt: new Date(now.getTime() - 40 * 86_400_000), currentPeriodStart: new Date(now.getTime() - 40 * 86_400_000), currentPeriodEnd: new Date(now.getTime() + 30 * 86_400_000), accessSource: "ADMIN_MANUAL", grantedByAdminId: admin.id, grantReason: "SQ1 scratch" } });
      return created;
    }
    const E = await store("e");
    const suspended = await store("s", "SUSPENDED");
    const geyim = await prisma.category.create({ data: { name: `Geyim ${run}`, slug: `sq1-geyim-${run}`, sortOrder: 950 } });
    const koynekCat = await prisma.category.create({ data: { name: "Köynəklər", slug: `sq1-koynekler-${run}`, sortOrder: 1, parentId: geyim.id } });
    const sviterCat = await prisma.category.create({ data: { name: "Sviterlər", slug: `sq1-sviterler-${run}`, sortOrder: 2, parentId: geyim.id } });
    const nike = await prisma.brand.upsert({ where: { name: `Nike${run}` }, update: {}, create: { name: `Nike${run}` } });
    let seq = 0;
    async function product(name: string, opts: { sku?: string; description?: string; categoryId?: string; brandId?: string; stock?: number; price?: string; status?: string; storeId?: string } = {}) {
      seq += 1;
      return prisma.product.create({ data: {
        storeId: opts.storeId ?? E.id, name, slug: `sq1-${run}-${seq}`, sku: opts.sku ? `${opts.sku}` : null, description: opts.description ?? null,
        categoryId: opts.categoryId ?? null, brandId: opts.brandId ?? null, price: opts.price ?? "20.00", status: (opts.status ?? "ACTIVE") as any,
        createdAt: new Date(now.getTime() - seq * 60_000),
        inventory: { create: { quantity: opts.stock ?? 3, reserved: 0 } },
      }, select: { id: true, name: true } });
    }
    const P: Record<string, { id: string; name: string }> = {};
    for (const [name, opts] of [
      ["Köynək", { sku: `koy-${run}`, price: "15.00" }],
      ["Qara köynək", { description: "Pambıq, kişi üçün", stock: 0, price: "25.00" }],
      ["Ağ kişi köynəyi", { brandId: nike.id, price: "35.00" }],
      ["KÖYNƏK QADIN", { price: "45.00" }],
      ["Uşaq köynəkləri dəsti", { stock: 0, price: "55.00" }],
      ["Yun kofta", { categoryId: sviterCat.id }],
      ["Şirniyyat dəsti", {}],
      ["Qış çəkməsi", {}],
      ["Çəkmə dəri", {}],
      ["İlıq şərf", {}],
      ["ILIQ ŞAL", {}],
      ["iPhone 15 qabı", { sku: `ip15-${run}` }],
      ["İPHONE kabel", {}],
      ["Qırmızı don", { description: "köynək kimi geyilir", price: "65.00" }],
      ["Sadə don", { categoryId: koynekCat.id, price: "75.00" }],
    ] as Array<[string, any]>) P[name] = await product(name, opts);
    await product("Gizli köynək", { status: "DRAFT" });
    await product("Bağlı mağaza köynəyi", { storeId: suspended.id });
    const lookup = await readSearchNameLookup(prisma);
    const storeScope = { storeId: E.id };

    await t.test("2. trigger on create / createMany / updates / raw SQL / app write; backfill statement", async () => {
      const read = (id: string) => prisma.product.findUniqueOrThrow({ where: { id }, select: { searchName: true, searchText: true } });
      assert.deepEqual(await read(P["Köynək"].id), { searchName: "koynek", searchText: `koynek koy-${run}` });
      assert.deepEqual(await read(P["Qara köynək"].id), { searchName: "qara koynek", searchText: "qara koynek pambiq, kisi ucun" });
      const x = await product("Test ŞƏKƏR", { sku: "AB-1" });
      await prisma.product.update({ where: { id: x.id }, data: { name: "Yeni ÇAY" } });
      assert.deepEqual(await read(x.id), { searchName: "yeni cay", searchText: "yeni cay ab-1" });
      await prisma.product.update({ where: { id: x.id }, data: { sku: "ZZ-9" } });
      assert.equal((await read(x.id)).searchText, "yeni cay zz-9");
      await prisma.product.update({ where: { id: x.id }, data: { description: `${"ə".repeat(1200)}` } });
      assert.equal((await read(x.id)).searchText, `yeni cay zz-9 ${"e".repeat(1000)}`);
      await prisma.product.update({ where: { id: x.id }, data: { searchName: "hack", searchText: "hack" } as any });
      assert.deepEqual(await read(x.id), { searchName: "yeni cay", searchText: `yeni cay zz-9 ${"e".repeat(1000)}` }, "an app write is overwritten");
      await prisma.product.update({ where: { id: x.id }, data: { price: "99.00" } });
      assert.equal((await read(x.id)).searchName, "yeni cay");
      await prisma.product.createMany({ data: [{ storeId: E.id, name: "Toplu ÖRTÜK", slug: `sq1-${run}-many`, price: "5.00", status: "DRAFT" }] });
      const many = await prisma.product.findFirstOrThrow({ where: { slug: `sq1-${run}-many` }, select: { searchName: true } });
      assert.equal(many.searchName, "toplu ortuk");
      await prisma.$executeRaw`INSERT INTO "Product" ("id", "storeId", "name", "slug", "price", "status", "updatedAt") VALUES (${`sq1raw${run}`}, ${E.id}, 'Xam İNSERT', ${`sq1-${run}-raw`}, 1, 'DRAFT', now())`;
      assert.equal((await read(`sq1raw${run}`)).searchName, "xam insert");
      // Backfill: the migration's own statement fills rows whose columns are NULL (trigger off only for the setup).
      await prisma.$executeRawUnsafe(`ALTER TABLE "${SCHEMA}"."Product" DISABLE TRIGGER "Product_searchText_trigger"`);
      try {
        await prisma.$executeRaw`UPDATE "Product" SET "searchName" = NULL, "searchText" = NULL WHERE "storeId" = ${E.id}`;
      } finally {
        await prisma.$executeRawUnsafe(`ALTER TABLE "${SCHEMA}"."Product" ENABLE TRIGGER "Product_searchText_trigger"`);
      }
      const migration = readFileSync(join(__dirname, "..", "prisma", "migrations", "20261202120000_product_search_text", "migration.sql"), "utf8");
      const backfill = /UPDATE "Product" SET[\s\S]*?WHERE "searchName" IS NULL OR "searchText" IS NULL;/.exec(migration)?.[0];
      assert.ok(backfill);
      const updated = await prisma.$executeRawUnsafe(backfill!);
      assert.ok(updated >= 18, `backfill updated ${updated}`);
      const [left] = await prisma.$queryRaw<any[]>`SELECT count(*)::int AS n FROM "Product" WHERE "searchName" IS DISTINCT FROM bagati_search_fold("name") OR "searchText" IS DISTINCT FROM bagati_search_fold(concat_ws(' ', "name", "sku", left("description", 1000)))`;
      assert.equal(left.n, 0);
      await prisma.product.deleteMany({ where: { id: { in: [x.id, `sq1raw${run}`] } } });
      await prisma.product.deleteMany({ where: { slug: `sq1-${run}-many` } });
    });

    const names = async (q: string) => {
      const rows = await prisma.product.findMany({
        where: { AND: [catalog.publicProductCatalogCandidateWhere({ query: q, searchFields: "catalog", searchLookup: lookup }, now), storeScope] },
        select: { name: true },
      });
      return rows.map((row) => row.name).sort();
    };
    const sorted = (list: string[]) => [...list].sort();

    await t.test("3. every Phase 0 §2 input on PostgreSQL", async () => {
      const koynek = sorted(["Köynək", "Qara köynək", "Ağ kişi köynəyi", "KÖYNƏK QADIN", "Uşaq köynəkləri dəsti", "Qırmızı don", "Sadə don"]);
      for (const q of ["koynek", "Köynək", "KÖYNƏK", "köynəklər", "koynekler", "köyn"]) assert.deepEqual(await names(q), koynek, q);
      assert.deepEqual(await names("köynək qara"), ["Qara köynək"]);
      assert.deepEqual(await names("Koynak"), []);
      assert.deepEqual(await names("kynek"), []);
      assert.deepEqual(await names("kofta"), ["Yun kofta"]);
      for (const q of ["iliq", "ILIQ", "ılıq", "İlıq"]) assert.deepEqual(await names(q), sorted(["İlıq şərf", "ILIQ ŞAL"]), q);
      for (const q of ["iphone", "İPHONE"]) assert.deepEqual(await names(q), sorted(["iPhone 15 qabı", "İPHONE kabel"]), q);
      for (const q of ["sirniyyat", "Şirniyyat"]) assert.deepEqual(await names(q), ["Şirniyyat dəsti"], q);
      for (const q of ["cekme", "Çəkmə"]) assert.deepEqual(await names(q), sorted(["Çəkmə dəri", "Qış çəkməsi"]), q);
      assert.deepEqual(await names(`Nike${run}`), ["Ağ kişi köynəyi"], "brand");
      assert.deepEqual(await names(`koy-${run}`), ["Köynək"], "SKU");
      assert.deepEqual(await names("Sviterlər"), ["Yun kofta"], "category");
      assert.deepEqual(await names("%"), [], "% is no wildcard");
      assert.deepEqual(await names("_"), []);
      // Hidden: DRAFT and the suspended store's product never appear (public filter unchanged).
      const all = await prisma.product.findMany({ where: catalog.publicProductCatalogCandidateWhere({ query: "koynek", searchFields: "catalog" }, now), select: { name: true } });
      assert.equal(all.some((row) => row.name === "Gizli köynək" || row.name === "Bağlı mağaza köynəyi"), false);
      // Admin list / export where and the seller shape are valid on PostgreSQL.
      const adminRows = await prisma.product.findMany({ where: { AND: [adminProductSearchWhere("koynek"), storeScope] }, select: { name: true } });
      assert.ok(adminRows.some((row) => row.name === "Gizli köynək"), "admin sees drafts");
      const byStore = await prisma.product.findMany({ where: { AND: [adminProductSearchWhere(`SQ1 e ${run}`), storeScope] }, select: { id: true } });
      assert.ok(byStore.length >= 16, "admin: store name still matches");
    });

    await t.test("4. 'Ən uyğun' paging on PostgreSQL: forwards / backwards, scan caps, price filter", async () => {
      const client = catalog.createPrismaPublicProductCatalogSelectClient(prisma, { id: true, name: true });
      const segments = relevanceSegments(searchTokens("koynek"), productInStockWhere(prisma));
      assert.equal(segments.length, 10);
      for (const filters of [{}, { minPrice: "20.00", maxPrice: "70.00" }] as Array<Record<string, string>>) {
        const base = catalog.publicProductCatalogCandidateWhere({ query: "koynek", searchFields: "catalog", searchLookup: lookup, ...filters }, now, prisma);
        const reference: string[] = [];
        for (const segment of segments) {
          const rows = await prisma.product.findMany({ where: { AND: [base, segment, storeScope] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } });
          reference.push(...rows.map((row) => row.id));
        }
        assert.equal(new Set(reference).size, reference.length, "segments are exclusive");
        const expectedNames = Object.entries(P).filter(([, value]) => reference.includes(value.id)).map(([key]) => key);
        assert.ok(expectedNames.length >= (filters.minPrice ? 5 : 7), JSON.stringify(expectedNames));
        // In stock before out of stock inside a bucket: "Qara köynək" (bucket 2, out of stock) after "Ağ kişi köynəyi".
        if (!filters.minPrice) {
          assert.equal(reference[0], P["Köynək"].id);
          assert.ok(reference.indexOf(P["Ağ kişi köynəyi"].id) < reference.indexOf(P["Qara köynək"].id));
        }
        for (const scan of [{}, { batchSize: 1, maxScanRows: 1 }, { batchSize: 2, maxScanRows: 3 }]) {
          const opts = { sort: "relevance" as const, limit: 2, paginate: true, now, allowMissingRecords: true, ...scan };
          const f = { query: "koynek", searchFields: "catalog" as const, searchLookup: lookup, storeId: E.id, ...filters };
          const forward: string[] = [];
          let page = await catalog.findPublicProductCatalogPage(client, f, opts);
          let last = page;
          forward.push(...page.items.map((item) => item.id));
          for (let guard = 0; page.hasNext && guard < 60; guard += 1) {
            page = await catalog.findPublicProductCatalogPage(client, f, { ...opts, cursor: page.nextCursor! });
            forward.push(...page.items.map((item) => item.id));
            if (page.items.length) last = page;
          }
          assert.deepEqual(forward, reference, `forwards ${JSON.stringify({ filters, scan })}`);
          const backward = last.items.map((item) => item.id);
          for (let guard = 0; last.hasPrevious && last.previousCursor && guard < 60; guard += 1) {
            last = await catalog.findPublicProductCatalogPage(client, f, { ...opts, cursor: last.previousCursor });
            backward.unshift(...last.items.map((item) => item.id));
          }
          assert.deepEqual(backward, reference, `backwards ${JSON.stringify({ filters, scan })}`);
        }
      }
      // A cursor of another search is rejected.
      const first = await catalog.findPublicProductCatalogPage(client, { query: "koynek", searchFields: "catalog", storeId: E.id }, { sort: "relevance", limit: 2, paginate: true });
      await assert.rejects(catalog.findPublicProductCatalogPage(client, { query: "cekme", searchFields: "catalog", storeId: E.id }, { sort: "relevance", limit: 2, paginate: true, cursor: first.nextCursor! }), /CURSOR_INVALID/);
      assert.notEqual(relevanceSearchKey("koynek"), relevanceSearchKey("cekme"));
    });

    await t.test(`5. typo fallback (pg_trgm ${expectTrgm ? "installed" : "absent"}) and the check forced off`, async () => {
      fuzzy.setPgTrgmAvailableForTests(null);
      assert.equal(await fuzzy.pgTrgmAvailable(prisma), expectTrgm);
      const similar = await fuzzy.findSimilarProductIds(prisma, "Koynak");
      const kynek = await fuzzy.findSimilarProductIds(prisma, "kynek");
      if (expectTrgm) {
        for (const name of ["Köynək", "Qara köynək", "KÖYNƏK QADIN"]) {
          assert.ok(similar.includes(P[name].id), `Koynak -> ${name}`);
          assert.ok(kynek.includes(P[name].id), `kynek -> ${name}`);
        }
        assert.equal(similar.includes(P["Yun kofta"].id), false);
        // Ties on the best word are broken by the closest whole name: "Köynək" first for "Koynak".
        assert.equal(similar[0], P["Köynək"].id);
        // Through the public filter (onlyIds): the DRAFT / suspended-store products never come back.
        const client = catalog.createPrismaPublicProductCatalogSelectClient(prisma, { id: true, name: true });
        const page = await catalog.findPublicProductCatalogPage(client, { onlyIds: similar }, { sort: "newest", now, limit: 48, allowMissingRecords: true });
        assert.equal(page.items.some((item) => item.name === "Gizli köynək" || item.name === "Bağlı mağaza köynəyi"), false);
        assert.ok(page.items.length >= 3);
      } else {
        assert.deepEqual(similar, []);
        assert.deepEqual(kynek, []);
      }
      fuzzy.setPgTrgmAvailableForTests(false);
      assert.deepEqual(await fuzzy.findSimilarProductIds(prisma, "Koynak"), [], "forced off");
      fuzzy.setPgTrgmAvailableForTests(null);
    });

    await t.test("6. GIN trigram indexes (only with pg_trgm)", { skip: !expectTrgm }, async () => {
      const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`SELECT indexname FROM pg_indexes WHERE schemaname = ${SCHEMA} AND indexname IN ('Product_searchText_trgm_idx', 'Product_searchName_trgm_idx') ORDER BY 1`;
      assert.deepEqual(indexes.map((row) => row.indexname), ["Product_searchName_trgm_idx", "Product_searchText_trgm_idx"]);
      const [, plan] = await prisma.$transaction([
        prisma.$executeRawUnsafe("SELECT set_config('enable_seqscan', 'off', true)"),
        prisma.$queryRawUnsafe<Array<{ "QUERY PLAN": string }>>(`EXPLAIN SELECT "id" FROM "Product" WHERE "searchText" LIKE '%koynek%' AND "searchText" LIKE '%qara%'`),
      ]);
      assert.match(plan.map((row) => row["QUERY PLAN"]).join("\n"), /Product_searchText_trgm_idx/);
    });
  } finally {
    await prisma.$disconnect();
  }
});
