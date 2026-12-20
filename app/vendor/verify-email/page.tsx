import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { EmailVerificationForm } from "@/components/email-verification-form";
import { readEmailVerificationContext } from "@/lib/email-verification";

export default async function VendorVerifyEmailPage({ searchParams }: { searchParams: Promise<{ delivery?: string; from?: string }> }) {
  const [context, params] = await Promise.all([readEmailVerificationContext(), searchParams]);
  if (context?.role === "CUSTOMER") redirect("/verify-email");
  return <div className="container grid min-h-[68vh] place-items-center py-6 sm:py-10"><section className="w-full max-w-md rounded-2xl border border-[#D9E2DD] bg-white p-5 sm:p-8"><BrandLogo variant="full"/><div className="mt-6"><p className="text-kicker uppercase text-gold-700">Satıcı hesabı</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Email ünvanınızı təsdiqləyin</h1><p className="mt-2 text-sm text-fg-secondary">Email ünvanınızı təsdiqləmək üçün 6 rəqəmli kod daxil edin. Kod yoxdursa, yenisini istəyin. Təsdiqlənmiş hesab adi girişdə yalnız e-poçt və şifrə ilə açılır.</p></div><EmailVerificationForm role="VENDOR" hasContext={context?.role === "VENDOR"} deliveryFailed={params.delivery === "failed"} fromLogin={params.from === "login"}/></section></div>;
}
