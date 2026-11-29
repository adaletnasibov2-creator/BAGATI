/**
 * ADMIN-PRODUCTS-3: POST /api/admin/stores/[storeId]/products — the admin adds ONE product to a store with the seller's
 * rules (lib/store-product-create.ts, actor ADMIN): always a DRAFT, no seller-terms gate (owner decisions), images must
 * be this store's uploads, variant limit as for the seller, stock history and one audit row with the admin as actor.
 * Dependencies are injected so the handler can be tested without cookies or a database.
 */
import { NextResponse } from "next/server";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { createStoreProduct } from "@/lib/store-product-create";

/** Per admin (and trusted IP) in this process. */
export const ADMIN_STORE_PRODUCT_CREATE_RATE_LIMIT = { limit: 30, windowMs: 60_000 } as const;

const STORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type AdminStoreProductCreateDeps = {
  /** requireRole("ADMIN") (2FA enforced there when required); null = not an admin. */
  requireAdmin: () => Promise<{ id: string } | null>;
  /** CSRF check (also enforced by middleware for every /api route); a Response = rejected. */
  csrf: () => Response | null;
  /** The admin flood cap (scope "admin-store-product-create"), wired in the route. */
  allow: (adminId: string) => boolean;
  storeExists: (storeId: string) => Promise<boolean>;
  /** The capped JSON body (JSON_BODY_LIMITS.product, read in the route), or the ready error answer. */
  readBody: () => Promise<{ body: unknown } | { response: Response }>;
  /** Prisma client (or a test fake). */
  db: unknown;
};

export async function handleAdminStoreProductCreate(storeId: string, deps: AdminStoreProductCreateDeps): Promise<Response> {
  const admin = await deps.requireAdmin();
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!STORE_ID_PATTERN.test(storeId)) return NextResponse.json({ error: "Mağaza identifikatoru yanlışdır" }, { status: 422 });
  if (!deps.allow(admin.id)) return rateLimitedResponse(Math.ceil(ADMIN_STORE_PRODUCT_CREATE_RATE_LIMIT.windowMs / 1000));
  if (!await deps.storeExists(storeId)) return NextResponse.json({ error: "Mağaza tapılmadı" }, { status: 404 });
  const read = await deps.readBody();
  if ("response" in read) return read.response;
  return createStoreProduct(deps.db, { storeId, actor: { kind: "ADMIN", userId: admin.id }, body: read.body });
}
