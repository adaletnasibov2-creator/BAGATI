/**
 * EPOINT-FIX-1 (G2): where a signed-out visitor of a customer order page goes after login.
 *
 * A customer may come back from the bank in another browser, or with an expired session. Before, the order page sent
 * them to /login?next=/orders, so the order id and the payment-return check were lost. Now the next path is that same
 * order page, and when they came back from the bank it keeps `?payment=return` (and the store order id), so the return
 * check runs after login.
 *
 * Never an open redirect: the path is built here from two ids that must match a strict pattern (letters, digits, "_"
 * and "-"); anything else falls back to /orders. Nothing from the request is copied as text. The login page still
 * passes the value through safeOAuthNextPath (same-site paths only). Pure: no database, no request object.
 */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

export type OrderPageQuery = { payment?: unknown; store?: unknown };

/** "/orders/<id>", "/orders/<id>?payment=return" or "/orders/<id>?payment=return&store=<id>"; "/orders" for a bad id. */
export function orderPageNextPath(orderId: unknown, query: OrderPageQuery = {}): string {
  if (typeof orderId !== "string" || !ID_PATTERN.test(orderId)) return "/orders";
  const page = `/orders/${orderId}`;
  if (query.payment !== "return") return page;
  const store = typeof query.store === "string" && ID_PATTERN.test(query.store) ? query.store : null;
  return store ? `${page}?payment=return&store=${store}` : `${page}?payment=return`;
}

/** The login link for that path. */
export function orderPageLoginPath(orderId: unknown, query: OrderPageQuery = {}): string {
  return `/login?next=${encodeURIComponent(orderPageNextPath(orderId, query))}`;
}
