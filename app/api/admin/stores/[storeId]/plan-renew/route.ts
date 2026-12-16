/**
 * PLAN-RENEW-1: the admin "+1 ay" (action "extend", with the end date the page saw) and "Sorğunu bağla" (action "close").
 * "+1 ay" works once: a second click (or another tab) finds a different end date and gets R12 without saving anything.
 * Both write audit entries (lib/plan-extend.ts through the manual-subscription save; lib/plan-requests.ts).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { prisma } from "@/lib/prisma";
import { extendPlanOneMonth } from "@/lib/plan-extend";
import { closePlanRequest } from "@/lib/plan-requests";
import { PLAN_RENEW_TEXT } from "@/lib/plan-renew-text";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("extend"), expectedEnd: z.string().datetime().nullable() }).strict(),
  z.object({ action: z.literal("close") }).strict(),
]);

export async function POST(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  const admin = await requireRole("ADMIN");
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  const { storeId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(storeId)) return NextResponse.json({ error: "Mağaza identifikatoru yanlışdır" }, { status: 422 });
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.medium); }
  catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: 400 }); }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: 422 });
  const input = parsed.data;
  try {
    if (input.action === "close") {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
        await closePlanRequest(tx, { storeId, adminId: admin.id, reason: "CLOSED" });
      });
      return NextResponse.json({ ok: true });
    }
    const result = await prisma.$transaction((tx) => extendPlanOneMonth(tx, { storeId, adminId: admin.id, expectedEnd: input.expectedEnd, now: new Date() }), { isolationLevel: "Serializable" });
    if (result.status === "changed") return NextResponse.json({ error: PLAN_RENEW_TEXT.adminChanged }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    // A save at the same moment (serialization failure): nothing was written; the page is out of date. Anything else is a real error.
    if (error && typeof error === "object" && "code" in error && error.code === "P2034") return NextResponse.json({ error: PLAN_RENEW_TEXT.adminChanged }, { status: 409 });
    throw error;
  }
}
