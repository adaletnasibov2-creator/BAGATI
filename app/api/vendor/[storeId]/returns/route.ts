/**
 * RETURNS-CLEANUP-1 (owner rule: the site has no return flow): the seller returns API is closed. This file stays only so
 * that a direct call gets a plain 404; without it the request would reach ../[section]/route.ts, which answers 403 or 405.
 * No session, body or database is read, so nothing can change. Stored ReturnRequest rows stay as they are (admin only).
 */
export const dynamic = "force-dynamic";

function gone() {
  return new Response(null, { status: 404 });
}

export { gone as GET, gone as POST, gone as PUT, gone as PATCH, gone as DELETE };
