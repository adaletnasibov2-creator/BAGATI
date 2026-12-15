import { NEW_STORE_FREE_DELIVERY_LIMIT } from "@/lib/delivery-text";
import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { z } from "zod";
import { contactPhoneIssue, optionalAzPhoneSchema } from "@/lib/az-phone";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { sellerTermsGate } from "@/lib/legal-gates";
import { normalizeStoreMapUrl } from "@/lib/store-social-links";
import { freeStoreSlug, STORE_SLUG_SUGGESTION_MAX, storeSlug } from "@/lib/store-slug";

export const dynamic = "force-dynamic";
const db: any = prisma;

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().max(120).optional().or(z.literal("")),
  description: z.string().trim().max(3000).optional().nullable(),
  cityId: z.string().min(1),
  planId: z.string().min(1).optional().or(z.literal("")),
  address: z.string().trim().max(300).optional().or(z.literal("")),
  latitude: z.number().finite().min(-90).max(90).optional().nullable(),
  longitude: z.number().finite().min(-180).max(180).optional().nullable(),
  mapUrl: z.string().url().max(1000).optional().nullable(),
  contactPhone: optionalAzPhoneSchema.optional(),
  contactEmail: z.string().trim().email().max(254).optional().or(z.literal("")),
});

export async function GET() {
  const user = await currentUser();
  if (!user || user.role !== "VENDOR") return NextResponse.json({ error: "Satıcı hesabına giriş tələb olunur" }, { status: 403 });
  const [cities, plans] = await Promise.all([
    prisma.city.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.subscriptionPlan.findMany({ where: { isActive: true }, select: { id: true, name: true, description: true, monthlyPrice: true }, orderBy: { monthlyPrice: "asc" } }),
  ]);
  return NextResponse.json({ cities, plans });
}

export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user || user.role !== "VENDOR") return NextResponse.json({ error: "Satıcı hesabına giriş tələb olunur" }, { status: 403 });
  // A new store needs the CURRENT seller terms (accepted on /vendor/apply or with the seller panel card).
  const terms = await sellerTermsGate(prisma, user.id);
  if (!terms.ok) return NextResponse.json({ error: terms.error, code: terms.code }, { status: terms.status });
  let raw: unknown;
  try { raw = await readJsonCapped(request, JSON_BODY_LIMITS.medium); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: 400 }); }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: contactPhoneIssue(parsed.error) ?? "Mağaza məlumatlarını yoxlayın", details: parsed.error.flatten() }, { status: 422 });
  const data = parsed.data;
  if ((data.latitude == null) !== (data.longitude == null)) return NextResponse.json({ error: "Xəritə üçün enlik və uzunluq birlikdə daxil edilməlidir" }, { status: 422 });
  if (data.mapUrl && !/^https:\/\//i.test(data.mapUrl)) return NextResponse.json({ error: "Xəritə linki HTTPS olmalıdır" }, { status: 422 });
  // STORE-FRONT-1: map links only from the allowed map services (V13), the same rule as the profile and the public page.
  const mapCheck = normalizeStoreMapUrl(data.mapUrl);
  if (!mapCheck.ok) return NextResponse.json({ error: mapCheck.error, field: "mapUrl" }, { status: 422 });

  const [profile, city, plan] = await Promise.all([
    prisma.vendorProfile.findUnique({ where: { userId: user.id }, select: { id: true } }),
    prisma.city.findFirst({ where: { id: data.cityId, isActive: true }, select: { id: true } }),
    data.planId ? db.subscriptionPlan.findFirst({ where: { id: data.planId, isActive: true }, select: { id: true } }) : Promise.resolve(null),
  ]);
  if (!profile) return NextResponse.json({ error: "Satıcı profili tapılmadı" }, { status: 403 });
  if (!city || (data.planId && !plan)) return NextResponse.json({ error: "Seçilmiş şəhər və ya tarif artıq aktiv deyil" }, { status: 422 });

  const baseSlug = storeSlug(data.slug || data.name, STORE_SLUG_SUGGESTION_MAX) || "magaza";
  try {
    const store = await db.$transaction(async (tx: any) => {
      const slug = await freeStoreSlug(baseSlug, async (candidate) => Boolean(await tx.store.findUnique({ where: { slug: candidate }, select: { id: true } })));
      return tx.store.create({
        data: {
          vendorId: profile.id,
          cityId: city.id,
          name: data.name,
          // DELIVERY-OUT-OF-PAYMENT-1: no free-delivery promise until the seller writes a limit (the column default is 30.00).
          freeDeliveryThreshold: NEW_STORE_FREE_DELIVERY_LIMIT,
          slug,
          description: data.description || null,
          address: data.address || null,
          latitude: data.latitude ?? null,
          longitude: data.longitude ?? null,
          mapUrl: mapCheck.value,
          contactPhone: data.contactPhone || null,
          contactEmail: data.contactEmail ? data.contactEmail.toLowerCase() : null,
          status: "DRAFT",
          isActive: false,
          ...(plan ? { subscription: { create: { planId: plan.id, status: "PENDING" } } } : {}),
        },
        select: { id: true, name: true, slug: true, status: true, isActive: true },
      });
    });
    return NextResponse.json({ store, message: plan ? "Mağaza qaralama kimi yaradıldı. Seçilmiş abunəlik ödəniş olmadığı üçün gözləyir." : "Mağaza qaralama kimi yaradıldı. Əlaqə və plan məlumatlarını qurulumda sonra əlavə edə bilərsiniz." }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") return NextResponse.json({ error: "Bu mağaza adı üçün unikal ünvan yaradıla bilmədi. Başqa ad sınayın." }, { status: 409 });
    return NextResponse.json({ error: "Mağaza yaradıla bilmədi" }, { status: 500 });
  }
}
