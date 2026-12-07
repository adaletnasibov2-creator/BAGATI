/**
 * ADMIN-PRODUCTS-2: admin image upload / delete for a store (POST / DELETE /api/admin/stores/[storeId]/assets).
 * The validation code is moved unchanged from the route; new: a per-admin rate limit and one audit row per upload and
 * per delete (actor = admin, entity = the store, metadata = object key, file type and size only). Dependencies are
 * injected so the handlers can be tested without a database, cookies or R2 (the route wires the real ones).
 */
import { NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { readBoundedRequestBytes } from "@/lib/request-body";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import {
  exceedsStoreImagePixelLimit,
  getOwnedStoreAssetKey,
  getStoreAssetDriverForUrl,
  validateAndNormalizeStoreImage,
  type StoreAssetStorage,
} from "@/lib/storage/store-assets";
import { PRODUCT_ENTRY_P3_TEXT } from "@/lib/product-entry-p3";
import { asksUnusedOnly } from "@/lib/unused-uploads";

export const ADMIN_STORE_ASSET_UPLOAD_ACTION = "ADMIN_STORE_ASSET_UPLOAD";
export const ADMIN_STORE_ASSET_DELETE_ACTION = "ADMIN_STORE_ASSET_DELETE";
/**
 * Per admin (and trusted IP) in this process. The admin product import uploads up to 200 ZIP photos one after another
 * to this endpoint and deletes them again if the import fails, so one full archive plus its clean-up must fit in a
 * minute (2 x 200 + room for a retry). A 60/min budget would break bigger admin imports.
 */
export const ADMIN_STORE_ASSETS_RATE_LIMIT = { limit: 450, windowMs: 60_000 } as const;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_FORM_BYTES = MAX_IMAGE_BYTES + 128 * 1024;
const STORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type AdminStoreAssetAudit = {
  actorId: string;
  action: typeof ADMIN_STORE_ASSET_UPLOAD_ACTION | typeof ADMIN_STORE_ASSET_DELETE_ACTION;
  entityType: "Store";
  entityId: string;
  metadata: { key: string; fileType: string; sizeBytes?: number };
};

export type AdminStoreAssetDeps = {
  /** requireRole("ADMIN") (2FA enforced there when required); null = not an admin. */
  requireAdmin: () => Promise<{ id: string } | null>;
  /** CSRF check (also enforced by middleware for every /api route); a Response = rejected. */
  csrf: () => Response | null;
  /** The admin flood cap (scope "admin-store-assets", ADMIN_STORE_ASSETS_RATE_LIMIT), wired in the route. */
  allow: (adminId: string) => boolean;
  storeExists: (storeId: string) => Promise<boolean>;
  storage: () => StoreAssetStorage;
  activeDriver: () => string;
  /** Storefront, product or variant of this store still uses the URL. */
  isReferenced: (storeId: string, url: string) => Promise<boolean>;
  /** Writes the audit row and runs `work` in ONE database transaction: if `work` throws, no audit row is kept. */
  audited: (data: AdminStoreAssetAudit, work?: () => Promise<void>) => Promise<void>;
  withSlot: <T>(work: () => Promise<T>) => Promise<T>;
};

const fileTypeOfKey = (key: string) => key.slice(key.lastIndexOf(".") + 1).toLowerCase();

async function guard(storeId: string, deps: AdminStoreAssetDeps): Promise<{ admin: { id: string } } | { response: Response }> {
  const admin = await deps.requireAdmin();
  if (!admin) return { response: NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 }) };
  const crossSite = deps.csrf();
  if (crossSite) return { response: crossSite };
  if (!STORE_ID_PATTERN.test(storeId)) return { response: NextResponse.json({ error: "Mağaza identifikatoru yanlışdır" }, { status: 422 }) };
  if (!deps.allow(admin.id)) return { response: rateLimitedResponse(Math.ceil(ADMIN_STORE_ASSETS_RATE_LIMIT.windowMs / 1000)) };
  if (!await deps.storeExists(storeId)) return { response: NextResponse.json({ error: "Mağaza tapılmadı" }, { status: 404 }) };
  return { admin };
}

export async function handleAdminStoreAssetUpload(request: Request, storeId: string, deps: AdminStoreAssetDeps): Promise<Response> {
  const checked = await guard(storeId, deps);
  if ("response" in checked) return checked.response;
  return deps.withSlot(() => storeAdminAsset(request, storeId, checked.admin.id, deps));
}

