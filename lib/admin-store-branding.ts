/**
 * ADMIN-STORE-BRANDING-1: an admin saves a store's logo and cover image (banner) on /admin/stores/<id>.
 * POST /api/admin/stores/[storeId]/branding with { logoUrl?, bannerUrl?, expectedLogoUrl, expectedBannerUrl }.
 * The pictures themselves are uploaded first through the existing audited admin assets route
 * (POST /api/admin/stores/<id>/assets); this route only stores which uploaded picture is the logo / the banner.
 *
 * Rules (the same as the seller profile save, app/api/vendor/[storeId]/[section]/route.ts):
 * - each new URL must be a picture uploaded for THIS store (isOwnedStoreAssetUrl), null removes it;
 * - the banner needs the storefront branding columns (getStorefrontBrandingCompatibility), else 409 with the seller text;
 * Admin-only additions:
 * - ADMIN only, CSRF, store id format, rate limit (ADMIN_STORE_BRANDING_RATE_LIMIT), capped JSON body;
 * - ONE transaction: the store row is locked, a save based on values that changed meanwhile (expected*) is refused
 *   (409, N6), only logoUrl / bannerUrl are written (never status, isActive or legalInfoApproved), and one audit row
 *   ADMIN_STORE_BRANDING_UPDATE { changedFields } is written; nothing changed = no write and no audit row;
 * - the answer lists the replaced pictures of this store (`replaced`), so the card can delete those files through the
 *   audited admin DELETE (which still refuses a picture in use).
 */
import { NextResponse } from "next/server";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { isOwnedStoreAssetUrl } from "@/lib/storage/store-assets";
import { ADMIN_STORE_BRANDING_TEXT } from "@/lib/admin-store-branding-text";

export const ADMIN_STORE_BRANDING_CODE = "ADMIN_STORE_BRANDING_UPDATE";
/** Per admin (and trusted IP) in this process (owner decision: 30 saves per minute). */
export const ADMIN_STORE_BRANDING_RATE_LIMIT = { limit: 30, windowMs: 60_000 } as const;

const STORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_URL_LENGTH = 1000;

/** Existing texts, reused unchanged (seller profile route, admin assets route, EPOINT-A route). */
export const ADMIN_STORE_BRANDING_ERRORS = {
  forbidden: "İcazə yoxdur",
  badStoreId: "Mağaza identifikatoru yanlışdır",
  badBody: "Şəkil məlumatı yanlışdır",
  logoNotOwned: "Yalnız bu mağaza üçün yüklənmiş loqodan istifadə edin",
  bannerNotOwned: "Yalnız bu mağaza üçün yüklənmiş örtük şəklindən istifadə edin",
  migrationRequired: "Mağaza örtüyü və rəng mövzusu bazada hələ saxlanıla bilmir. Admin mağaza görünüşü miqrasiyasını ayrıca tətbiq etdikdən sonra yenidən cəhd edin.",
  notFound: "Mağaza tapılmadı",
  failed: "Yadda saxlamaq alınmadı.",
} as const;

export type StoreBrandingInput = {
  /** undefined = unchanged, null = remove, string = an uploaded picture of this store. */
  logoUrl?: string | null;
  bannerUrl?: string | null;
  /** The values the card was showing; a save on top of another change is refused. */
  expectedLogoUrl: string | null;
  expectedBannerUrl: string | null;
};

type Parsed = { ok: true; value: StoreBrandingInput } | { ok: false };

function urlValue(raw: unknown, required: boolean): { ok: true; value: string | null | undefined } | { ok: false } {
  if (raw === undefined) return required ? { ok: false } : { ok: true, value: undefined };
  if (raw === null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string" || raw.length > MAX_URL_LENGTH || raw.trim() !== raw) return { ok: false };
  return { ok: true, value: raw };
}

/** The body: plain object; the two expected values are required (string or null), the two new values optional. */
export function parseStoreBrandingBody(body: unknown): Parsed {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false };
  const record = body as Record<string, unknown>;
  const logo = urlValue(record.logoUrl, false), banner = urlValue(record.bannerUrl, false);
  const expectedLogo = urlValue(record.expectedLogoUrl, true), expectedBanner = urlValue(record.expectedBannerUrl, true);
  if (!logo.ok || !banner.ok || !expectedLogo.ok || !expectedBanner.ok) return { ok: false };
  return {
    ok: true,
    value: {
      ...(logo.value !== undefined ? { logoUrl: logo.value } : {}),
      ...(banner.value !== undefined ? { bannerUrl: banner.value } : {}),
      expectedLogoUrl: expectedLogo.value ?? null,
      expectedBannerUrl: expectedBanner.value ?? null,
    },
  };
}

export type SaveStoreBrandingOutcome =
  | { kind: "NOT_FOUND" }
  | { kind: "STALE" }
  | { kind: "MIGRATION_REQUIRED" }
  | { kind: "UNCHANGED"; logoUrl: string | null; bannerUrl: string | null }
  | { kind: "SAVED"; logoUrl: string | null; bannerUrl: string | null; changedFields: Array<"logoUrl" | "bannerUrl">; replaced: string[] };

type BrandingRow = { available: boolean; logoUrl: string | null; bannerUrl: string | null };

