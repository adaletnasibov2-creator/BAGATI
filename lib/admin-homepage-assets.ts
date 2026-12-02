/**
 * ADMIN-ACTIONS-FIX-1 (F9): admin image upload for the homepage banners, the site logo and category photos
 * (POST /api/admin/homepage/assets). The validation and storage code is moved unchanged from the route; new, following
 * lib/admin-store-assets.ts: a per-admin rate limit and one audit row per upload (actor = admin, metadata = object key,
 * file type and size only; no row without a stored file and no stored file without its row). Dependencies are
 * injected so the handler can be tested without a database, cookies or R2 (the route wires the real ones).
 * Texts: all answers are the route's existing words.
 */
import { NextResponse } from "next/server";
import { readBoundedRequestBytes } from "@/lib/request-body";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { validateAndNormalizeStoreImage, type StoreAssetStorage } from "@/lib/storage/store-assets";

export const ADMIN_HOMEPAGE_ASSET_UPLOAD_ACTION = "ADMIN_HOMEPAGE_ASSET_UPLOAD";
/** Per admin (and trusted IP) in this process: banners, the logo and category photos are uploaded one at a time. */
export const ADMIN_HOMEPAGE_ASSETS_RATE_LIMIT = { limit: 60, windowMs: 60_000 } as const;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_FORM_BYTES = MAX_IMAGE_BYTES + 128 * 1024;

export type AdminHomepageAssetAudit = {
  actorId: string;
  action: typeof ADMIN_HOMEPAGE_ASSET_UPLOAD_ACTION;
  entityType: "SiteAsset";
  entityId: string;
  metadata: { key: string; fileType: string; sizeBytes: number };
};

export type AdminHomepageAssetDeps = {
  requireAdmin: () => Promise<{ id: string } | null>;
  csrf: () => Response | null;
  /** The admin flood cap (scope "admin-homepage-assets", ADMIN_HOMEPAGE_ASSETS_RATE_LIMIT), wired in the route. */
  allow: (adminId: string) => boolean;
  storage: () => StoreAssetStorage;
  /** The storage namespace of these images (HOMEPAGE_ASSET_NAMESPACE). */
  namespace: string;
  /** Writes the audit row in its own transaction. */
  audit: (data: AdminHomepageAssetAudit) => Promise<void>;
  withSlot: <T>(work: () => Promise<T>) => Promise<T>;
};

const fileTypeOfKey = (key: string) => key.slice(key.lastIndexOf(".") + 1).toLowerCase();

export async function handleAdminHomepageAssetUpload(request: Request, deps: AdminHomepageAssetDeps): Promise<Response> {
  const admin = await deps.requireAdmin();
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!deps.allow(admin.id)) return rateLimitedResponse(Math.ceil(ADMIN_HOMEPAGE_ASSETS_RATE_LIMIT.windowMs / 1000));
  return deps.withSlot(() => storeHomepageAsset(request, admin.id, deps));
}

async function storeHomepageAsset(request: Request, adminId: string, deps: AdminHomepageAssetDeps) {
  let body: Uint8Array;
  try {
    body = await readBoundedRequestBytes(request, MAX_FORM_BYTES);
  } catch (error) {
    if (error instanceof Error && error.message === "BODY_TOO_LARGE") return NextResponse.json({ error: "Şəkil 5 MB-dan kiçik olmalıdır" }, { status: 413 });
    return NextResponse.json({ error: "Şəkil faylı oxunmadı" }, { status: 400 });
  }
  let form: FormData;
  const formBody = new ArrayBuffer(body.byteLength);
  new Uint8Array(formBody).set(body);
  try { form = await new Request(request.url, { method: "POST", headers: request.headers, body: formBody }).formData(); } catch { return NextResponse.json({ error: "Şəkil faylı oxunmadı" }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Yükləmək üçün şəkil seçin" }, { status: 400 });
  if (file.size < 1 || file.size > MAX_IMAGE_BYTES) return NextResponse.json({ error: "Şəkil 5 MB-dan kiçik olmalıdır" }, { status: 413 });
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return NextResponse.json({ error: "Yalnız JPEG, PNG və WebP şəkilləri qəbul edilir" }, { status: 415 });

  const validated = await validateAndNormalizeStoreImage(new Uint8Array(await file.arrayBuffer()), file.type, MAX_IMAGE_BYTES);
  if (!validated) return NextResponse.json({ error: "Fayl etibarlı JPEG, PNG və ya WebP şəkli deyil" }, { status: 415 });
  let asset: { key: string; url: string };
  try {
    asset = await deps.storage().save(deps.namespace, validated.bytes, validated.contentType);
  } catch (error) {
    const message = error instanceof Error && (error.message.includes("STORAGE") || error.message.includes("PRODUCTION_STORAGE"))
      ? "Şəkil yaddaşı sazlanmayıb. Davamlı S3 yaddaşı və server tərəfində etimadnamələr konfiqurasiya edilməlidir."
      : "Şəkil yadda saxlanıla bilmədi";
    return NextResponse.json({ error: message }, { status: 503 });
  }
  try {
    await deps.audit({
      actorId: adminId, action: ADMIN_HOMEPAGE_ASSET_UPLOAD_ACTION, entityType: "SiteAsset", entityId: deps.namespace,
      metadata: { key: asset.key, fileType: fileTypeOfKey(asset.key), sizeBytes: validated.bytes.byteLength },
    });
  } catch {
    // No upload without its audit row: remove the stored file again (best effort) and answer like a storage failure.
    await deps.storage().delete(deps.namespace, asset.key).catch(() => undefined);
    return NextResponse.json({ error: "Şəkil yadda saxlanıla bilmədi" }, { status: 503 });
  }
  return NextResponse.json({ asset }, { status: 201 });
}
