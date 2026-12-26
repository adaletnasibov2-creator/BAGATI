/**
 * EPOINT-B3: starting and settling the Epoint SPLIT payment of ONE store order (core logic, no database).
 *
 * One store order = one Payment row (EPOINT-B1) = goods only. The customer pays each store separately; Epoint splits
 * each payment between exactly one seller (split_user) and BAGATI (public_key). Everything here takes its
 * dependencies as arguments (configuration, a small store interface, the transport, the clock), so the unit tests run
 * without a database and without a network. The Prisma store is lib/payments/epoint-split-store.ts; the wiring is in
 * lib/payments/epoint-checkout.ts. While Epoint is off (no configuration) nothing here runs.
 *
 * ATTEMPTS. A payment can be tried several times. Every try sends Epoint a NEW order_id:
 *     <payment id> "." <marker>      marker = <start time, base 36> "-" <8 random hex digits>
 * so Epoint never sees a duplicate order_id, and a callback finds its payment from the part before the dot.
 * Payment.providerReference holds the state of the latest try (no extra column):
 *     NULL             never started (or the last try failed and was released)
 *     "claim:<marker>" a try is being started right now
 *     <transaction>    Epoint accepted the latest try; the customer may be on the bank page
 * A try that fails to start (network, Epoint error, no redirect link) puts the previous value back in a `finally`
 * path, so the customer can try again at once. A claim older than SPLIT_CLAIM_TTL_MS (a crashed process) may be taken
 * over. A started try that the customer abandoned never blocks a new one. A declined card fails the TRY, not the
 * payment: the row stays PENDING and the reference is cleared (owner decision, 2026-12-01).
 *
 * Never logged or stored: the request data, the signature, any key, any card detail. Only trace_id is logged.
 */
import { splitUrlIsPlain, type EpointConfig, type EpointSplitAmountMode } from "@/lib/payments/epoint-config";
import type { EpointProviderStatus, EpointTransport } from "@/lib/payments/epoint-protocol";
import { encodeEpointData, epointSignature } from "@/lib/payments/epoint-signature";
import { computeStoreSplit, formatQepik, parseAmountToQepik } from "@/lib/payments/split-math";
import { EPOINT_MAX_PAYMENT_AZN } from "@/lib/payments/store-order-payments";
import { parseEpointSplitUser } from "@/lib/store-epoint-id";
import { orderNumber } from "@/lib/vendor-order-view";

// ----------------------------------------------------------------------------------------------- attempt ids

export const SPLIT_CLAIM_PREFIX = "claim:";
/** A claim older than this belongs to a process that died mid-start (the Epoint call itself times out after 15 s). */
export const SPLIT_CLAIM_TTL_MS = 60_000;

const MARKER_PATTERN = /^([a-z0-9]{1,12})-([a-f0-9]{8})$/;
const ATTEMPT_ORDER_ID_PATTERN = /^([A-Za-z0-9_]{1,80})\.([a-z0-9]{1,12}-[a-f0-9]{8})$/;

/** `random8` must be 8 lowercase hex digits; the time makes the marker sortable and tells a claim's age. */
export function splitAttemptMarker(nowMs: number, random8: string): string {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || !/^[a-f0-9]{8}$/.test(random8)) throw new Error("EPOINT_ATTEMPT_INVALID");
  return `${nowMs.toString(36)}-${random8}`;
}

/** The `order_id` Epoint receives for one try. Unique per try, stable for the callback of that try. */
export function splitAttemptOrderId(paymentId: string, marker: string): string {
  const orderId = `${paymentId}.${marker}`;
  if (!ATTEMPT_ORDER_ID_PATTERN.test(orderId) || orderId.length > 250) throw new Error("EPOINT_ATTEMPT_INVALID");
  return orderId;
}

/** null for anything that is not a split attempt id (for example the bare payment id of the older whole-order flow). */
export function parseSplitAttemptOrderId(orderId: unknown): { paymentId: string; marker: string } | null {
  if (typeof orderId !== "string" || orderId.length > 250) return null;
  const match = ATTEMPT_ORDER_ID_PATTERN.exec(orderId);
  return match ? { paymentId: match[1], marker: match[2] } : null;
}

export function isSplitClaim(reference: string | null | undefined): boolean {
  return typeof reference === "string" && reference.startsWith(SPLIT_CLAIM_PREFIX);
}

/** True while a claim is fresh. A claim whose marker cannot be read counts as stale (it can never be released). */
export function isLiveSplitClaim(reference: string | null | undefined, nowMs: number): boolean {
  if (!isSplitClaim(reference)) return false;
  const match = MARKER_PATTERN.exec((reference as string).slice(SPLIT_CLAIM_PREFIX.length));
  if (!match) return false;
  const startedAt = Number.parseInt(match[1], 36);
  return Number.isFinite(startedAt) && nowMs - startedAt < SPLIT_CLAIM_TTL_MS;
}

