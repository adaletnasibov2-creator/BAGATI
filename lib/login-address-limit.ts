import { authRateLimitKey, consumeAuthProcessRateLimit, consumeAuthRateLimit, giveBackAuthRateLimit } from "@/lib/auth-rate-limit";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";

/**
 * SPEED-AND-HARDEN-1: wrong passwords per internet address, for the customer and the seller login together. The limit per
 * e-mail (10 in 15 minutes) stays; this one stops a stranger who uses a new invented e-mail every time.
 *
 * Many people share one mobile address, so it is wide and counts only FAILED logins: a right password is given back.
 * Nobody's own e-mail limit is touched by it. The admin login has its own, stricter limit (lib/admin-login-rate-limit.ts).
 */
export const LOGIN_ADDRESS_RATE_LIMIT = { limit: 200, windowMs: 15 * 60 * 1000 } as const;
/** Logins whose address is unknown (no trusted Cloudflare header), together, per process and minute. Behind Cloudflare there are none. */
export const LOGIN_UNKNOWN_ADDRESS_LIMIT = { limit: 120, windowMs: 60_000 } as const;

export type LoginAddressCheck = { allowed: boolean; /** The password was right: this login does not count. */ giveBack: () => Promise<void> };

export async function checkLoginAddress(headers: Headers): Promise<LoginAddressCheck> {
  const ip = trustedCloudflareClientIp(headers);
  if (!ip) return { allowed: consumeAuthProcessRateLimit("login:unknown-address", LOGIN_UNKNOWN_ADDRESS_LIMIT.limit, LOGIN_UNKNOWN_ADDRESS_LIMIT.windowMs), giveBack: async () => undefined };
  const key = authRateLimitKey("login", `ip:${ip}`);
  return { allowed: await consumeAuthRateLimit(key, LOGIN_ADDRESS_RATE_LIMIT.limit, LOGIN_ADDRESS_RATE_LIMIT.windowMs), giveBack: () => giveBackAuthRateLimit(key) };
}
