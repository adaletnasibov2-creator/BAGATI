/**
 * PLAN-RENEW-1: seller plan requests ("Planı 1 ay uzat", "Pro-ya / Basic-ə keçmək istəyirəm") and the admin "+1 ay".
 *
 * No database change: a request is an AuditLog row (action SELLER_PLAN_REQUEST, entity Store), closed by a later
 * SELLER_PLAN_REQUEST_CLOSED row of the same store. At most one request is open per store: the store row is locked first
 * (FOR UPDATE), then the open request is looked for, so two taps (or two tabs) never make two requests.
 * A request never changes the plan; only the admin does (manual form or "+1 ay"), and either one closes the request.
 *
 * Everything here runs inside the caller's transaction (`tx`), like lib/admin-manual-subscription.ts. The admin "+1 ay" is
 * in lib/plan-extend.ts.
 */
import type { PlanRequestKind } from "@/lib/plan-renew";

export const PLAN_REQUEST_ACTION = "SELLER_PLAN_REQUEST";
export const PLAN_REQUEST_CLOSED_ACTION = "SELLER_PLAN_REQUEST_CLOSED";
export const PLAN_REQUEST_KINDS: readonly PlanRequestKind[] = ["RENEW", "PRO", "BASIC"];
/** Why a request was closed (audit metadata only, never shown). */
export type PlanRequestCloseReason = "EXTENDED" | "PLAN_SAVED" | "CLOSED";
export type OpenPlanRequest = { id: string; storeId: string; kind: PlanRequestKind; createdAt: Date };

const kindOf = (metadata: unknown): PlanRequestKind => {
  const kind = metadata && typeof metadata === "object" ? (metadata as { kind?: unknown }).kind : null;
  return PLAN_REQUEST_KINDS.includes(kind as PlanRequestKind) ? (kind as PlanRequestKind) : "RENEW";
};

/** The store's open request, or null. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function openPlanRequest(db: any, storeId: string): Promise<OpenPlanRequest | null> {
  const latest = await db.auditLog.findFirst({ where: { entityType: "Store", entityId: storeId, action: PLAN_REQUEST_ACTION }, orderBy: { createdAt: "desc" }, select: { id: true, metadata: true, createdAt: true } });
  if (!latest) return null;
  const closed = await db.auditLog.findFirst({ where: { entityType: "Store", entityId: storeId, action: PLAN_REQUEST_CLOSED_ACTION, createdAt: { gte: latest.createdAt } }, select: { id: true } });
  return closed ? null : { id: latest.id, storeId, kind: kindOf(latest.metadata), createdAt: latest.createdAt };
}

/** The seller's tap: "sent" (a new request) or "open" (one is already waiting; nothing is written). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function createPlanRequest(tx: any, input: { storeId: string; userId: string; kind: PlanRequestKind }): Promise<"sent" | "open"> {
  await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${input.storeId} FOR UPDATE`;
  if (await openPlanRequest(tx, input.storeId)) return "open";
  await tx.auditLog.create({ data: { actorId: input.userId, action: PLAN_REQUEST_ACTION, entityType: "Store", entityId: input.storeId, metadata: { kind: input.kind } } });
  return "sent";
}

/** Closes the store's open request (if any). The caller holds the store lock. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function closePlanRequest(tx: any, input: { storeId: string; adminId: string; reason: PlanRequestCloseReason }): Promise<boolean> {
  const open = await openPlanRequest(tx, input.storeId);
  if (!open) return false;
  await tx.auditLog.create({ data: { actorId: input.adminId, action: PLAN_REQUEST_CLOSED_ACTION, entityType: "Store", entityId: input.storeId, metadata: { requestId: open.id, kind: open.kind, reason: input.reason } } });
  return true;
}

/** Every open request, newest first (admin "today" list). Only the newest request of a store can be open. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function listOpenPlanRequests(db: any, take = 300): Promise<OpenPlanRequest[]> {
  const rows: Array<{ id: string; entityId: string | null; metadata: unknown; createdAt: Date }> = await db.auditLog.findMany({ where: { action: PLAN_REQUEST_ACTION, entityType: "Store" }, orderBy: { createdAt: "desc" }, take, select: { id: true, entityId: true, metadata: true, createdAt: true } });
  const newest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (row.entityId && !newest.has(row.entityId)) newest.set(row.entityId, row);
  if (!newest.size) return [];
  const closes: Array<{ entityId: string | null; createdAt: Date }> = await db.auditLog.findMany({ where: { action: PLAN_REQUEST_CLOSED_ACTION, entityType: "Store", entityId: { in: [...newest.keys()] } }, select: { entityId: true, createdAt: true } });
  return [...newest.values()]
    .filter((row) => !closes.some((close) => close.entityId === row.entityId && close.createdAt >= row.createdAt))
    .map((row) => ({ id: row.id, storeId: row.entityId as string, kind: kindOf(row.metadata), createdAt: row.createdAt }));
}
