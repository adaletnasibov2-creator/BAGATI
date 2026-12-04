/**
 * DEVICES-1: the two device routes, with injected dependencies (unit-tested without a server or database).
 *  - Admin  POST /api/admin/users/<userId>/devices: CSRF -> ADMIN -> security.respond -> flood cap (allowAdminRequest
 *    "admin-user-devices") -> body -> the account must be a CUSTOMER or VENDOR (admins manage their own sessions on
 *    /admin/security/sessions) -> close / close-all / block / unblock.
 *  - Seller POST /api/vendor/devices: CSRF -> VENDOR -> per-account flood cap -> close one OTHER device / close all
 *    other devices. Sellers never block (owner decision Q2) and never close the device they are using.
 * Texts: D19 results (lib/devices-text.ts) and existing messages only. Every answer is no-store.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { requireSecurityPermission } from "@/lib/security-monitoring/permissions";
import { DEVICES_1_REUSED, DEVICES_1_TEXT } from "@/lib/devices-text";
import { blockDevice, closeAllDevices, closeDevice, unblockDevice, type DeviceActionResult, type DevicesDb } from "@/lib/user-devices";

export const ADMIN_USER_DEVICES_RATE_LIMIT = { limit: 30, windowMs: 60_000 } as const;
export const SELLER_DEVICES_RATE_LIMIT = { limit: 20, windowMs: 60_000 } as const;
const MANAGED_ROLES: readonly Role[] = ["CUSTOMER", "VENDOR"];
const headers = { "Cache-Control": "no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

// Existing texts (app/api/admin/sessions/route.ts and the admin kit).
const FORBIDDEN = "İcazə yoxdur";
const BAD_REQUEST = "Sorğu məlumatı yanlışdır";
const NOT_FOUND = "Sessiya tapılmadı və ya artıq bağlanıb.";
const CURRENT = "Cari sessiyanı bağlamaq üçün çıxış edin.";

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers });

const adminSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("close"), sessionId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("close-all") }).strict(),
  z.object({ action: z.literal("block"), sessionId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("unblock"), blockId: z.string().regex(ID) }).strict(),
]);

const sellerSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("close"), sessionId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("close-others") }).strict(),
]);

function failure(result: Extract<DeviceActionResult, { ok: false }>) {
  if (result.reason === "current") return json({ error: CURRENT }, 409);
  if (result.reason === "not-blockable") return json({ error: DEVICES_1_REUSED.failed }, 422);
  return json({ error: NOT_FOUND }, 404);
}

type Body = { ok: true; value: unknown } | { ok: false; response: Response };

export type AdminDevicesDeps = {
  csrf: () => Response | null;
  requireAdmin: () => Promise<{ id: string; role: Role } | null>;
  allow: (adminId: string) => boolean;
  body: () => Promise<Body>;
  findUser: (userId: string) => Promise<{ id: string; role: Role } | null>;
  db: DevicesDb;
};

export async function handleAdminDevices(userId: string, deps: AdminDevicesDeps): Promise<Response> {
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  const admin = await deps.requireAdmin();
  if (!admin || !requireSecurityPermission(admin, "security.respond")) return json({ error: FORBIDDEN }, 403);
  if (!deps.allow(admin.id)) return rateLimitedResponse(Math.ceil(ADMIN_USER_DEVICES_RATE_LIMIT.windowMs / 1000));
  if (!ID.test(userId)) return json({ error: BAD_REQUEST }, 400);
  const body = await deps.body();
  if (!body.ok) return body.response;
  const parsed = adminSchema.safeParse(body.value);
  if (!parsed.success) return json({ error: BAD_REQUEST }, 400);
  const account = await deps.findUser(userId);
  if (!account) return json({ error: DEVICES_1_REUSED.failed }, 404);
  if (!MANAGED_ROLES.includes(account.role)) return json({ error: FORBIDDEN }, 403);
  const action = parsed.data;
  if (action.action === "close-all") {
    const result = await closeAllDevices(deps.db, { actorId: admin.id, userId: account.id, by: "admin" });
    return json({ ok: true, count: result.ok ? result.count : 0, message: DEVICES_1_TEXT.closedMany(result.ok ? result.count : 0) });
  }
  const result = action.action === "close"
    ? await closeDevice(deps.db, { actorId: admin.id, userId: account.id, sessionId: action.sessionId, by: "admin" })
    : action.action === "block"
      ? await blockDevice(deps.db, { adminId: admin.id, userId: account.id, sessionId: action.sessionId })
      : await unblockDevice(deps.db, { adminId: admin.id, userId: account.id, blockId: action.blockId });
  if (!result.ok) return failure(result);
  const message = action.action === "close" ? DEVICES_1_TEXT.closed : action.action === "block" ? DEVICES_1_TEXT.blocked : DEVICES_1_TEXT.unblocked;
  return json({ ok: true, count: result.count, message });
}

export type SellerDevicesDeps = {
  csrf: () => Response | null;
  requireSeller: () => Promise<{ id: string } | null>;
  allow: (userId: string) => boolean;
  body: () => Promise<Body>;
  currentSessionId: () => Promise<string | null>;
  db: DevicesDb;
};

export async function handleSellerDevices(deps: SellerDevicesDeps): Promise<Response> {
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  const seller = await deps.requireSeller();
  if (!seller) return json({ error: FORBIDDEN }, 403);
  if (!deps.allow(seller.id)) return rateLimitedResponse(Math.ceil(SELLER_DEVICES_RATE_LIMIT.windowMs / 1000));
  const body = await deps.body();
  if (!body.ok) return body.response;
  const parsed = sellerSchema.safeParse(body.value);
  if (!parsed.success) return json({ error: BAD_REQUEST }, 400);
  const current = await deps.currentSessionId();
  if (!current) return json({ error: FORBIDDEN }, 403);
  if (parsed.data.action === "close-others") {
    const result = await closeAllDevices(deps.db, { actorId: seller.id, userId: seller.id, by: "seller", keepSessionId: current });
    return json({ ok: true, count: result.ok ? result.count : 0, message: DEVICES_1_TEXT.closedMany(result.ok ? result.count : 0) });
  }
  const result = await closeDevice(deps.db, { actorId: seller.id, userId: seller.id, sessionId: parsed.data.sessionId, by: "seller", keepSessionId: current });
  if (!result.ok) return failure(result);
  return json({ ok: true, count: result.count, message: DEVICES_1_TEXT.closed });
}
