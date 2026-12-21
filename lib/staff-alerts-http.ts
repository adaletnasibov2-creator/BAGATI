/**
 * ADMIN-STAFF-3: GET/POST /api/admin/staff-alerts, with injected dependencies (unit-tested without a server or database).
 *  - GET: the owner's open new-device alerts (at most 5, newest first), texts complete (T41). Staff and visitors: 403,
 *    nothing read. The admin shell asks only for the owner's own pages.
 *  - POST {sessionId}: "Tanıyıram" (owner only, CSRF, per-admin budget): closes one alert, one audit row. Idempotent: an
 *    alert that is already closed answers ok with changed=false.
 * Every answer is no-store.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { STAFF_DEVICES_REUSED as R } from "@/lib/staff-devices-text";
import type { NewDeviceAlert } from "@/lib/staff-devices";

export const ADMIN_STAFF_ALERTS_RATE_LIMIT = { limit: 30, windowMs: 60_000 } as const;
const headers = { "Cache-Control": "no-store" };
const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers });
const ackSchema = z.object({ sessionId: z.string().uuid() }).strict();

export type StaffAlertsDeps = {
  /** The OWNER (requireRole("ADMIN")), else null. */
  requireOwner: () => Promise<{ id: string } | null>;
  csrf: () => Response | null;
  allow: (ownerId: string) => boolean;
  body: () => Promise<{ ok: true; value: unknown } | { ok: false; response: Response }>;
  load: () => Promise<NewDeviceAlert[]>;
  acknowledge: (input: { ownerId: string; sessionId: string }) => Promise<boolean>;
};

export async function handleStaffAlertsGet(deps: Pick<StaffAlertsDeps, "requireOwner" | "load">): Promise<Response> {
  const owner = await deps.requireOwner();
  if (!owner) return json({ error: R.forbidden }, 403);
  return json({ alerts: await deps.load() });
}

export async function handleStaffAlertsAck(deps: StaffAlertsDeps): Promise<Response> {
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  const owner = await deps.requireOwner();
  if (!owner) return json({ error: R.forbidden }, 403);
  if (!deps.allow(owner.id)) return rateLimitedResponse(Math.ceil(ADMIN_STAFF_ALERTS_RATE_LIMIT.windowMs / 1000));
  const body = await deps.body();
  if (!body.ok) return body.response;
  const parsed = ackSchema.safeParse(body.value);
  if (!parsed.success) return json({ error: R.badRequest }, 400);
  const changed = await deps.acknowledge({ ownerId: owner.id, sessionId: parsed.data.sessionId });
  return json({ ok: true, changed });
}
