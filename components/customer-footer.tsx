import type { ReactNode } from "react";
import Link from "next/link";
import { TextLink } from "@/components/ui/text-link";
import { ChevronDown, Mail, Phone } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { FacebookMark, InstagramMark, TikTokMark, WhatsAppMark } from "@/components/brand-icons";
import { cx, focusRingInverse } from "@/components/ui/cx";
import type { getSiteSettings } from "@/lib/site-settings";
import { toTelephoneHref, toWhatsAppHref } from "@/lib/public-contact-links";
import { footerBottomLinks, whatsappNumber, type PublicContact } from "@/lib/public-contact";

type FooterSettings = Pick<
  Awaited<ReturnType<typeof getSiteSettings>>,
  "siteName" | "logoUrl" | "contactPhone" | "contactEmail" | "instagramUrl" | "facebookUrl" | "tiktokUrl"
>;

/** HOME-POLISH-1: one shape for WhatsApp, phone and e-mail: a 44 px pill with the icon in a round chip. */
const contactButton = cx("inline-flex min-h-11 w-fit max-w-full items-center gap-2.5 rounded-full border border-white/20 bg-white/[.06] py-1 pl-1.5 pr-4 text-sm font-medium text-white/90 transition-colors hover:border-gold-200/60 hover:bg-white/10 hover:text-white motion-reduce:transition-none", focusRingInverse);
const contactChip = "grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-gold-200";
const socialButton = cx("grid h-11 w-11 place-items-center rounded-full border border-white/20 bg-white/[.06] text-white/90 transition-colors hover:border-gold-200/60 hover:bg-white/10 hover:text-gold-200 motion-reduce:transition-none", focusRingInverse);

