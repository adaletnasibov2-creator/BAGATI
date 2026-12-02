import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { readJsonBodyLimited } from "@/lib/request-json";
import { contentPageSaveSchema, isEditableContentPageSlug } from "@/lib/content-pages";
import { ContentPageError, saveContentPage } from "@/lib/content-pages-admin";
import { logSecurityOperationFailure } from "@/lib/security-logging";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
/** 50 000 characters of mostly two-byte Azerbaijani text plus JSON overhead. */
const CONTENT_PAGE_BODY_BYTES = 128 * 1024;

/** Saves a content page (new revision + audit). Order: same-origin -> ADMIN -> known slug -> bounded body -> validation -> one transaction. */
export async function PUT(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  const admin = await requireRole("ADMIN");
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403, headers });
  const { slug } = await params;
  // ADMIN-ACTIONS-FIX-1 (F6): about / privacy / terms come from the site's code; a save is refused like an unknown page.
  if (!isEditableContentPageSlug(slug)) return NextResponse.json({ error: "Səhifə tapılmadı" }, { status: 404, headers });
  const body = await readJsonBodyLimited(request, CONTENT_PAGE_BODY_BYTES);
  if (!body.ok) return NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: body.status, headers });
  const parsed = contentPageSaveSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Məlumatları yoxlayın" }, { status: 422, headers });
  try {
    const { page, revision } = await saveContentPage(prisma, { slug, actorId: admin.id, ...parsed.data });
    return NextResponse.json({ message: "Səhifə yadda saxlanıldı.", updatedAt: page.updatedAt.toISOString(), revisionId: revision.id }, { headers });
  } catch (error) {
    if (error instanceof ContentPageError && error.code === "CONFLICT") return NextResponse.json({ error: "Səhifə bu vaxt başqa admin tərəfindən dəyişdirilib. Səhifəni yeniləyin.", code: "CONFLICT" }, { status: 409, headers });
    logSecurityOperationFailure("content_page_save", error);
    return NextResponse.json({ error: "Yadda saxlamaq alınmadı." }, { status: 503, headers });
  }
}
