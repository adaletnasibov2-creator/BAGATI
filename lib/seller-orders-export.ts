/**
 * PILOT-READY-1 item 5: "Sifarişləri CSV kimi yüklə" on the seller orders page.
 * GET /api/vendor/{storeId}/orders-export (app/api/vendor/[storeId]/orders-export/route.ts).
 *
 * - Access: the store's own seller only (requireStoreAccess, the rule of every seller API); signed out 401, another
 *   store 404 (the order-alerts route's answers). Only this store's StoreOrders and their own items.
 * - Data: exactly what the seller already sees on the order page (app/vendor/[storeId]/orders/[storeOrderId]): order
 *   number, time (Baku), status label, items, this store's total and delivery fee, the buyer's name, phone and address
 *   lines with the same fallbacks. No e-mail, no map pin, no other store's part, no payment amount of the whole order.
 * - One row per order line (an order with 3 products = 3 rows; the order columns repeat). Newest orders first.
 * - Bounded: at most SELLER_ORDERS_EXPORT_MAX_ROWS rows, whole orders only (an order is never cut in half); one read
 *   of at most MAX_ROWS + 1 orders. X-Export-Truncated: 1 tells that older orders were left out.
 * - CSV of the admin exports (buildAdminListCsv): UTF-8 BOM for Excel, CRLF, formula-safe cells (= + - @ get a
 *   leading apostrophe), so a buyer name like "=HYPERLINK(...)" stays text.
 * - Flood cap: in-process, per seller account and trusted IP (the admin export's budget). No audit row: the seller
 *   exports their own orders (an audit label would be a new admin text; see the task report).
 */
import { hasStoredDeliveryFee } from "@/lib/delivery-text";
import { NextResponse } from "next/server";
import { buildAdminListCsv, bakuDateKey } from "@/lib/admin-power-1";
import type { AdminReportCsvRow } from "@/lib/admin-report-csv";
import { consumeAuthProcessRateLimit } from "@/lib/auth-rate-limit";
import { normalizeAzPhone } from "@/lib/az-phone";
import { orderLineVariantText } from "@/lib/order-line-variant";
import { statusLabel } from "@/lib/order-status";
import { priceAmount } from "@/lib/price";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { formatOrderDateTime, orderNumber, storeOrderTotal } from "@/lib/vendor-order-view";
import { sellerOrderVisibilityOn, sellerStoreOrderWhere } from "@/lib/payments/seller-order-visibility";

export const SELLER_ORDERS_EXPORT_MAX_ROWS = 5000;
/** Per seller account and per trusted IP, in this process (10 downloads a minute). */
export const SELLER_ORDERS_EXPORT_RATE_LIMIT = { limit: 10, windowMs: 60_000 } as const;
export const SELLER_ORDERS_EXPORT_HEADERS = ["order_number", "date_baku", "status", "product", "variant", "quantity", "unit_price", "total", "buyer_name", "phone", "delivery_address", "delivery_fee"] as const;

type Money = number | string | { toString(): string };
export type SellerExportOrder = {
  id: string;
  status: string;
  subtotal: Money;
  deliveryFee: Money | null;
  createdAt: Date;
  order: { id: string; addressSnapshot: unknown; user: { customerProfile: { firstName: string | null; lastName: string | null; phone: string | null } | null } | null };
  /** SIZE-2 S7b: variantOptions = the order line's snapshot; the variant column prints orderLineVariantText. */
  items: { productName: string; variantName: string | null; variantOptions?: unknown; quantity: number; unitPrice: Money }[];
};

/** The read (one query): this store's orders, newest first, at most MAX_ROWS + 1, only the exported columns. */
export function sellerOrdersExportArgs(storeId: string, epointEnabled: boolean = sellerOrderVisibilityOn()) {
  return {
    // EPOINT-HARDEN-1 addendum: only orders the seller may see (unchanged while Epoint is off).
    where: sellerStoreOrderWhere({ storeId }, epointEnabled),
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    take: SELLER_ORDERS_EXPORT_MAX_ROWS + 1,
    select: {
      id: true, status: true, subtotal: true, deliveryFee: true, createdAt: true,
      order: { select: { id: true, addressSnapshot: true, user: { select: { customerProfile: { select: { firstName: true, lastName: true, phone: true } } } } } },
      items: { select: { productName: true, variantName: true, variantOptions: true, quantity: true, unitPrice: true }, orderBy: { id: "asc" as const } },
    },
  };
}

const text = (value: unknown) => typeof value === "string" ? value : "";

