/**
 * APPLE-GOOGLE-PAY-1: Apple Pay / Google Pay for ONE store order, through Epoint's wallet SPLIT payment.
 *
 * THE ONE PLACE of everything that is special for wallets: the switch, the address, the field names sent, the field names
 * read, and the amount setting. If Epoint's answer differs from what is written here, only this file changes. The checks,
 * the claim, the retry and the settlement are the ones of the card payment (lib/payments/epoint-split.ts).
 *
 * Marks used below:
 *   [docs]        written in Epoint's documentation, https://developer.epoint.az/en/split-payment/token-split-request
 *                 (read on 2026-12-26). It was never tried with our merchant account.
 *   [not proven]  our assumption; the documentation does not say it. Ask Epoint, and look at the first live window.
 *
 * [not proven] as a whole:
 *   - that this endpoint is enabled for our merchant, for Apple Pay and for Google Pay;
 *   - that `redirect_url` opens a full page with the wallet buttons (the documentation calls it "bank payment page");
 *   - that the signed callback and get-status work for these payments the same way as for a card;
 *   - which amount they report (the full price, or only BAGATI's part).
 *
 * Because of the last point a wallet payment becomes PAID only when Epoint reports the FULL goods price
 * (splitCallbackAmountMatches). Any other amount leaves a review row for a person, never "paid".
 *
 * OFF by default. The switch is read on every request, on the server only:
 *   EPOINT_WALLET_PAYMENTS           unset / anything else = off; "test" = only the accounts below; "on" = every customer
 *   EPOINT_WALLET_TEST_EMAILS        test mode: customer account e-mails, separated by commas; empty = nobody
 *   EPOINT_WALLET_SPLIT_REQUEST_URL  unset = the documented address
 *   EPOINT_WALLET_SPLIT_AMOUNT_MODE  "sum" (default) or "total", like EPOINT_SPLIT_AMOUNT_MODE but for wallets only
 * Nothing works while the Epoint payments themselves are off (EPOINT_PAYMENTS_ENABLED).
 */
import { epointSplitAmountMode, httpsEndpoint, readEpointConfig, splitUrlIsPlain, type EpointConfig } from "@/lib/payments/epoint-config";
import type { EpointTransport } from "@/lib/payments/epoint-protocol";
import { encodeEpointData, epointSignature } from "@/lib/payments/epoint-signature";
import { readSplitAnswer, splitRequestValues, type SplitRequestInput } from "@/lib/payments/epoint-split";

/** [docs] the address. */
export const EPOINT_WALLET_SPLIT_REQUEST_URL_DEFAULT = "https://epoint.az/api/1/token/split-payment";

/** Our name -> the field Epoint gets. All names are [docs]; what is [not proven] is said at the field. */
export const WALLET_SPLIT_REQUEST_FIELDS = {
  publicKey: "public_key",
  /** [not proven] the meaning: the documentation says "total", live CARD windows charged amount + split_amount. */
  amount: "amount",
  splitUser: "split_user",
  /** [not proven] whether it is inside `amount` or added to it (see EPOINT_WALLET_SPLIT_AMOUNT_MODE). */
  splitAmount: "split_amount",
  currency: "currency",
  language: "language",
  /** [not proven] that the callback of a wallet payment brings this same value back. */
  orderId: "order_id",
  description: "description",
  /** [not proven] that the wallet page really returns the customer to these two links. */
  successUrl: "success_redirect_url",
  errorUrl: "error_redirect_url",
} as const;

/** Our name -> the field read from Epoint's answer. All names are [docs]. */
export const WALLET_SPLIT_ANSWER_FIELDS = {
  status: "status",
  /** [not proven] that it is a full page (we send the customer there, no iframe). */
  redirectUrl: "redirect_url",
  /** [not proven] that get-status accepts the transaction of a wallet payment. */
  transaction: "transaction",
  traceId: "trace_id",
} as const;

export type EpointWalletMode = "off" | "test" | "on";

/** Only the exact words switch it on; a typing mistake is "off". */
export function epointWalletMode(value: string | undefined): EpointWalletMode {
  const mode = value?.trim().toLowerCase();
  return mode === "test" || mode === "on" ? mode : "off";
}

/** Addresses of Epoint that do NOT split the money: a store's payment must never be started there. */
const NOT_SPLIT_PATHS = ["/api/1/token/payment", "/api/1/token/widget"];

/**
 * The configuration for THIS customer's wallet payment, or null when it is not available to them (off, not a test account,
 * Epoint off, or a wrong address). It is the card configuration with the wallet's own address and amount setting.
 */
export function epointWalletConfig(customerEmail: string | null | undefined, env: NodeJS.ProcessEnv = process.env): EpointConfig | null {
  const mode = epointWalletMode(env.EPOINT_WALLET_PAYMENTS);
  if (mode === "off") return null;
  if (mode === "test") {
    const email = customerEmail?.trim().toLowerCase();
    const allowed = (env.EPOINT_WALLET_TEST_EMAILS ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    if (!email || !allowed.includes(email)) return null;
  }
  const card = readEpointConfig(env);
  if (!card) return null;
  const splitRequestUrl = httpsEndpoint(env.EPOINT_WALLET_SPLIT_REQUEST_URL?.trim() ? env.EPOINT_WALLET_SPLIT_REQUEST_URL : EPOINT_WALLET_SPLIT_REQUEST_URL_DEFAULT, card.environment);
  if (!splitRequestUrl) return null;
  const path = new URL(splitRequestUrl).pathname.replace(/\/+$/, "").toLowerCase();
  if (NOT_SPLIT_PATHS.some((plain) => path.endsWith(plain))) return null;
  const config: EpointConfig = { ...card, splitRequestUrl, splitAmountMode: epointSplitAmountMode(env.EPOINT_WALLET_SPLIT_AMOUNT_MODE) };
  return splitUrlIsPlain(config) ? null : config;
}

/** The signed request. The values (amounts, seller, links) are decided and checked by splitRequestValues, as for a card. */
export function buildEpointWalletSplitPayload(config: EpointConfig, input: SplitRequestInput) {
  const values = splitRequestValues(config, input);
  const F = WALLET_SPLIT_REQUEST_FIELDS;
  const data = encodeEpointData(JSON.stringify({
    [F.publicKey]: config.publicKey,
    // [not proven] sent as text with two decimals ("0.18"), as for a card; the documentation says "Number".
    [F.amount]: values.amount,
    [F.splitUser]: values.splitUser,
    [F.splitAmount]: values.splitAmount,
    [F.currency]: "AZN",
    [F.language]: "az",
    [F.orderId]: input.attemptOrderId,
    [F.description]: values.description,
    [F.successUrl]: values.returnUrl,
    [F.errorUrl]: values.returnUrl,
  }));
  return { data, signature: epointSignature(config.privateKey, data) };
}

/** Same promise as requestEpointSplitPayment: throws unless Epoint answers success with a transaction and an HTTPS page. */
export async function requestEpointWalletSplitPayment(config: EpointConfig, input: SplitRequestInput, transport: EpointTransport) {
  const body = await transport(config.splitRequestUrl, new URLSearchParams(buildEpointWalletSplitPayload(config, input)));
  const answer = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const F = WALLET_SPLIT_ANSWER_FIELDS;
  return readSplitAnswer(config, { status: answer[F.status], redirectUrl: answer[F.redirectUrl], transaction: answer[F.transaction], traceId: answer[F.traceId] });
}
