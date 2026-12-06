/**
 * CLEANUP-1B: small fixes from the CLEANUP-1 Phase 0 report (release-output/cleanup-1-phase0.md).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Prisma } from "@prisma/client";
import { bakuDateText, complimentaryGrantView } from "../lib/complimentary-entitlements";
import { ADMIN_LOGIN_IP_BATCH, maskOldAdminLoginIps, RETENTION } from "../lib/security-monitoring/jobs";
import { encryptEmailSecret } from "../lib/email-outbox";
import { processEmailOutboxBatch, requeueRetrySafeOutbox } from "../lib/email-outbox-worker";
import { orderLineVariantText } from "../lib/order-line-variant";
import { auditActionLabel } from "../lib/audit-action-labels";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

// (1) React #418 on /admin/stores/<id>: grant dates are formatted on the server, in Baku time.
test("(1) bakuDateText gives the Baku calendar day as DD.MM.YYYY", () => {
  assert.equal(bakuDateText(new Date("2026-12-05T19:59:00Z")), "05.12.2026");
  assert.equal(bakuDateText(new Date("2026-12-05T20:00:00Z")), "06.12.2026"); // 00:00 in Baku
  assert.equal(bakuDateText(new Date("2026-01-09T00:00:00Z")), "09.01.2026"); // a date-input end day (00:00 UTC)
});

test("(1) bakuDateText does not depend on the process time zone", () => {
  const before = process.env.TZ;
  try {
    for (const zone of ["UTC", "America/New_York", "Asia/Baku", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      assert.equal(bakuDateText(new Date("2026-12-05T21:30:00Z")), "06.12.2026", zone);
    }
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
});

test("(1) complimentaryGrantView sends ready date texts and the ended flag", () => {
  const base = { id: "g1", tier: "PRO", grantReason: "Pilot mağaza", revokeReason: null, grantedByAdmin: { email: "a@example.test" }, revokedByAdmin: null };
  const open = complimentaryGrantView({ ...base, endsAt: null, grantedAt: new Date("2026-12-05T21:30:00Z"), revokedAt: null });
  assert.equal(open.grantedAtText, "06.12.2026");
  assert.equal(open.endsAt, null);
  assert.equal(open.endsAtText, null);
  assert.equal(open.ended, false);
  assert.equal(open.revokedAtText, null);
  const past = complimentaryGrantView({ ...base, endsAt: new Date("2020-01-02T00:00:00Z"), grantedAt: new Date("2019-12-01T08:00:00Z"), revokedAt: new Date("2020-01-05T10:00:00Z") });
  assert.equal(past.endsAt, "2020-01-02T00:00:00.000Z");
  assert.equal(past.endsAtText, "02.01.2020");
  assert.equal(past.ended, true);
  assert.equal(past.revokedAtText, "05.01.2020");
  const future = complimentaryGrantView({ ...base, endsAt: new Date(Date.now() + 86_400_000), grantedAt: new Date(), revokedAt: null });
  assert.equal(future.ended, false);
  assert.ok(!("grantedAt" in open) && !("revokedAt" in open), "no raw dates left for the browser to format");
});

test("(1) the grant panel never formats a date or reads the clock while rendering", () => {
  const source = read("components/admin-complimentary-manager.tsx");
  assert.doesNotMatch(source, /toLocale(Date|Time)?String/);
  assert.doesNotMatch(source, /new Date\(\)/);
  assert.match(source, /const ended = Boolean\(active\?\.ended\);/);
  assert.match(source, /grant\.grantedAtText/);
  // The date input value keeps the UTC getters (the same on server and browser).
  assert.match(source, /getUTCFullYear\(\)/);
});

// (2) ImportJobRow.processedAt: UTC wall-clock time, like every Prisma DateTime.
test("(2) the import job route writes processedAt with utcTimestamp, never ::timestamp", () => {
  const route = read("app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts");
  assert.match(route, /import \{ utcTimestamp \} from "@\/lib\/sql-timestamp";/);
  assert.match(route, /\$\{utcTimestamp\(processedAt\)\}\r?\n\s*\)`\);/);
  assert.doesNotMatch(route, /\}::timestamp\b/);
  // No raw `${date}::timestamp` cast anywhere in the app code that would use the session time zone.
  for (const path of ["lib/catalog-import-undo.ts", "lib/sql-timestamp.ts"]) assert.doesNotMatch(read(path), /\$\{[^}]*\}::timestamp\b(?!tz)/, path);
  assert.doesNotMatch(read("lib/catalog-import-undo.ts").replace(/\s+/g, " "), /[<>=] jobRow\."processedAt"/);
});

// (3) Admin sign-in IPs in AuditLog: masked 30 days after the sign-in, inside the security maintenance job.
function fakeDb(rows: { id: string; ip: string | null }[]) {
  const reads: Prisma.Sql[] = [];
  const writes: Prisma.Sql[] = [];
  const db = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { reads.push(Prisma.sql(strings, ...values)); return rows; },
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { writes.push(Prisma.sql(strings, ...values)); return rows.length; },
  };
  return { db: db as never, reads, writes };
}
const flat = (sql: Prisma.Sql) => sql.text.replace(/\s+/g, " ");

test("(3) reads only old admin sign-in rows that still have the ip key, batched, through the action index", async () => {
  const now = new Date("2026-12-05T12:00:00Z");
  const { db, reads, writes } = fakeDb([]);
  assert.equal(await maskOldAdminLoginIps(db, now), 0);
  assert.equal(writes.length, 0, "nothing to do = no write");
  const sql = flat(reads[0]);
  assert.match(sql, /FROM "AuditLog" WHERE "action" IN \('ADMIN_LOGIN', 'ADMIN_LOGIN_FAILED'\) AND "createdAt" < \(\$1::timestamptz AT TIME ZONE 'UTC'\) AND \("metadata" -> 'ip'\) IS NOT NULL ORDER BY "action", "createdAt" LIMIT \$2/);
  assert.equal(RETENTION.rawIpDays, 30);
  assert.deepEqual(reads[0].values, [new Date(now.getTime() - 30 * 86_400_000), ADMIN_LOGIN_IP_BATCH]);
  assert.equal(ADMIN_LOGIN_IP_BATCH, 500);
});

test("(3) replaces ip with ipMasked (IPv4, IPv6), a null ip only loses the key; idempotent guard in the UPDATE", async () => {
  const { db, writes } = fakeDb([{ id: "a1", ip: "198.51.100.23" }, { id: "a2", ip: "2001:db8:85a3::8a2e:370:7334" }, { id: "a3", ip: null }]);
  assert.equal(await maskOldAdminLoginIps(db, new Date()), 3);
  const sql = flat(writes[0]);
  assert.match(sql, /UPDATE "AuditLog" AS a SET "metadata" = CASE WHEN v\.masked = '' THEN a\."metadata" - 'ip' ELSE \(a\."metadata" - 'ip'\) \|\| jsonb_build_object\('ipMasked', v\.masked\) END/);
  assert.match(sql, /FROM unnest\(\$1::text\[\], \$2::text\[\]\) AS v\(id, masked\) WHERE a\."id" = v\.id AND \(a\."metadata" -> 'ip'\) IS NOT NULL$/);
  assert.deepEqual(writes[0].values, [["a1", "a2", "a3"], ["198.51.*.*", "2001:db8:*:*", ""]]);
});

test("(3) runs inside the locked maintenance transaction, after the session IP clearing", () => {
  const jobs = read("lib/security-monitoring/jobs.ts");
  assert.match(jobs, /pg_try_advisory_xact_lock[\s\S]+await clearOldSessionIps\(tx, now\);\r?\n\s+await maskOldAdminLoginIps\(tx, now\);/);
  // The notice it keeps true (shown on every full-IP page).
  assert.match(read("components/security-center-ui.tsx"), /Tam IP 30 gün saxlanılır, sonra yalnız maskalı forma qalır\./);
  // Still the only audit rows that carry an IP.
  assert.match(read("lib/admin-login-audit.ts"), /metadata: \{ ip, portal, reason \}/);
  assert.match(read("lib/admin-login-audit.ts"), /metadata: \{ ip, method, portal: "admin" \}/);
});

// (7a) E-mail: an exhausted, retry-safe failure can be requeued by the admin ("Təhlükəsiz təkrar").
async function lastTry(error: object) {
  const previousSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "test-only-session-secret-at-least-32-chars";
  const availableAt = new Date(Date.now() - 1_000);
  const writes: Record<string, unknown>[] = [];
  const database = {
    emailOutbox: {
      updateMany: async ({ where }: { where: { status?: string } }) => ({ count: where.status === "PENDING" ? 1 : 0 }),
      findMany: async () => [{ id: "last-try", template: "WELCOME_CUSTOMER", recipient: "customer@example.test", payload: { encrypted: encryptEmailSecret(JSON.stringify({ name: "Test" })) }, dedupeKey: "last-try-event", attempts: 4, availableAt, createdAt: new Date() }],
      update: async ({ data }: { data: Record<string, unknown> }) => { writes.push(data); return {}; },
    },
    emailVerification: { findUnique: async () => null },
    user: { findFirst: async () => null },
  };
  const previousError = console.error;
  console.error = () => undefined;
  try {
    await processEmailOutboxBatch(1, { prisma: database as never, assertSmtpConfigured: () => undefined, sendTransactionalEmail: async () => { throw error; } });
  } finally {
    console.error = previousError;
    if (previousSecret === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = previousSecret;
  }
  return { last: writes.at(-1)!, availableAt };
}

test("(7a) the 5th temporary failure is FAILED, not retried automatically, but marked safe for the admin retry", async () => {
  const { last, availableAt } = await lastTry(Object.assign(new Error("busy"), { code: "ECONNECTION", command: "EHLO", responseCode: 421 }));
  assert.equal(last.status, "FAILED");
  assert.equal(last.retrySafe, true);
  assert.equal(last.availableAt, availableAt, "no new automatic try is scheduled");
});

test("(7a) a 5th failure that is not safe to repeat stays retrySafe false (5xx, after-DATA unknown)", async () => {
  for (const error of [
    Object.assign(new Error("rejected"), { code: "EENVELOPE", command: "RCPT TO", responseCode: 550 }),
    Object.assign(new Error("socket"), { code: "ESOCKET", command: "CONN" }),
    Object.assign(new Error("auth"), { code: "EAUTH", command: "AUTH", responseCode: 535 }),
  ]) {
    const { last } = await lastTry(error);
    assert.equal(last.status, "FAILED");
    assert.equal(last.retrySafe, false, String((error as { code: string }).code));
  }
});

test("(7a) the admin requeue matches exactly FAILED + retrySafe rows, and the button shows for them", async () => {
  const calls: { where: unknown; data: Record<string, unknown> }[] = [];
  await requeueRetrySafeOutbox({ emailOutbox: { updateMany: async (args: { where: unknown; data: Record<string, unknown> }) => { calls.push(args); return { count: 1 }; } } } as never, "row-1");
  assert.deepEqual(calls[0].where, { id: "row-1", status: "FAILED", retrySafe: true });
  assert.equal(calls[0].data.status, "PENDING");
  assert.equal(calls[0].data.retrySafe, false);
  assert.match(read("components/admin-email-operations.tsx"), /job\.status === "FAILED" && job\.retrySafe && <button/);
  assert.match(read("lib/email-outbox-worker.ts"), /retrySafe: diagnosis\.retryable,/);
});

// (3 of the report) Buyer order page: one separator style through the shared variant text.
test("(order page) the product line uses orderLineVariantText, no \" / \" join of options", () => {
  const page = read("app/(customer)/orders/[orderId]/page.tsx");
  assert.match(page, /import \{ orderLineVariantText \} from "@\/lib\/order-line-variant";/);
  assert.match(page, /\{item\.productName\}\{orderLineVariantText\(item\)\?" · "\+orderLineVariantText\(item\):""\}/);
  assert.doesNotMatch(page, /join\(" \/ "\)/);
});

test("(order page) the visible strings listed in the Phase 0 report", () => {
  const line = (item: Parameters<typeof orderLineVariantText>[0]) => ["Köynək", orderLineVariantText(item)].filter(Boolean).join(" · ");
  const live = { name: "Qara / M", options: { "Rəng": "Qara", "Ölçü": "M" } };
  // SIZE-2 D6 (owner decision): the editor-made name "Qara / M" only repeats the options, so it is left out.
  assert.equal(line({ variantName: "Qara / M", variantOptions: { "Rəng": "Qara", "Ölçü": "M" }, variant: live }), "Köynək · Rəng: Qara · Ölçü: M");
  assert.equal(line({ variantName: "Qara / M", variantOptions: {}, variant: live }), "Köynək · Qara / M");
  assert.equal(line({ variantName: null, variantOptions: null, variant: live }), "Köynək · Qara / M"); // old order: name only (owner OK)
  assert.equal(line({ variantName: null, variantOptions: { "Rəng": "Qara", "Ölçü": "M" }, variant: live }), "Köynək · Rəng: Qara · Ölçü: M");
  assert.equal(line({ variantName: null, variantOptions: null, variant: null }), "Köynək");
});

// (5 of the report) Audit labels for every category action code (owner's wording).
test("(labels) every audit code written by the category service has an Azerbaijani label", () => {
  assert.equal(auditActionLabel("CATEGORY_UPDATE"), "Kateqoriya dəyişdi");
  assert.equal(auditActionLabel("CATEGORY_MOVE"), "Kateqoriya köçürüldü");
  assert.equal(auditActionLabel("CATEGORY_ACTIVATE"), "Kateqoriya aktivləşdirildi");
  assert.equal(auditActionLabel("CATEGORY_DEACTIVATE"), "Kateqoriya deaktiv edildi");
  const service = read("lib/admin-category-service.ts");
  const written = new Set([...service.matchAll(/"(CATEGORY_[A-Z_]+|PRODUCTS_CATEGORY_MOVE)"/g)].map((match) => match[1]).filter((code) => !["CATEGORY_DEPTH", "CATEGORY_IN_USE"].includes(code)));
  assert.equal(written.size, 8);
  for (const code of written) assert.notEqual(auditActionLabel(code), code, code);
});