/** `contact`: settings-engine values (Phase C1) with fallbacks; without it the footer looks exactly as before. */
export function CustomerFooter({ settings, contact }: { settings: FooterSettings; contact?: PublicContact }) {
  // A dedicated WhatsApp number (contact.whatsapp) wins; otherwise the contact phone is used for WhatsApp, as before.
  const whatsapp = whatsappNumber({ whatsapp: contact?.whatsapp ?? null, whatsappDisplay: contact?.whatsappDisplay ?? null }, settings.contactPhone);
  const whatsappHref = toWhatsAppHref(whatsapp.number);
  const bottomLinks = footerBottomLinks(contact?.footerLinks ?? null);
  const telephoneHref = toTelephoneHref(settings.contactPhone);
  // The three links of the site settings (admin, "Instagram / Facebook / TikTok URL"); an empty one shows nothing.
  const social: [string, string | null, ReactNode][] = [
    ["Instagram", settings.instagramUrl, <InstagramMark key="instagram" size={20} />],
    ["Facebook", settings.facebookUrl, <FacebookMark key="facebook" size={20} />],
    ["TikTok", settings.tiktokUrl, <TikTokMark key="tiktok" size={20} />],
  ];
  const socialLinks = social.filter(([, href]) => Boolean(href));

  return (
    <footer className="bagati-on-dark mt-8 bg-head pb-[calc(72px+env(safe-area-inset-bottom))] text-white/90 sm:mt-12 md:pb-0">
      {/* Phones: the brand block, then the link groups as folding rows. From 640 px the link columns two by two (four from
          1024 px); from 1280 px one row of five columns. */}
      <div className="container grid grid-cols-2 gap-x-6 pt-7 sm:gap-x-8 sm:gap-y-8 sm:py-10 lg:grid-cols-4 xl:grid-cols-[1.6fr_1fr_1fr_1fr_1fr]">
        <section aria-labelledby="footer-brand-title" className="col-span-full min-w-0 max-sm:pb-5 xl:col-span-1">
          <h2 id="footer-brand-title" className="sr-only">{settings.siteName}</h2>
          <BrandLogo variant="full" light siteName={settings.siteName} logoUrl={settings.logoUrl} />
          <p className="mt-3 max-w-xs text-sm leading-6 text-gold-200 max-sm:max-w-none">
            {contact?.tagline ?? "Azərbaycan mağazalarını və məhsullarını bir məkanda kəşf et."}
          </p>
          {(whatsappHref || telephoneHref || settings.contactEmail) ? (
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-2.5 xl:flex-col">
              {whatsappHref && whatsapp.display && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`WhatsApp-da yaz: ${whatsapp.display}`}
                  data-footer-contact="whatsapp"
                  className={contactButton}
                >
                  <span aria-hidden="true" className={contactChip}><WhatsAppMark size={20} /></span>
                  <span className="truncate">WhatsApp · {whatsapp.display}</span>
                </a>
              )}
              {(!whatsappHref || contact?.whatsapp) && telephoneHref && settings.contactPhone && (
                <a
                  href={telephoneHref}
                  aria-label={`Zəng et: ${settings.contactPhone}`}
                  data-footer-contact="phone"
                  className={contactButton}
                >
                  <span aria-hidden="true" className={contactChip}><Phone size={16} /></span>
                  <span className="truncate">Zəng et · {settings.contactPhone}</span>
                </a>
              )}
              {settings.contactEmail && (
                <a
                  href={`mailto:${settings.contactEmail}`}
                  aria-label={`E-poçt yaz: ${settings.contactEmail}`}
                  data-footer-contact="email"
                  className={contactButton}
                >
                  <span aria-hidden="true" className={contactChip}><Mail size={16} /></span>
                  <span className="truncate">{settings.contactEmail}</span>
                </a>
              )}
            </div>
          ) : (
            <p className="mt-2 max-w-xs text-sm leading-6 text-white/75 max-sm:max-w-none">
              Əlaqə məlumatları mövcud olduqda burada göstəriləcək.
            </p>
          )}
          {(contact?.address || contact?.workingHours) && <div className="mt-4 grid gap-1 text-sm leading-6 text-white/75">
            {contact.address && <p><span className="sr-only">Ünvan: </span>{contact.address}</p>}
            {contact.workingHours && <p><span className="text-white/75">İş saatları: </span>{contact.workingHours}</p>}
          </div>}
          {socialLinks.length > 0 && <div data-footer-social="" className="mt-4 flex flex-wrap gap-2.5">
            {socialLinks.map(([name, href, icon]) => <a key={name} href={href!} target="_blank" rel="noopener noreferrer" aria-label={name} className={socialButton}>{icon}</a>)}
          </div>}
        </section>
        <FooterColumn title="Alış-veriş" links={[
          ["/categories", "Kateqoriyalar"],
          ["/products", "Bütün məhsullar"],
          ["/deals", "Endirimlər və kampaniyalar"],
          ["/new-products", "Yeni məhsullar"],
          ["/favorites", "Sevimlilər"],
        ]} />
        <FooterColumn title="Mağazalar və satıcılar" links={[
          ["/stores", "Mağazaları kəşf et"],
          ["/vendor", "Satıcı kabineti"],
          ["/vendor/apply", "Satıcı ol"],
        ]} />
        <FooterColumn title="Yardım və dəstək" links={[
          ["/help", "Kömək mərkəzi"],
          ["/delivery-returns", "Çatdırılma"],
          ["/support", "Dəstəyə yaz"],
          ["/about", "Haqqımızda"],
          ["/contact", "Əlaqə"],
        ]} />
        <FooterColumn title="Hüquqi məlumat" links={[
          ["/privacy", "Məxfilik siyasəti"],
          ["/terms", "İstifadə şərtləri"],
          ["/seller-terms", "Satıcı şərtləri"],
        ]} />
      </div>
      <div className="border-t border-white/15">
        <div className="container flex flex-col gap-x-8 py-2 text-xs text-white/75 sm:flex-row sm:items-center sm:justify-between">
          <span className="inline-flex min-h-11 items-center">© {new Date().getFullYear()} {settings.siteName}</span>
          <nav aria-label="Footer keçidləri" className="flex flex-wrap gap-x-6">
            {bottomLinks.map((link) => <Link key={link.href + link.label} href={link.href} className={cx("inline-flex min-h-11 min-w-11 items-center rounded-sm decoration-gold-400 underline-offset-4 transition-colors hover:text-white hover:underline motion-reduce:transition-none", focusRingInverse)}>{link.label}</Link>)}
          </nav>
        </div>
      </div>
    </footer>
  );
}

/** font-sans: small headings are meant to stay in Inter (app/globals.css), but `@apply text-sm` in .legal-prose makes Tailwind emit
    a copy of that rule without the .text-sm exception, so it is said here. */
const footerTitle = "font-sans text-sm font-semibold leading-5 text-gold-200";

function FooterColumn({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div className="min-w-0 max-sm:col-span-full max-sm:border-t max-sm:border-white/15">
      {/* Phones (DESIGN-POLISH-2B): the title is a native <details> button that shows and hides the list after it, without any
          script. The list stands outside, because browsers differ in showing a closed <details> on wider screens; from 640 px
          this button is gone and the plain title is back, so nothing is read twice and no Tab stop is added there. */}
      <details className="group/footer peer sm:hidden">
        <summary className={cx("flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-sm [&::-webkit-details-marker]:hidden", focusRingInverse)}>
          <h2 className={footerTitle}>{title}</h2>
          <ChevronDown aria-hidden="true" size={20} className="shrink-0 text-gold-200 transition-transform duration-200 group-open/footer:rotate-180 motion-reduce:transition-none" />
        </summary>
      </details>
      <h2 className={cx(footerTitle, "max-sm:hidden")}>{title}</h2>
      <ul className="hidden peer-open:grid max-sm:pb-2 sm:mt-1 sm:grid">
        {links.map(([href, label]) => (
          <li key={href + label} className="min-w-0">
            <TextLink href={href} tone="inverse" underline={false} className="inline-flex min-h-11 min-w-11 items-center text-sm leading-5 decoration-gold-400 underline-offset-4 hover:underline">
              {label}
            </TextLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
