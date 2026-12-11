/**
 * SELLER-API-1 Stage B: the admin page "Satıcı API" (A1) — every store's keys (prefix only, never a secret), plan, last
 * use, requests and errors of the last 24 hours, state; the GLOBAL emergency switch (site setting "sellerApi.enabled",
 * A3-A6); revoke with a reason (A7). Admin sees all stores; the seller screens show only their own store.
 *
 * The switch writes the SiteSetting row directly (the key is deliberately not in the settings registry, so it never
 * appears on the generic settings page) and one audit row with the reason, in one transaction. The API reads the row
 * uncached on every request (lib/seller-api-auth.ts), so the switch acts at once in every process.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { readSellerApiEnabled, SELLER_API_ENABLED_SETTING } from "@/lib/seller-api-auth";
import { sellerApiKeyLabel, sellerApiPepper } from "@/lib/seller-api-key";
import { sellerApiKeyState, storeApiAccess, type SellerApiKeyState } from "@/lib/seller-api-panel";
import { activeComplimentaryEntitlementSelect } from "@/lib/subscription-entitlements";
import { SELLER_API_AUDIT } from "@/lib/seller-api-text";

export const SELLER_API_ADMIN_MAX_ROWS = 500;
export const SELLER_API_ADMIN_REASON = { min: 8, max: 500 } as const;

export type AdminSellerApiRow = {
  id: string; storeId: string; storeName: string; label: string; plan: string | null; lastUsedAt: Date | null;
  requests24h: number; errors24h: number; state: SellerApiKeyState;
};

export async function loadAdminSellerApi(db: Pick<PrismaClient, "sellerApiKey" | "sellerApiLog" | "siteSetting">, now = new Date()) {
  const since = new Date(now.getTime() - 86_400_000);
  const [keys, requests, errors, enabled] = await Promise.all([
    db.sellerApiKey.findMany({
      orderBy: [{ revokedAt: { sort: "desc", nulls: "first" } }, { lastUsedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: SELLER_API_ADMIN_MAX_ROWS,
      select: {
        id: true, prefix: true, lastUsedAt: true, expiresAt: true, revokedAt: true,
        store: { select: {
          id: true, name: true, status: true, isActive: true, adminManaged: true, city: { select: { isActive: true } },
          vendor: { select: { userId: true, user: { select: { isActive: true, email: true } } } },
          subscription: { select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, plan: { select: { slug: true, isActive: true } } } },
          complimentaryEntitlements: activeComplimentaryEntitlementSelect,
        } },
      },
    }),
    db.sellerApiLog.groupBy({ by: ["keyId"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    db.sellerApiLog.groupBy({ by: ["keyId"], where: { createdAt: { gte: since }, httpStatus: { gte: 400 } }, _count: { _all: true } }),
    readSellerApiEnabled(db),
  ]);
  const count = (rows: Array<{ keyId: string; _count: { _all: number } }>) => new Map(rows.map((row) => [row.keyId, row._count._all]));
  const requestCount = count(requests), errorCount = count(errors);
  const rows: AdminSellerApiRow[] = keys.map((key) => {
    const access = storeApiAccess(key.store, now);
    return {
      id: key.id, storeId: key.store.id, storeName: key.store.name, label: sellerApiKeyLabel(key.prefix), plan: access.plan, lastUsedAt: key.lastUsedAt,
      requests24h: requestCount.get(key.id) ?? 0, errors24h: errorCount.get(key.id) ?? 0, state: sellerApiKeyState(key, access.allowed, now),
    };
  });
  return { rows, enabled, pepperConfigured: sellerApiPepper() !== null };
}

/** The reason text of a switch / revoke, or null (8-500 characters after trimming, the complimentary-grant rule). */
export function adminReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= SELLER_API_ADMIN_REASON.min && text.length <= SELLER_API_ADMIN_REASON.max ? text : null;
}

/** Switch the API on or off for every store, with an audit row (in the caller's transaction). false = already so. */
export async function setSellerApiEnabled(tx: Prisma.TransactionClient, input: { enabled: boolean; adminId: string; reason: string }): Promise<boolean> {
  // $executeRaw (as lib/security-monitoring/jobs.ts): the function returns `void`, which $queryRaw cannot read
  // (found by the Stage B browser run: P2010 "Failed to deserialize column of type 'void'").
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${SELLER_API_ENABLED_SETTING}))`;
  const current = await tx.siteSetting.findUnique({ where: { key: SELLER_API_ENABLED_SETTING }, select: { value: true, version: true } });
  if ((current?.value === true) === input.enabled) return false;
  await tx.siteSetting.upsert({
    where: { key: SELLER_API_ENABLED_SETTING },
    create: { key: SELLER_API_ENABLED_SETTING, value: input.enabled, version: 1, updatedById: input.adminId },
    update: { value: input.enabled, version: { increment: 1 }, updatedById: input.adminId },
  });
  await tx.auditLog.create({ data: { actorId: input.adminId, action: input.enabled ? SELLER_API_AUDIT.switchedOn : SELLER_API_AUDIT.switchedOff, entityType: "SiteSetting", entityId: SELLER_API_ENABLED_SETTING, metadata: { reason: input.reason } } });
  return true;
}
