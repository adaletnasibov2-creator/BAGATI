/**
 * SELLER-API-1: the JSON answers of /api/seller/v1/*. Pure (no database).
 *
 * Every answer: `Cache-Control: no-store` and `X-Request-Id`. Errors: `{ error: { code, message }, requestId }`.
 * The messages are for the seller's developer: short, English, fixed per code (owner-approved text T20).
 */
import { NextResponse } from "next/server";

export const SELLER_API_BASE_PATH = "/api/seller/v1";

export const SELLER_API_ERROR_MESSAGES = {
  INVALID_JSON: "The request body is not valid JSON.",
  VALIDATION: "The request does not have the expected shape.",
  KEY_IN_URL: "Send the API key only in the Authorization header, never in the address.",
  IDEMPOTENCY_KEY_REQUIRED: "Send an Idempotency-Key header (1-80 characters: letters, digits, - and _).",
  INVALID_CURSOR: "The cursor is not valid. Start again without a cursor.",
  INVALID_DATE: "A date is not a valid ISO-8601 time.",
  UNAUTHORIZED: "Missing, invalid, revoked or expired API key.",
  SCOPE_MISSING: "This API key does not have the permission for this request.",
  STORE_NOT_ALLOWED: "This store cannot use the API right now.",
  IDEMPOTENCY_KEY_REUSED: "This Idempotency-Key was already used with a different request body.",
  IDEMPOTENCY_IN_PROGRESS: "A request with this Idempotency-Key is still running. Retry later.",
  BODY_TOO_LARGE: "The request body is too large.",
  BATCH_TOO_LARGE: "Too many items in one request.",
  HOURLY_ITEM_LIMIT: "This store has sent too many items in the last hour. Retry later.",
  RATE_LIMITED: "Too many requests. Retry after the number of seconds in Retry-After.",
  API_DISABLED: "The seller API is switched off.",
  INTERNAL: "Unexpected error. Retry later; quote the requestId if it repeats.",
} as const;
export type SellerApiErrorCode = keyof typeof SELLER_API_ERROR_MESSAGES;

export const SELLER_API_ERROR_STATUS: Record<SellerApiErrorCode, number> = {
  INVALID_JSON: 400,
  VALIDATION: 422,
  KEY_IN_URL: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  INVALID_CURSOR: 400,
  INVALID_DATE: 400,
  UNAUTHORIZED: 401,
  SCOPE_MISSING: 403,
  STORE_NOT_ALLOWED: 403,
  IDEMPOTENCY_KEY_REUSED: 409,
  IDEMPOTENCY_IN_PROGRESS: 409,
  BODY_TOO_LARGE: 413,
  BATCH_TOO_LARGE: 422,
  HOURLY_ITEM_LIMIT: 429,
  RATE_LIMITED: 429,
  API_DISABLED: 503,
  INTERNAL: 500,
};

export function sellerApiHeaders(requestId: string, extra: Record<string, string> = {}): Record<string, string> {
  return { "Cache-Control": "no-store", "X-Request-Id": requestId, ...extra };
}

export function sellerApiJson(body: unknown, requestId: string, status = 200, extra: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: sellerApiHeaders(requestId, extra) });
}

export function sellerApiError(code: SellerApiErrorCode, requestId: string, extra: Record<string, string> = {}): NextResponse {
  return sellerApiJson({ error: { code, message: SELLER_API_ERROR_MESSAGES[code] }, requestId }, requestId, SELLER_API_ERROR_STATUS[code], extra);
}

/** The error code carried by a response built by sellerApiError (for the journal), or null. */
export function sellerApiErrorCodeOf(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("error" in body)) return null;
  const error = (body as { error: unknown }).error;
  return error && typeof error === "object" && "code" in error && typeof (error as { code: unknown }).code === "string" ? (error as { code: string }).code : null;
}

/** An ISO-8601 time with a zone (Z or ±hh:mm), or null. */
export function parseIsoTime(value: unknown): Date | null {
  if (typeof value !== "string" || value.length > 40) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** An opaque page cursor: base64url of JSON. */
export function encodeCursor(value: Record<string, string>): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export function decodeCursor(value: string | null, keys: readonly string[]): Record<string, string> | null {
  if (!value || value.length > 400 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (Object.keys(record).length !== keys.length) return null;
    const out: Record<string, string> = {};
    for (const key of keys) {
      if (typeof record[key] !== "string" || (record[key] as string).length > 120) return null;
      out[key] = record[key] as string;
    }
    return out;
  } catch {
    return null;
  }
}

/** A whole number from the query string within [min, max]; missing -> fallback; anything else -> null. */
export function queryInteger(value: string | null, fallback: number, min: number, max: number): number | null {
  if (value === null || value === "") return fallback;
  if (!/^\d{1,6}$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}
