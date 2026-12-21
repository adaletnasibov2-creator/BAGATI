/** Sifariş (/admin/orders/:id). Moved unchanged from app/admin/[...section]/page.tsx. */
import { confirmedDeliveryStoreOrderIds } from "@/lib/delivery-confirmation";
import { DELIVERY_TEXT, hasStoredDeliveryFee } from "@/lib/delivery-text";
import { notFound } from "next/navigation";
import { allowedAdminOrderTransitions } from "@/lib/order-fulfillment";
import { prisma } from "@/lib/prisma";
import { type SectionContext, card, StatusForm } from "./shared";
import { adminStatusLabel } from "@/lib/admin-labels";
import { formatAmount } from "@/lib/format-money";
import { formatPrice } from "@/lib/price";
import { AdminDetailHeader } from "@/components/admin-ui/detail-header";
import { AdminStatusBadge } from "@/components/admin-ui/admin-status-badge";
import { ADMIN_BACK_LINKS } from "@/lib/admin-power-1";
import { AdminShipmentStatusControl } from "@/components/admin-shipment-status-control";
import { AdminCoordinatesReveal } from "@/components/admin-coordinates-reveal";
import { deliveryAddressText, maskCoordinates, readAddressSnapshot } from "@/lib/delivery-location";
import { CANCELLATION_TEXT, refundNeeded } from "@/lib/order-cancellation";
// SIZE-1 S1: the ordered variant (size, colour) from the line's own snapshot, not the live variant.
import { orderLineVariantText } from "@/lib/order-line-variant";
import { storeNameOfPayment } from "@/lib/payments/store-order-paid";
import { mayDeleteOrders, orderDeleteRefusal, readOrderDeleteFacts } from "@/lib/admin-order-delete";
import AdminOrderDelete from "@/components/admin-order-delete";

