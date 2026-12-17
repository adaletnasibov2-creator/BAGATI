/**
 * Admin sections, in the original order of the former catch-all branches: the first match renders. Each matcher
 * is the original route condition. Keep the order when adding a section (e.g. stores/new before stores/:id).
 */
import type { ReactNode } from "react";
import type { SectionContext } from "./shared";
import type { AdminSectionKey, SectionNeed } from "@/lib/admin-sections";
import { renderSettings } from "./settings";
import { renderHomepage } from "./homepage";
import { renderPages } from "./pages";
import { renderPageEditor } from "./page-editor";
import { renderPromotions } from "./promotions";
import { renderPayments } from "./payments";
import { renderStoresNew } from "./stores-new";
import { renderVendorsNew } from "./vendors-new";
import { renderStores } from "./stores";
import { renderStoreDetail } from "./store-detail";
import { renderStoreProductNew } from "./store-product-new";
import { renderVendors } from "./vendors";
import { renderVendorDetail } from "./vendor-detail";
import { renderCustomers } from "./customers";
import { renderCustomerDetail } from "./customer-detail";
import { renderProducts } from "./products";
import { renderProductDetail } from "./product-detail";
import { renderCategories } from "./categories";
import { renderCategoryProductMove } from "./category-move";
import { renderBrands } from "./brands";
import { renderCities } from "./cities";
import { renderOrders } from "./orders";
import { renderOrderDetail } from "./order-detail";
import { renderSubscriptions } from "./subscriptions";
import { renderCommissions } from "./commissions";
import { renderReturns } from "./returns";
import { renderRefunds } from "./refunds";
import { renderReviews } from "./reviews";
import { renderSupport } from "./support";
import { renderSupportDetail } from "./support-detail";
import { renderImports } from "./imports";
import { renderNotifications } from "./notifications";
import { renderReports } from "./reports";
import { renderSellerApi } from "./seller-api";

/** `staff`: the tick that opens the section to staff (ADMIN-STAFF-2). Without it the section is owner-only. */
export type AdminSection = { match: (where: { route: string; parts: string[] }) => boolean; render: (ctx: SectionContext) => Promise<ReactNode>; staff?: readonly [AdminSectionKey, SectionNeed] };

export const ADMIN_SECTIONS: AdminSection[] = [
  { match: ({ route }) => route==="settings", render: renderSettings },
  { match: ({ route }) => route==="homepage", render: renderHomepage, staff: ["homepage", "look"] },
  // Phase C1: content pages (list, then the editor of one page).
  { match: ({ route }) => route==="pages", render: renderPages },
  { match: ({ parts }) => parts[0]==="pages"&&parts.length===2, render: renderPageEditor },
  { match: ({ route }) => route==="promotions", render: renderPromotions, staff: ["homepage", "look"] },
  { match: ({ route }) => route==="payments", render: renderPayments },
  { match: ({ route }) => route==="stores/new", render: renderStoresNew },
  { match: ({ route }) => route==="vendors/new", render: renderVendorsNew },
  { match: ({ route }) => route==="stores", render: renderStores, staff: ["stores", "look"] },
  { match: ({ parts }) => parts[0]==="stores"&&parts.length===2, render: renderStoreDetail, staff: ["stores", "look"] },
  // ADMIN-PRODUCTS-3: "Yeni məhsul" for a store.
  { match: ({ parts }) => parts[0]==="stores"&&parts.length===4&&parts[2]==="products"&&parts[3]==="new", render: renderStoreProductNew, staff: ["products", "change"] },
  { match: ({ route }) => route==="vendors", render: renderVendors, staff: ["stores", "look"] },
  { match: ({ parts }) => parts[0] === "vendors" && parts.length === 2, render: renderVendorDetail, staff: ["stores", "look"] },
  { match: ({ route }) => route==="customers", render: renderCustomers, staff: ["customers", "look"] },
  { match: ({ parts }) => parts[0]==="customers"&&parts.length===2, render: renderCustomerDetail, staff: ["customers", "look"] },
  { match: ({ route }) => route==="products", render: renderProducts, staff: ["products", "look"] },
  { match: ({ parts }) => parts[0]==="products"&&parts.length===2, render: renderProductDetail, staff: ["products", "look"] },
  { match: ({ route }) => route==="categories", render: renderCategories, staff: ["catalog", "look"] },
  { match: ({ route }) => route==="categories/move", render: renderCategoryProductMove, staff: ["catalog", "change"] },
  { match: ({ route }) => route==="brands", render: renderBrands, staff: ["catalog", "look"] },
  { match: ({ route }) => route==="cities", render: renderCities, staff: ["catalog", "look"] },
  { match: ({ route }) => route==="orders", render: renderOrders, staff: ["orders", "look"] },
  { match: ({ parts }) => parts[0] === "orders" && parts.length === 2, render: renderOrderDetail, staff: ["orders", "look"] },
  { match: ({ route }) => route==="subscriptions", render: renderSubscriptions },
  { match: ({ route }) => route==="commissions", render: renderCommissions },
  { match: ({ route }) => route==="returns", render: renderReturns },
  { match: ({ route }) => route==="refunds", render: renderRefunds },
  { match: ({ route }) => route==="reviews", render: renderReviews, staff: ["support", "look"] },
  { match: ({ route }) => route==="support", render: renderSupport, staff: ["support", "look"] },
  { match: ({ parts }) => parts[0]==="support"&&parts.length===2, render: renderSupportDetail, staff: ["support", "look"] },
  { match: ({ route }) => route==="imports", render: renderImports, staff: ["products", "change"] },
  { match: ({ route }) => route==="notifications", render: renderNotifications },
  { match: ({ route }) => route==="reports", render: renderReports },
  // SELLER-API-1: "Satıcı API" (every store's keys, the global switch).
  { match: ({ route }) => route==="seller-api", render: renderSellerApi },
];
