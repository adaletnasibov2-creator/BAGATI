export type StoreDeletionDependencies = {
  products: number;
  storeOrders: number;
  promotions: number;
  commissions: number;
  notifications: number;
  returnRequests: number;
  productImports: number;
  hasSubscription: boolean;
  /**
   * ADMIN-ACTIONS-FIX-1 (F3). A free selling grant (StoreComplimentaryEntitlement, onDelete: Restrict) made the permanent
   * delete fail with a 500; customer conversations, conversation blocks, store inquiries and catalog import jobs were
   * silently deleted with the store (onDelete: Cascade). Each now keeps the store: "Sil" archives it instead (SUSPENDED,
   * hidden, history kept) with the route's existing message.
   */
  complimentaryEntitlements: number;
  conversations: number;
  conversationBlocks: number;
  inquiries: number;
  catalogImportJobs: number;
};

export function getStoreDeletionBlockers(dependencies: StoreDeletionDependencies): string[] {
  const blockers: string[] = [];
  if (dependencies.products) blockers.push("products");
  if (dependencies.storeOrders) blockers.push("storeOrders");
  if (dependencies.promotions) blockers.push("promotions");
  if (dependencies.commissions) blockers.push("commissions");
  if (dependencies.notifications) blockers.push("notifications");
  if (dependencies.returnRequests) blockers.push("returnRequests");
  if (dependencies.productImports) blockers.push("productImports");
  if (dependencies.hasSubscription) blockers.push("subscription");
  if (dependencies.complimentaryEntitlements) blockers.push("complimentaryEntitlements");
  if (dependencies.conversations) blockers.push("conversations");
  if (dependencies.conversationBlocks) blockers.push("conversationBlocks");
  if (dependencies.inquiries) blockers.push("inquiries");
  if (dependencies.catalogImportJobs) blockers.push("catalogImportJobs");
  return blockers;
}
