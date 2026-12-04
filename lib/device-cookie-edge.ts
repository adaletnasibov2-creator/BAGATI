/**
 * DEVICES-1: the parts of the device cookie the middleware needs. Web Crypto only (the middleware has no node:crypto);
 * lib/device-cookie.ts re-uses these for the server side. Same format everywhere: 32 random bytes, base64url, 43 chars.
 */
export const DEVICE_COOKIE = "bagati_device";
/** One year. Refreshed at every login. */
export const DEVICE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A valid device token or null; anything else is treated as "no device cookie". */
export function readDeviceToken(value: string | null | undefined): string | null {
  return value && TOKEN.test(value) ? value : null;
}

/** 32 random bytes from Web Crypto, base64url without padding (the same format as lib/device-cookie.ts newDeviceToken). */
export function newDeviceTokenWeb(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The Set-Cookie object for a device token (httpOnly, Lax, path /, one year). */
export function deviceCookie(token: string, secure: boolean) {
  return { name: DEVICE_COOKIE, value: token, httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: DEVICE_COOKIE_MAX_AGE_SECONDS };
}

/**
 * Middleware rule: a PAGE request that carries a session cookie but no valid device cookie gets one, so a session
 * created before DEVICES-1 can be linked to its browser on the next request (lib/auth.ts currentUser). Guests never
 * get it (their responses may be cached at the edge). API requests never get it: every login route is an API and sets
 * the device cookie that belongs to its new session itself; two different cookies on one response would let the
 * browser keep the wrong one.
 */
export function needsDeviceCookie(pathname: string, cookies: { has(name: string): boolean; get(name: string): { value: string } | undefined }): boolean {
  if (pathname === "/api" || pathname.startsWith("/api/")) return false;
  return cookies.has("bagati_session") && !readDeviceToken(cookies.get(DEVICE_COOKIE)?.value);
}
