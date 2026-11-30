/**
 * SELLER-APPLY-1: a new seller application must name what the applicant sells.
 * (a) server schema: category id and description (missing, invalid, short, overlong, trimmed, accepted);
 * (b) service: the category must exist, be active and top-level (in-memory transaction fake); reference + name
 *     snapshot + description written; refusals write nothing; the HTTP answer of the refusal;
 * (c) form and apply page: the two fields with the approved texts, only active top-level categories offered;
 * (d) admin: detail page shows both values near the top ("—" for older rows), list shows the category;
 * (e) old applications: nothing backfilled, other readers unchanged; (f) migration; (g) texts.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { SELLER_APPLICATION_BUSINESS_TEXT, SELLER_APPLICATION_RULES, sellerApplicationInputSchema, sellerApplicationIssue } from "../lib/seller-application";
import { sellerApplicationFieldErrors } from "../lib/seller-application-form";
import { SellerApplicationError, submitSellerApplication } from "../lib/seller-application-service";
import { applicantErrorResponse } from "../lib/seller-application-http";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const MIGRATION = "prisma/migrations/20261201090000_vendor_application_business/migration.sql";
const DESCRIPTION = "Əl işi gümüş zərgərlik məhsulları satıram, sifarişlə hazırlayıram.";
const valid = {
  displayName: "Aysel Store", phone: "055 123 45 67", sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Aysel Məmmədova", voen: "1234 567 892",
  businessCategoryId: "cat-top", businessDescription: DESCRIPTION, acceptSellerTerms: true,
};

// ---------------------------------------------------------------- (a) schema

test("(a) valid input is accepted; the description is trimmed and the category id kept", () => {
  const parsed = sellerApplicationInputSchema.parse({ ...valid, businessCategoryId: " cat-top ", businessDescription: `  ${DESCRIPTION}\n` });
  assert.equal(parsed.businessCategoryId, "cat-top");
  assert.equal(parsed.businessDescription, DESCRIPTION);
  // Exactly 20 and exactly 500 characters (after trimming) pass.
  assert.equal(sellerApplicationInputSchema.safeParse({ ...valid, businessDescription: `  ${"a".repeat(20)}  ` }).success, true);
  assert.equal(sellerApplicationInputSchema.safeParse({ ...valid, businessDescription: "a".repeat(500) }).success, true);
  assert.deepEqual([SELLER_APPLICATION_RULES.businessDescriptionMin, SELLER_APPLICATION_RULES.businessDescriptionMax], [20, 500]);
});

test("(a) a missing or malformed category is refused with 'Kateqoriya seçin.'", () => {
  const { businessCategoryId: _omit, ...withoutCategory } = valid;
  void _omit;
  const inputs: Array<Record<string, unknown>> = [withoutCategory, { ...valid, businessCategoryId: "" }, { ...valid, businessCategoryId: "   " }, { ...valid, businessCategoryId: null }, { ...valid, businessCategoryId: 5 },
    { ...valid, businessCategoryId: ["cat-top"] }, { ...valid, businessCategoryId: "a b" }, { ...valid, businessCategoryId: "../x" }, { ...valid, businessCategoryId: "x".repeat(65) }];
  for (const input of inputs) {
    const parsed = sellerApplicationInputSchema.safeParse(input);
    assert.equal(parsed.success, false, JSON.stringify(input.businessCategoryId));
    if (!parsed.success) assert.equal(sellerApplicationIssue(parsed.error), "Kateqoriya seçin.");
    assert.equal(sellerApplicationFieldErrors(input).businessCategoryId, "Kateqoriya seçin.");
  }
});

test("(a) a short or missing description is refused with the approved text; an overlong one too", () => {
  const { businessDescription: _omit, ...withoutDescription } = valid;
  void _omit;
  const inputs: Array<Record<string, unknown>> = [withoutDescription, { ...valid, businessDescription: "" }, { ...valid, businessDescription: "FBFB" }, { ...valid, businessDescription: `   ${"a".repeat(19)}   ` }, { ...valid, businessDescription: 12345678901234567890 }, { ...valid, businessDescription: null }];
  for (const input of inputs) {
    const parsed = sellerApplicationInputSchema.safeParse(input);
    assert.equal(parsed.success, false, String(input.businessDescription));
    if (!parsed.success) assert.equal(sellerApplicationIssue(parsed.error), "İşiniz haqqında ən azı 20 simvol yazın.");
  }
  const long = sellerApplicationInputSchema.safeParse({ ...valid, businessDescription: "a".repeat(501) });
  assert.equal(long.success, false);
  if (!long.success) assert.equal(sellerApplicationIssue(long.error), "Ən çox 500 simvol.");
  // The browser runs the same schema (no second copy of the rule).
  assert.equal(sellerApplicationFieldErrors({ ...valid, businessDescription: "FBFB" }).businessDescription, "İşiniz haqqında ən azı 20 simvol yazın.");
  assert.deepEqual(sellerApplicationFieldErrors(valid), {});
});

test("(a) the other rules are unchanged: VÖEN mandatory, unknown keys refused, seller terms required", () => {
  assert.equal(sellerApplicationInputSchema.safeParse({ ...valid, voen: "" }).success, false);
  assert.equal(sellerApplicationInputSchema.safeParse({ ...valid, role: "VENDOR" }).success, false);
  assert.equal(sellerApplicationInputSchema.safeParse({ ...valid, businessCategoryName: "Saxta ad" }).success, false, "the name snapshot can never come from the browser");
  assert.equal(sellerApplicationInputSchema.safeParse({ ...valid, acceptSellerTerms: false }).success, false);
});

// ---------------------------------------------------------------- (b) service

type Category = { id: string; name: string; parentId: string | null; isActive: boolean };
function fakeDb(categories: Category[]) {
  const created: Array<Record<string, unknown>> = [];
  const calls: string[] = [];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes('FROM "User"')) return [{ role: "CUSTOMER", isActive: true, verified: true, email: "buyer@example.invalid" }];
      calls.push("raw");
      return [];
    },
    $executeRaw: async () => { calls.push("exec"); return 0; },
    vendorApplication: {
      findMany: async () => [],
      create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return { id: "app-1", status: "PENDING", createdAt: data.createdAt }; },
    },
    vendorProfile: { findMany: async () => [] },
    category: {
      findFirst: async ({ where }: { where: { id: string; parentId: null; isActive: boolean } }) => {
        calls.push(`category:${where.id}:${String(where.parentId)}:${String(where.isActive)}`);
        const row = categories.find((c) => c.id === where.id && c.parentId === where.parentId && c.isActive === where.isActive);
        return row ? { id: row.id, name: row.name } : null;
      },
    },
    legalAcceptance: { createMany: async () => ({ count: 1 }), findUnique: async () => ({ id: "la-1" }) },
    auditLog: { create: async () => { calls.push("audit"); return {}; } },
  };
  const db = { $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx) };
  return { db, created, calls };
}
const categories: Category[] = [
  { id: "cat-top", name: "Zərgərlik", parentId: null, isActive: true },
  { id: "cat-off", name: "Köhnə", parentId: null, isActive: false },
  { id: "cat-child", name: "Üzüklər", parentId: "cat-top", isActive: true },
];
const submit = async (db: ReturnType<typeof fakeDb>["db"], categoryId: string) => {
  const data = sellerApplicationInputSchema.parse({ ...valid, businessCategoryId: categoryId });
  const emails: unknown[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- in-memory transaction fake
  return submitSellerApplication(db as any, { userId: "user-1", data, enqueue: async (_tx, email) => { emails.push(email); }, now: new Date("2026-12-01T09:00:00.000Z") }).then((value) => ({ value, emails }));
};

test("(b) inactive, non-top-level and unknown categories are refused with CATEGORY; nothing is written", async () => {
  for (const id of ["cat-off", "cat-child", "cat-missing"]) {
    const w = fakeDb(categories);
    await assert.rejects(submit(w.db, id), (error: unknown) => error instanceof SellerApplicationError && error.code === "CATEGORY", id);
    assert.deepEqual(w.created, [], id);
    assert.ok(!w.calls.includes("audit"), id);
    assert.equal(w.calls[0], `category:${id}:null:true`, "the database lookup asks for an active top-level category");
  }
});

test("(b) a valid category: reference + name snapshot + trimmed description written with the application", async () => {
  const w = fakeDb(categories);
  const { value } = await submit(w.db, "cat-top");
  assert.equal(value.id, "app-1");
  assert.equal(w.created.length, 1);
  const row = w.created[0];
  assert.deepEqual([row.businessCategoryId, row.businessCategoryName, row.businessDescription, row.status, row.source], ["cat-top", "Zərgərlik", DESCRIPTION, "PENDING", "SELF"]);
  assert.equal(row.voen, "1234567892", "VÖEN still normalized and stored as before");
});

test("(b) the CATEGORY refusal answers 422 with the approved text and names the field", async () => {
  const response = applicantErrorResponse(new SellerApplicationError("CATEGORY"));
  assert.equal(response.status, 422);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { error: "Kateqoriya seçin.", code: "CATEGORY", field: "businessCategoryId" });
});

test("(b) the check runs inside the submit transaction, after the reapply rules and before the VÖEN claim and the insert", () => {
  const service = read("lib/seller-application-service.ts");
  // Each step is searched after the previous one, inside submitSellerApplication.
  let cursor = service.indexOf("export async function submitSellerApplication(");
  const next = (text: string) => { const index = service.indexOf(text, cursor); assert.ok(index > cursor, text); cursor = index; return index; };
  next("return await db.$transaction(async (tx) => {");
  next("const decision = reapplyDecision(history, now, input.rules);");
  next("const category = await tx.category.findFirst({ where: { id: input.data.businessCategoryId, parentId: null, isActive: true }, select: { id: true, name: true } });");
  next('if (!category) throw new SellerApplicationError("CATEGORY");');
  next("claimVoenForUser(tx,");
  next("const application = await tx.vendorApplication.create({");
  assert.match(service, /businessCategoryId: category\.id,\n\s*businessCategoryName: category\.name,\n\s*businessDescription: input\.data\.businessDescription,/);
  // Route, guard, body cap and rate limits are unchanged.
  const route = read("app/api/vendor/apply/route.ts");
  assert.match(route, /const guard = await guardApplicantRequest\(request, "\/api\/vendor\/apply"\);/);
  assert.match(route, /readJsonBodyLimited\(request, SELLER_APPLICATION_RULES\.bodyBytes\)/);
  assert.equal(SELLER_APPLICATION_RULES.bodyBytes, 8 * 1024);
});

// ---------------------------------------------------------------- (c) form and apply page

test("(c) form: required category select and description with the approved texts; the server error lands under the select", () => {
  const form = read("components/vendor-apply-form.tsx");
  assert.match(form, /<Select id=\{fieldId\("businessCategoryId"\)\} name="businessCategoryId" required defaultValue=\{defaults\.businessCategoryId\}[^\n]*label=\{<>\{BUSINESS\.categoryLabel\}<Required\/><\/>\} error=\{fieldError\("businessCategoryId"\)\}>/);
  assert.match(form, /<option value="">\{BUSINESS\.categoryPlaceholder\}<\/option>\n\s*\{categories\.map\(\(category\) => <option key=\{category\.id\} value=\{category\.id\}>\{category\.name\}<\/option>\)\}/);
  assert.match(form, />\{BUSINESS\.descriptionLabel\}<Required\/><\/label>/);
  assert.match(form, /<textarea id=\{fieldId\("businessDescription"\)\} name="businessDescription" required rows=\{3\} minLength=\{SELLER_APPLICATION_RULES\.businessDescriptionMin\} maxLength=\{SELLER_APPLICATION_RULES\.businessDescriptionMax\}/);
  assert.match(form, /\{BUSINESS\.descriptionHint\} · \{description\.trim\(\)\.length\} \/ \{SELLER_APPLICATION_RULES\.businessDescriptionMax\}/);
  assert.match(form, /if \(!response\.ok && result\.field === "businessCategoryId" && result\.error\) \{/);
  // Mobile friendly: both fields span the full row of the two-column grid (one column below 768 px).
  assert.equal(form.match(/md:col-span-2/g)?.length, 4, "legal name, legal address + the two new fields");
});

test("(c) apply page offers only active top-level categories, in display order, and pre-selects only an offered one", () => {
  const page = read("app/vendor/apply/page.tsx");
  assert.match(page, /prisma\.category\.findMany\(\{ where: \{ parentId: null, isActive: true \}, orderBy: \[\{ sortOrder: "asc" \}, \{ name: "asc" \}\], select: \{ id: true, name: true \} \}\)/);
  assert.match(page, /businessCategoryId: previous\?\.businessCategoryId && categories\.some\(\(category\) => category\.id === previous\.businessCategoryId\) \? previous\.businessCategoryId : "",/);
  assert.match(page, /<VendorApplyForm defaults=\{defaults\} categories=\{categories\} \/>/);
  // The pending summary (what the applicant sees after sending) is unchanged: no new rows.
  assert.doesNotMatch(page.slice(page.indexOf("<Summary items={["), page.indexOf("<VendorApplyWithdraw")), /business/);
});

// ---------------------------------------------------------------- (d) admin

test("(d) admin detail: category and description first in 'Satıcı məlumatları'; old rows show '—'", () => {
  const detail = read("app/admin/seller-applications/[id]/page.tsx");
  const section = detail.slice(detail.indexOf('<h2 className="font-semibold text-fg">Satıcı məlumatları</h2>'));
  const first = section.indexOf("data-application-business-category"), second = section.indexOf("data-application-business-description"), name = section.indexOf('<Field label="Satıcı / mağaza adı">');
  assert.ok(first > 0 && first < second && second < name, "the two values come before every other seller field");
  assert.match(section, /<Field label=\{BUSINESS\.adminCategory\}>\{application\.businessCategoryName\}<\/Field>/);
  assert.match(section, /<Field label=\{BUSINESS\.adminDescription\}>\{application\.businessDescription \? <span className="whitespace-pre-wrap">\{application\.businessDescription\}<\/span> : null\}<\/Field>/);
  // Field renders "—" for an empty value (older applications).
  assert.match(detail, /<dd className="mt-0\.5 break-words text-sm text-fg">\{children \|\| "—"\}<\/dd>/);
  // The applicant's optional note stays where it was.
  assert.match(detail, /<h2 className="font-semibold text-fg">Müraciətçinin qeydi<\/h2>/);
});

test("(d) admin list: the category as a second line under the seller name (desktop) and one line (mobile), or '—'", () => {
  const list = read("app/admin/seller-applications/page.tsx");
  // No extra column: at 1280 px an eighth column pushed the date out of view (browser check), so the columns are unchanged.
  assert.match(list, /\["Müraciətçi", "Satıcı adı", "Növ", "VÖEN", "Mənbə", "Status", "Göndərilib \(Bakı\)"\]/);
  assert.match(list, /<td className="px-4 py-3\.5">\{row\.displayName\}<span data-application-category="" className="mt-0\.5 block text-xs text-fg-secondary">\{BUSINESS\.adminCategory\}: \{row\.businessCategoryName \|\| "—"\}<\/span><\/td>/);
  assert.equal(list.match(/\{BUSINESS\.adminCategory\}: \{row\.businessCategoryName \|\| "—"\}/g)?.length, 2, "desktop cell + mobile card");
  assert.match(read("lib/seller-application-service.ts"), /reviewedAt: true, userId: true, businessCategoryName: true,/);
  // The list still never shows the note, the full VÖEN or the phone; the description stays on the detail page only.
  assert.doesNotMatch(list, /\{row\.voen\}|applicantNote|phone|businessDescription/);
});

// ---------------------------------------------------------------- (e) old applications

test("(e) old applications: nothing backfilled; withdraw, review and the CSV export are unchanged", () => {
  const sql = read(MIGRATION).replace(/^--.*$/gm, "").replace(/ON DELETE SET NULL ON UPDATE CASCADE/g, "");
  assert.doesNotMatch(sql, /\bUPDATE\b|\bINSERT\b|\bDELETE\b|NOT NULL|DEFAULT/);
  const service = read("lib/seller-application-service.ts");
  // Only the submit path writes the new fields.
  assert.equal(service.match(/businessDescription:/g)?.length, 2, "applicantState select + the create");
  assert.match(read("lib/admin-list-export.ts"), /"seller-applications": \["submitted_at_baku", "applicant_email", "seller_name", "type", "voen_masked", "status", "source"\]/);
  assert.doesNotMatch(read("app/api/admin/seller-applications/[id]/route.ts"), /business/);
  assert.doesNotMatch(read("app/api/vendor/apply/withdraw/route.ts"), /business/);
});

// ---------------------------------------------------------------- (f) schema and migration

test("(f) schema: three optional fields, SET NULL relation, index; Category back-relation", () => {
  const schema = read("prisma/schema.prisma");
  const model = schema.slice(schema.indexOf("model VendorApplication {"), schema.indexOf("model VoenVerification"));
  assert.match(model, /\n {2}businessCategoryId +String\?\n/);
  assert.match(model, /\n {2}businessCategoryName +String\? +@db\.VarChar\(120\)\n/);
  assert.match(model, /\n {2}businessDescription +String\?\n/);
  assert.match(model, /\n {2}businessCategory +Category\? +@relation\(fields: \[businessCategoryId\], references: \[id\], onDelete: SetNull\)\n/);
  assert.match(model, /@@index\(\[businessCategoryId\]\)/);
  assert.match(schema.slice(schema.indexOf("model Category {"), schema.indexOf("model Brand {")), /\n {2}vendorApplications VendorApplication\[\]\n/);
});

test("(f) migration: additive, idempotent, guarded FK and CHECK, LF, sha256, sorts last", () => {
  const raw = readFileSync(join(root, MIGRATION), "utf8");
  assert.ok(!raw.includes("\r"), "LF line endings");
  const sql = raw.replace(/^--.*$/gm, "");
  assert.deepEqual([...sql.matchAll(/^ALTER TABLE "VendorApplication" ADD COLUMN IF NOT EXISTS "(\w+)" ([A-Z0-9(),]+);$/gm)].map((m) => [m[1], m[2]]), [
    ["businessCategoryId", "TEXT"], ["businessCategoryName", "VARCHAR(120)"], ["businessDescription", "TEXT"],
  ]);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "VendorApplication_businessCategoryId_idx" ON "VendorApplication"\("businessCategoryId"\);/);
  assert.match(sql, /c\.conname = 'VendorApplication_businessCategoryId_fkey'[\s\S]*FOREIGN KEY \("businessCategoryId"\) REFERENCES "Category"\("id"\) ON DELETE SET NULL ON UPDATE CASCADE;/);
  assert.match(sql, /c\.conname = 'VendorApplication_business_description_length_check'[\s\S]*CHECK \("businessDescription" IS NULL OR char_length\("businessDescription"\) <= 500\);/);
  assert.equal(sql.match(/ALTER TABLE/g)?.length, 5, "three columns, one foreign key, one CHECK");
  assert.doesNotMatch(sql, /ALTER TABLE "(?!VendorApplication")/);
  assert.equal(createHash("sha256").update(raw).digest("hex"), "5578ab257400f5bf4023272366817826289b5e1c8b34c9af22658fc7679012fa");
  const folders = readdirSync(join(root, "prisma/migrations")).filter((name) => /^\d{14}_/.test(name)).sort();
  // Right after the previous migration (a later task may add migrations after it: EPOINT-B3 did).
  const index = folders.indexOf("20261201090000_vendor_application_business");
  assert.equal(folders[index - 1], "20261130180000_payment_store_order");
});

// ---------------------------------------------------------------- (g) texts

test("(g) texts are exactly the approved ones", () => {
  assert.deepEqual(SELLER_APPLICATION_BUSINESS_TEXT, {
    categoryLabel: "Nə satırsınız?",
    categoryPlaceholder: "Kateqoriya seçin",
    descriptionLabel: "İşiniz haqqında qısa yazın",
    descriptionHint: "Hansı məhsulları satırsınız və necə işləyirsiniz? (ən azı 20 simvol)",
    categoryError: "Kateqoriya seçin.",
    descriptionError: "İşiniz haqqında ən azı 20 simvol yazın.",
    adminCategory: "Satış kateqoriyası",
    adminDescription: "İş haqqında",
  });
  // No new words in the changed pages outside the approved constants (plain JSX text, aria-label, alt, title, placeholder).
  const added = (path: string, base: string) => {
    const before = new Set(base.split("\n"));
    return read(path).split("\n").filter((line) => !before.has(line)).join("\n");
  };
  for (const path of ["components/vendor-apply-form.tsx", "app/vendor/apply/page.tsx", "app/admin/seller-applications/page.tsx", "app/admin/seller-applications/[id]/page.tsx"]) {
    let base = "";
    try { base = execFileSync("git",["show", `7d79573:${path}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n/g, "\n"); } catch { continue; }
    const lines = added(path, base).replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.doesNotMatch(lines, /aria-label="|alt="|title="|placeholder="/, path);
    const jsxText = lines.replace(/=>/g, "").replace(/\{[^{}]*\}/g, "").match(/>\s*[A-Za-zƏəÖöÜüĞğİıŞşÇç][^<]*</g) ?? [];
    assert.deepEqual(jsxText, [], path);
    // Quoted words (not class lists or ids): every one in the new file must already exist in the old file.
    const words = (text: string) => new Set([...text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "").matchAll(/"([^"\n]{2,})"/g)].map((m) => m[1])
      .filter((value) => /[A-Za-zƏəÖöÜüĞğİıŞşÇç]/.test(value) && /[ƏəÖöÜüĞğİıŞşÇç]|^[A-Z][a-z]+ [a-z]/.test(value)));
    const old = words(base);
    assert.deepEqual([...words(read(path))].filter((value) => !old.has(value)), [], path);
  }
});
