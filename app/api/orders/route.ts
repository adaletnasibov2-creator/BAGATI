import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolvePublicProductEligibility } from "@/lib/store-eligibility";
import { createOrderAddressSnapshot } from "@/lib/order-address-snapshot";
import { readOrderCoordinates } from "@/lib/delivery-location";
import { calculateVariantEffectivePrice, orderVariantSnapshot, quantityAfterSale, resolveVariantInventory } from "@/lib/product-variants";
import { enqueueEmail } from "@/lib/email-outbox";
import { queueSellerNewOrderEmails, type SellerOrderEmailOrder } from "@/lib/seller-order-emails";
import { customerOrderConfirmedPayload } from "@/lib/customer-order-email";
import { scheduleNewOrderPushes } from "@/lib/seller-push-runtime";
import { stockAlertCrossing, stockAlertNotification, VENDOR_NOTIFICATION_TITLES } from "@/lib/vendor-notifications";
import { listCustomerOrderPage, parseCustomerOrderPageSize } from "@/lib/customer-order-pagination";
import { commissionRatesForNewOrder } from "@/lib/order-commission";
import { checkDeliveryConfirmations, DELIVERY_CONFIRM_REQUIRED, deliveryConfirmationAuditRows } from "@/lib/delivery-confirmation";
import { DELIVERY_TEXT } from "@/lib/delivery-text";
import { storeOrderPaymentRows } from "@/lib/payments/store-order-payments";
import { readEpointConfig } from "@/lib/payments/epoint-config";
import { sellerOrderVisibilityOn } from "@/lib/payments/seller-order-visibility";
import { activeStoreGoodsLimit, isOverStoreGoodsLimit, STORE_GOODS_LIMIT_CODE, storeGoodsLimitMessage } from "@/lib/payments/store-goods-limit";
import { customerTermsGate } from "@/lib/legal-gates";
import { isOrderSerializationConflict, withOrderSerializationRetry } from "@/lib/order-transaction-retry";
import { ORDER_STOCK_ERROR_MESSAGES } from "@/lib/order-stock-errors";
import { orderCreateResponse, publicOrderErrorCode } from "@/lib/order-create-response";
import { AZ_PHONE_ERROR, normalizeAzMobilePhone } from "@/lib/az-phone";
import { rememberOrderPhone } from "@/lib/profile-phone";
import { ORDER_CREATE_IP_RATE_LIMIT, ORDER_CREATE_RATE_LIMIT, withinFormRateLimits } from "@/lib/form-rate-limit";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { WAITING_ORDERS_CODE, WAITING_ORDERS_LIMIT, WAITING_ORDERS_TEXT, waitingOrdersWhere } from "@/lib/waiting-orders";
const db: any = prisma;
// acceptTerms: the checkout checkbox, shown only while the current customer terms are not accepted. The server decides
// from the database (customerTermsGate); the flag alone never skips the check.
const schema = z.object({ addressId: z.string().min(1), expectedPrices: z.array(z.object({ cartItemId: z.string().min(1), unitPrice: z.number().positive() })).max(500).optional(), acceptTerms: z.boolean().optional(), deliveryConfirmations: z.array(z.object({ storeId: z.string().min(1).max(80), goods: z.string().max(20), limit: z.string().max(20) })).max(100).optional() });
export async function GET(request: NextRequest) {
 const user=await requireRole("CUSTOMER"); if(!user)return NextResponse.json({error:"Authentication required"},{status:401});
 const pageSize = parseCustomerOrderPageSize(request.nextUrl.searchParams.get("pageSize"));
 if (pageSize === null) return NextResponse.json({ error: "Səhifə ölçüsü yanlışdır" }, { status: 400 });
 const cursor = request.nextUrl.searchParams.get("cursor") ?? undefined;
 try {
  const page = await listCustomerOrderPage(prisma, user.id, { cursor, pageSize });
  return NextResponse.json({ items: page.items, pagination: { pageSize: page.pageSize, hasNext: page.hasNext, hasPrevious: page.hasPrevious, nextCursor: page.nextCursor, previousCursor: page.previousCursor } });
 } catch (error) {
  if (error instanceof RangeError && error.message === "CUSTOMER_ORDER_CURSOR_INVALID") return NextResponse.json({ error: "Səhifələmə keçidi yanlışdır" }, { status: 400 });
  throw error;
 }
}
export async function POST(request:NextRequest) {
 const user=await requireRole("CUSTOMER"); if(!user)return NextResponse.json({error:"Authentication required"},{status:401});
 let raw:unknown;try{raw=await readJsonCapped(request, JSON_BODY_LIMITS.medium)}catch (error) {return bodyTooLargeResponse(error) ?? NextResponse.json({error:"Invalid JSON"},{status:400})}
 const parsed=schema.safeParse(raw);if(!parsed.success)return NextResponse.json({error:"A delivery address is required"},{status:400});
 // EPOINT-HARDEN-1 addendum: Epoint on = every store order of this order is paid per store, so the seller is told only
 // when its own payment is confirmed (lib/payments/seller-order-visibility.ts). Read once for the whole request.
 const sellerNoticeAtPayment=sellerOrderVisibilityOn();
 // Legal gate before any stock is touched: 409 TERMS_REQUIRED without a current acceptance; with the box ticked the
 // acceptance is recorded (source CHECKOUT) in its own short transaction and the order continues.
 let termsGate;
 try{termsGate=await customerTermsGate(prisma,user.id,parsed.data.acceptTerms===true)}
 catch{return NextResponse.json({error:"Sifariş yaradılmadı. Bir az sonra yenidən yoxlayın.",code:"TERMS_CHECK_FAILED"},{status:503})}
 if(!termsGate.ok)return NextResponse.json({error:termsGate.error,code:termsGate.code},{status:termsGate.status});
 // SECURITY-AUDIT-1 (M5): at most 10 order attempts per account and 60 per trusted client IP per hour (lib/form-rate-limit.ts).
 // Counted here, after the body and terms checks and before any stock is touched; the existing 429 text, no new text.
 const clientIp=trustedCloudflareClientIp(request.headers);
 const allowed=await withinFormRateLimits([
  {scope:"order-create",identity:`user:${user.id}`,...ORDER_CREATE_RATE_LIMIT},
  ...(clientIp?[{scope:"order-create" as const,identity:`ip:${clientIp}`,...ORDER_CREATE_IP_RATE_LIMIT}]:[]),
 ],"order_create_rate_limit");
 if(!allowed)return rateLimitedResponse(60*60);
 const now=new Date();
 // The map pin is optional and never blocks an order: a missing, half-filled, malformed or out-of-Azerbaijan pin is
 // dropped here and the order is created from the address text (lib/delivery-location.ts).
 const coordinatePin=readOrderCoordinates(raw);
 try {
  // A serialization conflict (P2034, or P2010 with SQLSTATE 40001) retries the whole transaction up to 2 times with a short random wait;
  // nothing else is retried and the transaction itself is unchanged (lib/order-transaction-retry.ts, SCALE-FIX-1 A7).
  // CHECKOUT-CONCURRENCY-1: ReadCommitted (was Serializable). Serializable tracked reads per index PAGE, so simultaneous orders
  // from one store cancelled each other without touching the same data. Correctness comes from the explicit locks below:
  // the Cart row FOR UPDATE BEFORE the cart is read (a double submit waits, then reads the emptied cart -> CART_EMPTY), the
  // Inventory rows FOR UPDATE in sorted id order + a fresh re-read + the conditional decrement (no oversell, no deadlock),
  // the expectedPrices check, and one transaction for everything (all or nothing).
  const order=await withOrderSerializationRetry(()=>db.$transaction(async(transaction:any)=>{
   const tx:any=transaction;
   const activeCustomer=await tx.user.findFirst({where:{id:user.id,role:"CUSTOMER",isActive:true},select:{id:true}});if(!activeCustomer)throw new Error("SESSION_EXPIRED");
   const address=await tx.address.findFirst({where:{id:parsed.data.addressId,userId:user.id},include:{city:{select:{id:true,name:true,isActive:true}}}});if(!address||!address.city.isActive)throw new Error("ADDRESS_INVALID");
   // PHONE-REQUIRED-1: no order without a valid Azerbaijani mobile number (the store calls or WhatsApps the customer).
   // Checked before the cart and stock are locked; the snapshot keeps the normalized +994XXXXXXXXX form.
   const orderPhone=normalizeAzMobilePhone(address.phone);if(!orderPhone)throw new Error("PHONE_INVALID");
   await tx.$queryRawUnsafe('SELECT "id" FROM "Cart" WHERE "userId" = $1 FOR UPDATE',user.id);
   // SPEED-AND-HARDEN-1: counted under the cart lock, so two checkouts of one buyer cannot both be the last one (lib/waiting-orders.ts).
   if(await tx.order.count({where:waitingOrdersWhere(user.id)})>=WAITING_ORDERS_LIMIT)throw new Error(WAITING_ORDERS_CODE);
   // PRODUCT-LIFECYCLE-1: BEFORE the cart is read with its relations, its products are locked (lockCartProducts below):
   // the product ids and stores come from ONE statement (one snapshot), then stores FOR KEY SHARE and products FOR SHARE.
   // A product delete / archive running now makes this wait; afterwards a deleted or non-ACTIVE product is refused with
   // the existing "unavailable" text, so a checkout never ends in a 500 or an order line pointing to nothing. A delete
   // that comes later waits for this order, sees its order line and archives instead (lib/product-removal.ts).
   const cartRows:{productId:string;storeId:string|null}[]=await tx.$queryRawUnsafe('SELECT DISTINCT ci."productId", p."storeId" FROM "CartItem" ci JOIN "Cart" c ON c."id" = ci."cartId" LEFT JOIN "Product" p ON p."id" = ci."productId" WHERE c."userId" = $1',user.id);
   const lockedProductIds=await lockCartProducts(tx,cartRows);
    const cart=await tx.cart.findUnique({where:{userId:user.id},include:{items:{include:{variant:true,product:{include:{store:{select:{id:true,name:true,freeDeliveryThreshold:true,epointSplitUser:true,vendor:{select:{user:{select:{id:true,email:true}}}}}},inventory:true,variants:{select:{id:true,productId:true,isActive:true}},promotionProducts:{where:{promotion:{isActive:true,startsAt:{lte:now},endsAt:{gte:now}}},include:{promotion:true}}}}}}}}).catch(cartReadRace);
   const items:any[]=cart?.items??[];if(!items.length)throw new Error("CART_EMPTY");
   // A line added meanwhile (another tab; adding does not lock the cart row) is locked and checked the same way.
   await lockCartProducts(tx,items.filter((item)=>!lockedProductIds.has(item.product.id)).map((item)=>({productId:item.product.id,storeId:item.product.store.id})),lockedProductIds);
   const productCandidates=[...new Map(items.map((item:any)=>[item.product.id,item.product])).values()];
   const eligibleProductIds=await resolvePublicProductEligibility(productCandidates,tx,now);if(productCandidates.some((product:any)=>!eligibleProductIds.has(product.id)))throw new Error("STORE_UNAVAILABLE");
    const expectedPriceMap=new Map((parsed.data.expectedPrices||[]).map(row=>[row.cartItemId,new Prisma.Decimal(row.unitPrice)]));if(parsed.data.expectedPrices&&expectedPriceMap.size!==parsed.data.expectedPrices.length)throw new Error("PRICE_CHANGED");
    const normalized=items.map((item:any)=>{
    const product=item.product;if(product.status!=="ACTIVE")throw new Error("PRODUCT_UNAVAILABLE");
    if(item.variantId&&(!item.variant||item.variant.productId!==product.id))throw new Error("VARIANT_INVALID");
    const resolved=resolveVariantInventory(product.id,item.variantId,product.variants,product.inventory,item.quantity);
    const effective=calculateVariantEffectivePrice({productPrice:product.price,productDiscountPrice:product.discountPrice,variant:item.variant,promotions:product.promotionProducts,storeId:product.store.id,now});const price=effective.basePrice,unitPrice=effective.unitPrice;if(!price.isFinite()||price.lte(0)||!unitPrice.isFinite()||unitPrice.lte(0))throw new Error("PRICE_INVALID");const expected=expectedPriceMap.get(item.id);if(expected&&!expected.eq(unitPrice))throw new Error("PRICE_CHANGED");
    return {item,inventoryId:resolved.inventory.id,unitPrice,lineTotal:unitPrice.mul(item.quantity)};
   });
   // EPOINT-B3 (E): ONLY while Epoint is enabled, the goods of one store may not exceed Epoint's per-payment limit (one store
   // order = one payment of its goods; delivery is never counted). Checked before any stock row is locked. Epoint off: no check.
   const goodsLimit=activeStoreGoodsLimit(Boolean(readEpointConfig()));
   if(goodsLimit){const goodsByStore=new Map<string,Prisma.Decimal>();for(const line of normalized){const storeId=line.item.product.store.id;goodsByStore.set(storeId,(goodsByStore.get(storeId)??new Prisma.Decimal(0)).add(line.lineTotal));}if([...goodsByStore.values()].some(goods=>isOverStoreGoodsLimit(goods.toFixed(2),goodsLimit)))throw new Error(STORE_GOODS_LIMIT_CODE);}
   // DELIVERY-OUT-OF-PAYMENT-1: a store whose goods are below its free-delivery limit needs the customer's tick ("I will pay
   // the courier") with the numbers of now; checked before any stock row is locked. It never changes an amount.
   const goodsOfStores=new Map<string,{storeId:string;subtotal:Prisma.Decimal;freeDeliveryThreshold:unknown}>();for(const line of normalized){const store=line.item.product.store;const row=goodsOfStores.get(store.id)??{storeId:store.id,subtotal:new Prisma.Decimal(0),freeDeliveryThreshold:store.freeDeliveryThreshold};row.subtotal=row.subtotal.add(line.lineTotal);goodsOfStores.set(store.id,row);}
   const deliveryConfirmed=checkDeliveryConfirmations([...goodsOfStores.values()],parsed.data.deliveryConfirmations??[]);if(!deliveryConfirmed)throw new Error(DELIVERY_CONFIRM_REQUIRED);
   // Lock inventory rows in a stable order to reduce checkout deadlocks.
   normalized.sort((a:any,b:any)=>a.inventoryId.localeCompare(b.inventoryId));
   const stockAlerts:{userId:string;storeId:string;title:string;body:string}[]=[];
   for(const row of normalized){
    await tx.$queryRawUnsafe('SELECT "id" FROM "Inventory" WHERE "id" = $1 FOR UPDATE',row.inventoryId);
    const current=await tx.inventory.findUnique({where:{id:row.inventoryId}});if(!current)throw new Error("STOCK_CHANGED");try{quantityAfterSale(current.quantity,current.reserved,row.item.quantity)}catch{throw new Error("STOCK_CHANGED")}
    const changed=await tx.inventory.updateMany({where:{id:current.id,quantity:{gte:current.reserved+row.item.quantity},reserved:current.reserved},data:{quantity:{decrement:row.item.quantity}}});if(changed.count!==1)throw new Error("STOCK_CHANGED");
    await tx.inventoryAdjustment.create({data:{inventoryId:current.id,actorUserId:user.id,delta:-row.item.quantity,previousQuantity:current.quantity,newQuantity:current.quantity-row.item.quantity,reason:"Customer order stock deduction"}});
    const crossing=stockAlertCrossing(current.quantity-current.reserved,current.quantity-row.item.quantity-current.reserved,current.lowStockThreshold);
    const vendorUserId=row.item.product.store.vendor?.user?.id;
    if(crossing&&vendorUserId)stockAlerts.push({userId:vendorUserId,storeId:row.item.product.store.id,...stockAlertNotification(crossing,row.item.variant?.name?`${row.item.product.name} (${row.item.variant.name})`:row.item.product.name,Math.max(0,current.quantity-row.item.quantity-current.reserved))});
   }
   const groups=new Map<string,any[]>();for(const row of normalized){const storeId=row.item.product.store.id;groups.set(storeId,[...(groups.get(storeId)??[]),row]);}
    const storeOrders=[...groups.entries()].map(([storeId,lines])=>{const storeSubtotal=lines.reduce((sum:Prisma.Decimal,row:any)=>sum.add(row.lineTotal),new Prisma.Decimal(0));return {storeId,subtotal:storeSubtotal,lines};});
    // EPOINT-B3: each store's Epoint ID as it is now, snapshotted on that store order's Payment (never refuses the order).
    const splitUsers=new Map<string,unknown>(storeOrders.map(group=>[group.storeId,group.lines[0].item.product.store.epointSplitUser]));
    const orderCreatedAt=new Date();
    // Store rule ?? default commission setting ?? null, read inside this transaction and snapshotted once (lib/order-commission.ts).
    const commissionRates = await commissionRatesForNewOrder(tx, storeOrders.map((group:any)=>group.storeId), orderCreatedAt);
    const subtotal=storeOrders.reduce((sum,group)=>sum.add(group.subtotal),new Prisma.Decimal(0));
    // DELIVERY-OUT-OF-PAYMENT-1 (owner rule): an order is worth its goods and nothing else. The customer pays the courier;
    // no delivery amount is known, read or stored here: the two deliveryFee columns are 0 on every new order.
    const total=subtotal,noDeliveryFee=new Prisma.Decimal(0);
    const addressSnapshot=createOrderAddressSnapshot({...address,phone:orderPhone},coordinatePin.selected);
     const created=await tx.order.create({data:{userId:user.id,status:"PENDING",subtotal,deliveryFee:noDeliveryFee,total,addressSnapshot,storeOrders:{create:storeOrders.map(group=>({storeId:group.storeId,status:"NEW",createdAt:orderCreatedAt,subtotal:group.subtotal,commissionRateSnapshot:commissionRates.get(group.storeId)??null,deliveryFee:noDeliveryFee,items:{create:group.lines.map((row:any)=>({productId:row.item.productId,variantId:row.item.variantId,...orderVariantSnapshot(row.item.variant),productName:row.item.product.name,sku:row.item.variant?.sku??row.item.product.sku,unitPrice:row.unitPrice,quantity:row.item.quantity,lineTotal:row.lineTotal}))}}))}},include:{storeOrders:{include:{store:{select:{id:true,name:true,vendor:{select:{user:{select:{id:true,email:true}}}}}},items:true}},payments:true}});
   // EPOINT-B1: one PENDING Payment per store order, GOODS ONLY (amount = that store order's subtotal; delivery is never
   // part of an Epoint payment), with the expected split snapshot or the refusal code (lib/payments/store-order-payments.ts,
   // which never throws). Same transaction as the order, so orders stay "Ödəniş gözləyir".
   // EPOINT-B3: each row also keeps the store's Epoint ID of this moment (Payment.splitUser; NULL when the store has none).
   await tx.payment.createMany({data:storeOrderPaymentRows(created.id,created.storeOrders,orderCreatedAt,splitUsers)});
   // DELIVERY-OUT-OF-PAYMENT-1: the confirmations, one audit row per store order, in this same transaction.
   for(const data of deliveryConfirmationAuditRows(user.id,created.id,created.storeOrders,deliveryConfirmed))await tx.auditLog.create({data});
   const customer=await tx.user.findUnique({where:{id:user.id},select:{email:true}});
   // ORDER-UNPAID-HIDE-1 (owner rule): with Epoint on an unpaid order is not an order yet, so no order-received e-mail now;
   // the customer hears of it when a payment is confirmed (the payment-received e-mail, lib/payment-paid-notices.ts). Epoint off: unchanged.
   if(customer&&!sellerNoticeAtPayment)await enqueueEmail(tx,{eventKey:`order-confirmed:${created.id}:${customer.email}`,recipient:customer.email,template:"CUSTOMER_ORDER_CONFIRMED",payload:customerOrderConfirmedPayload(created)}); // SIZE-2 S7b-2: + product lines
   for(const storeOrder of created.storeOrders){
    // In-app seller notification; created in this transaction so a rolled-back or retried checkout cannot duplicate it.
    const sellerUserId=storeOrder.store.vendor.user.id;
    // EPOINT-HARDEN-1 addendum: with Epoint on the seller hears of the order only when its payment is confirmed
    // ("Sifariş ödənildi", lib/payment-paid-notices.ts); nothing at creation. Epoint off: unchanged.
    if(sellerUserId&&!sellerNoticeAtPayment)await tx.notification.create({data:{userId:sellerUserId,storeId:storeOrder.storeId,title:VENDOR_NOTIFICATION_TITLES.newOrder,body:`Sifariş #${created.id.slice(-8).toUpperCase()} · ${storeOrder.items.length} məhsul · ${Number(storeOrder.subtotal).toFixed(2)} AZN. Sifarişi təsdiqləyin və ya rədd edin.`}});
   }
   for(const alert of stockAlerts)await tx.notification.create({data:alert});
   if(cart)await tx.cartItem.deleteMany({where:{cartId:cart.id,id:{in:items.map((item)=>item.id)}}});return created; // only the lines this order read (ReadCommitted: a line added meanwhile stays)
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,maxWait:10000,timeout:20000}));
  // SELLER_NEW_ORDER emails (SELLER-ALERTS): queued AFTER the commit and not awaited, so queuing can never fail, roll
  // back or slow the order. Best effort, one row per StoreOrder per recipient (lib/seller-order-emails.ts).
  // EPOINT-HARDEN-1 addendum: with Epoint on both move to the payment confirmation (same dedupe key, exactly once).
  if(!sellerNoticeAtPayment)void queueSellerNewOrderEmails(prisma,order as SellerOrderEmailOrder).catch(()=>undefined);
  // PUSH-1: phone/desktop push "Yeni sifariş" per store order, also after the commit: returns at once, never throws,
  // does nothing while the VAPID settings are missing (lib/seller-push-runtime.ts).
  if(!sellerNoticeAtPayment)scheduleNewOrderPushes(order as SellerOrderEmailOrder);
  // PHONE-REQUIRED-1: the order phone goes to the profile (empty or invalid profile phone only). Best-effort, after the commit.
  const orderPhone=normalizeAzMobilePhone((order as {addressSnapshot?:{phone?:string}|null}).addressSnapshot?.phone);
  if(orderPhone){try{await rememberOrderPhone(prisma,user.id,orderPhone)}catch(error){console.error(`profile phone not remembered (${error instanceof Error?error.name:"unknown"})`)}}
  // Only the order id goes back to the browser: `order` still holds seller data (account email) used above.
  // EPOINT-C2: while Epoint is enabled and the order has exactly one store order, also that store order's id, so the
  // checkout can start its payment at once (decided inside lib/order-create-response.ts). Epoint off: unchanged.
  return NextResponse.json(orderCreateResponse(order as SellerOrderEmailOrder),{status:201});
 }catch(error){
  // Retries used up: the same 409 as before (also for the P2010/40001 form, which returned 500 before SCALE-FIX-1).
  if(isOrderSerializationConflict(error))return NextResponse.json({error:"Sifariş zamanı uyğunluq və ya stok məlumatları dəyişdi. Səbəti yeniləyib yenidən cəhd edin.",code:"TRANSACTION_CONFLICT"},{status:409});
  const code=error instanceof Error?error.message:"ERROR";
  const messages:Record<string,string>={SESSION_EXPIRED:"Sessiya bitib. Yenidən daxil olun.",ADDRESS_INVALID:"Çatdırılma ünvanı tapılmadı və ya şəhər artıq aktiv deyil.",PHONE_INVALID:AZ_PHONE_ERROR,CART_EMPTY:"Səbət boşdur.",[WAITING_ORDERS_CODE]:WAITING_ORDERS_TEXT,[STORE_GOODS_LIMIT_CODE]:storeGoodsLimitMessage(),[DELIVERY_CONFIRM_REQUIRED]:DELIVERY_TEXT.confirmRequired,STORE_UNAVAILABLE:"Səbətdəki mağazalardan biri hazırda sifariş qəbul etmir. Səbəti yeniləyin.",PRODUCT_UNAVAILABLE:"Məhsul artıq satışda deyil. Səbəti yeniləyin.",VARIANT_INVALID:"Seçilmiş variant artıq mövcud deyil.",PRICE_INVALID:"Məhsulun qiyməti dəyişib və ya yanlışdır. Səbəti yeniləyin.",PRICE_CHANGED:"Məhsulun qiyməti dəyişib. Səbəti və sifariş məbləğini yeniləyin.",STOCK_CHANGED:"Stok dəyişib. Səbəti yeniləyib yenidən yoxlayın.",...ORDER_STOCK_ERROR_MESSAGES};
  const status=code==="CART_EMPTY"||code==="STOCK_CHANGED"?409:code==="ADDRESS_INVALID"?404:code==="PHONE_INVALID"?422:code==="SESSION_EXPIRED"?401:code in messages?409:500;
  // SEC-FIX-1 L4: only a known code is sent back; anything else (raw error text) becomes "ERROR".
  const publicCode=publicOrderErrorCode(code,messages);
  return NextResponse.json({error:(publicCode==="ERROR"?undefined:messages[publicCode])||"Sifaris yaradilma. Bir az sonra yeniden yoxlayin.",code:publicCode},{status});
 }
}

