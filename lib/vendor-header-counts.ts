import { storeConversationsBadge } from "@/lib/messaging-pages";
import { prisma } from "@/lib/prisma";
import type { VendorHeaderCounts } from "@/lib/vendor-counts-event";
import { vendorNotificationScope } from "@/lib/vendor-notifications";

/**
 * SMALL-FIXES-3 (2): the three numbers in the seller header and menu, for the layout and for GET order-alerts?counts=1.
 * One place, so both always count the same: unread notifications, new inquiries, conversations with unread customer
 * messages (null while messaging is OFF). Three counts served by existing indexes.
 */
export async function vendorHeaderCounts(userId: string, storeId: string): Promise<VendorHeaderCounts> {
  const [unread, newInquiries, conversations] = await Promise.all([
    prisma.notification.count({ where: vendorNotificationScope(userId, storeId, { unreadOnly: true }) }),
    prisma.storeInquiry.count({ where: { storeId, status: "NEW" } }),
    storeConversationsBadge(storeId, userId),
  ]);
  return { unread, newInquiries, conversations };
}
