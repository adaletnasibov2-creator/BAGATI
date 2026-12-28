import { TextLink } from "@/components/ui/text-link";
import { AuthTabs, authTabHref } from "@/components/auth-tabs";
import { BrandLogo } from "@/components/brand-logo";
import { RegisterForm } from "@/components/register-form";
import { safeOAuthNextPath } from "@/lib/google-oauth";
import { readPendingGoogleSignup } from "@/lib/google-pending-signup";
import { SIGNUP_SIMPLE_TEXT } from "@/lib/signup-simple-text";
export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string; oauth?: string; portal?: string }> }) {
  const { next, oauth, portal } = await searchParams; const nextPath = safeOAuthNextPath(next, "customer");
  // SIGNUP-EASY-2: a verified Google identity waiting in the signed HttpOnly cookie (only the e-mail reaches the page).
  const googlePending = await readPendingGoogleSignup();
  return <div className="container grid min-h-[68vh] place-items-center py-6 sm:py-10"><section className="w-full max-w-lg rounded-2xl border border-[#D9E2DD] bg-white p-5 sm:p-8" data-auth-card=""><BrandLogo variant="full"/><div className="mt-6"><p className="text-kicker uppercase text-gold-700">BAGATI hesabı</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Hesab yarat</h1><p className="mt-2 text-sm text-fg-secondary">{googlePending ? "Sifarişlərini izləmək və hesab məlumatlarını idarə etmək üçün qeydiyyatdan keç." : SIGNUP_SIMPLE_TEXT.registerIntro}</p></div><AuthTabs active="register" nextPath={nextPath}/><RegisterForm nextPath={nextPath} oauthError={oauth} portal={portal} googlePendingEmail={googlePending?.identity.email}/><p className="mt-2 text-center text-sm text-fg-secondary">Artıq hesabın var? <TextLink href={authTabHref("/login", nextPath)} className="inline-flex min-h-11 items-center font-semibold">Daxil ol</TextLink></p></section></div>;
}
