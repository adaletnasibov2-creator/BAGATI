/**
 * ADMIN-PRODUCTS-3: an in-memory stand-in for the Prisma calls lib/store-product-create.ts makes (seller and admin
 * paths). Not a test file. Transactions roll back on error (state restored), like the database.
 */
type Row = Record<string, unknown>;
export type FakeStore = { id: string; plan: "basic" | "professional" | null; activeProducts?: number; activeVariants?: number };

const norm = (sku: unknown) => String(sku ?? "").normalize("NFKC").trim().toLowerCase();

export function fakeWorld(opts: { stores: FakeStore[]; sellerAccepted?: boolean; existing?: Array<{ storeId: string; sku: string; variantSku?: string }> }) {
  let ids = 0;
  const state = {
    products: [] as Row[], variants: [] as Row[], inventory: [] as Row[], adjustments: [] as Row[], audits: [] as Row[],
  };
  for (const row of opts.existing ?? []) {
    const id = `existing-${++ids}`;
    state.products.push({ id, storeId: row.storeId, sku: row.sku, status: "DRAFT" });
    if (row.variantSku) state.variants.push({ id: `v-${id}`, productId: id, sku: row.variantSku, isActive: false });
  }
  const storeRow = (store: FakeStore) => ({
    id: store.id, status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false,
    city: { isActive: true },
    vendor: { sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Test Sahibkar", voen: "1234567890", legalAddress: "Test ünvan", user: { isActive: true } },
    subscription: store.plan ? { status: "ACTIVE", currentPeriodStart: null, currentPeriodEnd: null, plan: { slug: store.plan, isActive: true } } : null,
    complimentaryEntitlements: [],
  });
  const storeOf = (id: unknown) => opts.stores.find((store) => store.id === id);
  const calls: string[] = [];

  const tx = {
    $queryRaw: async (query: unknown, ...rest: unknown[]) => {
      if (Array.isArray(query)) { // tagged template: the store lock
        calls.push("lock");
        return storeOf(rest[0]) ? [{ id: rest[0] }] : [];
      }
      const sql = (query as { sql: string; values: unknown[] }).sql, values = (query as { values: unknown[] }).values;
      if (sql.includes('JOIN "ProductVariant"')) {
        const incoming = values.map(norm);
        return [...new Set(state.variants.filter((variant) => incoming.includes(norm(variant.sku))).map((variant) => norm(variant.sku)))].map((incomingSku) => ({ incomingSku }));
      }
      if (sql.includes('JOIN "Product"')) {
        const storeId = values.find((value) => storeOf(value));
        const incoming = values.filter((value) => value !== storeId).map(norm);
        return state.products.filter((product) => product.storeId === storeId && incoming.includes(norm(product.sku))).map((product) => ({ id: product.id, sku: product.sku, incomingSku: product.sku }));
      }
      throw new Error(`unexpected raw query: ${sql.slice(0, 60)}`);
    },
    store: {
      findUnique: async ({ where }: { where: { id: string } }) => { const store = storeOf(where.id); return store ? storeRow(store) : null; },
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => opts.stores.filter((store) => where.id.in.includes(store.id)).map(storeRow),
    },
    product: {
      count: async ({ where }: { where: { storeId: string; status: string } }) => (storeOf(where.storeId)?.activeProducts ?? 0) + state.products.filter((product) => product.storeId === where.storeId && product.status === where.status).length,
      create: async ({ data }: { data: Row }) => { calls.push("product.create"); state.products.push({ ...data }); return { ...data }; },
    },
    productVariant: {
      count: async ({ where }: { where: { productId?: string; product?: { storeId: string } } }) => {
        if (where.productId !== undefined) return 0;
        return (storeOf(where.product?.storeId)?.activeVariants ?? 0) + state.variants.filter((variant) => variant.isActive && state.products.some((product) => product.id === variant.productId && product.storeId === where.product?.storeId)).length;
      },
      create: async ({ data }: { data: Row }) => { const row = { id: `variant-${++ids}`, ...data }; state.variants.push(row); return row; },
    },
    inventory: { create: async ({ data }: { data: Row }) => { const row = { id: `inv-${++ids}`, ...data }; state.inventory.push(row); return row; } },
    inventoryAdjustment: { create: async ({ data }: { data: Row }) => { state.adjustments.push({ ...data }); return data; } },
    auditLog: { create: async ({ data }: { data: Row }) => { state.audits.push({ ...data }); return data; } },
  };
  const db = {
    ...tx,
    category: { findMany: async () => [{ id: "cat-1", parentId: null, isActive: true }] },
    brand: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "brand-1" ? { id: "brand-1" } : null) },
    legalAcceptance: { findUnique: async () => (opts.sellerAccepted ? { id: "acceptance-1" } : null) },
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>): Promise<T> => {
      const snapshot = JSON.stringify(state);
      try { return await fn(tx); }
      catch (error) { Object.assign(state, JSON.parse(snapshot)); throw error; }
    },
  };
  return { db, state, calls };
}

export const ownImage = (storeId: string, n = 1) => `/uploads/vendors/${storeId}/0f3c2a1b-1111-4222-8333-44445555666${n}.jpg`;
export const productBody = (over: Record<string, unknown> = {}) => ({ name: "Test köynək", price: 25, categoryId: "cat-1", quantity: 3, ...over });
