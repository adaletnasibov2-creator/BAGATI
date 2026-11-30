/**
 * EPOINT-C1: the two public pages entered in Epoint's cabinet ("API idarəetmə -> Bağlantı parametrləri") as the
 * success link and the error link: https://shopbagati.com/payment/success and https://shopbagati.com/payment/error.
 *
 * They are only a fallback (each payment request sends its own return link, orders/<id>?payment=return) and they
 * decide nothing: no order id is read, no payment is looked up, nothing is stored. Only the signed callback or the
 * status request settles a payment. Pure and Edge-safe (used by middleware.ts); unit-tested in scripts/epoint-c1.test.ts.
 *
 * If Epoint brings the customer back with a form POST, the middleware answers 303 to the same path (GET) without
 * reading the body, so the customer sees the page instead of a 404/405. These paths are not under /api/, so the CSRF
 * check (lib/csrf.ts, /api/* only) never applies to them and needs no exemption.
 */
export const PAYMENT_RETURN_PATHS = ["/payment/success", "/payment/error"] as const;
export type PaymentReturnPath = (typeof PAYMENT_RETURN_PATHS)[number];

/** Every answer on these two paths (page and 303) is never stored by a browser or a shared cache. */
export const PAYMENT_RETURN_CACHE_CONTROL = "no-store";

/** Owner-approved texts (EPOINT-C1). Nothing else is visible on the pages besides the shared site layout. */
export const PAYMENT_RETURN_TEXT = {
  success: {
    title: "Bankdan qayıtdınız",
    body: "Ödənişin nəticəsi bankdan yoxlanılır. Sifarişlərim bölməsində sifarişin vəziyyətinə baxa bilərsiniz.",
  },
  error: {
    title: "Ödəniş tamamlanmadı",
    body: "Ödəniş alınmadı və ya yarımçıq qaldı. Sifarişlərim bölməsində sifarişin vəziyyətinə baxın, sualınız olarsa mağaza ilə əlaqə saxlayın.",
  },
  button: "Sifarişlərim",
} as const;

/** The one link on both pages; /orders sends a guest to the login page as it does today. */
export const PAYMENT_RETURN_ORDERS_HREF = "/orders";

/** Exact match only (no trailing slash, no sub-paths, case-sensitive like the Next.js routes). */
export function isPaymentReturnPath(pathname: string): pathname is PaymentReturnPath {
  return (PAYMENT_RETURN_PATHS as readonly string[]).includes(pathname);
}

export type PaymentReturnEnvironment = { production: boolean; appBaseUrl: string | undefined };

function defaultEnvironment(): PaymentReturnEnvironment {
  return { production: process.env.NODE_ENV === "production", appBaseUrl: process.env.APP_BASE_URL };
}

/**
 * Where the 303 points: always the same path, never the query string (nothing from Epoint is echoed back).
 * Next.js middleware needs an absolute Location. In production that is the APP_BASE_URL origin (HTTPS only; behind the
 * proxy request.url is an internal "https://localhost:<port>" address); without one, a loopback Host (a local
 * production-mode check) stays on that host over HTTP, anything else goes to the canonical site. Outside production it
 * is the browser's own Host, so a local check stays local.
 */
export function paymentReturnRedirectUrl(pathname: PaymentReturnPath, requestUrl: string, hostHeader: string | null, env: PaymentReturnEnvironment = defaultEnvironment()): URL {
  if (env.production) {
    try {
      const base = new URL((env.appBaseUrl ?? "").trim());
      if (base.protocol === "https:") return new URL(pathname, base.origin);
    } catch { /* A missing or bad base URL falls back below. */ }
    const loopback = hostHeader?.trim().toLowerCase().match(/^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/);
    if (loopback) return new URL(pathname, `http://${loopback[0]}`);
    return new URL(pathname, "https://shopbagati.com");
  }
  const request = new URL(requestUrl);
  const host = hostHeader?.trim().toLowerCase();
  const origin = host && /^[a-z0-9.\-:[\]]+$/.test(host) ? `${request.protocol}//${host}` : request.origin;
  return new URL(pathname, origin);
}

/** 303 See Other (the browser follows it with GET). The request body is never read. */
export function paymentReturnPostRedirect(pathname: PaymentReturnPath, requestUrl: string, hostHeader: string | null, env?: PaymentReturnEnvironment): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: paymentReturnRedirectUrl(pathname, requestUrl, hostHeader, env).toString(), "Cache-Control": PAYMENT_RETURN_CACHE_CONTROL },
  });
}