// ----------------------------------------------------------------------------------------------- start checks

export type SplitPaymentStatus = "PENDING" | "AUTHORIZED" | "PAID" | "FAILED" | "REFUNDED";

/** What the start needs to know. Money and rates are plain decimal text ("103.99", "0.1000"). */
export type SplitStartView = {
  order: { id: string; userId: string; status: string };
  storeOrder: { id: string; status: string; subtotal: string };
  /** Every payment of this store order (normally exactly one). */
  payments: ReadonlyArray<{
    id: string; status: SplitPaymentStatus; amount: string; currency: string; providerReference: string | null;
    sellerAmount: string | null; platformAmount: string | null; commissionRateSnapshot: string | null;
    splitRefusal: string | null; splitUser: string | null;
  }>;
};

export type SplitStartRefusal =
  | "EPOINT_NOT_CONFIGURED" | "SPLIT_URL_IS_PLAIN" | "STORE_ORDER_NOT_FOUND" | "ORDER_CANCELLED" | "STORE_ORDER_CANCELLED" | "STORE_ORDER_RETURNED"
  | "ALREADY_PAID" | "PAYMENT_NOT_FOUND" | "PAYMENT_NOT_PENDING" | "SPLIT_NOT_READY" | "NO_SPLIT_USER" | "INVALID_SPLIT_USER"
  | "CURRENCY_INVALID" | "AMOUNT_INVALID" | "AMOUNT_MISMATCH" | "OVER_LIMIT" | "SPLIT_MISMATCH" | "ATTEMPT_IN_PROGRESS"
  | "ATTEMPT_SUPERSEDED" | "EPOINT_REQUEST_FAILED";

export type SplitStartReady = {
  paymentId: string; orderId: string; storeOrderId: string;
  /** Charged to the customer: the store order's goods. */
  amount: string;
  /** The seller's share (Epoint `split_amount`). */
  splitAmount: string;
  splitUser: string;
  /** providerReference as read (the compare-and-set value of the claim). */
  expectedReference: string | null;
  /** What a failed start puts back: the transaction of an earlier try, or null. Never a claim. */
  restoreReference: string | null;
};

const REFUSAL_CODE_PATTERN = /^[A-Z][A-Z_]{1,39}$/;

/**
 * The checks of POST /api/payments/epoint/initiate {storeOrderId}, in the owner's order (EPOINT-B3 C). Pure.
 * A stored splitRefusal is answered with that same code (NO_COMMISSION_RATE, OVER_LIMIT, ZERO_PAYABLE, ...).
 */
export function checkSplitPaymentStart(view: SplitStartView | null, userId: string, nowMs: number): { ok: false; code: string } | { ok: true; start: SplitStartReady } {
  const no = (code: SplitStartRefusal | string) => ({ ok: false as const, code });
  // The signed-in customer owns the order (another customer's store order is simply "not found").
  if (!view || view.order.userId !== userId) return no("STORE_ORDER_NOT_FOUND");
  // The store order is not cancelled and not already paid.
  if (view.order.status === "CANCELLED") return no("ORDER_CANCELLED");
  if (view.storeOrder.status === "CANCELLED") return no("STORE_ORDER_CANCELLED");
  if (view.storeOrder.status === "RETURNED") return no("STORE_ORDER_RETURNED");
  if (view.payments.some((row) => row.status === "PAID")) return no("ALREADY_PAID");
  // The payment is PENDING.
  if (!view.payments.length) return no("PAYMENT_NOT_FOUND");
  const payment = view.payments.find((row) => row.status === "PENDING");
  if (!payment) return no("PAYMENT_NOT_PENDING");
  // No refusal from order time, and the whole split snapshot is there.
  if (payment.splitRefusal) return no(REFUSAL_CODE_PATTERN.test(payment.splitRefusal) ? payment.splitRefusal : "SPLIT_NOT_READY");
  if (payment.sellerAmount === null || payment.platformAmount === null || payment.commissionRateSnapshot === null) return no("SPLIT_NOT_READY");
  // The seller's Epoint ID as it was when the order was created.
  if (!payment.splitUser) return no("NO_SPLIT_USER");
  const splitUser = parseEpointSplitUser(payment.splitUser);
  if (!splitUser.ok || splitUser.value === null || splitUser.value !== payment.splitUser) return no("INVALID_SPLIT_USER");
  // Goods only, AZN, at most the per-payment limit.
  if (payment.currency !== "AZN") return no("CURRENCY_INVALID");
  const amount = parseAmountToQepik(payment.amount);
  const goods = parseAmountToQepik(view.storeOrder.subtotal);
  if (amount === null || goods === null || amount <= BigInt(0)) return no("AMOUNT_INVALID");
  if (amount !== goods) return no("AMOUNT_MISMATCH");
  if (amount > (parseAmountToQepik(EPOINT_MAX_PAYMENT_AZN) as bigint)) return no("OVER_LIMIT");
  // The split is computed again from the stored rate and must equal the stored amounts exactly.
  const split = computeStoreSplit({ subtotal: payment.amount, commissionRate: payment.commissionRateSnapshot, maxAmount: EPOINT_MAX_PAYMENT_AZN });
  if (!split.ok) return no(split.code);
  if (parseAmountToQepik(payment.sellerAmount) !== split.cents.sellerAmount || parseAmountToQepik(payment.platformAmount) !== split.cents.platformAmount) return no("SPLIT_MISMATCH");
  // Another start of this payment is running right now.
  if (isLiveSplitClaim(payment.providerReference, nowMs)) return no("ATTEMPT_IN_PROGRESS");
  return { ok: true, start: {
    paymentId: payment.id, orderId: view.order.id, storeOrderId: view.storeOrder.id,
    amount: formatQepik(amount), splitAmount: split.sellerAmount, splitUser: splitUser.value,
    expectedReference: payment.providerReference,
    restoreReference: isSplitClaim(payment.providerReference) ? null : payment.providerReference,
  } };
}

