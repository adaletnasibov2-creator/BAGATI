/** ADMIN-STAFF-2: the owner changes one staff account (name, level, ticks), makes a new link, blocks or unblocks it. */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { admin2faKeyStatus } from "@/lib/admin-2fa-crypto";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { parseStaffInput, replaceStaffLink, setStaffBlocked, updateStaff } from "@/lib/admin-staff-manage";
import { STAFF_RATE_LIMIT, staffJson, staffSetupPath } from "@/lib/admin-staff-http";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { readJsonBodyLimited } from "@/lib/request-json";
import { logSecurityOperationFailure } from "@/lib/security-logging";
import { STAFF_REUSED_TEXT as R, STAFF_TEXT as T } from "@/lib/staff-text";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ userId: string }> };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const actionSchema = z.object({ action: z.enum(["link", "block", "unblock"]) }).strict();

/** Order: same origin -> OWNER -> flood cap -> id -> bounded body. The OWNER row is never a target (404). */
async function begin(request: NextRequest, { params }: Context) {
  const crossSite = csrfRejection(request);
  if (crossSite) return { response: crossSite };
  const admin = await requireRole("ADMIN");
  if (!admin) return { response: staffJson({ error: R.forbidden }, 403) };
  if (!allowAdminRequest("admin-staff", admin.id, request.headers, STAFF_RATE_LIMIT)) return { response: rateLimitedResponse(60) };
  const { userId } = await params;
  const body = await readJsonBodyLimited(request, 4_096);
  if (!ID.test(userId) || !body.ok || !body.value || typeof body.value !== "object") return { response: staffJson({ error: R.badRequest }, 400) };
  return { admin, userId, value: body.value as Record<string, unknown> };
}

export async function PATCH(request: NextRequest, context: Context) {
  const start = await begin(request, context);
  if ("response" in start) return start.response;
  const input = parseStaffInput(start.value);
  if (!input) return staffJson({ error: R.badRequest }, 422);
  try {
    const done = await updateStaff(prisma as never, { ownerId: start.admin.id, userId: start.userId, ...input });
    return done ? staffJson({ ok: true, message: T.saved }) : staffJson({ error: R.failed }, 404);
  } catch (error) {
    logSecurityOperationFailure("admin_staff_update", error);
    return staffJson({ error: R.failed }, 500);
  }
}

export async function POST(request: NextRequest, context: Context) {
  const start = await begin(request, context);
  if ("response" in start) return start.response;
  const parsed = actionSchema.safeParse(start.value);
  if (!parsed.success) return staffJson({ error: R.badRequest }, 422);
  const target = { ownerId: start.admin.id, userId: start.userId };
  try {
    if (parsed.data.action === "link") {
      if (admin2faKeyStatus() !== "configured") return staffJson({ error: T.keyMissing }, 409);
      const token = await replaceStaffLink(prisma as never, target);
      return token ? staffJson({ ok: true, link: staffSetupPath(token) }) : staffJson({ error: R.failed }, 404);
    }
    const blocked = parsed.data.action === "block";
    const done = await setStaffBlocked(prisma as never, { ...target, blocked });
    return done ? staffJson({ ok: true, message: blocked ? T.blocked : T.unblocked }) : staffJson({ error: R.failed }, 404);
  } catch (error) {
    logSecurityOperationFailure("admin_staff_action", error);
    return staffJson({ error: R.failed }, 500);
  }
}
