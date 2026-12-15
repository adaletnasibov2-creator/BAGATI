import { currentUser } from "@/lib/auth";
import { readEmailVerificationContext } from "@/lib/email-verification";

/**
 * SIGNUP-SIMPLE-1: whose e-mail the code page, the code check and "new code" act on.
 *
 * A customer is signed in without a code, so a signed-in CUSTOMER verifies their OWN address from the session. The
 * signed verification cookie (set by the seller login for an unverified seller) keeps working as before and a seller
 * cookie comes first, so a customer session in the same browser cannot change the seller flow. Never an ADMIN.
 */
export async function currentEmailVerificationSubject() {
  const context = await readEmailVerificationContext();
  if (context?.role === "VENDOR") return context;
  const user = await currentUser();
  if (user?.role === "CUSTOMER") return { userId: user.id, role: user.role };
  return context;
}