// ----------------------------------------------------------------------------------------------- split-request

/**
 * EPOINT-SPLIT-AMOUNT-FIX-1: THE one place that decides the two numbers Epoint gets for a store order. Whole qəpik only.
 * BAGATI's part is always goods minus the seller share, never rounded on its own, so in "sum" mode
 * amount + split_amount = the goods exactly. Throws when a part would be 0 or the share is not inside the goods.
 */
export function splitRequestAmounts(mode: EpointSplitAmountMode, goodsAmount: string, sellerAmount: string): { amount: string; splitAmount: string } {
  const goods = parseAmountToQepik(goodsAmount), seller = parseAmountToQepik(sellerAmount);
  if (goods === null || seller === null || seller <= BigInt(0) || seller >= goods) throw new Error("EPOINT_REQUEST_INVALID");
  return { amount: formatQepik(mode === "total" ? goods : goods - seller), splitAmount: formatQepik(seller) };
}

/** amount = the goods, splitAmount = the seller share (what is sent: splitRequestAmounts). storeOrderId (EPOINT-D): only for the return link, so the page knows which store order came back. */
export type SplitRequestInput = { attemptOrderId: string; amount: string; splitAmount: string; splitUser: string; orderId: string; storeOrderId: string };

/** APPLE-GOOGLE-PAY-1: the checked values of one split request, shared by the card and the wallet request (which only name the fields). */
export function splitRequestValues(config: EpointConfig, input: SplitRequestInput) {
  const sent = splitRequestAmounts(config.splitAmountMode, input.amount, input.splitAmount);
  const splitUser = parseEpointSplitUser(input.splitUser);
  if (!splitUser.ok || splitUser.value !== input.splitUser || !parseSplitAttemptOrderId(input.attemptOrderId)) throw new Error("EPOINT_REQUEST_INVALID");
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(input.orderId) || !/^[A-Za-z0-9_-]{1,80}$/.test(input.storeOrderId)) throw new Error("EPOINT_REQUEST_INVALID");
  // EPOINT-D: the return link also names the store order, so the order page checks exactly that payment on return.
  const returnUrl = `${config.appBaseUrl}/orders/${encodeURIComponent(input.orderId)}?payment=return&store=${encodeURIComponent(input.storeOrderId)}`;
  // EPOINT-HARDEN-1 (G7): the order number exactly as the order page and the e-mails write it ("#AB12CD34"), not the
  // full id. Our own lookup never uses it: the callback finds its payment from order_id.
  return { amount: sent.amount, splitAmount: sent.splitAmount, splitUser: input.splitUser, returnUrl, description: `BAGATI ${orderNumber(input.orderId)}`.slice(0, 1000) };
}

/** The documented split-request fields; `data` is base64(JSON), `signature` the existing Epoint signature of `data`. */
export function buildEpointSplitPayload(config: EpointConfig, input: SplitRequestInput) {
  const values = splitRequestValues(config, input);
  const payload = JSON.stringify({
    public_key: config.publicKey,
    amount: values.amount,
    split_user: values.splitUser,
    split_amount: values.splitAmount,
    currency: "AZN",
    language: "az",
    order_id: input.attemptOrderId,
    description: values.description,
    success_redirect_url: values.returnUrl,
    error_redirect_url: values.returnUrl,
  });
  const data = encodeEpointData(payload);
  return { data, signature: epointSignature(config.privateKey, data) };
}

