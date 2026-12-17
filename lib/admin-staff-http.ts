/** ADMIN-STAFF-2: small shared pieces of the staff and set-up routes. */
import { NextResponse } from "next/server";

/** Per owner account (and trusted IP) in this process. */
export const STAFF_RATE_LIMIT = { limit: 30, windowMs: 60_000 } as const;

export const staffJson = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The path of the one-time link; the owner's browser puts the site's own address before it, so no server setting can make the
 * answer fail after the account was created. The token is in the fragment: browsers never send it to a server, so it is in no
 * access log and no Referer.
 */
export const staffSetupPath = (token: string) => `/admin/setup#token=${encodeURIComponent(token)}`;
