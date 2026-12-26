import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { normalizeDeliveryCoordinates, OUTSIDE_AZERBAIJAN_MESSAGE } from "@/lib/delivery-location";
import { lockAddressBook, settleMainAddress } from "@/lib/main-address";
import { AZ_PHONE_ERROR, normalizeAzMobilePhone } from "@/lib/az-phone";

const schema = z.object({ cityId: z.string().min(1).optional(), recipientName: z.string().trim().min(2).max(120).optional(), phone: z.string().trim().min(7).max(30).optional(), line1: z.string().trim().min(4).max(240).optional(), line2: z.string().trim().max(240).nullable().optional(), label: z.string().trim().max(60).nullable().optional(), postalCode: z.string().trim().max(20).nullable().optional(), latitude: z.number().finite().min(-90).max(90).nullable().optional(), longitude: z.number().finite().min(-180).max(180).nullable().optional(), isDefault: z.boolean().optional() });
type Context = { params: Promise<{ addressId: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const user = await requireRole("CUSTOMER");
  if (!user) return NextResponse.json({ error: "Giriş tələb olunur" }, { status: 401 });
  const { addressId } = await params;
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Yanlış JSON" }, { status: 400 }); }
  const parsed = schema.safeParse(body);
  // PHONE-REQUIRED-1: a sent phone must be an Azerbaijani mobile number; it is stored as +994XXXXXXXXX.
  if (!parsed.success && parsed.error.issues.some((issue) => issue.path[0] === "phone")) return NextResponse.json({ error: AZ_PHONE_ERROR, code: "PHONE_INVALID" }, { status: 422 });
  if (!parsed.success) return NextResponse.json({ error: "Ünvan məlumatlarını yoxlayın", details: parsed.error.flatten() }, { status: 422 });
  if (parsed.data.phone !== undefined) {
    const mobilePhone = normalizeAzMobilePhone(parsed.data.phone);
    if (!mobilePhone) return NextResponse.json({ error: AZ_PHONE_ERROR, code: "PHONE_INVALID" }, { status: 422 });
    parsed.data.phone = mobilePhone;
  }
  if ((parsed.data.latitude == null) !== (parsed.data.longitude == null)) return NextResponse.json({ error: "Xəritə koordinatları birlikdə daxil edilməlidir" }, { status: 422 });
  if (parsed.data.latitude != null) {
    const pin = normalizeDeliveryCoordinates(parsed.data.latitude, parsed.data.longitude);
    if (!pin) return NextResponse.json({ error: OUTSIDE_AZERBAIJAN_MESSAGE }, { status: 422 });
    Object.assign(parsed.data, pin);
  }
  const existing = await prisma.address.findFirst({ where: { id: addressId, userId: user.id }, select: { id: true } });
  if (!existing) return NextResponse.json({ error: "Ünvan tapılmadı" }, { status: 404 });
  if (parsed.data.cityId && !await prisma.city.findFirst({ where: { id: parsed.data.cityId, isActive: true }, select: { id: true } })) return NextResponse.json({ error: "Aktiv şəhər tapılmadı" }, { status: 422 });
  // ADDRESS-FIX-1: another address becomes the main one only when it is chosen; "not the main one" sent for the main address
  // itself changes nothing, or the customer would have none (lib/main-address.ts).
  const { isDefault, ...changes } = parsed.data;
  const result = await prisma.$transaction(async tx => {
    await lockAddressBook(tx, user.id);
    // Read again under the lock: it may have been deleted meanwhile.
    if (!await tx.address.findFirst({ where: { id: addressId, userId: user.id }, select: { id: true } })) return null;
    const mainAddressId = await settleMainAddress(tx, user.id, isDefault ? addressId : undefined);
    const item = await tx.address.update({ where: { id: addressId }, data: changes, include: { city: { select: { id: true, name: true } } } });
    return { item, mainAddressId };
  });
  if (!result) return NextResponse.json({ error: "Ünvan tapılmadı" }, { status: 404 });
  return NextResponse.json(result);
}

export async function DELETE(_request: Request, { params }: Context) {
  const user = await requireRole("CUSTOMER");
  if (!user) return NextResponse.json({ error: "Giriş tələb olunur" }, { status: 401 });
  const { addressId } = await params;
  // ADDRESS-FIX-1: the main address stays the main one; only when it is the deleted one, the newest remaining takes its place.
  const result = await prisma.$transaction(async tx => {
    await lockAddressBook(tx, user.id);
    const { count } = await tx.address.deleteMany({ where: { id: addressId, userId: user.id } });
    return count ? { deleted: true, mainAddressId: await settleMainAddress(tx, user.id) } : null;
  });
  if (!result) return NextResponse.json({ error: "Ünvan tapılmadı" }, { status: 404 });
  return NextResponse.json(result);
}