/** Throws EPOINT_RESPONSE_INVALID unless Epoint answers success with a transaction and an HTTPS bank link. */
export async function requestEpointSplitPayment(config: EpointConfig, input: SplitRequestInput, transport: EpointTransport) {
  const signed = buildEpointSplitPayload(config, input);
  const body = await transport(config.splitRequestUrl, new URLSearchParams(signed));
  if (!body || typeof body !== "object") throw new Error("EPOINT_RESPONSE_INVALID");
  const response = body as Record<string, unknown>;
  return readSplitAnswer(config, { status: response.status, redirectUrl: response.redirect_url, transaction: response.transaction, traceId: response.trace_id });
}

/** APPLE-GOOGLE-PAY-1: the one check of Epoint's answer to a split request, shared by the card and the wallet request. */
export function readSplitAnswer(config: EpointConfig, response: { status: unknown; redirectUrl: unknown; transaction: unknown; traceId: unknown }) {
  const traceId = typeof response.traceId === "string" ? response.traceId : undefined;
  if (response.status !== "success" || typeof response.redirectUrl !== "string" || typeof response.transaction !== "string" || !response.transaction || response.transaction.length > 120 || isSplitClaim(response.transaction)) {
    throw Object.assign(new Error("EPOINT_RESPONSE_INVALID"), { traceId });
  }
  let redirect: URL;
  try { redirect = new URL(response.redirectUrl); } catch { throw Object.assign(new Error("EPOINT_RESPONSE_INVALID"), { traceId }); }
  const local = redirect.hostname === "localhost" || redirect.hostname === "127.0.0.1";
  if (redirect.protocol !== "https:" && !(config.environment === "sandbox" && redirect.protocol === "http:" && local)) throw Object.assign(new Error("EPOINT_RESPONSE_INVALID"), { traceId });
  return { redirectUrl: redirect.toString(), transaction: response.transaction, traceId };
}

// ----------------------------------------------------------------------------------------------- start

export type SplitAttemptRecord = { paymentId: string; orderId: string; storeOrderId: string; attemptOrderId: string; transaction: string; traceId?: string;
  /** EPOINT-SPLIT-AMOUNT-FIX-1: how this try was sent; the settlement reads the mode back for its amount rule. */
  amountMode: EpointSplitAmountMode; sentAmount: string; sentSplitAmount: string;
  /** APPLE-GOOGLE-PAY-1: only on a wallet try; the settlement reads it back (a wallet is PAID by the full price only). */
  method?: "wallet" };

/** The few database steps the start needs. Each write is a compare-and-set on providerReference of a PENDING row. */
export type SplitStartStore = {
  loadForStart(storeOrderId: string): Promise<SplitStartView | null>;
  /** PENDING and providerReference = expected -> claim. False when someone else changed the row first. */
  claim(paymentId: string, expectedReference: string | null, claimReference: string): Promise<boolean>;
  /** claim -> transaction, and the attempt record, together. False when the claim is no longer ours. */
  finalize(claimReference: string, attempt: SplitAttemptRecord): Promise<boolean>;
  /** claim -> the previous reference. Called from the `finally` path of every start that did not finalize. */
  release(paymentId: string, claimReference: string, restoreReference: string | null): Promise<boolean>;
};

export type SplitLog = (event: string, fields: Record<string, string | undefined>) => void;

export type SplitStartDeps = {
  config: EpointConfig | null;
  store: SplitStartStore;
  transport: EpointTransport;
  now: () => number;
  /** 8 lowercase hex digits. */
  random8: () => string;
  log: SplitLog;
  /**
   * APPLE-GOOGLE-PAY-1: set for a wallet try (lib/payments/epoint-wallet.ts), with `config` = the wallet configuration.
   * Only the request sent to Epoint differs; every check, the claim and its release are the same.
   */
  walletRequest?: typeof requestEpointSplitPayment;
};

export type SplitStartResult = { ok: true; redirectUrl: string; transaction: string } | { ok: false; code: string };

