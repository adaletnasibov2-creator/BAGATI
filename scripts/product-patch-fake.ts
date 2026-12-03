/**
 * SELLER-VARIANTS-3: an in-memory stand-in for the Prisma calls of the admin edit (lib/admin-product-update.ts) and the
 * seller edit logic it uses (lib/vendor-product-patch.ts updateVendorProduct). Not a test file. Transactions roll back on
 * error (state restored), like the database.
 */
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type PatchStore = { id: string; plan: "basic" | "professional" | null; activeVariantsElsewhere?: number };
export type PatchProduct = { id: string; storeId: string; status: string; images?: string[]; categoryId?: string | null };
export type PatchVariant = { id: string; productId: string; colour: string; size: string; isActive?: boolean; images?: string[]; quantity?: number; reserved?: number; sku?: string | null };

const norm = (value: unknown) => String(value ?? "").normalize("NFKC").trim().toLowerCase();

export function patchWorld(opts: { stores: PatchStore[]; products: PatchProduct[]; variants?: PatchVariant[]; standardStock?: Record<string, number> }) {
  let ids = 0;
  const state = {
    products: opts.products.map((p) => ({ name: "Test məhsul", description: null, sku: `code-${p.id}`, price: 30, discountPrice: null, categoryId: "cat-1", brandId: null, images: [], ...p })) as Row[],
    variants: (opts.variants ?? []).map((v) => ({ id: v.id, productId: v.productId, name: `${v.colour} / ${v.size}`, sku: v.sku ?? null, options: { Rəng: v.colour, Ölçü: v.size }, isActive: v.isActive ?? true, price: null, discountPrice: null, images: v.images ?? [] })) as Row[],
    inventory: [] as Row[],
    adjustments: [] as Row[],
    audits: [] as Row[],
  };
  for (const v of opts.variants ?? []) state.inventory.push({ id: `inv-${v.id}`, productId: v.productId, variantId: v.id, quantity: v.quantity ?? 3, reserved: v.reserved ?? 0, lowStockThreshold: 5 });
  for (const [productId, quantity] of Object.entries(opts.standardStock ?? {})) state.inventory.push({ id: `inv-std-${productId}`, productId, variantId: null, quantity, reserved: 0, lowStockThreshold: 5 });
  const storeOf = (id: unknown) => opts.stores.find((s) => s.id === id);
  const storeRow = (s: PatchStore) => ({
    id: s.id, status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false, city: { isActive: true },
    vendor: { sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Test", voen: "1234567890", legalAddress: "Test", user: { isActive: true } },
    subscription: s.plan ? { status: "ACTIVE", currentPeriodStart: null, currentPeriodEnd: null, plan: { slug: s.plan, isActive: true } } : null,
    complimentaryEntitlements: [],
  });
  const withRelations = (p: Row) => ({
    ...p,
    category: { isActive: true },
    brand: null,
    variants: state.variants.filter((v) => v.productId === p.id).map((v) => ({ ...v, inventory: state.inventory.filter((i) => i.variantId === v.id) })),
    inventory: state.inventory.filter((i) => i.productId === p.id),
  });
  const variantWithInventory = (v: Row) => ({ ...v, inventory: state.inventory.filter((i) => i.variantId === v.id) });
  const calls = { legalLookups: 0, isolation: [] as unknown[] };

  const tx = {
    $queryRaw: async (query: unknown) => {
      if (Array.isArray(query)) return []; // tagged-template row locks
      const sql = (query as { sql: string; values: unknown[] }).sql, values = (query as { values: unknown[] }).values;
      if (sql.includes('JOIN "ProductVariant"')) {
        const incoming = values.map(norm);
        return state.variants.filter((v) => v.sku && incoming.includes(norm(v.sku)) && !values.includes(v.id)).map((v) => ({ incomingSku: v.sku }));
      }
      if (sql.includes('JOIN "Product"')) {
        const storeId = values.find((value) => storeOf(value));
        const incoming = values.map(norm);
        return state.products.filter((p) => p.storeId === storeId && incoming.includes(norm(p.sku)) && !values.includes(p.id)).map((p) => ({ id: p.id, sku: p.sku, incomingSku: p.sku, status: p.status }));
      }
      return [];
    },
    legalAcceptance: { findUnique: async () => { calls.legalLookups += 1; return null; } },
    store: { findUnique: async ({ where }: { where: { id: string } }) => { const s = storeOf(where.id); return s ? storeRow(s) : null; } },
    category: { findFirst: async () => ({ isActive: true }) },
    product: {
      findFirst: async ({ where }: { where: { id: string; storeId: string } }) => { const p = state.products.find((r) => r.id === where.id && r.storeId === where.storeId); return p ? withRelations(p) : null; },
      findUnique: async ({ where }: { where: { id: string } }) => { const p = state.products.find((r) => r.id === where.id); return p ? withRelations(p) : null; },
      count: async ({ where }: { where: { storeId: string; status: string } }) => state.products.filter((p) => p.storeId === where.storeId && p.status === where.status).length,
      update: async ({ where, data }: { where: { id: string }; data: Row }) => {
        const p = state.products.find((r) => r.id === where.id)!;
        const { category, brand, ...rest } = data;
        Object.assign(p, rest, { categoryId: category?.connect?.id ?? (category?.disconnect ? null : p.categoryId), brandId: brand?.connect?.id ?? (brand?.disconnect ? null : p.brandId) });
        return { ...p };
      },
    },
    productVariant: {
      count: async ({ where }: { where: { isActive: boolean; productId?: string; product?: { storeId?: string; status?: { not: string } } } }) => {
        // PRODUCT-LIFECYCLE-1 (G3): honours `product.status.not` (archived products' variants are not counted).
        const statusOk = (productId: unknown) => !where.product?.status || state.products.some((p) => p.id === productId && p.status !== where.product!.status!.not);
        if (where.productId !== undefined) return state.variants.filter((v) => v.isActive && v.productId === where.productId && statusOk(v.productId)).length;
        const storeId = where.product?.storeId;
        return (storeOf(storeId)?.activeVariantsElsewhere ?? 0) + state.variants.filter((v) => v.isActive && statusOk(v.productId) && state.products.some((p) => p.id === v.productId && p.storeId === storeId)).length;
      },
      updateMany: async ({ where, data }: { where: { productId: string; id?: { notIn: string[] } }; data: Row }) => {
        let count = 0;
        for (const v of state.variants) if (v.productId === where.productId && !(where.id?.notIn ?? []).includes(v.id)) { Object.assign(v, data); count += 1; }
        return { count };
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => { const v = state.variants.find((r) => r.id === where.id)!; Object.assign(v, data); return variantWithInventory(v); },
      create: async ({ data }: { data: Row }) => { const v = { id: `new-${++ids}`, ...data }; state.variants.push(v); return variantWithInventory(v); },
    },
    inventory: {
      findFirst: async ({ where }: { where: { productId: string; variantId: null } }) => state.inventory.find((i) => i.productId === where.productId && i.variantId === where.variantId) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Row }) => { const i = state.inventory.find((r) => r.id === where.id)!; Object.assign(i, data); return { ...i }; },
      create: async ({ data }: { data: Row }) => { const i = { id: `inv-new-${++ids}`, reserved: 0, variantId: null, ...data }; state.inventory.push(i); return { ...i }; },
    },
    inventoryAdjustment: { create: async ({ data }: { data: Row }) => { state.adjustments.push({ ...data }); return data; } },
    auditLog: { create: async ({ data }: { data: Row }) => { state.audits.push({ ...data }); return data; } },
  };
  const db = {
    ...tx,
    category: { ...tx.category, findMany: async () => [{ id: "cat-1", parentId: null, isActive: true }] },
    brand: { findUnique: async () => null },
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>, options?: unknown): Promise<T> => {
      calls.isolation.push(options);
      const snapshot = JSON.stringify(state);
      try { return await fn(tx); }
      catch (error) { Object.assign(state, JSON.parse(snapshot)); throw error; }
    },
  };
  return { db, state, calls };
}

/** The admin form payload for a product's current variants (as the shared editor sends them), with changes applied. */
export function adminBody(world: ReturnType<typeof patchWorld>, productId: string, change: (rows: Row[]) => Row[] = (rows) => rows, extra: Row = {}) {
  const p = world.state.products.find((r) => r.id === productId)!;
  const rows = world.state.variants.filter((v) => v.productId === productId).map((v) => {
    const inv = world.state.inventory.find((i) => i.variantId === v.id);
    return { id: v.id, name: v.name, sku: v.sku, options: v.options, isActive: v.isActive, price: v.price, discountPrice: v.discountPrice, images: v.images, quantity: inv?.quantity ?? 0, lowStockThreshold: inv?.lowStockThreshold ?? 5 };
  });
  return { name: p.name, description: p.description, sku: p.sku, categoryId: p.categoryId, categoryParentId: null, brandId: null, price: p.price, discountPrice: null, images: p.images, variantsEnabled: true, variants: change(rows), ...extra };
}
