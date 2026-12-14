/** IMPORT-PHOTOS-2: POST = puts uploaded photos on products of the seller's own store (at most 20 products a request). */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStoreAccess } from "@/lib/auth";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { PHOTO_BATCH_ATTACH_PRODUCTS } from "@/lib/photo-batch";
import { attachPhotos } from "@/lib/photo-batch-server";
import { PHOTO_BATCH_EXISTING as EXISTING } from "@/lib/photo-batch-text";
import { PHOTO_LIMIT } from "@/lib/photo-upload";
import { prisma } from "@/lib/prisma";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";

export const dynamic = "force-dynamic";
const schema = z.object({
  batch: z.string().uuid(),
  mode: z.enum(["add", "replace"]),
  products: z.array(z.object({ id: z.string().min(1).max(64), urls: z.array(z.string().min(1).max(500)).min(1).max(PHOTO_LIMIT), seen: z.number().int().min(0).max(1000) })).min(1).max(PHOTO_BATCH_ATTACH_PRODUCTS),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const access = await requireStoreAccess((await params).storeId);
  if (!access) return NextResponse.json({ error: EXISTING.noAccess }, { status: 403 });
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.large); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: EXISTING.failed }, { status: 400 }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: EXISTING.failed }, { status: 422 });
  try {
    const results = await attachPhotos(prisma, { storeId: access.storeId, actorUserId: access.user.id, ...parsed.data });
    invalidatePublicCategoryCache();
    return NextResponse.json({ results });
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID") return NextResponse.json({ error: EXISTING.failed }, { status: 422 });
    console.error(JSON.stringify({ event: "product_photos.attach_failed", name: error instanceof Error ? error.name : typeof error }));
    return NextResponse.json({ error: EXISTING.failed }, { status: 503 });
  }
}
