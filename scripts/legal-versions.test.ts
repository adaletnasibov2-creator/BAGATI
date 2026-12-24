/**
 * Each legal text is pinned to its version: the sha256 of the page's visible text is stored next to the version it
 * belongs to. Changing the text without a new LEGAL_VERSIONS date fails here. When you change a page on purpose:
 * set the new date in lib/legal-versions.ts and put the new date and hash in VERSIONED_TEXT below.
 * Renders without a database (same text extraction as scripts/legal-pages.test.ts).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TermsPage from "../app/(customer)/terms/page";
import SellerTermsPage from "../app/(customer)/seller-terms/page";
import { LEGAL_DOCUMENT_KEYS, LEGAL_VERSIONS, type LegalDocumentKey } from "../lib/legal-versions";

(globalThis as { React?: typeof React }).React = React;

const VERSIONED_TEXT: Record<LegalDocumentKey, { version: string; sha256: string; route: string; Page: () => React.ReactElement }> = {
  CUSTOMER_TERMS: { version: "2026-12-24", sha256: "6c84cb6f9b39b0ba4a11cf8e9cdaafe9ff1875be74b81c90a87db2f2aa68179c", route: "/terms", Page: TermsPage },
  SELLER_TERMS: { version: "2026-12-24", sha256: "4b9cdbcdf23398bb8ca61d272aae3ed292b29cfb69fe8854743479f2530c53b3", route: "/seller-terms", Page: SellerTermsPage },
};
// EPOINT-LIMIT-1500 (owner decision 2026-12-24): Epoint raised its per-payment limit, so one bullet of section 4 on each
// page no longer names a number ("(hazırda 500 AZN)" removed), and both dates changed. The 2026-12-15 texts are rebuilt
// below and proven by their old hashes, so nothing else changed.
const VERSION_2026_12_15: Record<LegalDocumentKey, { sha256: string; changes: [now: string, before: string][] }> = {
  CUSTOMER_TERMS: { sha256: "a1d29d9f834746c7ea74f0cd5b1a3761cc2dc772089c5177fcb44c4120356d25", changes: [
    ["Bir ödəniş üçün ödəniş xidmətinin təyin etdiyi məbləğ limiti var. Bu limitdən çox olan mağaza sifarişini bir dəfəyə vermək mümkün olmaya bilər.", "Bir ödəniş üçün ödəniş xidmətinin təyin etdiyi məbləğ limiti var (hazırda 500 AZN). Bu limitdən çox olan mağaza sifarişini bir dəfəyə vermək mümkün olmaya bilər."],
    ["Son yenilənmə: 24 dekabr 2026.", "Son yenilənmə: 15 dekabr 2026."],
  ] },
  SELLER_TERMS: { sha256: "e9f96c8f9243102e9db59204398a277df0182918c1815e562c3f15b8122c6471", changes: [
    ["Onlayn ödəniş aktiv olduqda bir mağaza sifarişi üçün ödəniş xidmətinin təyin etdiyi limit tətbiq olunur.", "Onlayn ödəniş aktiv olduqda bir mağaza sifarişi üçün ödəniş xidmətinin təyin etdiyi limit tətbiq olunur (hazırda 500 AZN)."],
    ["Son yenilənmə: 24 dekabr 2026.", "Son yenilənmə: 15 dekabr 2026."],
  ] },
};
// DELIVERY-OUT-OF-PAYMENT-1 (owner decision 2026-12-15): one bullet of /terms section 3 and one of section 5, one bullet
// of /seller-terms section 7, and both dates. The 2026-12-14 texts are rebuilt below and proven by their old hashes, so
// nothing else changed.
const VERSION_2026_12_14: Record<LegalDocumentKey, { sha256: string; changes: [now: string, before: string][] }> = {
  CUSTOMER_TERMS: { sha256: "f4aad17874d22e55e7012f1ce8f6ae178ee7062e928ecc2adfaa1550e04cc409", changes: [
    ["Sifariş verdikdə görünən qiymət və ümumi məbləğ sifarişdə dərhal qeyd olunur və sonradan dəyişdirilmir. Çatdırılma haqqı bu məbləğə daxil deyil.", "Sifariş verdikdə görünən qiymət, çatdırılma haqqı və ümumi məbləğ sifarişdə dərhal qeyd olunur və sonradan dəyişdirilmir."],
    ["Çatdırılma şərtləri və üsulu hər mağazanın özünə məxsusdur. Çatdırılma haqqı saytda ödənilmir: mağaza sizinlə əlaqə saxlayır və çatdırılma haqqı varsa, onu kuryerin tarifinə uyğun kuryerə ödəyirsiniz.", "Çatdırılma haqqı, şərtləri və üsulu hər mağazanın özünə məxsusdur və mağaza səhifəsində və səbətdə göstərilir."],
    ["Son yenilənmə: 15 dekabr 2026.", "Son yenilənmə: 14 dekabr 2026."],
  ] },
  SELLER_TERMS: { sha256: "a9390e0f68daeb1b614760d9c514f9e4385414ac638581381f25ec5676eec16e", changes: [
    ["Çatdırılma şərtlərini və üsulunu mağaza özü təyin edir və mağaza səhifəsində göstərir. Çatdırılma haqqı saytda ödənilmir, müştəri onu kuryerə ödəyir.", "Çatdırılma haqqını, şərtlərini və üsulunu mağaza özü təyin edir və mağaza səhifəsində göstərir."],
    ["Son yenilənmə: 15 dekabr 2026.", "Son yenilənmə: 14 dekabr 2026."],
  ] },
};
// LEGAL-RETURNS-1 (owner decision 2026-12-14): the site has no online return request. /terms section 6: one bullet
// replaced; /seller-terms section 8: the first sentence of one bullet replaced; "Son yenilənmə" became 14 dekabr 2026.
// The texts of version 2026-11-26 and their hashes are kept here; the tests below prove this is the only difference.
const CURRENT_DATE = "14 dekabr 2026";
const VERSION_2026_11_26: Record<LegalDocumentKey, { sha256: string; before: string; now: string }> = {
  CUSTOMER_TERMS: {
    sha256: "01f6f1691ff833b41a1966dbac5503eaa315d6b422b105d19bcdde74dc1e80fd",
    before: "Qaytarma sorğusunu hesabınızdakı „Qaytarılma sorğuları“ bölməsindən göndərə bilərsiniz. Mağaza sorğunu qəbul və ya rədd edə bilər; mübahisə yaranarsa, platforma müraciətinə baxa bilər.",
    now: "Qaytarma və dəyişdirmə şərtlərini hər mağaza öz səhifəsində yazır. Malı qəbzlə birlikdə mağazaya özünüz aparırsınız.",
  },
  SELLER_TERMS: {
    sha256: "ea9abc30cb4b50af993c00017f0c6ebe3ebe6a3d61530fd7d1a3b81efbbcc4c0",
    before: "Qaytarma sorğusuna vaxtında cavab verilməlidir. Mübahisə yaranarsa, platforma müraciətə baxa bilər.",
    now: "Qaytarma və dəyişdirmə mağazada, alıcı malı qəbzlə gətirdikdə həll olunur. Mübahisə yaranarsa, platforma müraciətə baxa bilər.",
  },
};
// ABOUT-OWNER-INFO-2 (owner decision 2026-11-26): on both pages the operator sentence moved from the end of the first
// paragraph to its own last paragraph, and "Son yenilənmə" became 26 noyabr 2026. The versions before that are kept in
// PREVIOUS_VERSION below and proven to be the only difference.
// The versions before 2026-11-26, their text hashes, their "Son yenilənmə" date and the first section heading (the
// operator sentence stood right before it, at the end of the first paragraph).
// SELLER_TERMS Phase B (2026-11-18): the quotes around „Ödəniş gözləyir“ became the „…“ used on /terms. The page was not
// public yet (noindex, not linked, nobody could accept it), so that hash was re-pinned WITHOUT a new version; the test
// below proves the quotes were the only change against the Phase A hash.
const PREVIOUS_VERSION: Record<LegalDocumentKey, { version: string; sha256: string; date: string; firstHeading: string }> = {
  CUSTOMER_TERMS: { version: "2026-11-17", sha256: "29d569e2049e48bdfafa6add1363e00200d927df832b34ae28447306debb15fe", date: "17 noyabr 2026", firstHeading: "1. Platformamızın rolu" },
  SELLER_TERMS: { version: "2026-11-18", sha256: "5b10b20dd9249bc3f7bf47a43e3a0fc0d55ca5f4af84a2ef5d2f180997f8f1c9", date: "18 noyabr 2026", firstHeading: "1. Kim satıcı ola bilər" },
};
const SELLER_TERMS_PHASE_A_SHA256 = "d8392d4b28940a099e72123f35b9cd6a98ee9458da999b2d1bf9e31999a8dd69";
const DATE_2026_11_26 = "26 noyabr 2026";

/** Visible text: tags removed, entities decoded, whitespace collapsed (as in scripts/legal-pages.test.ts). */
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, " ")
  .replace(/&quot;/g, "\"").replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
  .replace(/\s+/g, " ").trim();
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