/**
 * PRODUCT-LIFECYCLE-1: locks the cart's stores FOR KEY SHARE and then its products FOR SHARE (both in id order: the
 * Store -> Product order of the edit paths) and reads the product status again under the lock. A missing (deleted) or
 * non-ACTIVE product -> PRODUCT_UNAVAILABLE (the existing 409 text). Returns the locked product ids (added to `locked`).
 */
async function lockCartProducts(tx:{$queryRawUnsafe:<T=unknown>(query:string,...values:unknown[])=>Promise<T>},rows:{productId:string;storeId:string|null}[],locked=new Set<string>()):Promise<Set<string>>{
 const productIds=[...new Set(rows.map((row)=>row.productId))].sort();if(!productIds.length)return locked;
 const storeIds=[...new Set(rows.flatMap((row)=>row.storeId?[row.storeId]:[]))].sort();
 if(storeIds.length)await tx.$queryRawUnsafe('SELECT "id" FROM "Store" WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR KEY SHARE',storeIds);
 const lockedProducts=await tx.$queryRawUnsafe<{id:string;status:string}[]>('SELECT "id", "status"::text AS "status" FROM "Product" WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR SHARE',productIds);
 if(lockedProducts.length!==productIds.length||lockedProducts.some((row)=>row.status!=="ACTIVE"))throw new Error("PRODUCT_UNAVAILABLE");
 for(const id of productIds)locked.add(id);
 return locked;
}

/**
 * PRODUCT-LIFECYCLE-1: Prisma reads `include` relations in separate statements, so a product deleted between two of them
 * looks like "Inconsistent query result" (a required relation came back empty). With the locks above that can only
 * happen to a line added meanwhile; it is answered like a removed product, never as a 500.
 */
function cartReadRace(error:unknown):never{
 if(error instanceof Error&&error.message.includes("Inconsistent query result"))throw new Error("PRODUCT_UNAVAILABLE");
 throw error;
}
