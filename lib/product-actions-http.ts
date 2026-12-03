/**
 * PRODUCT-LIFECYCLE-1: the HTTP side of the product actions (seller and admin routes). Dependencies are injected so the
 * handler is tested without cookies or a database; the routes wire the real ones (lib/product-actions-runtime.ts).
 */
import { NextResponse } from "next/server";
import { PRODUCT_ARCHIVE_EXISTING_TEXT, PRODUCT_LIFECYCLE_TEXT } from "@/lib/product-lifecycle-text";
import { parseProductActionBody, runProductAction, type ProductActionDeps, type ProductActor } from "@/lib/product-removal";
import { rateLimitedResponse } from "@/lib/rate-limit-response";

/** Each actor: 30 action requests per 10 minutes (each request up to 50 products). */
export const PRODUCT_ACTIONS_RATE_LIMIT = { limit: 30, windowMs: 10 * 60_000 } as const;

export type ProductActionsHttpDeps = ProductActionDeps & {
  /** The signed-in actor (and the seller's own store), or null -> 403. */
  actor: () => Promise<{ actor: ProductActor; storeId?: string } | null>;
  /** Cross-site write check (lib/csrf.ts); null when the request is fine. */
  csrf: () => Response | null;
  /** The capped JSON body, or the ready error answer. */
  readBody: () => Promise<{ body: unknown } | { response: Response }>;
  allow: (userId: string) => boolean;
  onChanged: () => void;
};

export async function handleProductActions(deps: ProductActionsHttpDeps): Promise<Response> {
  const who = await deps.actor();
  if (!who) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!deps.allow(who.actor.userId)) return rateLimitedResponse(60);
  const read = await deps.readBody();
  if ("response" in read) return read.response;
  const parsed = parseProductActionBody(read.body);
  if (!parsed.ok) {
    return NextResponse.json(parsed.tooMany
      ? { error: PRODUCT_LIFECYCLE_TEXT.tooMany, code: "TOO_MANY" }
      : { error: "Məhsul məlumatlarını yoxlayın", code: "INVALID" }, { status: 422 });
  }
  try {
    const result = await runProductAction(deps, { actor: who.actor, action: parsed.value.action, ids: parsed.value.ids, storeId: who.storeId });
    if (result.summary.deleted || result.summary.archived || result.summary.activated) deps.onChanged();
    return NextResponse.json({ action: parsed.value.action, results: result.rows, summary: result.summary });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error.code === "P2034" || error.code === "P2028")) {
      return NextResponse.json({ error: "Məlumatlar paralel olaraq dəyişdirildi. Yenidən cəhd edin." }, { status: 409 });
    }
    console.error("product action failed", {
      action: parsed.value.action,
      name: error instanceof Error ? error.name : "UnknownError",
      code: error && typeof error === "object" && "code" in error ? String(error.code) : undefined,
    });
    // Only approved / existing texts: T20 (delete), the editor's archive failure line, the seller edit failure line.
    const text = parsed.value.action === "delete" ? PRODUCT_LIFECYCLE_TEXT.failed : parsed.value.action === "archive" ? PRODUCT_ARCHIVE_EXISTING_TEXT.failed : "Məhsul yenilənə bilmədi";
    return NextResponse.json({ error: text }, { status: 500 });
  }
}
