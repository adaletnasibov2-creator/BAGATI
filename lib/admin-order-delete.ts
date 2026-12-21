/**
 * ADMIN-ORDER-DELETE-1: the admin deletes ONE cancelled order that was never paid (owner rule, 2026-12-21).
 *
 * Deletable only when ALL of these hold (orderDeleteRefusal):
 *  1. The order is CANCELLED and every one of its store orders is CANCELLED.
 *  2. Every payment row is "terminal and never paid": status FAILED AND no Epoint transaction or start claim stored
 *     (providerReference empty). Why the second half: the Epoint settlement (lib/payments/epoint-protocol.ts
 *     decideEpointSettlement, lib/payments/epoint-split.ts decideSplitSettlement) still turns a FAILED payment into PAID
 *     when Epoint reports success for the transaction it holds; a cancel while the customer is on Epoint's page leaves
 *     exactly that (FAILED + transaction). PENDING (can still start or finish), AUTHORIZED, PAID and REFUNDED are never
 *     deletable. A try that Epoint itself reported as failed has its transaction cleared (clearReference): that one is final.
 *  3. No money record points to it: no audit row of a payment of this order other than "try started", "try failed" and
 *     "status checked" (so EPOINT_SPLIT_PAID, the amount-mismatch and double-payment review rows, and the admin refund mark
 *     all refuse, as does any future money action), and no PAYMENT_PAID_AFTER_CANCELLATION row on the order.
 *  4. Kept records: no return request and no review on its lines (both unreachable for a cancelled order; checked anyway,
 *     because deleting the order would delete them with it).
 * Who: the OWNER, or a CEO who has the "Sifarişlər · Dəyişir" tick (the level gives no right without the tick, ADMIN-STAFF-2).
 *
 * The delete runs in ONE transaction: the Order row is locked first (FOR UPDATE; this also blocks any new row that points to
 * the order), then its payment rows (the same row lock the Epoint settlement takes), then every rule is checked again on
 * fresh reads. A second click, or a late Epoint callback, either waits and then finds the order gone (NOT_FOUND), or wins
 * and makes the payment PAID, which the re-check then refuses.
 * It deletes only what belongs to this order alone, children first: the store's own notifications about it, cancellation
 * requests, order lines, payments, delivery row, store orders, the order. It never writes stock (Inventory, reserved,
 * InventoryAdjustment): the cancel already returned the stock. Conversations stay (the database sets their order link to
 * empty); audit rows, stock history rows and e-mails already queued stay. One audit row ADMIN_ORDER_DELETED with ids,
 * status and total only: never a name, phone, e-mail or address. Nothing is sent to the customer.
 */
import { NextResponse } from "next/server";
import { mayUseSection, type AdminAccess } from "@/lib/admin-sections";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { ADMIN_ORDER_DELETE_EXISTING_TEXT as EXISTING, ADMIN_ORDER_DELETE_TEXT as TEXT, adminOrderRef } from "@/lib/admin-order-delete-text";

export const ADMIN_ORDER_DELETED = "ADMIN_ORDER_DELETED";
/** In-process budget per admin (and trusted IP): a delete is a short transaction. */
export const ADMIN_ORDER_DELETE_RATE_LIMIT = { limit: 20, windowMs: 60_000 } as const;

/** Payment audit actions that record no money: a try was opened, a try failed at the bank, an admin asked for the status. */
export const ORDER_DELETE_HARMLESS_PAYMENT_AUDITS = ["EPOINT_SPLIT_ATTEMPT_STARTED", "EPOINT_SPLIT_ATTEMPT_FAILED", "ADMIN_PAYMENT_STATUS_CHECKED"] as const;
/** Order-level audit action that records money taken for a cancelled order. */
export const ORDER_DELETE_MONEY_ORDER_AUDITS = ["PAYMENT_PAID_AFTER_CANCELLATION"] as const;

/** OWNER, or CEO with the orders "change" tick. MANAGER and HELPER never, whatever their ticks. */
export function mayDeleteOrders(access: AdminAccess | null | undefined): boolean {
  if (!access) return false;
  if (access.level === "OWNER") return true;
  return access.level === "CEO" && mayUseSection(access, "orders", "change");
}

