/**
 * RETURNS-CLEANUP-1 (owner rule: the site has no return flow): the buyer returns API is closed, a plain 404 for every
 * method like the seller one (app/api/vendor/[storeId]/returns/route.ts). No session, body or database is read, so
 * nothing can be created or changed. Stored ReturnRequest rows stay as they are (admin only).
 */
export const dynamic = "force-dynamic";

function gone() {
  return new Response(null, { status: 404 });
}

export { gone as GET, gone as POST, gone as PUT, gone as PATCH, gone as DELETE };
