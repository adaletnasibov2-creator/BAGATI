import { TextLink } from "@/components/ui/text-link";
import { BrandLogo } from "@/components/brand-logo";
import { ForgotPasswordForm } from "@/components/forgot-password-form";
import { PublicTheme } from "@/components/public-theme";

export default function ForgotPasswordPage() {
  return (
    <PublicTheme><main className="container grid min-h-[68vh] place-items-center py-6 sm:py-10">
      <section className="w-full max-w-md rounded-2xl border border-[#D9E2DD] bg-white p-5 sm:p-8" data-auth-card="">
        <BrandLogo variant="full" />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Şifrəni bərpa et</h1>
        <p className="mt-2 text-sm text-fg-secondary">Hesab e-poçtunuzu yazın. Ünvan aktiv hesabla uyğun gəlsə, bərpa keçidi göndəriləcək.</p>
        <ForgotPasswordForm />
        <TextLink href="/login" underline={false} className="mx-auto mt-4 flex min-h-11 w-fit items-center text-sm">Giriş səhifəsinə qayıt</TextLink>
      </section>
    </main></PublicTheme>
  );
}
