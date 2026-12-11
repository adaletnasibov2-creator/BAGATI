/**
 * SELLER-API-1: Idempotency-Key for POST /api/seller/v1/stock-price (SellerApiRequest rows, kept 24 hours).
 *
 *  - first use of (key, Idempotency-Key): a PROCESSING row is inserted, the request runs, the answer is saved (DONE);
 *  - same Idempotency-Key + same body (SHA-256 of the canonical JSON) after DONE: the saved answer again
 *    (`Idempotent-Replayed: true`), nothing is written twice;
 *  - same Idempotency-Key + another body: 409 IDEMPOTENCY_KEY_REUSED;
 *  - still PROCESSING: 409 IDEMPOTENCY_IN_PROGRESS, unless it started more than 5 minutes ago (a crashed run): then this
 *    request takes it over (compare-and-set on createdAt, so only one does);
 *  - an expired row (older than 24 hours) is taken over the same way;
 *  - a run that fails with an error deletes its PROCESSING row, so the same Idempotency-Key can be retried.
 */
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { stableJson } from "@/lib/sku-normalization";

export const SELLER_API_IDEMPOTENCY_TTL_MS = 24 * 60 * 60_000;
export const SELLER_API_IDEMPOTENCY_TAKEOVER_MS = 5 * 60_000;
const IDEMPOTENCY_KEY_TEXT = /^[A-Za-z0-9_-]{1,80}$/;

export function readIdempotencyKey(headers: Headers): string | null {
  const value = headers.get("idempotency-key")?.trim() ?? "";
  return IDEMPOTENCY_KEY_TEXT.test(value) ? value : null;
}

export function requestHash(body: unknown): string {
  return createHash("sha256").update(stableJson(body)).digest("hex");
}

type Row = { id: string; requestHash: string; state: string; responseStatus: number | null; responseBody: unknown; createdAt: Date; expiresAt: Date };

export type IdempotencyDb = {
  sellerApiRequest: {
    create: (args: { data: Prisma.SellerApiRequestUncheckedCreateInput }) => Promise<unknown>;
    findUnique: (args: { where: { keyId_idempotencyKey: { keyId: string; idempotencyKey: string } } }) => Promise<Row | null>;
    updateMany: (args: { where: Prisma.SellerApiRequestWhereInput; data: Prisma.SellerApiRequestUncheckedUpdateManyInput }) => Promise<{ count: number }>;
    deleteMany: (args: { where: Prisma.SellerApiRequestWhereInput }) => Promise<{ count: number }>;
  };
};

export type IdempotencyClaim =
  | { kind: "RUN"; rowId: string }
  | { kind: "REPLAY"; status: number; body: unknown }
  | { kind: "REUSED" }
  | { kind: "IN_PROGRESS" };

function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code: unknown }).code === "P2002");
}

export async function claimIdempotency(db: IdempotencyDb, input: { keyId: string; idempotencyKey: string; endpoint: string; hash: string; now: Date }): Promise<IdempotencyClaim> {
  const id = randomUUID();
  const expiresAt = new Date(input.now.getTime() + SELLER_API_IDEMPOTENCY_TTL_MS);
  try {
    await db.sellerApiRequest.create({ data: { id, keyId: input.keyId, idempotencyKey: input.idempotencyKey, endpoint: input.endpoint, requestHash: input.hash, state: "PROCESSING", createdAt: input.now, expiresAt } });
    return { kind: "RUN", rowId: id };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  const existing = await db.sellerApiRequest.findUnique({ where: { keyId_idempotencyKey: { keyId: input.keyId, idempotencyKey: input.idempotencyKey } } });
  if (!existing) return { kind: "IN_PROGRESS" };
  const takeOver = async () => {
    const taken = await db.sellerApiRequest.updateMany({
      where: { id: existing.id, createdAt: existing.createdAt },
      data: { requestHash: input.hash, endpoint: input.endpoint, state: "PROCESSING", responseStatus: null, responseBody: Prisma.DbNull, createdAt: input.now, expiresAt },
    });
    return taken.count === 1 ? { kind: "RUN" as const, rowId: existing.id } : { kind: "IN_PROGRESS" as const };
  };
  if (existing.expiresAt.getTime() <= input.now.getTime()) return takeOver();
  if (existing.requestHash !== input.hash) return { kind: "REUSED" };
  if (existing.state === "DONE" && existing.responseStatus) return { kind: "REPLAY", status: existing.responseStatus, body: existing.responseBody };
  if (input.now.getTime() - existing.createdAt.getTime() > SELLER_API_IDEMPOTENCY_TAKEOVER_MS) return takeOver();
  return { kind: "IN_PROGRESS" };
}

export async function finishIdempotency(db: IdempotencyDb, rowId: string, status: number, body: unknown): Promise<void> {
  await db.sellerApiRequest.updateMany({ where: { id: rowId, state: "PROCESSING" }, data: { state: "DONE", responseStatus: status, responseBody: body as Prisma.InputJsonValue } });
}

export async function releaseIdempotency(db: IdempotencyDb, rowId: string): Promise<void> {
  await db.sellerApiRequest.deleteMany({ where: { id: rowId, state: "PROCESSING" } });
}