export async function startSplitPayment(deps: SplitStartDeps, userId: string, storeOrderId: string): Promise<SplitStartResult> {
  // Epoint enabled: without a complete configuration nothing is read and nothing is called.
  if (!deps.config) return { ok: false, code: "EPOINT_NOT_CONFIGURED" };
  // EPOINT-SPLIT-AMOUNT-FIX-1: a split never goes to the plain payment URL. Only the START is refused (nothing is read,
  // claimed or sent), so callbacks and checks of open payments keep working.
  if (splitUrlIsPlain(deps.config)) {
    deps.log("epoint.split.initiate.rejected", { code: "SPLIT_URL_IS_PLAIN", storeOrderId });
    return { ok: false, code: "SPLIT_URL_IS_PLAIN" };
  }
  const nowMs = deps.now();
  const check = checkSplitPaymentStart(await deps.store.loadForStart(storeOrderId), userId, nowMs);
  if (!check.ok) {
    deps.log("epoint.split.initiate.rejected", { code: check.code, storeOrderId });
    return check;
  }
  const { start } = check;
  let marker: string, attemptOrderId: string;
  try {
    marker = splitAttemptMarker(nowMs, deps.random8());
    attemptOrderId = splitAttemptOrderId(start.paymentId, marker);
  } catch {
    // A payment id or marker Epoint could not carry as order_id: refused before anything is claimed or sent.
    deps.log("epoint.split.initiate.rejected", { code: "ATTEMPT_INVALID", storeOrderId });
    return { ok: false, code: "ATTEMPT_INVALID" };
  }
  const claimReference = `${SPLIT_CLAIM_PREFIX}${marker}`;
  if (!(await deps.store.claim(start.paymentId, start.expectedReference, claimReference))) {
    deps.log("epoint.split.initiate.rejected", { code: "ATTEMPT_IN_PROGRESS", storeOrderId });
    return { ok: false, code: "ATTEMPT_IN_PROGRESS" };
  }
  let finalized = false;
  try {
    const sent = splitRequestAmounts(deps.config.splitAmountMode, start.amount, start.splitAmount);
    const created = await (deps.walletRequest ?? requestEpointSplitPayment)(deps.config, { attemptOrderId, amount: start.amount, splitAmount: start.splitAmount, splitUser: start.splitUser, orderId: start.orderId, storeOrderId: start.storeOrderId }, deps.transport);
    finalized = await deps.store.finalize(claimReference, { paymentId: start.paymentId, orderId: start.orderId, storeOrderId: start.storeOrderId, attemptOrderId, transaction: created.transaction, traceId: created.traceId, amountMode: deps.config.splitAmountMode, sentAmount: sent.amount, sentSplitAmount: sent.splitAmount, ...(deps.walletRequest ? { method: "wallet" as const } : {}) });
    if (!finalized) {
      deps.log("epoint.split.initiate.failed", { code: "ATTEMPT_SUPERSEDED", storeOrderId, traceId: created.traceId });
      return { ok: false, code: "ATTEMPT_SUPERSEDED" };
    }
    deps.log("epoint.split.initiate.accepted", { storeOrderId, traceId: created.traceId });
    return { ok: true, redirectUrl: created.redirectUrl, transaction: created.transaction };
  } catch (error) {
    const traceId = error && typeof error === "object" && typeof (error as { traceId?: unknown }).traceId === "string" ? (error as { traceId: string }).traceId : undefined;
    deps.log("epoint.split.initiate.failed", { code: "EPOINT_REQUEST_FAILED", storeOrderId, traceId });
    return { ok: false, code: "EPOINT_REQUEST_FAILED" };
  } finally {
    // The known weak point of the old flow: a failed start must never keep the payment locked.
    if (!finalized) {
      try { await deps.store.release(start.paymentId, claimReference, start.restoreReference); }
      catch { deps.log("epoint.split.initiate.release_failed", { storeOrderId }); /* the claim expires by itself (SPLIT_CLAIM_TTL_MS) */ }
    }
  }
}

/** EPOINT-D: POST /api/payments/epoint/initiate with {orderId} only (the removed whole-order start). HTTP 400. */
export const STORE_ORDER_REQUIRED = "STORE_ORDER_REQUIRED" as const;

/** HTTP status of a start refusal (the body is the code only; no text for the customer is added in this task). */
export function splitStartHttpStatus(code: string): number {
  if (code === "STORE_ORDER_NOT_FOUND" || code === "PAYMENT_NOT_FOUND") return 404;
  if (code === "EPOINT_NOT_CONFIGURED" || code === "SPLIT_URL_IS_PLAIN") return 503;
  if (code === "EPOINT_REQUEST_FAILED") return 502;
  if (["ALREADY_PAID", "ATTEMPT_IN_PROGRESS", "ATTEMPT_SUPERSEDED", "ORDER_CANCELLED", "STORE_ORDER_CANCELLED", "STORE_ORDER_RETURNED", "PAYMENT_NOT_PENDING"].includes(code)) return 409;
  return 422;
}

