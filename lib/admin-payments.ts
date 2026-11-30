/**
 * EPOINT-F: the admin payments overview (/admin/payments) and its two actions.
 *
 * Read-only except:
 *  - "Epoint-də yoxla": asks Epoint about ONE payment's open try with the existing split settlement (the same code the
 *    expiry runtime uses, lib/order-expiry-runtime.ts checkRemotePayment). With Epoint off it answers the stored
 *    status and contacts nobody.
 *  - "Geri ödənilib kimi qeyd et": RECORDS that the owner returned the money in the Epoint cabinet. Allowed only for a
 *    PAID per-store payment whose store order is CANCELLED or RETURNED. One transaction, row lock, idempotent. Nothing
 *    here starts a refund or moves money, and it never calls Epoint.
 *
 * Every query is bounded (take) and uses indexed columns: Payment(status, createdAt) (migration
 * 20261201180000_payment_status_created_index), Payment(storeOrderId, status), AuditLog(action, createdAt) and
 * AuditLog(entityType, entityId). One query per piece of the page, never one per row.
 * Audit rows are shown with a fixed allow-list of fields (bank code, amount matched, trace id): never card data,
 * rrn, keys, request data or signatures.
 */
import { NextResponse } from "next/server";
import { adminStatusLabel } from "@/lib/admin-labels";
import { adminSearchContains } from "@/lib/admin-list-where";
import { auditActionLabel } from "@/lib/audit-action-labels";
import { CANCELLATION_TEXT } from "@/lib/order-cancellation";
import { SPLIT_AUDIT } from "@/lib/payments/epoint-split";
import { rateLimitedResponse } from "@/lib/rate-limit-response";

import { ADMIN_PAYMENTS_EXISTING_TEXT, ADMIN_PAYMENTS_TEXT } from "@/lib/admin-payments-text";

export { ADMIN_PAYMENTS_EXISTING_TEXT, ADMIN_PAYMENTS_TEXT };

export const ADMIN_PAYMENT_MARKED_REFUNDED = "ADMIN_PAYMENT_MARKED_REFUNDED";
export const ADMIN_PAYMENT_STATUS_CHECKED = "ADMIN_PAYMENT_STATUS_CHECKED";
/** In-process budgets per admin (and trusted IP): a check makes one Epoint call; a mark is a short transaction. */
export const ADMIN_PAYMENT_CHECK_RATE_LIMIT = { limit: 20, windowMs: 60_000 } as const;
export const ADMIN_PAYMENT_REFUND_MARK_RATE_LIMIT = { limit: 20, windowMs: 60_000 } as const;

export const ADMIN_PAYMENTS_PAGE_SIZE = 25;
/** Upper bound of every helper query (attention candidates, audit rows, store options). */
export const ADMIN_PAYMENTS_SCAN_LIMIT = 500;
/** A started try older than this "needs attention". */
export const STALE_TRY_MS = 30 * 60_000;

export const ADMIN_PAYMENT_FILTERS = ["PENDING", "PAID", "FAILED", "REFUNDED", "ATTENTION"] as const;
export type AdminPaymentFilter = (typeof ADMIN_PAYMENT_FILTERS)[number];
const CLOSED_STORE_ORDER = ["CANCELLED", "RETURNED"] as const;
const CLAIM_PREFIX = "claim:";

export type AttentionReason = "AMOUNT_MISMATCH" | "DUPLICATE_PAID" | "REFUND_NEEDED" | "STALE_TRY";

/** The label of a reason: existing audit labels, and the existing manual-refund wording. */
export function attentionReasonLabel(reason: AttentionReason): string {
  if (reason === "AMOUNT_MISMATCH") return auditActionLabel(SPLIT_AUDIT.amountMismatch);
  if (reason === "DUPLICATE_PAID") return auditActionLabel(SPLIT_AUDIT.duplicatePaid);
  if (reason === "REFUND_NEEDED") return CANCELLATION_TEXT.refundPending;
  return auditActionLabel(SPLIT_AUDIT.attemptStarted);
}

export type AdminPaymentQuery = { filter: AdminPaymentFilter | null; storeId: string | null; q: string; page: number };