for (const key of LEGAL_DOCUMENT_KEYS) {
  const pinned = VERSIONED_TEXT[key];
  test(`${key}: the text of ${pinned.route} belongs to version ${LEGAL_VERSIONS[key]}`, () => {
    assert.equal(LEGAL_VERSIONS[key], pinned.version,
      `${key} version changed: update VERSIONED_TEXT with the new version and the new text hash`);
    assert.equal(sha256(textOf(renderToStaticMarkup(createElement(pinned.Page)))), pinned.sha256,
      `${pinned.route} text changed without a new LEGAL_VERSIONS.${key}: bump the date in lib/legal-versions.ts`);
  });
}

test("versions are dates (YYYY-MM-DD) that fit LegalAcceptance.version VarChar(32)", () => {
  for (const key of LEGAL_DOCUMENT_KEYS) {
    const version = LEGAL_VERSIONS[key];
    assert.match(version, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(`${version}T00:00:00Z`).toISOString().slice(0, 10), version, "a real calendar date");
    assert.ok(version.length <= 32);
  }
});

test("the version keys are exactly the LegalDocument enum values in prisma/schema.prisma", () => {
  const schema = readFileSync(join(__dirname, "..", "prisma", "schema.prisma"), "utf8");
  const block = schema.match(/^enum LegalDocument \{([^}]*)\}/m);
  assert.ok(block, "enum LegalDocument exists");
  const values = block[1].split(/\s+/).filter(Boolean);
  assert.deepEqual([...values].sort(), [...LEGAL_DOCUMENT_KEYS].sort());
});