// ----------------------------------------------------------------------------------------------- settlement

/** bankCode (EPOINT-D): Epoint's bank / decline code of a try ("000", "116", ...), a short code only, never card data. */
export type SplitResult = { paymentId: string; transaction: string; providerStatus: EpointProviderStatus; amount: string; currency?: string; operationCode?: string; traceId?: string; bankCode?: string };

export type SplitSettlementPayment = {
  id: string; orderId: string; storeOrderId: string; status: SplitPaymentStatus; amount: string; currency: string;
  providerReference: string | null; storeOrderStatus: string; orderStatus: string;
  /** EPOINT-D: the seller's share snapshotted at order time (Epoint split_amount); null when the split was refused. */
  sellerAmount?: string | null;
  /**
   * EPOINT-SPLIT-AMOUNT-FIX-1: how the try of this result was sent (its "started" audit row). null = no mode on record: a
   * window opened before this fix, where the customer was shown goods + seller share. Its success is never PAID by itself.
   */
  attemptMode: EpointSplitAmountMode | null;
  /** APPLE-GOOGLE-PAY-1: "wallet" when the try was an Apple Pay / Google Pay one (its "started" audit row). */
  attemptMethod?: "wallet" | null;
};

/** Which expected amount Epoint reported: the whole goods price ("full"), or only BAGATI's part ("primary"). Rows written
 *  before EPOINT-SPLIT-AMOUNT-FIX-1 may say "seller"; the seller's share alone is not accepted any more. */
export type SplitAmountMatch = "full" | "primary";

export type SplitSettlementDecision =
  | { type: "unchanged"; status: SplitPaymentStatus; note?: "DUPLICATE_PAID" | "STALE_ATTEMPT" }
  | { type: "reject"; code: "NOT_FOUND" | "AMOUNT" | "CURRENCY" | "OPERATION" | "DOWNGRADE" | "STATUS" }
  | { type: "set"; status: "PAID" | "REFUNDED"; amountMatched: SplitAmountMatch }
  /** The try failed (declined card, error): the payment stays PENDING and its reference is cleared, so a new try can start. */
  | { type: "attempt_failed" };

/**
 * THE one place that decides whether the amount Epoint reports for a split payment is "our" amount (success and returned).
 *
 * NOT CONFIRMED by Epoint: the callback / get-status `amount` may be the TOTAL the customer paid, or only the primary
 * merchant's part (= the `amount` we sent). EPOINT-SPLIT-AMOUNT-FIX-1 (owner decision 2026-12-15) accepts exactly:
 *   "full"     the goods price (Payment.amount);
 *   "primary"  goods minus the seller share, only for a try sent in "sum" mode (in "total" mode we sent the goods).
 * Exact comparison in whole qəpik. The seller's share, goods + seller share, anything unreadable or any other number does
 * not match (null), so it is never PAID; the audit row says which one matched.
 */
export function splitCallbackAmountMatches(payment: SplitExpectedAmounts, reportedAmount: string): SplitAmountMatch | null {
  const reported = parseAmountToQepik(reportedAmount), full = parseAmountToQepik(payment.amount);
  if (reported === null || full === null || reported <= BigInt(0)) return null;
  if (reported === full) return "full";
  const primary = expectedPrimaryAmount(payment);
  return primary !== null && reported === parseAmountToQepik(primary) ? "primary" : null;
}

type SplitExpectedAmounts = Pick<SplitSettlementPayment, "amount" | "sellerAmount" | "attemptMode" | "attemptMethod">;

/** BAGATI's part as a try in "sum" mode sent it, or null when that number is not expected for this try. */
function expectedPrimaryAmount(payment: SplitExpectedAmounts): string | null {
  // APPLE-GOOGLE-PAY-1: how Epoint charges and reports a wallet split is not proven. If it charged only BAGATI's part
  // (0.18 of 1.80), "primary" would call that paid. So a wallet try is PAID by the full price only; the rest is reviewed.
  if (payment.attemptMethod === "wallet") return null;
  if (payment.attemptMode !== "sum" || !payment.sellerAmount) return null;
  try { return splitRequestAmounts("sum", payment.amount, payment.sellerAmount).amount; } catch { return null; }
}