/** Name, phone and address exactly as the seller's order page builds them (no placeholder words in the file). */
export function sellerOrderBuyer(order: SellerExportOrder["order"]): { name: string; phone: string; address: string } {
  const snapshot = order.addressSnapshot && typeof order.addressSnapshot === "object" && !Array.isArray(order.addressSnapshot) ? order.addressSnapshot as Record<string, unknown> : {};
  const profile = order.user?.customerProfile ?? null;
  const name = text(snapshot.recipientName) || [profile?.firstName, profile?.lastName].filter(Boolean).join(" ");
  const rawPhone = text(snapshot.phone) || profile?.phone || "";
  const phone = normalizeAzPhone(rawPhone)?.display ?? rawPhone;
  const address = [snapshot.line1, snapshot.line2, snapshot.city, snapshot.postalCode].map(text).filter(Boolean).join(", ");
  return { name, phone, address };
}

/** CSV rows, whole orders only, at most `max` rows. */
export function sellerOrdersCsvRows(orders: readonly SellerExportOrder[], max = SELLER_ORDERS_EXPORT_MAX_ROWS): { rows: AdminReportCsvRow[]; orderCount: number; truncated: boolean } {
  const rows: AdminReportCsvRow[] = [];
  let orderCount = 0;
  for (const order of orders) {
    const buyer = sellerOrderBuyer(order.order);
    const head = [orderNumber(order.order.id), formatOrderDateTime(order.createdAt), statusLabel(order.status)] as const;
    const tail = [priceAmount(storeOrderTotal(order)) ?? "", buyer.name, buyer.phone, buyer.address, hasStoredDeliveryFee(order.deliveryFee) ? priceAmount(order.deliveryFee) ?? "" : ""] as const;
    const lines: AdminReportCsvRow[] = (order.items.length ? order.items : [null]).map((item) => item
      ? [...head, item.productName, orderLineVariantText(item), item.quantity, priceAmount(item.unitPrice) ?? "", ...tail]
      : [...head, "", "", "", "", ...tail]);
    if (rows.length + lines.length > max) return { rows, orderCount, truncated: true };
    rows.push(...lines);
    orderCount += 1;
  }
  return { rows, orderCount, truncated: false };
}

export function buildSellerOrdersCsv(orders: readonly SellerExportOrder[], max = SELLER_ORDERS_EXPORT_MAX_ROWS) {
  const result = sellerOrdersCsvRows(orders, max);
  // More orders than read: the read stops at MAX_ROWS + 1 orders, so a full read means older ones exist.
  const truncated = result.truncated || orders.length > max;
  return { csv: buildAdminListCsv(SELLER_ORDERS_EXPORT_HEADERS, result.rows), rowCount: result.rows.length, orderCount: result.orderCount, truncated };
}

type ProcessLimiter = (key: string, limit: number, windowMs: number) => boolean;

/** Flood cap (the admin export pattern): per seller account and, when the client IP is trusted, per IP. */
export function allowSellerOrdersExport(userId: string, headers: Headers, consume: ProcessLimiter = consumeAuthProcessRateLimit): boolean {
  const budget = SELLER_ORDERS_EXPORT_RATE_LIMIT;
  if (!consume(`seller-orders-export:user:${userId}`, budget.limit, budget.windowMs)) return false;
  const ip = trustedCloudflareClientIp(headers);
  return !ip || consume(`seller-orders-export:ip:${ip}`, budget.limit, budget.windowMs);
}

export type SellerOrdersExportDeps = {
  /** requireStoreAccess(storeId): the signed-in VENDOR who owns the store, else null. */
  requireSeller: () => Promise<{ user: { id: string; role: string }; storeId: string } | null>;
  signedIn: () => Promise<boolean>;
  allow: (userId: string) => boolean;
  readOrders: (storeId: string) => Promise<SellerExportOrder[]>;
  now?: () => Date;
};

const PRIVATE = { "Cache-Control": "private, no-store" };

export async function handleSellerOrdersExport(deps: SellerOrdersExportDeps): Promise<Response> {
  const access = await deps.requireSeller();
  if (!access || access.user.role !== "VENDOR") return NextResponse.json({ error: "Unauthorized" }, { status: (await deps.signedIn()) ? 404 : 401, headers: PRIVATE });
  if (!deps.allow(access.user.id)) return rateLimitedResponse(60);
  const result = buildSellerOrdersCsv(await deps.readOrders(access.storeId));
  return new NextResponse(result.csv, {
    headers: {
      ...PRIVATE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="bagati-orders-${bakuDateKey((deps.now ?? (() => new Date()))())}.csv"`,
      "X-Content-Type-Options": "nosniff",
      "X-Export-Rows": String(result.rowCount),
      "X-Export-Orders": String(result.orderCount),
      "X-Export-Truncated": result.truncated ? "1" : "0",
    },
  });
}