test("a one-character change is detected (the hash really covers the text)", () => {
  const text = textOf(renderToStaticMarkup(createElement(SellerTermsPage)));
  assert.notEqual(sha256(text.replace("standart 10 %", "standart 12 %")), VERSIONED_TEXT.SELLER_TERMS.sha256);
});

/** Today's text turned back into version 2026-12-15: the bullet with the number and the date put back in their places. */
function text20261215(key: LegalDocumentKey): string {
  let text = textOf(renderToStaticMarkup(createElement(VERSIONED_TEXT[key].Page)));
  for (const [current, old] of VERSION_2026_12_15[key].changes) {
    assert.equal(text.split(current).length, 2, `appears exactly once: ${current}`);
    assert.ok(!text.includes(old), `gone: ${old}`);
    text = text.replace(current, old);
  }
  return text;
}

for (const key of LEGAL_DOCUMENT_KEYS) {
  test(`${key} 2026-12-15 -> ${VERSIONED_TEXT[key].version}: only the limit number left the payment bullet and the date changed`, () => {
    assert.equal(sha256(text20261215(key)), VERSION_2026_12_15[key].sha256);
  });
}

test("EPOINT-LIMIT-1500: neither legal page names a limit amount any more", () => {
  for (const key of LEGAL_DOCUMENT_KEYS) assert.doesNotMatch(textOf(renderToStaticMarkup(createElement(VERSIONED_TEXT[key].Page))), /hazırda \d|\d+ AZN\)/, key);
});

