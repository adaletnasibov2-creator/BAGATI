/**
 * ADMIN-TODAY-1 (A): two more rows for the dashboard queue "Diqqət tələb edir" (app/admin/page.tsx). Counts only, run in
 * the page's existing Promise.all (no extra round trip, no row lists). Texts T1-T3 approved by the owner (2026-12-05).
 *  - Draft products waiting to be published: Product.status = DRAFT; the status-first indexes of Product serve it.
 *  - Approved, visible, not admin-managed stores without an Epoint ID (owner answer Q4): Store(status) index; the
 *    Store table holds one row per store.
 */
import type { Prisma } from "@prisma/client";

export const ADMIN_TODAY_1_TEXT = {
  /** T1: queue row, draft products. */
  draftProducts: "Yayımlanmamış qaralamalar",
  /** T2: queue row, approved stores without an Epoint ID. */
  storesWithoutEpointId: "Epoint ID-si olmayan mağazalar",
  /** T3: the queue card when every count is 0 (before: the card was hidden). */
  queueEmpty: "Hazırda diqqət tələb edən iş yoxdur.",
} as const;

export const DRAFT_PRODUCTS_HREF = "/admin/products?status=DRAFT";
/** The stores list has no "without Epoint ID" filter; the approved list is the closest existing one. */
export const STORES_WITHOUT_EPOINT_ID_HREF = "/admin/stores?status=ACTIVE";

export const draftProductsWhere = { status: "DRAFT" } as const satisfies Prisma.ProductWhereInput;
export const storesWithoutEpointIdWhere = {
  status: "ACTIVE", isActive: true, adminManaged: false, epointSplitUser: null,
} as const satisfies Prisma.StoreWhereInput;

type CountDb = {
  product: { count(args: { where: typeof draftProductsWhere }): Promise<number> };
  store: { count(args: { where: typeof storesWithoutEpointIdWhere }): Promise<number> };
};

export const countDraftProducts = (db: Pick<CountDb, "product">) => db.product.count({ where: draftProductsWhere });
export const countStoresWithoutEpointId = (db: Pick<CountDb, "store">) => db.store.count({ where: storesWithoutEpointIdWhere });