/** Pure. Same status mapping as the whole-order flow, plus the attempt rules described at the top of this file. */
export function decideSplitSettlement(payment: SplitSettlementPayment | null, result: SplitResult): SplitSettlementDecision {
  if (!payment || payment.id !== result.paymentId) return { type: "reject", code: "NOT_FOUND" };
  if (result.currency && result.currency !== payment.currency) return { type: "reject", code: "CURRENCY" };
  if (result.operationCode && result.operationCode !== "100") return { type: "reject", code: "OPERATION" };
  const currentAttempt = payment.providerReference !== null && payment.providerReference === result.transaction;
  if (result.providerStatus === "new" || result.providerStatus === "server_error") return { type: "unchanged", status: payment.status };
  if (result.providerStatus === "success") {
    if (payment.status === "PAID") return currentAttempt ? { type: "unchanged", status: "PAID" } : { type: "unchanged", status: "PAID", note: "DUPLICATE_PAID" };
    if (payment.status === "REFUNDED") return { type: "reject", code: "DOWNGRADE" };
    // A window opened before EPOINT-SPLIT-AMOUNT-FIX-1 asked for more than the goods: a person must look at it.
    if (payment.attemptMode === null) return { type: "reject", code: "AMOUNT" };
    // PAID only when the reported amount is the goods price or BAGATI's part of it.
    const matched = splitCallbackAmountMatches(payment, result.amount);
    if (!matched) return { type: "reject", code: "AMOUNT" };
    return { type: "set", status: "PAID", amountMatched: matched };
  }
  if (result.providerStatus === "returned") {
    if (payment.status === "REFUNDED") return { type: "unchanged", status: "REFUNDED" };
    if (payment.status !== "PAID" || !currentAttempt) return { type: "reject", code: "STATUS" };
    const matched = splitCallbackAmountMatches(payment, result.amount);
    if (!matched) return { type: "reject", code: "AMOUNT" };
    return { type: "set", status: "REFUNDED", amountMatched: matched };
  }
  if (result.providerStatus === "failed" || result.providerStatus === "error") {
    if (payment.status === "PAID" || payment.status === "REFUNDED") return { type: "reject", code: "DOWNGRADE" };
    if (payment.status !== "PENDING") return { type: "unchanged", status: payment.status };
    return currentAttempt ? { type: "attempt_failed" } : { type: "unchanged", status: "PENDING", note: "STALE_ATTEMPT" };
  }
  return { type: "reject", code: "STATUS" };
}

/** Audit actions written by the settlement (shown as codes in the admin audit log until labels are approved). */
export const SPLIT_AUDIT = {
  attemptStarted: "EPOINT_SPLIT_ATTEMPT_STARTED",
  amountMismatch: "EPOINT_SPLIT_AMOUNT_MISMATCH",
  duplicatePaid: "EPOINT_SPLIT_DUPLICATE_PAID",
  paidAfterCancellation: "PAYMENT_PAID_AFTER_CANCELLATION",
  /** EPOINT-D: a split payment became PAID; metadata says which amount Epoint reported (full | primary; older rows: full | seller). */
  paid: "EPOINT_SPLIT_PAID",
  /** EPOINT-D: a try failed or errored at the bank; metadata holds the bank code and trace_id only. */
  attemptFailed: "EPOINT_SPLIT_ATTEMPT_FAILED",
} as const;

/** A bank / decline code as Epoint sends it: 1-8 letters or digits. Anything else is not stored. */
export function safeBankCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9]{1,8}$/.test(value) ? value : undefined;
}

/** What the settlement may do to the ONE locked payment row; nothing else is reachable from here. */
export type SplitSettlementOps = {
  setStatus(to: "PAID" | "REFUNDED", transaction: string): Promise<void>;
  clearReference(): Promise<void>;
  audit(action: string, entity: { type: "Payment" | "Order"; id: string }, metadata: Record<string, string | string[]>): Promise<void>;
  /**
   * EPOINT-HARDEN-1: true when this payment already has an audit row of `action` for this Epoint `transaction`. Used so
   * that a callback Epoint sends twice (and the return check asking again) leaves ONE review row, not one per call.
   * Optional for older test fakes; without it every call writes its row, as before.
   */
  hasAudit?(action: string, paymentId: string, transaction: string): Promise<boolean>;
};

export type SplitSettlementStore = {
  /** `transaction` = the Epoint transaction of the result: its try's amount mode is read with the payment.
   *  Runs `work` in one transaction with the payment row locked (null when it does not exist or has no store order). */
  withLockedPayment<T>(paymentId: string, transaction: string, work: (payment: SplitSettlementPayment | null, ops: SplitSettlementOps) => Promise<T>): Promise<T>;
};

/**
 * Applies one verified Epoint result to ONE store order's payment. Idempotent: the row is locked, and a repeated
 * result finds the new state and changes nothing. Other store orders of the same order are never read or written.
 * Nothing is refunded automatically; a mismatch, a second charge and a payment after a cancellation only leave an
 * audit row for a person to handle.
 */
