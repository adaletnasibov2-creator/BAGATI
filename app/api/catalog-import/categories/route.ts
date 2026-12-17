/**
 * SELLER-UPLOAD-CHECK-1 S3: the category values the bulk import accepts, for the template's "Kateqoriyalar" sheet.
 * Read-only (no database write). Signed-in sellers and admins only (the import wizard's users). The same active-category
 * rule as the import checker: the category is active and, for a subcategory, its parent is active.
 * IMPORT-EASY-1: POST { texts } = which category texts of the seller's file the import would refuse, with the closest
 * categories (lib/import-category-match.ts). Read-only too: the seller chooses in the wizard.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { importCategoryPaths } from "@/lib/catalog-import-template";
import { categoriesWithOtherLast } from "@/lib/category-order";
import { CATEGORY_MATCH_MAX_LENGTH, CATEGORY_MATCH_MAX_TEXTS, unknownCategories } from "@/lib/import-category-match";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await requireRole("VENDOR") ?? await requireStaff("products", "change");
  if (!user) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  const rows = await prisma.category.findMany({
    where: { isActive: true, OR: [{ parentId: null }, { parent: { is: { isActive: true } } }] },
    select: { id: true, name: true, parentId: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return NextResponse.json({ paths: importCategoryPaths(categoriesWithOtherLast(rows)) }, { headers: { "Cache-Control": "private, no-store" } });
}

const matchSchema = z.object({ texts: z.array(z.string().max(CATEGORY_MATCH_MAX_LENGTH)).min(1).max(CATEGORY_MATCH_MAX_TEXTS) });

export async function POST(request: Request) {
  const user = await requireRole("VENDOR") ?? await requireStaff("products", "change");
  if (!user) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.large); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Əməliyyat alınmadı." }, { status: 400 }); }
  const parsed = matchSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Əməliyyat alınmadı." }, { status: 422 });
  const rows = await prisma.category.findMany({
    where: { isActive: true, OR: [{ parentId: null }, { parent: { is: { isActive: true } } }] },
    select: { id: true, name: true, slug: true, parentId: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return NextResponse.json({ unknown: unknownCategories(categoriesWithOtherLast(rows), parsed.data.texts) }, { headers: { "Cache-Control": "private, no-store" } });
}
