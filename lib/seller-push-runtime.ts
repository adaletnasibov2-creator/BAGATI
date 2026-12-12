/**
 * PUSH-1: the real dependencies of lib/seller-push.ts (Prisma, the AES-GCM helper, the web-push library) and the two
 * calls the app makes after a commit. Both return at once and never throw; when the VAPID settings are missing
 * (lib/push-config.ts) they do nothing at all, not even a database read.
 */
import { prisma } from "@/lib/prisma";
import { decryptEmailSecret, encryptEmailSecret } from "@/lib/email-outbox";
import { messageEmailEventKey } from "@/lib/messaging";
import { sellerPushConfig } from "@/lib/push-config";
import {
  scheduleSellerPush, sellerMessagePushMessage, sellerOrderPaidPushMessage, sellerOrderPushMessage, sendSellerPush,
  type PushRepo, type PushSender, type SellerPushDeps,
} from "@/lib/seller-push";

const subscriptionSelect = { id: true, userId: true, endpoint: true, p256dh: true, auth: true, failureCount: true, updatedAt: true } as const;

export const prismaPushRepo: PushRepo = {
  async upsertByEndpoint(input) {
    const data = { userId: input.userId, storeId: input.storeId, p256dh: input.p256dh, auth: input.auth, userAgent: input.userAgent, failureCount: 0 };
    await prisma.pushSubscription.upsert({ where: { endpoint: input.endpoint }, create: { endpoint: input.endpoint, ...data }, update: data, select: { id: true } });
  },
  listByUser: (userId) => prisma.pushSubscription.findMany({ where: { userId }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], select: subscriptionSelect }),
  async deleteByIds(ids) {
    if (ids.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: ids } } });
  },
  async deleteByEndpointForUser(userId, endpoint) {
    return (await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } })).count;
  },
  async markSuccess(id, at) {
    await prisma.pushSubscription.updateMany({ where: { id }, data: { lastSuccessAt: at, failureCount: 0 } });
  },
  async markFailure(id) {
    const row = await prisma.pushSubscription.update({ where: { id }, data: { failureCount: { increment: 1 } }, select: { failureCount: true } });
    return row.failureCount;
  },
};

/** web-push, loaded only when a push is really sent. */
const webPushSender: PushSender = async (subscription, payload, options) => {
  const webpush = (await import("web-push")).default;
  return webpush.sendNotification(subscription, payload, options);
};

/** The store owner, only while that account is an active seller. */
async function findActiveSeller(storeId: string): Promise<string | null> {
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { vendor: { select: { user: { select: { id: true, role: true, isActive: true } } } } } });
  const user = store?.vendor?.user;
  return user && user.role === "VENDOR" && user.isActive ? user.id : null;
}

function runtimeDeps(): SellerPushDeps | null {
  const config = sellerPushConfig();
  if (!config) return null;
  return { config, repo: prismaPushRepo, findOwner: findActiveSeller, decrypt: decryptEmailSecret, send: webPushSender };
}

export const sellerPushEncrypt = encryptEmailSecret;

/** After the checkout commit: one push per store order ("Yeni sifariş"). */
export function scheduleNewOrderPushes(order: { storeOrders?: readonly { id: string; storeId: string }[] }): void {
  try {
    const deps = runtimeDeps();
    if (!deps) return;
    for (const storeOrder of order.storeOrders ?? []) {
      scheduleSellerPush(() => sendSellerPush(deps, storeOrder.storeId, sellerOrderPushMessage(storeOrder.storeId, storeOrder.id)));
    }
  } catch { /* best effort */ }
}

/** EPOINT-FIX-1 (G4): after the transaction that made one store order's payment PAID commits ("Sifariş ödənildi"). */
export function schedulePaymentPaidPush(push: { storeId: string; paymentId: string; body: string; newOrderStoreOrderId?: string }): void {
  try {
    const deps = runtimeDeps();
    if (!deps) return;
    // EPOINT-HARDEN-1 addendum: "Sifariş ödənildi" first, then (Epoint on, not sent at creation) the moved "Yeni sifariş".
    scheduleSellerPush(async () => {
      await sendSellerPush(deps, push.storeId, sellerOrderPaidPushMessage(push.storeId, push.paymentId, push.body));
      if (push.newOrderStoreOrderId) await sendSellerPush(deps, push.storeId, sellerOrderPushMessage(push.storeId, push.newOrderStoreOrderId));
    });
  } catch { /* best effort */ }
}

/** After a customer's message commits (lib/messaging-service.ts onStoreMessage). */
export function scheduleStoreMessagePush(event: { storeId: string; conversationId: string; at: Date }): void {
  try {
    const deps = runtimeDeps();
    if (!deps) return;
    const eventKey = messageEmailEventKey(event.conversationId, "STORE", event.at);
    scheduleSellerPush(() => sendSellerPush(deps, event.storeId, sellerMessagePushMessage(event.storeId, event.conversationId, eventKey)));
  } catch { /* best effort */ }
}
