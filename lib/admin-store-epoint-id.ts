/**
 * EPOINT-A: an admin saves or clears a store's Epoint ID on /admin/stores/<id>.
 * POST /api/admin/stores/[storeId]/epoint-id with { value }: ADMIN only, CSRF, rate limited, capped body, one
 * transaction (row lock, update, audit row with the old and the new value masked). An empty value clears the ID.
 * Nothing customer-facing reads the field yet; Epoint itself stays switched off.
 */
import { NextResponse } from "next/server";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { maskEpointSplitUser, parseEpointSplitUser, STORE_EPOINT_ID_TEXT } from "@/lib/store-epoint-id";

export const ADMIN_STORE_EPOINT_ID_CODE = "ADMIN_STORE_EPOINT_ID";
/** Per admin (and trusted IP) in this process. */
export const ADMIN_STORE_EPOINT_ID_RATE_LIMIT = { limit: 20, windowMs: 60_000 } as const;

const STORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type SetStoreEpointIdOutcome =
  | { kind: "NOT_FOUND" }
  | { kind: "UNCHANGED"; value: string | null }
  | { kind: "SAVED"; value: string }
  | { kind: "CLEARED" };

/** Inside one transaction: lock the store row, write the three fields, write one audit row (masked values only). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma transaction client or an in-memory test fake.
export async function setStoreEpointId(tx: any, input: { storeId: string; adminId: string; value: string | null }, now = new Date()): Promise<SetStoreEpointIdOutcome> {
  await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${input.storeId} FOR UPDATE`;
  const store: { id: string; epointSplitUser: string | null } | null = await tx.store.findUnique({ where: { id: input.storeId }, select: { id: true, epointSplitUser: true } });
  if (!store) return { kind: "NOT_FOUND" };
  const previous = store.epointSplitUser ?? null;
  if (previous === input.value) return { kind: "UNCHANGED", value: previous };
  await tx.store.update({
    where: { id: store.id },
    data: input.value === null
      ? { epointSplitUser: null, epointSplitUserSetAt: null, epointSplitUserSetById: null }
      : { epointSplitUser: input.value, epointSplitUserSetAt: now, epointSplitUserSetById: input.adminId },
  });
  await tx.auditLog.create({
    data: {
      actorId: input.adminId,
      action: ADMIN_STORE_EPOINT_ID_CODE,
      entityType: "Store",
      entityId: store.id,
      metadata: { previous: maskEpointSplitUser(previous), next: maskEpointSplitUser(input.value), cleared: input.value === null },
    },
  });
  return input.value === null ? { kind: "CLEARED" } : { kind: "SAVED", value: input.value };
}

export type StoreEpointIdRouteDeps = {
  /** requireRole("ADMIN") (2FA enforced there when required); null = not an admin. */
  requireAdmin: () => Promise<{ id: string } | null>;
  /** CSRF check (also enforced by middleware for every /api route); a Response = rejected. */
  csrf: () => Response | null;
  /** allowAdminRequest with ADMIN_STORE_EPOINT_ID_RATE_LIMIT. */
  allow: (adminId: string) => boolean;
  /** The capped JSON body, or the ready 413 / 400 answer. */
  body: () => Promise<{ ok: true; value: unknown } | { ok: false; response: Response }>;
  /** prisma.$transaction(fn). */
  transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T>;
};

const noStore = { "Cache-Control": "no-store" } as const;

/** Every answer uses the approved texts or texts that already exist in the admin routes. */
export async function handleStoreEpointId(storeId: string, deps: StoreEpointIdRouteDeps): Promise<Response> {
  const admin = await deps.requireAdmin();
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403, headers: noStore });
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!STORE_ID_PATTERN.test(storeId)) return NextResponse.json({ error: "Mağaza identifikatoru yanlışdır" }, { status: 422, headers: noStore });
  if (!deps.allow(admin.id)) return rateLimitedResponse(Math.ceil(ADMIN_STORE_EPOINT_ID_RATE_LIMIT.windowMs / 1000));
  const body = await deps.body();
  if (!body.ok) return body.response;
  const raw = body.value && typeof body.value === "object" && !Array.isArray(body.value) ? (body.value as { value?: unknown }).value : undefined;
  const parsed = raw === undefined ? { ok: false as const } : parseEpointSplitUser(raw);
  if (!parsed.ok) return NextResponse.json({ error: STORE_EPOINT_ID_TEXT.invalid, code: "EPOINT_ID_INVALID" }, { status: 422, headers: noStore });
  try {
    const outcome = await deps.transaction((tx) => setStoreEpointId(tx, { storeId, adminId: admin.id, value: parsed.value }));
    if (outcome.kind === "NOT_FOUND") return NextResponse.json({ error: "Mağaza tapılmadı" }, { status: 404, headers: noStore });
    const value = outcome.kind === "CLEARED" ? null : outcome.value;
    return NextResponse.json({ ok: true, value, message: value === null ? STORE_EPOINT_ID_TEXT.cleared : STORE_EPOINT_ID_TEXT.saved }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "Yadda saxlamaq alınmadı." }, { status: 500, headers: noStore });
  }
}
