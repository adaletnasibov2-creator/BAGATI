/**
 * CLEANUP-1B: small fixes from the CLEANUP-1 Phase 0 report (release-output/cleanup-1-phase0.md).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bakuDateText, complimentaryGrantView } from "../lib/complimentary-entitlements";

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