export async function settleSplitResult(store: SplitSettlementStore, result: SplitResult, log: SplitLog): Promise<SplitSettlementDecision> {
  return store.withLockedPayment(result.paymentId, result.transaction, async (payment, ops) => {
    const decision = decideSplitSettlement(payment, result);
    if (!payment) return decision;
    const base = { paymentId: payment.id, storeOrderId: payment.storeOrderId, transaction: result.transaction.slice(0, 120), ...(payment.attemptMethod ? { method: payment.attemptMethod } : {}), ...(result.traceId ? { traceId: result.traceId.slice(0, 80) } : {}) };
    // EPOINT-HARDEN-1: a review row is written once per payment and Epoint transaction (a repeated callback finds it).
    const firstTime = async (action: string) => !ops.hasAudit || !(await ops.hasAudit(action, payment.id, base.transaction));
    if (decision.type === "reject" && decision.code === "AMOUNT" && result.providerStatus === "success") {
      // Money may have been taken for a different amount: never PAID, recorded for review.
      // EPOINT-HARDEN-1 (G1): with our numbers (goods, seller share, and BAGATI's part when it was sent) and the mode of the
      // try ("unknown" = opened before EPOINT-SPLIT-AMOUNT-FIX-1), so a person sees why the reported amount was refused.
      const primary = expectedPrimaryAmount(payment);
      if (await firstTime(SPLIT_AUDIT.amountMismatch)) {
        await ops.audit(SPLIT_AUDIT.amountMismatch, { type: "Payment", id: payment.id }, { ...base, expectedAmount: payment.amount, ...(payment.sellerAmount ? { expectedSellerAmount: payment.sellerAmount } : {}), ...(primary ? { expectedPrimaryAmount: primary } : {}), attemptMode: payment.attemptMode ?? "unknown", reportedAmount: result.amount, review: "manual" });
      }
      log("epoint.split.amount_mismatch", { storeOrderId: payment.storeOrderId, traceId: result.traceId });
    } else if (decision.type === "unchanged" && decision.note === "DUPLICATE_PAID") {
      if (await firstTime(SPLIT_AUDIT.duplicatePaid)) {
        await ops.audit(SPLIT_AUDIT.duplicatePaid, { type: "Payment", id: payment.id }, { ...base, paidTransaction: (payment.providerReference ?? "").slice(0, 120), reportedAmount: result.amount, refund: "manual" });
      }
      log("epoint.split.duplicate_paid", { storeOrderId: payment.storeOrderId, traceId: result.traceId });
    } else if (decision.type === "set") {
      await ops.setStatus(decision.status, result.transaction);
      // EPOINT-D: which amount Epoint reported (the owner learns Epoint's real split behaviour from the first payments).
      if (decision.status === "PAID") await ops.audit(SPLIT_AUDIT.paid, { type: "Payment", id: payment.id }, { ...base, amountMatched: decision.amountMatched, attemptMode: payment.attemptMode ?? "unknown", reportedAmount: result.amount, ...(safeBankCode(result.bankCode) ? { bankCode: safeBankCode(result.bankCode) as string } : {}) });
      if (decision.status === "PAID" && (payment.storeOrderStatus === "CANCELLED" || payment.orderStatus === "CANCELLED")) {
        await ops.audit(SPLIT_AUDIT.paidAfterCancellation, { type: "Order", id: payment.orderId }, { paymentId: payment.id, orderStatus: payment.orderStatus, cancelledStoreOrderIds: [payment.storeOrderId], refund: "manual" });
        log("epoint.paid_after_cancellation", { orderId: payment.orderId });
      }
    } else if (decision.type === "attempt_failed") {
      await ops.clearReference();
      // EPOINT-D: why the try failed, as codes only: Epoint's status, the bank / decline code and trace_id.
      // Never the card mask, rrn, bank_transaction, the data, the signature or a key.
      await ops.audit(SPLIT_AUDIT.attemptFailed, { type: "Payment", id: payment.id }, { ...base, providerStatus: result.providerStatus, ...(safeBankCode(result.bankCode) ? { bankCode: safeBankCode(result.bankCode) as string } : {}) });
      log("epoint.split.attempt_failed", { storeOrderId: payment.storeOrderId, code: safeBankCode(result.bankCode), traceId: result.traceId });
    }
    return decision;
  });
}

/** One status for a whole order of per-store payments (the return page's single line; the readers move in task B2). */
export function splitOrderPaymentStatus(statuses: ReadonlyArray<SplitPaymentStatus>): SplitPaymentStatus {
  if (!statuses.length || statuses.includes("PENDING")) return "PENDING";
  for (const status of ["AUTHORIZED", "PAID", "REFUNDED", "FAILED"] as const) if (statuses.includes(status)) return status;
  return "PENDING";
}
