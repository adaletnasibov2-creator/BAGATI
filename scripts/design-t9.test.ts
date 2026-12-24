/**
 * DESIGN-T9: legal and info pages in one reading layout, 404 / error pages, password and verify pages. The legal
 * documents are proved unchanged by hashing their title and text against hashes taken from main (6c4dc94) before
 * the change. The real-browser check is in release-output/design-t9/.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TermsPage from "../app/(customer)/terms/page";
import PrivacyPage from "../app/(customer)/privacy/page";
import SellerTermsPage from "../app/(customer)/seller-terms/page";
import AboutPage from "../app/(customer)/about/page";
import ContactPage from "../app/(customer)/contact/page";
import { LegalDocument } from "../components/legal-document";

(globalThis as { React?: typeof React }).React = React;

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const text = (node: React.ReactNode) => decode(renderToStaticMarkup(h(React.Fragment, null, node)).replace(/<[^>]+>/g, ""));
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

/** Taken on main (6c4dc94) from the old markup: the <h1> text and the text of the document body, tags removed. */
// ABOUT-OWNER-INFO-2 (owner decision 2026-11-26): legal pages: operator sentence moved to the last paragraph + new
// "Son yenilənmə" date; /about: last section without the owner's details ("Platformamızın rolu"); /contact: e-mail and
// phone cards instead of the table ("Məlumat", "Detal" removed). Previous body hashes / chars: terms 15af605a…/4485,
// privacy fbd73724…/3690, seller-terms b62d1d8d…/5242, about 6617145…/1679, contact 75933d82…/1130.
// scripts/about-owner-info-2.test.ts and scripts/legal-versions.test.ts prove these are the only changes.
// LEGAL-RETURNS-1 (owner decision 2026-12-14): one return bullet and the date on /terms and /seller-terms; previous body
// hashes / chars: terms bffca234…/4484, seller-terms 37d38fc4…/5241 (the only change: scripts/legal-versions.test.ts).
// DELIVERY-OUT-OF-PAYMENT-1 (owner decision 2026-12-15): two delivery bullets on /terms, one on /seller-terms, and the
// dates; previous body hashes / chars: terms 3409ba58…/4416, seller-terms 5cdeea04…/5268 (the only changes: scripts/legal-versions.test.ts).
// EPOINT-LIMIT-1500 (owner decision 2026-12-24): "(hazırda 500 AZN)" removed from one bullet on each page, and the dates;
// previous body hashes / chars: terms 5468194e…/4529, seller-terms f58423df…/5322 (the only changes: scripts/legal-versions.test.ts).
const MAIN_HASHES = {
  terms: { Page: TermsPage, title: "de3eb7bce3d1745c4017241b147c8a96abdfce3e5b1d4149d6166abc26a767bc", body: "e05c853206aaa1474a8b39e2de198ef6734f52ee831c6054f70dd6929af5c119", chars: 4511 },
  privacy: { Page: PrivacyPage, title: "439eb169a6c18a33627d22b7ba485d47de5a37215f05c14c95ad98c8d997862f", body: "f5b1c28afd8fe8eb06c12edeb75a8b1b437d8fa44eaf1f12cfb101f39473124c", chars: 3689 },
  "seller-terms": { Page: SellerTermsPage, title: "39d4e107fcc7ef489b0a6ad95f18fd282ae4071590e76fcf339ac764051ecef1", body: "64d6a7edfd3e6fe0d06d7cd6430ba7cb0c3fe36fff253218e3449b1cad454769", chars: 5304 },
  // ABOUT-OWNER-INFO-1 (owner request): /about's "Kim idarə edir?" section moved to the end and /contact's operator rows
  // moved to a closing list. Same words (same character count), new order: body hashes re-pinned; the old ones were
  // about 5f974d23… and contact aba3f7a5…. scripts/about-owner-info-1.test.ts proves no word was added or removed.
  // RETURNS-CLEANUP-1 (owner decision): one sentence of /about cut (was 7de9aa86…, 1584 chars); the cut is proved to be the
  // only change in scripts/returns-cleanup-1.test.ts.
  about: { Page: AboutPage, title: "ca073b711865f871ee7c3a730d6e549599ec8c9fcce1c6b7f9c6491ce25ab6f9", body: "d1dcdb664aec35b35ec715fefc29c2468a8ebef9ab09db10b5770e7e0cb10d89", chars: 1530 },
  contact: { Page: ContactPage, title: "9e5c3357ab261546a0fbd742fd96c31b7c76bcf783bc9debfa638282963867e8", body: "efc8c3a107b3b86134185bcb55f3a61a1177ec5b87e9602b9a2ad78e2c5f42de", chars: 1118 },
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Legal texts unchanged

for (const [name, pinned] of Object.entries(MAIN_HASHES)) {
  test(`/${name}: title and document text are byte-identical to main (sha256)`, () => {
    const doc = pinned.Page() as React.ReactElement<{ title: React.ReactNode; children: React.ReactNode }>;
    assert.equal(doc.type, LegalDocument, "rendered through the shared reading layout");
    const body = text(doc.props.children);
    assert.equal(body.length, pinned.chars);
    assert.equal(sha(text(doc.props.title)), pinned.title, "title");
    assert.equal(sha(body), pinned.body, "document text, order and numbering");
  });
}

test("the reading layout adds no visible text: page text = title + document (owner decision: no kicker, no contents list)", () => {
  // children inside the props object: LegalDocument declares `children` as required (typecheck).
  const markup = renderToStaticMarkup(h(LegalDocument, { title: "Başlıq", children: [h("p", { key: "p" }, "Mətn."), h("h2", { key: "h" }, "1. Bölmə"), h("ul", { key: "u" }, h("li", null, "Bənd"))] }));
  assert.equal(decode(markup.replace(/<[^>]+>/g, "")), "BaşlıqMətn.1. BölməBənd");
  assert.match(markup, /<h2 id="bolme-1">1\. Bölmə<\/h2>/, "headings get an anchor id only");
  assert.match(markup, /<div data-legal-document="" class="container py-8 md:py-12"><div class="mx-auto grid max-w-\[72ch\] gap-6">/, "readable column ~72ch");
  assert.match(markup, /<h1 class="break-words font-display text-h1 text-fg">Başlıq<\/h1>/);
  for (const name of ["terms", "privacy", "seller-terms", "about", "contact"]) {
    const source = read(`app/(customer)/${name}/page.tsx`);
    assert.match(source, /return <LegalDocument title=\{title\}>\n/, `${name}: no kicker, no contents`);
    assert.doesNotMatch(source, /className=\{h2\}|list-disc space-y-1 pl-6|rounded-\[24px\]/, `${name}: old wrappers gone`);
  }
  assert.doesNotMatch(read("components/legal-document.tsx"), /Bu səhifədə/, "no new text");
  // The existing guard (scripts/legal-versions.test.ts): its pinned hashes and versions (EPOINT-LIMIT-1500: 2026-12-24).
  assert.match(read("scripts/legal-versions.test.ts"), /sha256: "f4aad17874d22e55e7012f1ce8f6ae178ee7062e928ecc2adfaa1550e04cc409"/);
  assert.match(read("scripts/legal-versions.test.ts"), /sha256: "a9390e0f68daeb1b614760d9c514f9e4385414ac638581381f25ec5676eec16e"/);
  assert.match(read("lib/legal-versions.ts"), /CUSTOMER_TERMS: "2026-12-24",\n\s*SELLER_TERMS: "2026-12-24",/);
});

test("typography and print styles live in CSS only (.legal-prose, @media print without site chrome)", () => {
  const css = read("app/globals.css");
  assert.match(css, /\.legal-prose h2 \{ @apply mt-10 scroll-mt-32 text-h3 text-fg; \}/);
  assert.match(css, /\.legal-prose ol \{ @apply list-decimal space-y-2 pl-6 marker:font-semibold marker:text-primary; \}/);
  assert.match(css, /@media print \{\n\s*body:has\(\[data-legal-document\]\) \.bagati-public > :not\(main\) \{ display: none !important; \}/);
  assert.match(css, /\[data-legal-document\] article \{ border: 0 !important; box-shadow: none !important; padding: 0 !important; \}/);
});

test("help (editable content) uses the same layout; the admin preview keeps its own styling", () => {
  const view = read("components/content-page-view.tsx");
  assert.match(view, /return <LegalDocument title=\{page\.title\} kicker=\{eyebrow\} after=\{showUpdated &&/);
  assert.match(view, /<ContentBody body=\{page\.body\} unstyled \/>/);
  const markup = read("lib/content-markup.tsx");
  assert.match(markup, /if \(unstyled\) return <>\{blocks\.map/);
  assert.match(read("components/admin-content-page-editor.tsx"), /<ContentBody body=\{body\} \/>/, "admin preview unchanged");
  assert.match(read("app/(customer)/help/page.tsx"), /<ContentPageView slug="help" eyebrow="Məlumat" \/>/);
});

// ---------------------------------------------------------------------------------------------------------------
// Info pages, 404 and errors

test("delivery-returns and support: tokens, Fraunces headings, shared form pieces and empty state; same texts", () => {
  const delivery = read("app/(customer)/delivery-returns/page.tsx");
  // STORE-FRONT-1 (owner decision): the "Qaytarılma" card shows only with an admin returns text; no "mövcud deyil" fallback.
  for (const text of ["Çatdırılma şərtləri sifariş və mağazaya görə göstərilir.", '<h1 className="font-display text-h2 text-fg">Çatdırılma</h1>', '<h2 className="font-display text-h2 text-fg">Qaytarılma</h2>']) assert.ok(delivery.includes(text), text);
  assert.ok(!delivery.includes("Qaytarılma barədə məlumat mövcud deyil."));
  const support = read("app/(customer)/support/page.tsx");
  assert.match(support, /<EmptyState className="mt-4" icon=\{<Inbox size=\{24\}\/>\} title="Müraciət yoxdur" description="Göndərdiyiniz müraciətlər burada görünəcək\."\/>/);
  for (const text of ["BAGATI dəstək", "Sizə necə kömək edə bilərik?", "Müraciətinizi göndərin. Müraciəti izləmək üçün hesabınıza daxil olun.", "Yeni müraciət", "Müraciətlərim", "daxil olun"]) assert.ok(support.includes(text), text);
  const form = read("components/support-form.tsx");
  assert.match(form, /<Input id="support-subject" label="Mövzu" required minLength=\{4\} maxLength=\{160\}/);
  assert.match(form, /<Textarea id="support-message" label="Mesaj" required minLength=\{10\} maxLength=\{5000\}/);
  assert.match(form, /fetch\("\/api\/support",\{method:"POST"/);
});

test("404 and error pages share one layout; retry kept; customer error inside the site <main>, the others stand alone", () => {
  const notFound = read("app/not-found.tsx");
  assert.match(notFound, /return <PublicTheme><StatusPage\n\s*icon=\{<SearchX size=\{28\} \/>\}\n\s*kicker="404"\n\s*title="Səhifə tapılmadı"/);
  assert.match(notFound, /<ButtonLink href="\/">Ana səhifə<\/ButtonLink>\n\s*<ButtonLink href="\/products" variant="secondary">Məhsullar<\/ButtonLink>/);
  assert.match(notFound, /securityTelemetry\.recordResponse\(notFoundGroup/, "telemetry unchanged");
  const panel = read("components/error-recovery.tsx");
  assert.match(panel, /<StatusPage\n\s*role="alert"\n\s*ariaLive="assertive"\n\s*landmark=\{!inLayout\}/);
  assert.match(read("app/(customer)/error.tsx"), /<ErrorRecovery digest=\{error\.digest\} reset=\{reset\} inLayout \/>/);
  assert.match(read("app/error.tsx"), /<ErrorRecovery digest=\{error\.digest\} reset=\{reset\} \/>/);
  assert.match(read("app/global-error.tsx"), /<html lang="az">\s*<body>\s*<ErrorRecovery digest=\{error\.digest\} reset=\{reset\} \/>/);
  const layout = read("components/status-page.tsx");
  assert.match(layout, /const Root = landmark \? "main" : "div";/);
});

// ---------------------------------------------------------------------------------------------------------------
// Password, verify and Google-link pages

test("password, verify and Google-link forms: shared fields and buttons, no outline-none; token handling unchanged", () => {
  for (const path of ["components/forgot-password-form.tsx", "components/reset-password-form.tsx", "components/email-verification-form.tsx", "components/google-link-form.tsx"]) {
    const source = read(path);
    assert.doesNotMatch(source, /outline-none/, `${path}: focus ring visible`);
    assert.match(source, /import \{ Input \} from "@\/components\/ui\/field";/, path);
    assert.match(source, /<Button /, path);
  }
  const reset = read("components/reset-password-form.tsx");
  assert.match(reset, /const fragmentToken = new URLSearchParams\(window\.location\.hash\.slice\(1\)\)\.get\("token"\);/);
  assert.match(reset, /cleanUrl\.searchParams\.delete\("token"\);\n\s*cleanUrl\.hash = "";/);
  assert.match(reset, /window\.history\.replaceState\(null, "", `\$\{cleanUrl\.pathname\}\$\{cleanUrl\.search\}`\);/);
  assert.match(reset, /referrerPolicy: "no-referrer",\n\s*body: JSON\.stringify\(\{ token: activeToken, password \}\),/);
  assert.doesNotMatch(reset, /console\./, "the token is never logged");
  assert.match(read("app/reset-password/page.tsx"), /<div className="min-h-\[17rem\]"><ResetPasswordForm token=\{token\} \/><\/div>/, "no layout shift when the form decides its state");
  const frame = 'className="w-full max-w-md rounded-2xl border border-[#D9E2DD] bg-white p-5 sm:p-8"';
  for (const path of ["app/(customer)/login/page.tsx", "app/forgot-password/page.tsx", "app/reset-password/page.tsx", "app/(customer)/verify-email/page.tsx", "app/vendor/verify-email/page.tsx", "app/vendor/login/page.tsx", "app/auth/google/link/page.tsx"]) {
    assert.ok(read(path).includes(frame), `${path}: same card frame as /login`);
  }
  assert.doesNotMatch(read("app/vendor/verify-email/page.tsx"), /PublicTheme/, "seller pages stay outside the public theme");
});

test("site rules: no payment, free-delivery or rating claims and no new texts in the changed files", () => {
  const files = ["components/legal-document.tsx", "components/status-page.tsx", "components/error-recovery.tsx", "app/not-found.tsx", "app/(customer)/support/page.tsx", "app/(customer)/delivery-returns/page.tsx", "components/support-form.tsx", "components/content-page-view.tsx"];
  for (const path of files) assert.doesNotMatch(read(path), /kartla ödə|kart ilə ödə|onlayn ödəyin|pulsuz|★|reytinq|ulduz|\bUSD\b|\bEUR\b|Bu səhifədə/i, path);
});
