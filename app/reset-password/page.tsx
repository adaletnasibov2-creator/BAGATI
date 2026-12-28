import type { Metadata } from "next";
import { TextLink } from "@/components/ui/text-link";
import { BrandLogo } from "@/components/brand-logo";
import { ResetPasswordForm } from "@/components/reset-password-form";
import { PublicTheme } from "@/components/public-theme";

export const metadata: Metadata = {
  title: "Şifrəni yenilə | BAGATI",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  return (
    <PublicTheme><main className="container grid min-h-[68vh] place-items-center py-6 sm:py-10">
      <section className="w-full max-w-md rounded-2xl border border-[#D9E2DD] bg-white p-5 sm:p-8" data-auth-card="">
        <BrandLogo variant="full" />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Yeni şifrə təyin et</h1>
        <p className="mt-2 text-sm text-fg-secondary">Yeni şifrəniz ən azı 12 simvol olmalıdır. Bərpa keçidi 30 dəqiqə sonra qüvvədən düşür.</p>
        {/* DESIGN-T9: the form decides its state after load (token from the fragment); this box keeps the card the same
            height for "yoxlanılır", "no link" and the form, so the centred card does not jump. */}
        <div className="min-h-[17rem]"><ResetPasswordForm token={token} /></div>
        <TextLink href="/login" underline={false} className="mx-auto mt-4 flex min-h-11 w-fit items-center text-sm">Giriş səhifəsinə qayıt</TextLink>
      </section>
    </main></PublicTheme>
  );
}
