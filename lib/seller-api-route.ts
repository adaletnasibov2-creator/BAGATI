/**
 * SELLER-API-1: the frame of every /api/seller/v1/* route: request id, authentication (lib/seller-api-auth.ts), one
 * journal row (SellerApiLog) per request whose key was valid, and a generic 500 that never shows the error text.
 *
 * Journal row: time, method, endpoint, HTTP status, items received / changed / refused, error codes, duration. Never the
 * key, the request body, prices or stock numbers. Written after the answer is built; a failed write never changes the
 * answer. Rate-limited refusals are not written (a flood must not turn into a flood of writes). Rows older than 30 days
 * and expired idempotency rows are removed now and then (about 1 request in 200), in the background.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { authenticateSellerApi, defaultSellerApiAuthDeps, type SellerApiAuthDeps, type SellerApiContext, type SellerApiEndpoint } from "@/lib/seller-api-auth";
import { sellerApiError } from "@/lib/seller-api-http";
import type { SellerApiScope } from "@/lib/seller-api-key";

export const SELLER_API_LOG_RETENTION_DAYS = 30;
export const SELLER_API_CLEANUP_CHANCE = 1 / 200;

/** What a handler reports for the journal besides the response itself. */
export type SellerApiOutcome = { response: Response; itemsReceived?: number; itemsChanged?: number; itemsRefused?: number; errorCodes?: string[] };

export type SellerApiLogEntry = {
  storeId: string; keyId: string; requestId: string; method: string; endpoint: SellerApiEndpoint; httpStatus: number;
  itemsReceived: number; itemsChanged: number; itemsRefused: number; errorCodes: string[]; durationMs: number;
};

export type SellerApiRouteDeps = {
  auth: SellerApiAuthDeps;
  writeLog: (entry: SellerApiLogEntry) => Promise<void>;
  cleanup: (now: Date) => Promise<void>;
  random: () => number;
  clock: () => number;
};

export const defaultSellerApiRouteDeps: SellerApiRouteDeps = {
  auth: defaultSellerApiAuthDeps,
  writeLog: async (entry) => { await prisma.sellerApiLog.create({ data: entry }); },
  cleanup: async (now) => {
    await prisma.sellerApiLog.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - SELLER_API_LOG_RETENTION_DAYS * 86_400_000) } } });
    await prisma.sellerApiRequest.deleteMany({ where: { expiresAt: { lt: now } } });
  },
  random: Math.random,
  clock: Date.now,
};

/** Distinct error codes, at most 20, each at most 40 characters (the journal column is a short list). */
export function journalErrorCodes(codes: readonly string[]): string[] {
  return [...new Set(codes.filter((code) => typeof code === "string" && code.length > 0).map((code) => code.slice(0, 40)))].slice(0, 20);
}

async function responseErrorCode(response: Response): Promise<string | null> {
  if (response.status < 400) return null;
  try {
    const body: unknown = await response.clone().json();
    const error = body && typeof body === "object" && "error" in body ? (body as { error: unknown }).error : null;
    return error && typeof error === "object" && "code" in error && typeof (error as { code: unknown }).code === "string" ? (error as { code: string }).code : null;
  } catch {
    return null;
  }
}

export async function runSellerApiRoute(
  request: Request,
  options: { endpoint: SellerApiEndpoint; scopes: readonly SellerApiScope[]; allowBlockedStore?: boolean },
  handler: (context: SellerApiContext) => Promise<SellerApiOutcome>,
  deps: SellerApiRouteDeps = defaultSellerApiRouteDeps,
): Promise<Response> {
  const started = deps.clock();
  const requestId = randomUUID();
  const auth = await authenticateSellerApi(request, { ...options, requestId }, deps.auth);
  let outcome: SellerApiOutcome;
  let known: { keyId: string; storeId: string } | null;
  if (!auth.ok) {
    if (!auth.known || auth.code === "RATE_LIMITED") return auth.response;
    outcome = { response: auth.response, errorCodes: [auth.code] };
    known = auth.known;
  } else {
    known = { keyId: auth.context.keyId, storeId: auth.context.storeId };
    try {
      outcome = await handler(auth.context);
    } catch (error) {
      console.error(JSON.stringify({ event: "seller_api.error", endpoint: options.endpoint, requestId, name: error instanceof Error ? error.name : typeof error }));
      outcome = { response: sellerApiError("INTERNAL", requestId), errorCodes: ["INTERNAL"] };
    }
  }
  const code = await responseErrorCode(outcome.response);
  const entry: SellerApiLogEntry = {
    storeId: known.storeId,
    keyId: known.keyId,
    requestId,
    method: request.method.toUpperCase().slice(0, 8),
    endpoint: options.endpoint,
    httpStatus: outcome.response.status,
    itemsReceived: outcome.itemsReceived ?? 0,
    itemsChanged: outcome.itemsChanged ?? 0,
    itemsRefused: outcome.itemsRefused ?? 0,
    errorCodes: journalErrorCodes([...(code ? [code] : []), ...(outcome.errorCodes ?? [])]),
    durationMs: Math.max(0, Math.round(deps.clock() - started)),
  };
  try { await deps.writeLog(entry); } catch (error) {
    console.error(JSON.stringify({ event: "seller_api.journal_failed", requestId, name: error instanceof Error ? error.name : typeof error }));
  }
  if (deps.random() < SELLER_API_CLEANUP_CHANCE) void deps.cleanup(new Date()).catch(() => undefined);
  return outcome.response;
}
