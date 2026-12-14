import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * RETURNS-CLEANUP-1 (owner rule: the site has no return flow): a missing page for everybody. The file stays because the
 * account catch-all (../[...section]) would send a signed-out visitor to the login page instead of a 404.
 */
export default function ReturnsPage() {
  notFound();
}