/** That text turned back into version 2026-12-14: the changed bullets and the date put back in their places. */
function text20261214(key: LegalDocumentKey): string {
  let text = text20261215(key);
  for (const [current, old] of VERSION_2026_12_14[key].changes) {
    assert.equal(text.split(current).length, 2, `appears exactly once: ${current}`);
    assert.ok(!text.includes(old), `gone: ${old}`);
    text = text.replace(current, old);
  }
  return text;
}

for (const key of LEGAL_DOCUMENT_KEYS) {
  test(`${key} 2026-12-14 -> 2026-12-15: only the approved delivery bullets and the date changed`, () => {
    assert.equal(sha256(text20261214(key)), VERSION_2026_12_14[key].sha256);
  });
}

/** That text turned back into version 2026-11-26: the old return bullet and the old date put back in their places. */
function text20261126(key: LegalDocumentKey): string {
  let text = text20261214(key);
  const { before, now } = VERSION_2026_11_26[key];
  for (const [current, old] of [[now, before], [`Son yenilənmə: ${CURRENT_DATE}.`, `Son yenilənmə: ${DATE_2026_11_26}.`]]) {
    assert.equal(text.split(current).length, 2, `${key}: appears exactly once: ${current}`);
    assert.ok(!text.includes(old), `${key}: gone: ${old}`);
    text = text.replace(current, old);
  }
  return text;
}

for (const key of LEGAL_DOCUMENT_KEYS) {
  test(`${key} 2026-11-26 -> 2026-12-14: only the approved return bullet and the date changed`, () => {
    assert.equal(sha256(text20261126(key)), VERSION_2026_11_26[key].sha256);
  });
}

/**
 * The 2026-11-26 text turned back into the version before it: the last paragraph (the operator sentence, right after
 * "Son yenilənmə: <date>.") goes back to the end of the first paragraph (before the first heading) and the date goes
 * back. No personal value is written here: the sentence is taken from the rendered page.
 */
function previousText(key: LegalDocumentKey): string {
  const text = text20261126(key);
  const marker = `Son yenilənmə: ${DATE_2026_11_26}. `;
  assert.equal(text.split(marker).length, 2, `${key}: the date line appears once, followed by the operator sentence`);
  const [body, operator] = text.split(marker);
  assert.match(operator, /^(Platformanı fərdi sahibkar .+ idarə edir\.)$/, `${key}: the last paragraph is the operator sentence`);
  const previous = PREVIOUS_VERSION[key];
  const heading = ` ${previous.firstHeading} `;
  assert.equal(body.split(heading).length, 2, `${key}: first heading found once`);
  return `${body}Son yenilənmə: ${previous.date}.`.replace(heading, ` ${operator}${heading}`);
}

for (const key of LEGAL_DOCUMENT_KEYS) {
  test(`${key} ${PREVIOUS_VERSION[key].version} -> 2026-11-26: only the operator sentence moved and the date changed`, () => {
    assert.equal(sha256(previousText(key)), PREVIOUS_VERSION[key].sha256);
  });
}

test("SELLER_TERMS re-pin: the only difference from the Phase A text is the „…“ quotes around Ödəniş gözləyir", () => {
  // Checked on the 2026-11-18 text (rebuilt from today's text, see above).
  const text = previousText("SELLER_TERMS");
  assert.equal(text.split("„Ödəniş gözləyir“").length, 2, "the new quotes appear exactly once");
  assert.equal(sha256(text.replace("„Ödəniş gözləyir“", "\"Ödəniş gözləyir\"")), SELLER_TERMS_PHASE_A_SHA256);
});
