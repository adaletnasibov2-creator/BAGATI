/** IMPORT-PHOTOS-2: POST { codes } = which products of the seller's own store the file names mean. Read-only. */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStoreAccess } from "@/lib/auth";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { PHOTO_BATCH_MAX_CODES } from "@/lib/photo-batch";
import { matchPhotoCodes } from "@/lib/photo-batch-server";
import { PHOTO_BATCH_EXISTING as EXISTING } from "@/lib/photo-batch-text";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
const schema = z.object({ codes: z.array(z.string().min(1).max(80).refine((code) => !code.includes("\u0000"))).max(PHOTO_BATCH_MAX_CODES) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const access = await requireStoreAccess((await params).storeId);
  if (!access) return NextResponse.json({ error: EXISTING.noAccess }, { status: 403 });
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.large); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: EXISTING.failed }, { status: 400 }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: EXISTING.failed }, { status: 422 });
  return NextResponse.json(await matchPhotoCodes(prisma, access.storeId, parsed.data.codes));
}
