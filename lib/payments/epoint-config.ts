export type EpointEnvironment = "sandbox" | "production";

/**
 * EPOINT-SPLIT-AMOUNT-FIX-1: what /split-request means by `amount`.
 *   "sum"    Epoint charges the customer amount + split_amount (seen in two live windows, 2026-12-15), so amount is only
 *            BAGATI's part: goods minus the seller share. The default.
 *   "total"  amount is the whole price and split_amount a part of it (Epoint's written documentation; the old way).
 * EPOINT_SPLIT_AMOUNT_MODE switches it without a code change (set it and redeploy). Unset, empty or unknown = "sum": with
 * "sum" the customer can never be charged more than the goods price, whichever meaning Epoint uses.
 */
export type EpointSplitAmountMode = "sum" | "total";
export function epointSplitAmountMode(value: string | undefined): EpointSplitAmountMode {
  return value?.trim().toLowerCase() === "total" ? "total" : "sum";
}

export type EpointConfig = {
  environment: EpointEnvironment;
  publicKey: string;
  privateKey: string;
  createPaymentUrl: string;
  statusUrl: string;
  /** EPOINT-B3: POST /api/1/split-request (one seller + the platform per payment). */
  splitRequestUrl: string;
  /** EPOINT-SPLIT-AMOUNT-FIX-1: used when a payment is STARTED; a running try keeps the mode it was started with. */
  splitAmountMode: EpointSplitAmountMode;
  appBaseUrl: string;
};

/** Epoint's documented split endpoint; EPOINT_SPLIT_REQUEST_URL replaces it (same rules as the other URLs). */
export const EPOINT_SPLIT_REQUEST_URL_DEFAULT = "https://epoint.az/api/1/split-request";

/** Exported for lib/payments/epoint-readiness.ts (EPOINT-D); the same rule decides whether payments are enabled. */
export function httpsEndpoint(value: string | undefined, environment: EpointEnvironment) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.username || url.password || url.hash) return null;
    if (url.protocol === "https:") return url.toString();
    if (environment === "sandbox" && url.protocol === "http:" && local) return url.toString();
    return null;
  } catch {
    return null;
  }
}

/**
 * EPOINT-SPLIT-AMOUNT-FIX-1: true when the split URL is really the plain payment URL (/api/1/request, or the same address as
 * EPOINT_CREATE_PAYMENT_URL). A split payment must never be started there. Unset is fine: it means the split default above.
 */
export function splitUrlIsPlain(config: { splitRequestUrl: string; createPaymentUrl: string }): boolean {
  const address = (value: string) => { const url = new URL(value); return { host: url.host.toLowerCase(), path: url.pathname.replace(/\/+$/, "").toLowerCase() }; };
  const split = address(config.splitRequestUrl), plain = address(config.createPaymentUrl);
  return (split.host === plain.host && split.path === plain.path) || split.path.endsWith("/api/1/request");
}

/** Explicit opt-in. Missing or partial configuration never selects a fake gateway. */
export function readEpointConfig(env: NodeJS.ProcessEnv = process.env): EpointConfig | null {
  if (env.EPOINT_PAYMENTS_ENABLED !== "1") return null;
  const environment = env.EPOINT_ENVIRONMENT === "sandbox" || env.EPOINT_ENVIRONMENT === "production" ? env.EPOINT_ENVIRONMENT : null;
  if (!environment) return null;
  const publicKey = env.EPOINT_PUBLIC_KEY?.trim() ?? "";
  const privateKey = env.EPOINT_PRIVATE_KEY ?? "";
  const createPaymentUrl = httpsEndpoint(env.EPOINT_CREATE_PAYMENT_URL, environment);
  const statusUrl = httpsEndpoint(env.EPOINT_STATUS_URL, environment);
  // Unset or empty -> the documented default; a value that is set but not a valid HTTPS URL keeps payments disabled.
  const splitRequestUrl = httpsEndpoint(env.EPOINT_SPLIT_REQUEST_URL?.trim() ? env.EPOINT_SPLIT_REQUEST_URL : EPOINT_SPLIT_REQUEST_URL_DEFAULT, environment);
  const appBase = env.APP_BASE_URL?.trim() ?? "";
  let appBaseUrl: string | null = null;
  try {
    const url = new URL(appBase);
    if (environment === "production" && url.protocol === "https:") appBaseUrl = url.origin;
    if (environment === "sandbox" && (url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1")) appBaseUrl = url.origin;
  } catch { /* An unusable origin keeps payments disabled. */ }
  if (!environment || !publicKey || !privateKey.trim() || !createPaymentUrl || !statusUrl || !splitRequestUrl || !appBaseUrl) return null;
  return { environment, publicKey, privateKey, createPaymentUrl, statusUrl, splitRequestUrl, splitAmountMode: epointSplitAmountMode(env.EPOINT_SPLIT_AMOUNT_MODE), appBaseUrl };
}