export async function renderOrderDetail({ admin, parts, owner, mayChange, shell }: SectionContext) {
  const order = await prisma.order.findUnique({
   where: { id: parts[1] },
   include: {
    user: { include: { customerProfile: true } },
    storeOrders: {
     include: {
      store: { select: { id: true, name: true, vendor: { select: { displayName: true, user: { select: { email: true } } } } } },
      items: { include: { variant: true, product: { select: { name: true } } } },
      cancellationRequests: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, reason: true } },
     },
    },
    payments: true,
    delivery: true,
   },
  });
  if (!order) notFound();
  const deliveryConfirmed = await confirmedDeliveryStoreOrderIds(prisma, order.storeOrders.map((group: any) => group.id));
  // Formatted address; the coordinates stay masked (not in the HTML) until revealed, which is audited.
  const delivery = readAddressSnapshot(order.addressSnapshot);
  const allowedOrderStatuses = allowedAdminOrderTransitions(order.storeOrders.map((group: any) => group.status));
  // ADMIN-ORDER-DELETE-1: "Sifarişi sil" only for a cancelled order that passes every delete rule, and only for the OWNER or a
  // CEO with the orders "change" tick. The rule is read (two counts) only for a cancelled order; the API checks it all again.
  const deleteFacts = order.status === "CANCELLED" && mayDeleteOrders(admin.access) ? await readOrderDeleteFacts(prisma, order.id) : null;
  const mayDelete = Boolean(deleteFacts && !orderDeleteRefusal(deleteFacts));
  return shell(<>
   <AdminDetailHeader back={ADMIN_BACK_LINKS.orders} title={`Sifariş · ${order.id.slice(-8).toUpperCase()}`} detail={`Yaradılıb ${order.createdAt.toLocaleString("az-AZ")} · Ümumi status ${adminStatusLabel("order", order.status)}`} badge={<AdminStatusBadge kind="order" value={order.status} />} facts={[["Müştəri", order.user.email], ["Mağazalar", order.storeOrders.map((group: any) => group.store.name).join(", ")], ["Cəmi", formatPrice(order.total)]]} />
   <div className="grid gap-5 xl:grid-cols-2">
    <section className={card}>
     <h2 className="font-semibold">Müştəri</h2>
     <p className="mt-3 text-sm">{order.user.customerProfile?.firstName || ""} {order.user.customerProfile?.lastName || ""} · {order.user.email}</p>
     <h3 className="mt-4 text-sm font-semibold">Çatdırılma ünvanı</h3>
     <p className="mt-1 text-sm">{[delivery.recipientName, delivery.phone].filter(Boolean).join(" · ") || "Alıcı qeyd edilməyib"}</p>
     <p className="mt-1 text-sm text-fg-secondary">{deliveryAddressText(delivery) || "Ünvan məlumatı yoxdur"}</p>
     {delivery.coordinates ? <AdminCoordinatesReveal orderId={order.id} masked={maskCoordinates(delivery.coordinates)} /> : <p className="mt-1 text-xs text-fg-secondary">Xəritə nöqtəsi yoxdur.</p>}
     <h3 className="mt-5 font-semibold">Ödəniş</h3>
     {order.payments.length
      ? order.payments.map((payment: any) => <p key={payment.id} className="mt-2 text-sm" data-payment-store-order={payment.storeOrderId || undefined}>{/* EPOINT-B2: the store this payment belongs to (none on an older whole-order payment). */}{storeNameOfPayment(order.storeOrders, payment) ? `${storeNameOfPayment(order.storeOrders, payment)} · ` : ""}{adminStatusLabel("payment", payment.status)} · {payment.currency === "AZN" ? formatPrice(payment.amount) : `${formatAmount(payment.amount)} ${payment.currency}`} · {payment.provider || "Provayder təyin edilməyib"}{owner && payment.providerReference && !String(payment.providerReference).startsWith("claim:") ? ` · ${payment.providerReference}` : ""}</p>)
      : <p className="mt-2 text-sm text-fg-secondary">Ödəniş qeydi yoxdur.</p>}
    </section>
    <section className={card}>
     <h2 className="font-semibold">Cəmlər və çatdırılma</h2>
     <p className="mt-3 text-sm">Ara cəm: {formatPrice(order.subtotal)}</p>
     {hasStoredDeliveryFee(order.deliveryFee) && <p className="mt-1 text-sm">Çatdırılma haqqı: {formatPrice(order.deliveryFee)}</p>}
     <p className="mt-1 text-sm font-semibold">Cəmi: {formatPrice(order.total)}</p>
     <p className="mt-4 text-sm">Çatdırılma: {order.delivery ? `${order.delivery.status} · ${order.delivery.carrier || "Daşıyıcı təyin edilməyib"} · ${order.delivery.trackingCode || "İzləmə kodu yoxdur"}` : "Çatdırılma qeydi yoxdur"}</p>
    </section>
   </div>
   {mayChange("orders") && <div className="mt-5"><StatusForm resource="orders" id={order.id} status={order.status} options={allowedOrderStatuses} button="Statusu saxla" confirm="Sifarişin statusunu dəyişmək istədiyinizə əminsiniz?" /></div>}
   {mayDelete && <div className="mt-5"><AdminOrderDelete orderId={order.id} /></div>}
   <div className="mt-5 grid gap-4">
    {order.storeOrders.map((group: any) => <section key={group.id} className={card}>
     <h2 className="font-semibold">{group.store.name} · {adminStatusLabel("order", group.status)} · {formatPrice(group.subtotal)}</h2>
     {owner && refundNeeded(order, group) && <p className="mt-2 inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900" data-refund-needed>{CANCELLATION_TEXT.refundPending}: ləğv edilib, ödəniş alınıb</p>}
     {group.cancellationRequests?.[0] && <p className="mt-2 text-sm text-fg-secondary">Müştərinin ləğv müraciəti: {({ REQUESTED: "açıq", APPROVED: "təsdiqlənib", REJECTED: "rədd edilib", WITHDRAWN: "geri götürülüb" } as Record<string, string>)[group.cancellationRequests[0].status]} · {group.cancellationRequests[0].reason}</p>}
     <p className="mt-2 text-sm text-fg-secondary">
      Çatdırılma: {group.deliveryMethod || "Mağaza ilə dəqiqləşdirilir"}
      {group.deliveryCarrier ? ` · ${group.deliveryCarrier}` : ""}
      {group.deliveryTrackingCode ? ` · İzləmə: ${group.deliveryTrackingCode}` : ""}
     </p>
     {deliveryConfirmed.has(group.id) && <p data-delivery-confirmed="" className="mt-1 text-sm font-medium text-fg">{DELIVERY_TEXT.confirmedSeller}</p>}
     {group.deliveryNote && <p className="mt-1 text-sm text-fg-secondary">{group.deliveryNote}</p>}
     <p className="mt-1 text-xs text-fg-secondary">Satıcı: {group.store.vendor.displayName} · {group.store.vendor.user.email}</p>
     {mayChange("orders") && <AdminShipmentStatusControl storeOrderId={group.id} shipmentStatus={group.shipmentStatus} orderStatus={group.status} />}
     <div className="mt-3 divide-y">
      {group.items.map((item: any) => <div key={item.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm">
       <span>{item.productName}{orderLineVariantText(item) ? ` · ${orderLineVariantText(item)}` : ""} × {item.quantity} {item.sku ? `· SKU ${item.sku}` : ""}</span>
       <span>{formatPrice(item.unitPrice)} × {item.quantity} = {formatPrice(item.lineTotal)}</span>
      </div>)}
     </div>
    </section>)}
   </div>
  </>);
}
