import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { adminSearchContains } from "@/lib/admin-list-where";
import { adminImportStoreSelect, toAdminImportStoreOption } from "@/lib/admin-import-store";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const admin = await requireStaff("products", "change");
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });

  const parsed = z.string().trim().max(120).safeParse(request.nextUrl.searchParams.get("q") ?? "");
  if (!parsed.success) return NextResponse.json({ error: "Axtarış mətni çox uzundur" }, { status: 422 });
  const query = parsed.data;
  const items = await prisma.store.findMany({
    where: query ? {
      OR: [
        { name: adminSearchContains(query) },
        { vendor: { displayName: adminSearchContains(query) } },
      ],
    } : {},
    select: adminImportStoreSelect,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 25,
  });

  return NextResponse.json({
    items: items.map(toAdminImportStoreOption),
  }, { headers: { "Cache-Control": "no-store" } });
}
