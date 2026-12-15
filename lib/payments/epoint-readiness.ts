/**
 * EPOINT-D: a read-only answer to "is the server ready for Epoint?", for the owner before the first live payment.
 *
 * Returns ONLY booleans and short codes, plus the one callback address Epoint is expected to call. It never returns,
 * logs or compares a key value beyond "present / not present". No route uses it (owner decision); it is called from a
 * unit test, and can be called from a server console. The answer `configComplete` is exactly the switch the site uses
 * (readEpointConfig): when it is false, the site behaves as if Epoint were off.
 */
import { EPOINT_SPLIT_REQUEST_URL_DEFAULT, epointSplitAmountMode, httpsEndpoint, readEpointConfig, splitUrlIsPlain, type EpointEnvironment, type EpointSplitAmountMode } from "@/lib/payments/epoint-config";

/** The site's canonical origin (no www) and the result link to enter in Epoint's cabinet. */
export const EPOINT_CANONICAL_ORIGIN = "https://shopbagati.com";
export const EPOINT_EXPECTED_CALLBACK_URL = `${EPOINT_CANONICAL_ORIGIN}/api/payments/epoint/callback`;

export type EpointReadinessIssue =
  | "ENABLED_FLAG_NOT_SET" | "ENVIRONMENT_INVALID" | "PUBLIC_KEY_MISSING" | "PRIVATE_KEY_MISSING"
  | "CREATE_URL_INVALID" | "STATUS_URL_INVALID" | "SPLIT_URL_INVALID" | "SPLIT_URL_IS_PLAIN" | "SPLIT_AMOUNT_MODE_UNKNOWN" | "APP_BASE_URL_NOT_CANONICAL_HTTPS";

export type EpointReadiness = {
  enabledFlagSet: boolean;
  environment: EpointEnvironment | null;
  publicKeyPresent: boolean;
  privateKeyPresent: boolean;
  createPaymentUrlValid: boolean;
  statusUrlValid: boolean;
  /** Unset = the documented default, which is valid. */
  splitUrlValid: boolean;
  /** EPOINT-SPLIT-AMOUNT-FIX-1: the mode in use; an unknown value is reported as an issue and works as "sum". */
  splitAmountMode: EpointSplitAmountMode;
  appBaseUrlHttpsCanonical: boolean;
  /** readEpointConfig() !== null: the site would start and settle payments. */
  configComplete: boolean;
  expectedCallbackUrl: string;
  issues: EpointReadinessIssue[];
};

export function describeEpointReadiness(env: NodeJS.ProcessEnv = process.env): EpointReadiness {
  const enabledFlagSet = env.EPOINT_PAYMENTS_ENABLED === "1";
  const environment = env.EPOINT_ENVIRONMENT === "sandbox" || env.EPOINT_ENVIRONMENT === "production" ? env.EPOINT_ENVIRONMENT : null;
  const checkAs: EpointEnvironment = environment ?? "production";
  const publicKeyPresent = Boolean(env.EPOINT_PUBLIC_KEY?.trim());
  const privateKeyPresent = Boolean(env.EPOINT_PRIVATE_KEY?.trim());
  const createPaymentUrlValid = httpsEndpoint(env.EPOINT_CREATE_PAYMENT_URL, checkAs) !== null;
  const statusUrlValid = httpsEndpoint(env.EPOINT_STATUS_URL, checkAs) !== null;
  const splitUrlValid = httpsEndpoint(env.EPOINT_SPLIT_REQUEST_URL?.trim() ? env.EPOINT_SPLIT_REQUEST_URL : EPOINT_SPLIT_REQUEST_URL_DEFAULT, checkAs) !== null;
  const splitAmountMode = epointSplitAmountMode(env.EPOINT_SPLIT_AMOUNT_MODE);
  let appBaseUrlHttpsCanonical = false;
  try { appBaseUrlHttpsCanonical = new URL((env.APP_BASE_URL ?? "").trim()).origin === EPOINT_CANONICAL_ORIGIN; } catch { appBaseUrlHttpsCanonical = false; }
  const issues: EpointReadinessIssue[] = [];
  if (!enabledFlagSet) issues.push("ENABLED_FLAG_NOT_SET");
  if (!environment) issues.push("ENVIRONMENT_INVALID");
  if (!publicKeyPresent) issues.push("PUBLIC_KEY_MISSING");
  if (!privateKeyPresent) issues.push("PRIVATE_KEY_MISSING");
  if (!createPaymentUrlValid) issues.push("CREATE_URL_INVALID");
  if (!statusUrlValid) issues.push("STATUS_URL_INVALID");
  if (!splitUrlValid) issues.push("SPLIT_URL_INVALID");
  const config = readEpointConfig(env);
  if (config && splitUrlIsPlain(config)) issues.push("SPLIT_URL_IS_PLAIN");
  if (env.EPOINT_SPLIT_AMOUNT_MODE?.trim() && env.EPOINT_SPLIT_AMOUNT_MODE.trim().toLowerCase() !== splitAmountMode) issues.push("SPLIT_AMOUNT_MODE_UNKNOWN");
  if (!appBaseUrlHttpsCanonical) issues.push("APP_BASE_URL_NOT_CANONICAL_HTTPS");
  return {
    enabledFlagSet, environment, publicKeyPresent, privateKeyPresent, createPaymentUrlValid, statusUrlValid, splitUrlValid, splitAmountMode,
    appBaseUrlHttpsCanonical, configComplete: config !== null, expectedCallbackUrl: EPOINT_EXPECTED_CALLBACK_URL, issues,
  };
}