/**
 * Inside one transaction: lock the store row and read logo + banner (the banner column through to_jsonb, like
 * lib/storefront-branding-compat.ts, so a database without the branding migration still answers), refuse a stale
 * save, write only the changed fields, write one audit row.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma transaction client or an in-memory test fake.
export async function saveStoreBranding(tx: any, input: { storeId: string; adminId: string } & StoreBrandingInput): Promise<SaveStoreBrandingOutcome> {
  const rows: BrandingRow[] = await tx.$queryRaw`
    SELECT
      to_jsonb(store_record) ? 'bannerUrl' AS "available",
      store_record."logoUrl" AS "logoUrl",
      to_jsonb(store_record)->>'bannerUrl' AS "bannerUrl"
    FROM "Store" AS store_record
    WHERE store_record.id = ${input.storeId}
    FOR UPDATE`;
  const row = rows[0];
  if (!row) return { kind: "NOT_FOUND" };
  const current = { logoUrl: row.logoUrl ?? null, bannerUrl: row.available ? row.bannerUrl ?? null : null };
  if (input.expectedLogoUrl !== current.logoUrl || input.expectedBannerUrl !== current.bannerUrl) return { kind: "STALE" };
  const next = {
    logoUrl: input.logoUrl === undefined ? current.logoUrl : input.logoUrl,
    bannerUrl: input.bannerUrl === undefined ? current.bannerUrl : input.bannerUrl,
  };
  const changedFields: Array<"logoUrl" | "bannerUrl"> = [];
  if (next.logoUrl !== current.logoUrl) changedFields.push("logoUrl");
  if (next.bannerUrl !== current.bannerUrl) changedFields.push("bannerUrl");
  if (changedFields.includes("bannerUrl") && !row.available) return { kind: "MIGRATION_REQUIRED" };
  if (!changedFields.length) return { kind: "UNCHANGED", ...current };
  await tx.store.update({
    where: { id: input.storeId },
    data: {
      ...(changedFields.includes("logoUrl") ? { logoUrl: next.logoUrl } : {}),
      ...(changedFields.includes("bannerUrl") ? { bannerUrl: next.bannerUrl } : {}),
    },
    select: { id: true },
  });
  await tx.auditLog.create({
    data: { actorId: input.adminId, action: ADMIN_STORE_BRANDING_CODE, entityType: "Store", entityId: input.storeId, metadata: { changedFields } },
  });
  // Pictures of this store that are no longer the logo / banner (an external legacy link has no file to delete).
  const replaced = changedFields
    .map((field) => current[field])
    .filter((url): url is string => Boolean(url) && isOwnedStoreAssetUrl(input.storeId, url as string))
    .filter((url) => url !== next.logoUrl && url !== next.bannerUrl);
  return { kind: "SAVED", ...next, changedFields, replaced: [...new Set(replaced)] };
}

export type StoreBrandingRouteDeps = {
  /** requireRole("ADMIN") (2FA enforced there when required); null = not an admin. */
  requireAdmin: () => Promise<{ id: string } | null>;
  /** CSRF check (also enforced by middleware for every /api route); a Response = rejected. */
  csrf: () => Response | null;
  /** The admin flood cap, scope "admin-store-branding" with ADMIN_STORE_BRANDING_RATE_LIMIT (wired in the route). */
  allow: (adminId: string) => boolean;
  /** The capped JSON body, or the ready 413 / 400 answer. */
  body: () => Promise<{ ok: true; value: unknown } | { ok: false; response: Response }>;
  /** prisma.$transaction(fn). */
  transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T>;
};

const noStore = { "Cache-Control": "no-store" } as const;
const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: noStore });

export async function handleStoreBranding(storeId: string, deps: StoreBrandingRouteDeps): Promise<Response> {
  const admin = await deps.requireAdmin();
  if (!admin) return answer({ error: ADMIN_STORE_BRANDING_ERRORS.forbidden }, 403);
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!STORE_ID_PATTERN.test(storeId)) return answer({ error: ADMIN_STORE_BRANDING_ERRORS.badStoreId }, 422);
  if (!deps.allow(admin.id)) return rateLimitedResponse(Math.ceil(ADMIN_STORE_BRANDING_RATE_LIMIT.windowMs / 1000));
  const body = await deps.body();
  if (!body.ok) return body.response;
  const parsed = parseStoreBrandingBody(body.value);
  if (!parsed.ok) return answer({ error: ADMIN_STORE_BRANDING_ERRORS.badBody }, 422);
  const input = parsed.value;
  if (input.logoUrl && !isOwnedStoreAssetUrl(storeId, input.logoUrl)) return answer({ error: ADMIN_STORE_BRANDING_ERRORS.logoNotOwned, field: "logoUrl" }, 422);
  if (input.bannerUrl && !isOwnedStoreAssetUrl(storeId, input.bannerUrl)) return answer({ error: ADMIN_STORE_BRANDING_ERRORS.bannerNotOwned, field: "bannerUrl" }, 422);
  try {
    const outcome = await deps.transaction((tx) => saveStoreBranding(tx, { storeId, adminId: admin.id, ...input }));
    if (outcome.kind === "NOT_FOUND") return answer({ error: ADMIN_STORE_BRANDING_ERRORS.notFound }, 404);
    if (outcome.kind === "STALE") return answer({ error: ADMIN_STORE_BRANDING_TEXT.stale, code: "STALE" }, 409);
    if (outcome.kind === "MIGRATION_REQUIRED") return answer({ error: ADMIN_STORE_BRANDING_ERRORS.migrationRequired, code: "STOREFRONT_BRANDING_MIGRATION_REQUIRED" }, 409);
    if (outcome.kind === "UNCHANGED") return answer({ ok: true, logoUrl: outcome.logoUrl, bannerUrl: outcome.bannerUrl, changedFields: [], replaced: [], message: ADMIN_STORE_BRANDING_TEXT.saved });
    return answer({ ok: true, logoUrl: outcome.logoUrl, bannerUrl: outcome.bannerUrl, changedFields: outcome.changedFields, replaced: outcome.replaced, message: ADMIN_STORE_BRANDING_TEXT.saved });
  } catch {
    return answer({ error: ADMIN_STORE_BRANDING_ERRORS.failed }, 500);
  }
}
