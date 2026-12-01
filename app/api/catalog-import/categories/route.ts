/**
 * SELLER-UPLOAD-CHECK-1 S3: the category values the bulk import accepts, for the template's "Kateqoriyalar" sheet.
 * Read-only (no database write). Signed-in sellers and admins only (the import wizard's users). The same active-category
 * rule as the import checker: the category is active and, for a subcategory, its parent is active.
 */
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { importCategoryPaths } from "@/lib/catalog-import-template";
import { categoriesWithOtherLast } from "@/lib/category-order";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await requireRole("VENDOR", "ADMIN");
  if (!user) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  const rows = await prisma.category.findMany({
    where: { isActive: true, OR: [{ parentId: null }, { parent: { is: { isActive: true } } }] },
    select: { id: true, name: true, parentId: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return NextResponse.json({ paths: importCategoryPaths(categoriesWithOtherLast(rows)) }, { headers: { "Cache-Control": "private, no-store" } });
}