async function storeAdminAsset(request: Request, storeId: string, adminId: string, deps: AdminStoreAssetDeps) {
  let body: Uint8Array;
  try { body = await readBoundedRequestBytes(request, MAX_FORM_BYTES); }
  catch (error) {
    if (error instanceof Error && error.message === "BODY_TOO_LARGE") return NextResponse.json({ error: "Şəkil 5 MB-dan böyük ola bilməz" }, { status: 413 });
    return NextResponse.json({ error: "Şəkil faylı oxunmadı" }, { status: 400 });
  }
  const formBody = new ArrayBuffer(body.byteLength);
  new Uint8Array(formBody).set(body);
  let form: FormData;
  try { form = await new Request(request.url, { method: "POST", headers: request.headers, body: formBody }).formData(); }
  catch { return NextResponse.json({ error: "Şəkil faylı oxunmadı" }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Yükləmək üçün şəkil seçin" }, { status: 400 });
  if (file.size < 1 || file.size > MAX_IMAGE_BYTES) return NextResponse.json({ error: "Şəkil 5 MB-dan böyük ola bilməz" }, { status: 413 });
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return NextResponse.json({ error: "Yalnız JPEG, PNG və WebP şəkilləri qəbul edilir" }, { status: 415 });
  const fileBytes = new Uint8Array(await file.arrayBuffer());
  const validated = await validateAndNormalizeStoreImage(fileBytes, file.type, MAX_IMAGE_BYTES);
  // PRODUCT-ENTRY-P3 G4d: a picture over 40 megapixels gets its real reason (before: "not a valid image").
  if (!validated) return NextResponse.json({ error: await exceedsStoreImagePixelLimit(fileBytes) ? PRODUCT_ENTRY_P3_TEXT.photoTooBig : "Fayl etibarlı JPEG, PNG və ya WebP şəkli deyil" }, { status: 415 });
  let asset: { key: string; url: string };
  try {
    asset = await deps.storage().save(storeId, validated.bytes, validated.contentType);
  } catch (error) {
    // PRODUCT-ENTRY-P3 G4e replaces the storage-configuration sentence.
    const message = error instanceof Error && (error.message.includes("STORAGE") || error.message.includes("PRODUCTION_STORAGE"))
      ? PRODUCT_ENTRY_P3_TEXT.storageFailed
      : "Şəkil yadda saxlanıla bilmədi.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
  try {
    await deps.audited({
      actorId: adminId, action: ADMIN_STORE_ASSET_UPLOAD_ACTION, entityType: "Store", entityId: storeId,
      metadata: { key: asset.key, fileType: fileTypeOfKey(asset.key), sizeBytes: validated.bytes.byteLength },
    });
  } catch {
    // No upload without its audit row: remove the stored file again (best effort) and answer like a storage failure.
    await deps.storage().delete(storeId, asset.key).catch(() => undefined);
    return NextResponse.json({ error: "Şəkil yadda saxlanıla bilmədi." }, { status: 503 });
  }
  return NextResponse.json({ asset }, { status: 201 });
}

export async function handleAdminStoreAssetDelete(request: Request, storeId: string, deps: AdminStoreAssetDeps): Promise<Response> {
  const checked = await guard(storeId, deps);
  if ("response" in checked) return checked.response;
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Şəkil məlumatı yanlışdır" }, { status: 400 }); }
  const url = body && typeof body === "object" && "url" in body && typeof body.url === "string" ? body.url : "";
  const key = getOwnedStoreAssetKey(storeId, url);
  const urlDriver = getStoreAssetDriverForUrl(storeId, url);
  if (!key || !urlDriver) return NextResponse.json({ error: "Bu mağazaya aid şəkil tapılmadı" }, { status: 404 });
  if (deps.activeDriver() !== urlDriver) return NextResponse.json({ error: "Şəkil cari yaddaş provayderində deyil" }, { status: 409 });
  const referenced = await deps.isReferenced(storeId, url);
  // The import wizard's clean-up: a photo in use is kept, which is no error there (lib/unused-uploads.ts).
  if (referenced && asksUnusedOnly(body)) return NextResponse.json({ deleted: false });
  if (referenced) return NextResponse.json({ error: "İstifadə olunan şəkli əvvəlcə mağaza və məhsul məlumatlarından çıxarın" }, { status: 409 });
  try {
    await deps.audited(
      { actorId: checked.admin.id, action: ADMIN_STORE_ASSET_DELETE_ACTION, entityType: "Store", entityId: storeId, metadata: { key, fileType: fileTypeOfKey(key) } },
      () => deps.storage().delete(storeId, key),
    );
    return NextResponse.json({ deleted: true });
  } catch {
    return NextResponse.json({ error: "Şəkil silinə bilmədi" }, { status: 503 });
  }
}
