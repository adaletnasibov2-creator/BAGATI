import { redirect } from "next/navigation";
import { ActiveSessionNotice } from "@/components/active-session-notice";
import { BrandLogo } from "@/components/brand-logo";
import { VendorLoginForm } from "@/components/vendor-login-form";

export const dynamic = "force-dynamic";

export default async function VendorLoginPage({ searchParams }: { searchParams: Promise<{ oauth?: string; verified?: string; portal?: string }> }) {
  const { oauth, verified, portal } = await searchParams;
  if (oauth === "link-pending") redirect("/auth/google/link");
  const notice = verified === "1" ? "Email ünvanınız təsdiqləndi. İndi satıcı hesabınıza daxil ola bilərsiniz." : undefined;
  return (
    // DESIGN-T8: the same card as the customer /login (texts unchanged). The public fonts stay off under app/vendor.
    <div className="container grid min-h-[68vh] place-items-center py-6 sm:py-10">
      <section className="w-full max-w-md rounded-2xl border border-[#D9E2DD] bg-white p-5 sm:p-8">
        <BrandLogo variant="full" />

        <div className="mt-6">
          <p className="text-kicker uppercase text-gold-700">
            Satıcı hesabı
          </p>

          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">
            Satıcı panelinə giriş
          </h1>

          <p className="mt-2 text-sm text-fg-secondary">
            Mağazanızı və məhsullarınızı idarə etmək üçün daxil olun.
          </p>
          <p className="mt-2 text-sm text-fg-secondary">
            Müştəri hesabı satıcı hesabından ayrıdır. Satıcı müraciəti üçün müştəri hesabınızla daxil olun və “Satıcı olmaq istəyirəm” keçidinə basın.
          </p>
        </div>

        <ActiveSessionNotice returnTo="/vendor/login" />
        <VendorLoginForm oauthError={oauth} notice={notice} portal={portal}/>
      </section>
    </div>
  );
}
