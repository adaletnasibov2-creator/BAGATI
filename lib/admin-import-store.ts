/**
 * ADMIN-PRODUCTS-1 (task a): the store options of the admin product import (/admin/imports), and the pre-selected store
 * when the page is opened from a store page with ?storeId=<id>. Admin-only callers: the /admin/imports page (admin
 * layout) and GET /api/admin/imports/stores (requireRole("ADMIN")).
 */

export type AdminImportStoreOption = { id: string; name: string; vendorName: string; status: string };

/** Same id format the admin store routes accept; anything else is ignored (no look-up). */
export const ADMIN_IMPORT_STORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const adminImportStoreSelect = { id: true, name: true, status: true, vendor: { select: { displayName: true } } } as const;

type StoreRow = { id: string; name: string; status: string; vendor: { displayName: string } };

export function toAdminImportStoreOption({ vendor, ...store }: StoreRow): AdminImportStoreOption {
  return { ...store, vendorName: vendor.displayName };
}

/** `?storeId=` of /admin/imports -> the store option, or null for a missing / invalid / unknown id. */
export async function findAdminImportStore(
  db: { store: { findUnique(args: { where: { id: string }; select: typeof adminImportStoreSelect }): Promise<StoreRow | null> } },
  storeId: string | undefined,
): Promise<AdminImportStoreOption | null> {
  if (typeof storeId !== "string" || !ADMIN_IMPORT_STORE_ID_PATTERN.test(storeId)) return null;
  const row = await db.store.findUnique({ where: { id: storeId }, select: adminImportStoreSelect });
  return row ? toAdminImportStoreOption(row) : null;
}

/** The two shortcuts on /admin/stores/<id>. */
export function adminStoreProductLinks(storeId: string) {
  const id = encodeURIComponent(storeId);
  return { products: `/admin/products?storeId=${id}`, imports: `/admin/imports?storeId=${id}` };
}
