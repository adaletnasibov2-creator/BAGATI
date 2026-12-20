import type { Metadata } from "next";
import { BrandLogo } from "@/components/brand-logo";
import { NotificationEmailVerify } from "@/components/notification-email-verify";

/** Opened from the link in the verification email (SELLER-ALERTS, part B). No login needed: the token is the proof. */
export const metadata: Metadata = { title: "Əlavə bildiriş e-poçtu", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function NotificationEmailVerifyPage() {
  return (
    <div className="container grid min-h-[68vh] place-items-center py-6 sm:py-10">
      <section className="w-full max-w-md rounded-2xl border border-[#D9E2DD] bg-white p-5 sm:p-8">
        <BrandLogo variant="full" />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Əlavə bildiriş e-poçtu</h1>
        <NotificationEmailVerify />
      </section>
    </div>
  );
}
