import Link from "next/link";
import { notFound,redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { statusLabel } from "@/lib/order-status";
import { simpleShipmentTimeline, type ShipmentStatusValue } from "@/lib/shipment-tracking";
import { EpointReturnCheck } from "@/components/epoint-return-check";
import { OrderCancelActions } from "@/components/order-cancel-actions";
import { orderCancellationView, refundNeeded } from "@/lib/order-cancellation";
import { isCustomerCancellationEnabled } from "@/lib/order-cancellation-switch";
import { loadMessagingSettings } from "@/lib/messaging-settings";
import { newConversationHref } from "@/lib/messaging-client";
import { formatPrice } from "@/lib/price";
// CLEANUP-1B (3): the ordered variant in the shared format ("Qara / M · Rəng: Qara · Ölçü: M"), as checkout and the seller page.
import { orderLineVariantText } from "@/lib/order-line-variant";
import { OrderReceiptButton } from "@/components/order-receipt-button";
import { receiptAllowed } from "@/lib/order-receipt";
import { OrderItemReview } from "@/components/order-item-review";
import { reviewAllowed } from "@/lib/reviews";
import { customerMessagesBadge } from "@/lib/messaging-pages";
import { AccountShell } from "@/components/account-shell";
import { Badge } from "@/components/ui/badge";
import { orderStatusTone } from "@/lib/vendor-status-tone";
import { orderPaymentLines } from "@/lib/payments/store-order-paid";
import { payableStoreOrderIds } from "@/lib/payments/store-order-pay";
import { readEpointConfig } from "@/lib/payments/epoint-config";
import { epointWalletConfig } from "@/lib/payments/epoint-wallet";
import { OrderPaymentLines } from "@/components/order-payment-lines";
import { orderPageLoginPath } from "@/lib/order-page-login";
import { onlineSplitLine } from "@/lib/order-online-split";
import { DELIVERY_TEXT, hasStoredDeliveryFee } from "@/lib/delivery-text";
import { confirmedDeliveryStoreOrderIds } from "@/lib/delivery-confirmation";
import { loadPaidDetailLines } from "@/lib/payment-paid-details";
export const dynamic="force-dynamic";
type OrderDetail={id:string;status:string;total:unknown;createdAt:Date;addressSnapshot:unknown;storeOrders:{id:string;subtotal:unknown;deliveryFee?:unknown;status:string;deliveryMethod:string|null;deliveryNote:string|null;deliveryCarrier:string|null;deliveryTrackingCode:string|null;shipmentStatus:ShipmentStatusValue|null;trackingUrl:string|null;shippedAt:Date|null;outForDeliveryAt:Date|null;deliveredAt:Date|null;customerConfirmedAt?:Date|null;store:{id:string;name:string};cancellationRequests:{id:string;status:string;storeResponse:string|null}[];items:{id:string;productName:string;quantity:number;unitPrice:unknown;lineTotal:unknown;variantName:string|null;variantOptions:unknown;variant?:{name:string;options?:unknown}|null;review?:{rating:number;comment:string|null}|null}[]}[];payments:{id:string;status:string;amount:unknown;currency:string;createdAt:Date;storeOrderId:string|null;provider?:string|null;providerReference?:string|null;splitRefusal?:string|null;splitUser?:string|null}[]};
export default async function OrderDetailPage({params,searchParams}:{params:Promise<{orderId:string}>;searchParams:Promise<{payment?:string;store?:string}>}){
  const {orderId}=await params;
  const query=await searchParams;
  // EPOINT-FIX-1 (G2): after login, back to THIS order (and its payment-return check), never only to the order list.
  const user=await currentUser();if(!user||user.role!=="CUSTOMER")redirect(orderPageLoginPath(orderId,query));
  const order=await (prisma as any).order.findFirst({where:{id:orderId,userId:user.id},include:{storeOrders:{include:{store:{select:{id:true,name:true}},cancellationRequests:{orderBy:{createdAt:"desc"},take:1,select:{id:true,status:true,storeResponse:true}},items:{include:{variant:true,review:{select:{rating:true,comment:true}}}}}},payments:{select:{id:true,status:true,amount:true,currency:true,createdAt:true,storeOrderId:true,provider:true,providerReference:true,splitRefusal:true,splitUser:true}}}}) as OrderDetail|null;
  if(!order)notFound();
  // EPOINT-HARDEN-1 (G7): payment date + Epoint transaction under each PAID store payment (no query when none is paid).
  // Built here on the server; the browser only receives the finished lines, never a payment's reference.
  const paidDetails=await loadPaidDetailLines(prisma,order.payments);
  // DELIVERY-OUT-OF-PAYMENT-1: the store orders whose "I will pay the courier" the customer ticked at checkout.
  const deliveryConfirmed=await confirmedDeliveryStoreOrderIds(prisma,order.storeOrders.map(group=>group.id));
  // EPOINT-C2: which store orders get the "Ödəniş et" button. Decided here on the server (Epoint enabled, this customer's
  // own order, own payment PENDING, store order not cancelled); the browser only receives the resulting ids. Empty while
  // Epoint is off, so the page is then exactly as before.
  const payableIds=payableStoreOrderIds(Boolean(readEpointConfig()),order);
  // APPLE-GOOGLE-PAY-1: the second button only for a customer the server switch allows (off by default; test = named accounts).
  const walletAllowed=epointWalletConfig(user.email)!==null;
  // EPOINT-FIX-1 / EPOINT-HARDEN-1 (G8): the same server-side switch decides the "Onlayn ödənilən · Çatdırılmada
  // ödənilən" line of each store section (fee above 0, goods payable online: lib/order-online-split.ts).
  const epointEnabled=Boolean(readEpointConfig());
  // The return link names the store order that was paid (EPOINT-D: ?payment=return&store=<id>); only an id of THIS order
  // is passed on, a foreign or malformed one is ignored (then the whole order is checked).
  const returnStoreOrderId=typeof query.store==="string"&&order.storeOrders.some(group=>group.id===query.store)?query.store:undefined;
  // Master switch (admin setting, default OFF): when off, no cancellation panel at all (the returns flow is separate).
  const cancellationEnabled=await isCustomerCancellationEnabled();
  // "Mağazaya yaz" per store order (a thread about that store order); hidden while messaging is OFF.
  const messagingEnabled=(await loadMessagingSettings()).enabled;
  // Account navigation ("Mesajlarım" only while messaging is on), as on the other account pages (DESIGN-T7).
  const messagesUnread=await customerMessagesBadge(user.id);
  // Cancellation state per store order (rules in lib/order-cancellation.ts; re-checked by the API on every action).
  const cancelView=orderCancellationView({status:order.status,payments:order.payments,storeOrders:order.storeOrders.map(group=>({id:group.id,status:group.status,shipmentStatus:group.shipmentStatus,latestRequestStatus:group.cancellationRequests[0]?.status??null}))});
  const cancelRows=order.storeOrders.map((group,index)=>({id:group.id,storeName:group.store.name,state:cancelView.storeOrders[index].state,openRequestId:group.cancellationRequests[0]?.status==="REQUESTED"?group.cancellationRequests[0].id:null,lastRequestRejected:cancelView.storeOrders[index].lastRequestRejected,rejectResponse:group.cancellationRequests[0]?.status==="REJECTED"?group.cancellationRequests[0].storeResponse:null,refundPending:refundNeeded(order,group)}));
  const address=order.addressSnapshot as {recipientName?:string;phone?:string;line1?:string;line2?:string;city?:string};
  return <AccountShell messagesUnread={messagesUnread} back={<Link href="/orders" className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-primary hover:text-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">← Sifarişlərim</Link>} eyebrow="Sifariş detalları" title={order.id.slice(-8).toUpperCase()} description={order.createdAt.toLocaleString("az-AZ")} action={<><Badge tone={orderStatusTone(order.status)} size="md">{statusLabel(order.status)}</Badge><p className="whitespace-nowrap text-2xl font-semibold tabular-nums text-fg">{formatPrice(order.total)}</p></>}>
    <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_300px] xl:items-start"><div className="min-w-0 space-y-4">{cancellationEnabled&&<OrderCancelActions orderId={order.id} direct={cancelView.direct} storeOrders={cancelRows}/>}{order.storeOrders.map((group:OrderDetail["storeOrders"][number])=><section key={group.id} className="overflow-hidden rounded-card border border-line bg-white"><h2 className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface-page px-4 py-3 font-semibold text-fg sm:px-5"><Link href={`/stores/${group.store.id}`} className="inline-flex min-h-11 items-center rounded-sm hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">{group.store.name}</Link><Badge tone={orderStatusTone(group.status)}>{statusLabel(group.status)}</Badge>{messagingEnabled&&<Link href={newConversationHref({storeId:group.store.id,storeOrderId:group.id})} className="flex min-h-11 w-full items-center justify-center rounded-full border border-primary bg-white px-4 text-sm font-semibold text-primary hover:bg-primary-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:ml-auto sm:inline-flex sm:w-auto">Mağazaya yaz</Link>}</h2><div className="border-b border-line px-4 py-4 text-sm leading-6 text-fg-secondary sm:px-5"><p>Çatdırılma üsulu: Mağaza ilə dəqiqləşdirilir{group.deliveryMethod?" · "+group.deliveryMethod:""}</p>{/* DELIVERY-OUT-OF-PAYMENT-1: a new order is its goods only; an older order with a stored fee keeps its old line. */}{hasStoredDeliveryFee(group.deliveryFee)?<p className="mt-1">Məhsullar: {formatPrice(group.subtotal)} · Çatdırılma: {formatPrice(group.deliveryFee)} · Mağaza cəmi: {formatPrice(Number(group.subtotal)+Number(group.deliveryFee))}</p>:<><p className="mt-1">Məhsullar: {formatPrice(group.subtotal)}</p><p data-delivery-notice="" className="mt-1">{DELIVERY_TEXT.notice}</p></>}{deliveryConfirmed.has(group.id)&&<p data-delivery-confirmed="" className="mt-1 font-medium text-fg">{DELIVERY_TEXT.confirmedCustomer}</p>}{/* EPOINT-FIX-1 (G8): online (Epoint, goods) vs courier (delivery); only while Epoint is enabled. */}{onlineSplitLine(epointEnabled,order.payments,group)&&<p data-order-online-split="" className="mt-1">{onlineSplitLine(epointEnabled,order.payments,group)}</p>}{(group.deliveryCarrier||group.deliveryTrackingCode||group.deliveryNote)&&<p className="mt-1">{group.deliveryCarrier||""}{group.deliveryTrackingCode?" · İzləmə kodu: "+group.deliveryTrackingCode:""}{group.deliveryNote?" · "+group.deliveryNote:""}</p>}{group.trackingUrl?.startsWith("https://")&&<p><Link href={group.trackingUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-primary underline">Göndərişi izləyin</Link></p>}</div>{group.shipmentStatus&&<div data-shipment-timeline className="border-b border-line px-4 py-4 sm:px-5"><h3 className="text-sm font-semibold text-fg">Çatdırılma</h3><ol className="mt-3 grid grid-cols-3 gap-2">{simpleShipmentTimeline(group).map(step=><li key={step.status} aria-current={step.current?"step":undefined} className={`rounded-control px-3 py-2 text-xs ${step.reached?"bg-primary-tint text-primary":"bg-surface-sunken text-fg-muted"}`}><span className="block font-medium">{step.reached?"✓ ":""}{step.label}</span>{step.time&&<time className="mt-0.5 block">{step.time}</time>}</li>)}</ol>{group.shipmentStatus==="DELIVERY_FAILED"&&<p className="mt-2 text-sm font-medium text-gold-700">Çatdırılma baş tutmadı. Mağaza sizinlə əlaqə saxlayacaq.</p>}{group.shipmentStatus==="RETURNED"&&<p className="mt-2 text-sm text-fg-muted">Göndəriş mağazaya qaytarılıb.</p>}</div>}{(receiptAllowed(group)||group.customerConfirmedAt)&&<div data-order-receipt-row="" className="border-b border-line px-4 py-4 sm:px-5"><OrderReceiptButton orderId={order.id} storeOrderId={group.id} allowed={receiptAllowed(group)} confirmedAt={group.customerConfirmedAt?group.customerConfirmedAt.toISOString():null}/></div>}<ul className="divide-y divide-line">{group.items.map((item:OrderDetail["storeOrders"][number]["items"][number])=><li key={item.id} className="p-4 sm:p-5"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="break-words font-medium text-fg">{item.productName}{orderLineVariantText(item)?" · "+orderLineVariantText(item):""}</p><p className="mt-1 text-sm text-fg-muted">{item.quantity} × {formatPrice(item.unitPrice)}</p></div><p className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-fg">{formatPrice(item.lineTotal)}</p></div>{/* REVIEWS-1: the buyer's review of this item, or the form once the rules allow it. */}<OrderItemReview orderId={order.id} orderItemId={item.id} productName={item.productName} allowed={reviewAllowed(group,order.payments,epointEnabled)} review={item.review?{rating:item.review.rating,comment:item.review.comment}:null}/></li>)}</ul></section>)}</div>
      <aside className="grid gap-4 sm:grid-cols-2 sm:items-start xl:grid-cols-1"><section className="rounded-card border border-line bg-white p-4 sm:p-5"><h2 className="font-display text-h3 text-fg">Çatdırılma ünvanı</h2><p className="mt-3 text-sm text-fg">{address.recipientName}</p><p className="mt-1 text-sm text-fg-secondary">{address.phone}</p><p className="mt-1 break-words text-sm text-fg-secondary">{address.line1}{address.line2?`, ${address.line2}`:""}</p><p className="mt-1 text-sm text-fg-secondary">{address.city}</p></section><section className="rounded-card border border-line bg-white p-4 sm:p-5 [&>[data-payment-line]+[data-payment-line]]:mt-4 [&>[data-payment-line]+[data-payment-line]]:border-t [&>[data-payment-line]+[data-payment-line]]:border-line [&>[data-payment-line]+[data-payment-line]]:pt-4"><h2 className="font-display text-h3 text-fg">Ödəniş statusu</h2>{/* EPOINT-B2: one line per store order with its store name and that store's goods amount (lib/payments/store-order-paid.ts); an older order keeps its single line without a name. */}{/* EPOINT-C2: the same lines, now in components/order-payment-lines.tsx; a pay button per payable store order only while Epoint is enabled (payableIds is empty otherwise, and the markup is unchanged). */}<OrderPaymentLines lines={orderPaymentLines(order.payments,order.storeOrders)} payableStoreOrderIds={payableIds} paidDetails={paidDetails} wallet={walletAllowed}/>{query.payment==="return"&&<EpointReturnCheck orderId={order.id} storeOrderId={returnStoreOrderId}/>}<p className="mt-3 text-xs leading-5 text-fg-muted">Uğurlu ödəniş yalnız bankın server təsdiqindən sonra göstərilir. Bu ünvana qayıtmaq ödənişi təsdiqləmir.</p></section></aside>
    </div></AccountShell>;
}