/** The URL's filters, validated (anything unknown is ignored). */
export function parseAdminPaymentQuery(sp: Record<string, string | undefined>): AdminPaymentQuery {
  const status = (sp.status ?? "").trim();
  const filter = (ADMIN_PAYMENT_FILTERS as readonly string[]).includes(status) ? status as AdminPaymentFilter : null;
  const store = (sp.store ?? "").trim();
  const q = (sp.q ?? "").trim().replace(/^#/, "").slice(0, 80);
  const page = Number.parseInt(sp.page ?? "1", 10);
  return { filter, storeId: /^[A-Za-z0-9_-]{1,80}$/.test(store) ? store : null, q: q.length >= 2 ? q : "", page: Number.isSafeInteger(page) && page > 0 && page <= 10_000 ? page : 1 };
}

/** Prisma where of the list (pure). `attentionIds` is the bounded set computed by attentionReasons(). */
export function adminPaymentsWhere(query: AdminPaymentQuery, attentionIds: readonly string[]) {
  const and: Record<string, unknown>[] = [];
  if (query.filter === "ATTENTION") and.push({ id: { in: [...attentionIds] } });
  else if (query.filter) and.push({ status: query.filter });
  if (query.storeId) and.push({ storeOrder: { storeId: query.storeId } });
  if (query.q) and.push({ orderId: adminSearchContains(query.q.toLowerCase()) });
  return and.length ? { AND: and } : {};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma client or an in-memory test fake.
type Db = any;

/**
 * Which payments need attention, and why (bounded: each query takes at most ADMIN_PAYMENTS_SCAN_LIMIT rows).
 *  - an amount-mismatch or duplicate-paid audit row for the payment;
 *  - PAID while its store order is CANCELLED or RETURNED (refund needed; REFUNDED payments are not included), and an
 *    older order-level PAID payment of an order with a cancelled or returned store order;
 *  - PENDING with a started try (an Epoint transaction, not a claim) whose latest start is older than 30 minutes.
 */
export async function attentionReasons(db: Db, now: Date): Promise<Map<string, AttentionReason[]>> {
  const reasons = new Map<string, AttentionReason[]>();
  const add = (id: string | null | undefined, reason: AttentionReason) => { if (!id) return; const list = reasons.get(id) ?? []; if (!list.includes(reason)) list.push(reason); reasons.set(id, list); };
  const [flagged, refund, started] = await Promise.all([
    db.auditLog.findMany({ where: { action: { in: [SPLIT_AUDIT.amountMismatch, SPLIT_AUDIT.duplicatePaid] }, entityType: "Payment" }, select: { entityId: true, action: true }, orderBy: { createdAt: "desc" }, take: ADMIN_PAYMENTS_SCAN_LIMIT }),
    db.payment.findMany({
      where: { status: "PAID", OR: [
        { storeOrder: { status: { in: [...CLOSED_STORE_ORDER] } } },
        { storeOrderId: null, order: { storeOrders: { some: { status: { in: [...CLOSED_STORE_ORDER] } } } } },
      ] },
      select: { id: true }, orderBy: { createdAt: "desc" }, take: ADMIN_PAYMENTS_SCAN_LIMIT,
    }),
    db.payment.findMany({
      where: { status: "PENDING", providerReference: { not: null }, NOT: { providerReference: { startsWith: CLAIM_PREFIX } } },
      select: { id: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: ADMIN_PAYMENTS_SCAN_LIMIT,
    }),
  ]);
  for (const row of flagged as { entityId: string | null; action: string }[]) add(row.entityId, row.action === SPLIT_AUDIT.amountMismatch ? "AMOUNT_MISMATCH" : "DUPLICATE_PAID");
  for (const row of refund as { id: string }[]) add(row.id, "REFUND_NEEDED");
  const tries = started as { id: string; createdAt: Date }[];
  if (tries.length) {
    const starts = await db.auditLog.findMany({ where: { action: SPLIT_AUDIT.attemptStarted, entityType: "Payment", entityId: { in: tries.map((row) => row.id) } }, select: { entityId: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: ADMIN_PAYMENTS_SCAN_LIMIT * 4 }) as { entityId: string; createdAt: Date }[];
    const latest = new Map<string, Date>();
    for (const row of starts) if (!latest.has(row.entityId)) latest.set(row.entityId, row.createdAt);
    // An older whole-order try has no start row: its payment's own time is the earliest the try can have started.
    for (const row of tries) if (now.getTime() - (latest.get(row.id) ?? row.createdAt).getTime() > STALE_TRY_MS) add(row.id, "STALE_TRY");
  }
  return reasons;
}

/** Audit actions shown in a row's details, and the only metadata fields that are ever shown. */
export const PAYMENT_AUDIT_ACTIONS = [SPLIT_AUDIT.attemptStarted, SPLIT_AUDIT.paid, SPLIT_AUDIT.attemptFailed, SPLIT_AUDIT.amountMismatch, SPLIT_AUDIT.duplicatePaid, ADMIN_PAYMENT_MARKED_REFUNDED, ADMIN_PAYMENT_STATUS_CHECKED] as const;
const SHOWN_FIELDS = ["bankCode", "amountMatched", "traceId"] as const;
const SAFE_VALUE = /^[A-Za-z0-9._:-]{1,80}$/;

export type PaymentAuditView = { action: string; label: string; at: Date; fields: string[] };

/** Only bank code, amount matched and trace id, each a short code; anything else in the metadata is never shown. */
export function paymentAuditView(row: { action: string; createdAt: Date; metadata: unknown }): PaymentAuditView {
  const metadata = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? row.metadata as Record<string, unknown> : {};
  const fields = SHOWN_FIELDS.map((key) => metadata[key]).filter((value): value is string => typeof value === "string" && SAFE_VALUE.test(value));
  return { action: row.action, label: auditActionLabel(row.action), at: row.createdAt, fields };
}

export type AdminPaymentRow = {
  id: string; orderId: string; storeOrderId: string | null; storeId: string | null; storeName: string | null; storeOrderStatus: string | null;
  status: string; amount: string; sellerAmount: string | null; platformAmount: string | null; currency: string; createdAt: Date;
  /** A try with an Epoint transaction is open (the check asks Epoint about it). */
  started: boolean;
  /** "Geri ödənilib kimi qeyd et" may be offered. */
  canMarkRefunded: boolean;
  reasons: AttentionReason[];
  audit: PaymentAuditView[];
};

const money = (value: { toFixed(digits: number): string } | null) => (value === null ? null : value.toFixed(2));

/** True only for a PAID per-store payment whose store order is CANCELLED or RETURNED (the server checks again). */
export function refundMarkAllowed(payment: { status: string; storeOrderId: string | null; storeOrderStatus: string | null }): boolean {
  return payment.status === "PAID" && Boolean(payment.storeOrderId) && (CLOSED_STORE_ORDER as readonly string[]).includes(payment.storeOrderStatus ?? "");
}

/** One page of the overview: 25 rows + total + the store options. A fixed number of queries, whatever the page holds. */
export async function loadAdminPayments(db: Db, query: AdminPaymentQuery, now = new Date()) {
  const reasons = await attentionReasons(db, now);
  const where = adminPaymentsWhere(query, [...reasons.keys()]);
  const skip = (query.page - 1) * ADMIN_PAYMENTS_PAGE_SIZE;
  const [rows, total, stores] = await Promise.all([
    db.payment.findMany({
      where,
      select: {
        id: true, orderId: true, storeOrderId: true, status: true, amount: true, sellerAmount: true, platformAmount: true, currency: true, createdAt: true, providerReference: true,
        storeOrder: { select: { status: true, store: { select: { id: true, name: true } } } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip, take: ADMIN_PAYMENTS_PAGE_SIZE,
    }),
    db.payment.count({ where }),
    db.store.findMany({ where: { storeOrders: { some: { payments: { some: {} } } } }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: ADMIN_PAYMENTS_SCAN_LIMIT }),
  ]);
  type Row = { id: string; orderId: string; storeOrderId: string | null; status: string; amount: { toFixed(d: number): string }; sellerAmount: { toFixed(d: number): string } | null; platformAmount: { toFixed(d: number): string } | null; currency: string; createdAt: Date; providerReference: string | null; storeOrder: { status: string; store: { id: string; name: string } } | null };
  const page = rows as Row[];
  const ids = page.map((row) => row.id), orderIds = [...new Set(page.map((row) => row.orderId))];
  const audits = ids.length ? await db.auditLog.findMany({
    where: { OR: [
      { entityType: "Payment", entityId: { in: ids }, action: { in: [...PAYMENT_AUDIT_ACTIONS] } },
      { entityType: "Order", entityId: { in: orderIds }, action: SPLIT_AUDIT.paidAfterCancellation },
    ] },
    select: { action: true, entityType: true, entityId: true, createdAt: true, metadata: true }, orderBy: { createdAt: "desc" }, take: ADMIN_PAYMENTS_SCAN_LIMIT,
  }) as { action: string; entityType: string; entityId: string | null; createdAt: Date; metadata: unknown }[] : [];
  const items: AdminPaymentRow[] = page.map((row) => {
    const storeOrderStatus = row.storeOrder?.status ?? null;
    const own = audits.filter((audit) => audit.entityType === "Payment" ? audit.entityId === row.id : audit.entityId === row.orderId && (audit.metadata as { paymentId?: unknown } | null)?.paymentId === row.id);
    return {
      id: row.id, orderId: row.orderId, storeOrderId: row.storeOrderId, storeId: row.storeOrder?.store.id ?? null, storeName: row.storeOrder?.store.name ?? null, storeOrderStatus,
      status: row.status, amount: row.amount.toFixed(2), sellerAmount: money(row.sellerAmount), platformAmount: money(row.platformAmount), currency: row.currency, createdAt: row.createdAt,
      started: row.status === "PENDING" && Boolean(row.providerReference) && !row.providerReference!.startsWith(CLAIM_PREFIX),
      canMarkRefunded: refundMarkAllowed({ status: row.status, storeOrderId: row.storeOrderId, storeOrderStatus }),
      reasons: reasons.get(row.id) ?? [],
      audit: own.map(paymentAuditView),
    };
  });
  return { items, total, stores: stores as { id: string; name: string }[], attentionCount: reasons.size };
}

// ----------------------------------------------------------------------------------------------- actions

type Admin = { id: string } | null;
type ActionDeps = {
  requireAdmin: () => Promise<Admin>;
  csrf: () => Response | null;
  allow: (adminId: string) => boolean;
};

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failure = (text: string, code: string, status: number) => json({ error: text, code }, status);

export type CheckDeps = ActionDeps & {
  loadPayment: (paymentId: string) => Promise<{ id: string; status: string; providerReference: string | null; storeOrderId: string | null } | null>;
  epointEnabled: () => boolean;
  /** The existing one-payment check (lib/order-expiry-runtime.ts checkRemotePayment): one get-status + settlement. */
  checkRemote: (paymentId: string) => Promise<string>;
  audit: (entry: { actorId: string; paymentId: string; metadata: Record<string, string> }) => Promise<void>;
};

/** POST /api/admin/payments/<id>/check: "Epoint-də yoxla". */
export async function handleAdminPaymentCheck(paymentId: string, deps: CheckDeps) {
  const admin = await deps.requireAdmin();
  if (!admin) return failure(ADMIN_PAYMENTS_EXISTING_TEXT.forbidden, "FORBIDDEN", 403);
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(paymentId)) return failure(ADMIN_PAYMENTS_EXISTING_TEXT.checkFailed, "NOT_FOUND", 404);
  if (!deps.allow(admin.id)) return rateLimitedResponse(60);
  const before = await deps.loadPayment(paymentId);
  if (!before) return failure(ADMIN_PAYMENTS_EXISTING_TEXT.checkFailed, "NOT_FOUND", 404);
  const open = before.status === "PENDING" && Boolean(before.providerReference) && !before.providerReference!.startsWith(CLAIM_PREFIX);
  const asked = deps.epointEnabled() && open;
  let result = "STORED";
  if (asked) {
    try { result = await deps.checkRemote(paymentId); } catch { result = "ERROR"; }
  }
  const after = asked ? await deps.loadPayment(paymentId) : before;
  const status = after?.status ?? before.status;
  await deps.audit({ actorId: admin.id, paymentId, metadata: { paymentId, ...(before.storeOrderId ? { storeOrderId: before.storeOrderId } : {}), statusBefore: before.status, statusAfter: status, epointAsked: asked ? "yes" : "no", result } });
  if (result === "ERROR") return failure(ADMIN_PAYMENTS_EXISTING_TEXT.checkFailed, "EPOINT_STATUS_UNCONFIRMED", 502);
  return json({ status, label: adminStatusLabel("payment", status), epointAsked: asked });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma transaction client or an in-memory test fake.
type Tx = any;
export type MarkDeps = ActionDeps & {
  readBody: () => Promise<unknown>;
  transaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
};

export type MarkOutcome = { kind: "NOT_FOUND" } | { kind: "NOT_ALLOWED" } | { kind: "ALREADY" } | { kind: "MARKED"; storeOrderId: string };

/** Inside ONE transaction: lock the payment row, check the rule again, change PAID -> REFUNDED once, one audit row. */
export async function markPaymentRefunded(tx: Tx, input: { paymentId: string; adminId: string }): Promise<MarkOutcome> {
  await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${input.paymentId} FOR UPDATE`;
  const payment = await tx.payment.findUnique({ where: { id: input.paymentId }, select: { id: true, status: true, amount: true, storeOrderId: true, storeOrder: { select: { status: true } } } });
  if (!payment) return { kind: "NOT_FOUND" };
  if (payment.status === "REFUNDED") return { kind: "ALREADY" };
  if (!refundMarkAllowed({ status: payment.status, storeOrderId: payment.storeOrderId, storeOrderStatus: payment.storeOrder?.status ?? null })) return { kind: "NOT_ALLOWED" };
  const changed = await tx.payment.updateMany({ where: { id: payment.id, status: "PAID" }, data: { status: "REFUNDED" } });
  if (changed.count !== 1) return { kind: "ALREADY" };
  await tx.auditLog.create({ data: {
    actorId: input.adminId, action: ADMIN_PAYMENT_MARKED_REFUNDED, entityType: "Payment", entityId: payment.id,
    metadata: { paymentId: payment.id, storeOrderId: payment.storeOrderId, amount: payment.amount.toFixed(2), adminId: input.adminId },
  } });
  return { kind: "MARKED", storeOrderId: payment.storeOrderId as string };
}

/** POST /api/admin/payments/<id>/refunded: "Geri ödənilib kimi qeyd et". Records only; never calls Epoint. */
export async function handleAdminPaymentRefunded(paymentId: string, deps: MarkDeps) {
  const admin = await deps.requireAdmin();
  if (!admin) return failure(ADMIN_PAYMENTS_EXISTING_TEXT.forbidden, "FORBIDDEN", 403);
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(paymentId)) return failure(ADMIN_PAYMENTS_EXISTING_TEXT.actionFailed, "NOT_FOUND", 404);
  if (!deps.allow(admin.id)) return rateLimitedResponse(60);
  try {
    const body = await deps.readBody();
    if (body !== null && (typeof body !== "object" || Array.isArray(body))) return failure(ADMIN_PAYMENTS_EXISTING_TEXT.actionFailed, "INVALID_BODY", 400);
  } catch (error) {
    const tooLarge = error instanceof Error && error.message === "BODY_TOO_LARGE";
    return failure(ADMIN_PAYMENTS_EXISTING_TEXT.actionFailed, tooLarge ? "PAYLOAD_TOO_LARGE" : "INVALID_BODY", tooLarge ? 413 : 400);
  }
  let outcome: MarkOutcome;
  try { outcome = await deps.transaction((tx) => markPaymentRefunded(tx, { paymentId, adminId: admin.id })); }
  catch { return failure(ADMIN_PAYMENTS_EXISTING_TEXT.actionFailed, "ERROR", 500); }
  if (outcome.kind === "NOT_FOUND") return failure(ADMIN_PAYMENTS_EXISTING_TEXT.actionFailed, "NOT_FOUND", 404);
  if (outcome.kind === "NOT_ALLOWED") return failure(ADMIN_PAYMENTS_EXISTING_TEXT.actionFailed, "NOT_ALLOWED", 409);
  return json({ status: "REFUNDED", label: adminStatusLabel("payment", "REFUNDED"), changed: outcome.kind === "MARKED" });
}
