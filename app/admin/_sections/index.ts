/**
 * Admin sections, in the original order of the former catch-all branches: the first match renders. Each matcher
 * is the original route condition. Keep the order when adding a section (e.g. stores/new before stores/:id).
 */
import type { ReactNode } from "react";
import type { SectionContext } from "./shared";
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

export type AdminSection = { match: (where: { route: string; parts: string[] }) => boolean; render: (ctx: SectionContext) => Promise<ReactNode> };

export const ADMIN_SECTIONS: AdminSection[] = [
  { match: ({ route }) => route==="settings", render: renderSettings },
  { match: ({ route }) => route==="homepage", render: renderHomepage },
  // Phase C1: content pages (list, then the editor of one page).
  { match: ({ route }) => route==="pages", render: renderPages },
  { match: ({ parts }) => parts[0]==="pages"&&parts.length===2, render: renderPageEditor },
  { match: ({ route }) => route==="promotions", render: renderPromotions },
  { match: ({ route }) => route==="payments", render: renderPayments },
  { match: ({ route }) => route==="stores/new", render: renderStoresNew },
  { match: ({ route }) => route==="vendors/new", render: renderVendorsNew },
  { match: ({ route }) => route==="stores", render: renderStores },
  { match: ({ parts }) => parts[0]==="stores"&&parts.length===2, render: renderStoreDetail },
  // ADMIN-PRODUCTS-3: "Yeni məhsul" for a store.
  { match: ({ parts }) => parts[0]==="stores"&&parts.length===4&&parts[2]==="products"&&parts[3]==="new", render: renderStoreProductNew },
  { match: ({ route }) => route==="vendors", render: renderVendors },
  { match: ({ parts }) => parts[0] === "vendors" && parts.length === 2, render: renderVendorDetail },
  { match: ({ route }) => route==="customers", render: renderCustomers },
  { match: ({ parts }) => parts[0]==="customers"&&parts.length===2, render: renderCustomerDetail },
  { match: ({ route }) => route==="products", render: renderProducts },
  { match: ({ parts }) => parts[0]==="products"&&parts.length===2, render: renderProductDetail },
  { match: ({ route }) => route==="categories", render: renderCategories },
  { match: ({ route }) => route==="categories/move", render: renderCategoryProductMove },
  { match: ({ route }) => route==="brands", render: renderBrands },
  { match: ({ route }) => route==="cities", render: renderCities },
  { match: ({ route }) => route==="orders", render: renderOrders },
  { match: ({ parts }) => parts[0] === "orders" && parts.length === 2, render: renderOrderDetail },
  { match: ({ route }) => route==="subscriptions", render: renderSubscriptions },
  { match: ({ route }) => route==="commissions", render: renderCommissions },
  { match: ({ route }) => route==="returns", render: renderReturns },
  { match: ({ route }) => route==="refunds", render: renderRefunds },
  { match: ({ route }) => route==="reviews", render: renderReviews },
  { match: ({ route }) => route==="support", render: renderSupport },
  { match: ({ parts }) => parts[0]==="support"&&parts.length===2, render: renderSupportDetail },
  { match: ({ route }) => route==="imports", render: renderImports },
  { match: ({ route }) => route==="notifications", render: renderNotifications },
  { match: ({ route }) => route==="reports", render: renderReports },
  // SELLER-API-1: "Satıcı API" (every store's keys, the global switch).
  { match: ({ route }) => route==="seller-api", render: renderSellerApi },
];