export type OrderDeleteFacts = {
  id: string;
  status: string;
  total: string;
  storeOrders: { id: string; storeId: string; status: string }[];
  payments: { id: string; status: string; providerReference: string | null }[];
  moneyAuditRows: number;
  returnRequests: number;
  reviews: number;
};

export type OrderDeleteRefusal = "NOT_CANCELLED" | "PAYMENT_NOT_FINAL" | "MONEY_RECORD" | "KEPT_RECORD";

/** Why this order may not be deleted, or null when it may. Pure: the page and the transaction use the same rule. */
export function orderDeleteRefusal(facts: OrderDeleteFacts): OrderDeleteRefusal | null {
  if (facts.status !== "CANCELLED" || facts.storeOrders.some((row) => row.status !== "CANCELLED")) return "NOT_CANCELLED";
  if (facts.payments.some((row) => row.status !== "FAILED" || (row.providerReference ?? "") !== "")) return "PAYMENT_NOT_FINAL";
  if (facts.moneyAuditRows > 0) return "MONEY_RECORD";
  if (facts.returnRequests > 0 || facts.reviews > 0) return "KEPT_RECORD";
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma client, Prisma transaction client or an in-memory test fake.
type Db = any;

/** Everything the rule needs, read fresh (inside the transaction after the locks; on the page for the button). */
export async function readOrderDeleteFacts(db: Db, orderId: string): Promise<OrderDeleteFacts | null> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: {
      id: true, status: true, total: true,
      storeOrders: { select: { id: true, storeId: true, status: true, _count: { select: { returnRequests: true } } }, orderBy: { id: "asc" } },
      payments: { select: { id: true, status: true, providerReference: true }, orderBy: { id: "asc" } },
    },
  });
  if (!order) return null;
  const paymentIds = order.payments.map((row: { id: string }) => row.id);
  const [moneyAuditRows, reviews] = await Promise.all([
    db.auditLog.count({ where: { OR: [
      ...(paymentIds.length ? [{ entityType: "Payment", entityId: { in: paymentIds }, action: { notIn: [...ORDER_DELETE_HARMLESS_PAYMENT_AUDITS] } }] : []),
      { entityType: "Order", entityId: order.id, action: { in: [...ORDER_DELETE_MONEY_ORDER_AUDITS] } },
    ] } }),
    db.review.count({ where: { orderItem: { storeOrder: { orderId: order.id } } } }),
  ]);
  return {
    id: order.id,
    status: order.status,
    total: Number(order.total).toFixed(2),
    storeOrders: order.storeOrders.map((row: { id: string; storeId: string; status: string }) => ({ id: row.id, storeId: row.storeId, status: row.status })),
    payments: order.payments.map((row: { id: string; status: string; providerReference: string | null }) => ({ id: row.id, status: row.status, providerReference: row.providerReference })),
    moneyAuditRows,
    returnRequests: order.storeOrders.reduce((sum: number, row: { _count?: { returnRequests?: number } }) => sum + (row._count?.returnRequests ?? 0), 0),
    reviews,
  };
}

export type OrderDeleteCounts = { notifications: number; cancellationRequests: number; orderItems: number; payments: number; deliveries: number; storeOrders: number; orders: number };
export type OrderDeleteOutcome =
  | { kind: "NOT_FOUND" }
  | { kind: "NOT_ALLOWED"; reason: OrderDeleteRefusal }
  | { kind: "DELETED"; orderId: string; counts: OrderDeleteCounts };

class OrderDeleteRace extends Error {}

