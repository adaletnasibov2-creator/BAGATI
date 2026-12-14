/**
 * IMPORT-PHOTOS-2: POST = the bytes of ONE photo (at most 5 MB, like the product page). The file name and the declared type
 * are not used. The stored file belongs to no product until /photos/attach; the answer is its address.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireStoreAccess } from "@/lib/auth";
import { withinFormRateLimits } from "@/lib/form-rate-limit";
import { PHOTO_BATCH_MAX_UPLOAD_BYTES, PHOTO_BATCH_PER_HOUR, photoTypeOf } from "@/lib/photo-batch";
import { storablePhoto } from "@/lib/photo-batch-server";
import { PHOTO_BATCH_EXISTING as EXISTING, PHOTO_BATCH_REASONS as REASONS } from "@/lib/photo-batch-text";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { readBoundedRequestBytes } from "@/lib/request-body";
import { getStoreAssetStorage, withStorageSlot } from "@/lib/storage/store-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const access = await requireStoreAccess((await params).storeId);
  if (!access) return NextResponse.json({ error: EXISTING.noAccess }, { status: 403 });
  if (!(await withinFormRateLimits([{ scope: "product-photos", identity: access.storeId, limit: PHOTO_BATCH_PER_HOUR, windowMs: 3_600_000 }], "product-photos"))) return rateLimitedResponse(600);
  return withStorageSlot(async () => {
    let bytes: Uint8Array;
    try { bytes = await readBoundedRequestBytes(request, PHOTO_BATCH_MAX_UPLOAD_BYTES); } catch (error) {
      return NextResponse.json({ error: EXISTING.failed }, { status: error instanceof Error && error.message === "BODY_TOO_LARGE" ? 413 : 400 });
    }
    const photo = await storablePhoto(bytes);
    if (!photo) {
      const type = photoTypeOf(bytes);
      return NextResponse.json({ error: type === "heic" ? REASONS.HEIC : type ? REASONS.BROKEN : REASONS.NOT_PHOTO }, { status: 415 });
    }
    try {
      const { url } = await getStoreAssetStorage().save(access.storeId, photo.bytes, photo.contentType);
      return NextResponse.json({ url }, { status: 201 });
    } catch {
      return NextResponse.json({ error: EXISTING.failed }, { status: 503 });
    }
  });
}