/** Inside ONE transaction: lock the order and its payments, check every rule again, delete children first, one audit row. */
export async function deleteCancelledOrder(tx: Db, input: { orderId: string; adminId: string; adminLevel: string }): Promise<OrderDeleteOutcome> {
  await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${input.orderId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "orderId" = ${input.orderId} ORDER BY "id" FOR UPDATE`;
  const facts = await readOrderDeleteFacts(tx, input.orderId);
  if (!facts) return { kind: "NOT_FOUND" };
  const refusal = orderDeleteRefusal(facts);
  if (refusal) return { kind: "NOT_ALLOWED", reason: refusal };

  const storeOrderIds = facts.storeOrders.map((row) => row.id);
  const storeIds = [...new Set(facts.storeOrders.map((row) => row.storeId))];
  const ref = adminOrderRef(facts.id);
  // The store's own notices about this order all start "Sifariş #<ref> " (new order, cancel, request, expiry, receipt).
  const notifications = storeIds.length ? (await tx.notification.deleteMany({ where: { storeId: { in: storeIds }, body: { startsWith: `Sifariş #${ref} ` } } })).count : 0;
  const cancellationRequests = storeOrderIds.length ? (await tx.orderCancellationRequest.deleteMany({ where: { storeOrderId: { in: storeOrderIds } } })).count : 0;
  const orderItems = storeOrderIds.length ? (await tx.orderItem.deleteMany({ where: { storeOrderId: { in: storeOrderIds } } })).count : 0;
  const payments = (await tx.payment.deleteMany({ where: { orderId: facts.id, status: "FAILED", providerReference: null } })).count;
  if (payments !== facts.payments.length) throw new OrderDeleteRace("PAYMENTS_CHANGED");
  const deliveries = (await tx.delivery.deleteMany({ where: { orderId: facts.id } })).count;
  const storeOrders = (await tx.storeOrder.deleteMany({ where: { orderId: facts.id, status: "CANCELLED" } })).count;
  if (storeOrders !== storeOrderIds.length) throw new OrderDeleteRace("STORE_ORDERS_CHANGED");
  const orders = (await tx.order.deleteMany({ where: { id: facts.id, status: "CANCELLED" } })).count;
  if (orders !== 1) throw new OrderDeleteRace("ORDER_CHANGED");
  const counts: OrderDeleteCounts = { notifications, cancellationRequests, orderItems, payments, deliveries, storeOrders, orders };
  await tx.auditLog.create({ data: {
    actorId: input.adminId, action: ADMIN_ORDER_DELETED, entityType: "Order", entityId: facts.id,
    metadata: { orderId: facts.id, orderRef: ref, storeIds, storeOrderIds, status: facts.status, total: facts.total, currency: "AZN", adminId: input.adminId, adminLevel: input.adminLevel, deleted: counts },
  } });
  return { kind: "DELETED", orderId: facts.id, counts };
}

export type OrderDeleteDeps = {
  /** The signed-in admin with level and ticks (requireStaff("orders", "change")), or null. */
  requireAdmin: () => Promise<{ id: string; access: AdminAccess } | null>;
  csrf: () => Response | null;
  allow: (adminId: string) => boolean;
  readBody: () => Promise<unknown>;
  transaction: <T>(fn: (tx: Db) => Promise<T>) => Promise<T>;
};

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failure = (text: string, code: string, status: number) => json({ error: text, code }, status);

/** POST /api/admin/order-delete/<orderId>: "Sifarişi sil". */
export async function handleAdminOrderDelete(orderId: string, deps: OrderDeleteDeps) {
  const admin = await deps.requireAdmin();
  if (!admin || !mayDeleteOrders(admin.access)) return failure(EXISTING.forbidden, "FORBIDDEN", 403);
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(orderId)) return failure(EXISTING.notFound, "NOT_FOUND", 404);
  if (!deps.allow(admin.id)) return rateLimitedResponse(60);
  try {
    const body = await deps.readBody();
    if (body !== null && (typeof body !== "object" || Array.isArray(body))) return failure(EXISTING.actionFailed, "INVALID_BODY", 400);
  } catch (error) {
    const tooLarge = error instanceof Error && error.message === "BODY_TOO_LARGE";
    return failure(EXISTING.actionFailed, tooLarge ? "PAYLOAD_TOO_LARGE" : "INVALID_BODY", tooLarge ? 413 : 400);
  }
  let outcome: OrderDeleteOutcome;
  try { outcome = await deps.transaction((tx) => deleteCancelledOrder(tx, { orderId, adminId: admin.id, adminLevel: admin.access.level })); }
  catch (error) {
    // A row changed between the re-check and the delete (should not happen under the locks): nothing was deleted.
    if (error instanceof OrderDeleteRace) return failure(TEXT.refused, "NOT_ALLOWED", 409);
    return failure(EXISTING.actionFailed, "ERROR", 500);
  }
  if (outcome.kind === "NOT_FOUND") return failure(EXISTING.notFound, "NOT_FOUND", 404);
  if (outcome.kind === "NOT_ALLOWED") return failure(TEXT.refused, "NOT_ALLOWED", 409);
  return json({ deleted: true, message: TEXT.deleted });
}
