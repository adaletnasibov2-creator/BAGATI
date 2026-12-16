/**
 * DEVICES-2: honest device times (R3), old sessions get their browser summary and IP at the next request (R2),
 * full session IP with the audited reveal and 30-day retention (R4), the seller list (R1), texts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEVICES_2_TEXT } from "../lib/devices-text";
import { sessionClientFill } from "../lib/session-policy";
import { groupDevices, loadDevices, type SessionRow } from "../lib/user-devices";
import { RETENTION, sessionIpClearBefore } from "../lib/security-monitoring/jobs";
import type { Prisma } from "@prisma/client";
import {
  loadSellerPage, looksLikeFullEmail, SELLER_PAGE_SIZE, sellerPageNumber, sellerPageQuery, sellerSearchText, sellerSessionStatsQuery,
} from "../lib/admin-seller-picker";
import { DEVICES_2_REUSED } from "../lib/devices-text";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const NOW = new Date("2026-12-05T10:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const HASH_A = "a".repeat(64), HASH_B = "b".repeat(64);
const session = (n: number, over: Partial<SessionRow> = {}): SessionRow => ({
  id: uuid(n), createdAt: ago(600 - n), lastSeenAt: null, expiresAt: later(7), revokedAt: null, ipMasked: "203.0.*.*", userAgent: "Chrome 140 · Android", deviceHash: null, ...over,
});
const currentUserSource = () => {
  const auth = read("lib/auth.ts");
  return auth.slice(auth.indexOf("export async function currentUser"), auth.indexOf("export async function requireRole"));
};

// ------------------------------------------------------------------------------------------------- R3 honest times
test("DEVICES-2 R3: a device without recorded activity shows null ('məlum deyil'), never its login time", () => {
  const owner = [
    session(1, { deviceHash: HASH_A, createdAt: ago(30), lastSeenAt: ago(2) }),
    // The owner's case: an old session created 2026-12-03, never used since the deploy.
    session(2, { createdAt: ago(60 * 44), lastSeenAt: null, userAgent: null, ipMasked: null }),
  ];
  const devices = groupDevices(owner, [], NOW, uuid(1));
  const old = devices.find((device) => device.sessionId === uuid(2))!;
  assert.equal(old.lastActive, null, "no made-up activity");
  assert.deepEqual(old.firstLogin, owner[1].createdAt, "the real login time stays in 'İlk giriş'");
  assert.deepEqual(devices.find((device) => device.sessionId === uuid(1))!.lastActive, ago(2));
});

test("DEVICES-2 R3: the newest recorded activity of all sessions of a device; closed and expired keep their real activity", () => {
  const rows = [
    session(1, { deviceHash: HASH_A, lastSeenAt: ago(300), revokedAt: ago(250) }),
    session(2, { deviceHash: HASH_A, lastSeenAt: null, revokedAt: ago(10) }),
    session(3, { deviceHash: HASH_B, lastSeenAt: ago(50), expiresAt: ago(1) }),
  ];
  const devices = groupDevices(rows, [], NOW, null);
  const a = devices.find((device) => device.sessionId === uuid(2))!;
  assert.deepEqual({ state: a.state, last: a.lastActive }, { state: "closed", last: ago(300) }, "close time is not activity");
  const b = devices.find((device) => device.sessionId === uuid(3))!;
  assert.deepEqual({ state: b.state, last: b.lastActive }, { state: "expired", last: ago(50) }, "N15 since commit 4/4");
});

test("DEVICES-2 R3: a block-only row (sessions outside the window) shows unknown login and activity, not the block time", () => {
  const devices = groupDevices([], [{ id: "blk1", deviceHash: HASH_A, label: "Safari 18 · iOS", blockedAt: ago(9000) }], NOW, null);
  assert.deepEqual({ state: devices[0].state, first: devices[0].firstLogin, last: devices[0].lastActive }, { state: "blocked", first: null, last: null });
});

test("DEVICES-2 R3: order = recorded activity, else newest login (block-only: block time); sort keys never shown", () => {
  const rows = [
    session(1, { deviceHash: HASH_A, createdAt: ago(100), lastSeenAt: ago(90) }),
    session(2, { createdAt: ago(20) }), // never seen, but logged in recently
    session(3, { deviceHash: HASH_B, createdAt: ago(400), lastSeenAt: ago(5) }),
  ];
  const devices = groupDevices(rows, [{ id: "blk9", deviceHash: "c".repeat(64), label: null, blockedAt: ago(60) }], NOW, null);
  assert.deepEqual(devices.map((device) => device.sessionId ?? device.blockId), [uuid(3), uuid(2), "blk9", uuid(1)]);
  assert.equal(devices[1].lastActive, null);
});

test("DEVICES-2 R3: both device pages print 'məlum deyil' for a missing activity (N8), never date(createdAt)", () => {
  assert.equal(DEVICES_2_TEXT.unknownTime, "məlum deyil");
  const admin = read("app/admin/security-center/devices/page.tsx");
  assert.match(admin, /\{device\.lastActive \? date\(device\.lastActive\) : T2\.unknownTime\}/);
  const seller = read("app/vendor/security/page.tsx");
  assert.match(seller, /lastActive: device\.lastActive \? formatBakuDateTime\(device\.lastActive\) : DEVICES_2_TEXT\.unknownTime/);
  assert.match(seller, /firstLogin: device\.firstLogin \? formatBakuDateTime\(device\.firstLogin\) : "—"/);
  assert.doesNotMatch(read("lib/user-devices.ts"), /lastSeenAt \?\? row\.createdAt/, "the old fallback is gone");
});

// ------------------------------------------------------------------------------------------------- R2 fill
test("DEVICES-2 R2: sessionClientFill fills only empty fields and never clears one", () => {
  const noIp = { ipMasked: null, ipFull: null };
  const browserOnly = { userAgent: "Chrome 141 · Windows", ...noIp };
  assert.deepEqual(sessionClientFill({ userAgent: null, ...noIp }, browserOnly), { userAgent: "Chrome 141 · Windows" });
  assert.deepEqual(sessionClientFill({ userAgent: "Safari 18 · iOS", ...noIp }, browserOnly), {}, "a stored browser summary stays");
  assert.deepEqual(sessionClientFill({ userAgent: null, ...noIp }, { userAgent: null, ...noIp }), {}, "no data: nothing written");
  // Without a full IP (cannot happen in the app, both come from one header) a masked one still fills an empty field.
  assert.deepEqual(sessionClientFill({ userAgent: "x", ...noIp }, { userAgent: "x", ipMasked: "198.51.*.*", ipFull: null }), { ipMasked: "198.51.*.*" });
  assert.deepEqual(sessionClientFill({ userAgent: "x", ipMasked: "203.0.*.*", ipFull: null }, { userAgent: "x", ipMasked: "198.51.*.*", ipFull: null }), {});
});

// ------------------------------------------------------------------------------------------------- R4 full IP
test("DEVICES-2 R4: the latest trusted IP replaces the stored one (full + mask); same IP or no trusted IP writes nothing", () => {
  const request = { userAgent: "Chrome 141 · Windows", ipMasked: "198.51.*.*", ipFull: "198.51.100.23" };
  assert.deepEqual(sessionClientFill({ userAgent: null, ipMasked: null, ipFull: null }, request), request, "old session: everything filled");
  assert.deepEqual(sessionClientFill({ userAgent: "Chrome 141 · Windows", ipMasked: "203.0.*.*", ipFull: null }, request), { ipFull: "198.51.100.23", ipMasked: "198.51.*.*" }, "DEVICES-1 session: full IP added");
  assert.deepEqual(sessionClientFill({ userAgent: "Chrome 141 · Windows", ipMasked: "203.0.*.*", ipFull: "203.0.113.5" }, request), { ipFull: "198.51.100.23", ipMasked: "198.51.*.*" }, "moved network: latest IP");
  assert.deepEqual(sessionClientFill({ userAgent: "Chrome 141 · Windows", ipMasked: "198.51.*.*", ipFull: "198.51.100.23" }, request), {}, "unchanged");
  assert.deepEqual(sessionClientFill({ userAgent: "Chrome 141 · Windows", ipMasked: "198.51.*.*", ipFull: "198.51.100.23" }, { ...request, ipMasked: null, ipFull: null }), {}, "no trusted IP never clears");
});

test("DEVICES-2 R4: full IP only from the trusted header, written at login and with the 5-minute write", () => {
  const auth = read("lib/auth.ts");
  assert.match(auth, /const ip = trustedCloudflareClientIp\(list\);\r?\n\s+return \{ ipMasked: ip \? maskIpAddress\(ip\) : null, ipFull: ip \?\? null, userAgent: summarizeUserAgent\(list\.get\("user-agent"\)\) \};/);
  assert.match(auth, /return \{ ipMasked: null, ipFull: null, userAgent: null \};/);
  const create = auth.slice(auth.indexOf("export async function createSession"), auth.indexOf("export async function currentUser"));
  assert.match(create, /const activity = \{ lastSeenAt: now, \.\.\.\(await sessionClientMetadata\(\)\) \};/);
  assert.match(currentUserSource(), /deviceHash: true, userAgent: true, ipMasked: true, ipFull: true \} \}\);/);
});

test("DEVICES-2 R4: the device row takes masked and full IP from the same session; the full IP is read only on request", async () => {
  const rows = [
    session(1, { deviceHash: HASH_A, createdAt: ago(300), ipMasked: "203.0.*.*", ipFull: "203.0.113.5" }),
    session(2, { deviceHash: HASH_A, createdAt: ago(10), ipMasked: "198.51.*.*", ipFull: "198.51.100.23" }),
    session(3, { createdAt: ago(5), ipMasked: null, ipFull: null }),
  ];
  const devices = groupDevices(rows, [], NOW, null);
  const a = devices.find((device) => device.sessionId === uuid(2))!;
  assert.deepEqual([a.ipMasked, a.ipFull], ["198.51.*.*", "198.51.100.23"]);
  assert.deepEqual([devices[0].ipMasked, devices[0].ipFull], [null, null]);
  const selects: Array<Record<string, unknown>> = [];
  const db = {
    authSession: { findMany: async ({ select }: { select: Record<string, unknown> }) => { selects.push(select); return []; } },
    deviceBlock: { findMany: async () => [] },
  };
  await loadDevices(db as never, "u1", NOW, null);
  await loadDevices(db as never, "u1", NOW, null, { fullIp: true });
  assert.equal(selects[0].ipFull, undefined, "default (seller page): no full IP read");
  assert.equal(selects[1].ipFull, true);
  // The seller page never asks for it.
  assert.match(read("app/vendor/security/page.tsx"), /loadDevices\(prisma as never, user\.id, new Date\(\), await currentSessionId\(\)\);/);
});

test("DEVICES-2 R4: devices tab reveals full IPs only after the audit row (with the account), auto-refresh off meanwhile", () => {
  const page = read("app/admin/security-center/devices/page.tsx");
  assert.match(page, /const full = wantsFull && account \? await recordFullIpView\(admin\.id, "devices", account\.id\) : false;/);
  const reveal = page.indexOf('recordFullIpView(admin.id, "devices", account.id)');
  assert.ok(reveal < page.indexOf("loadDevices(") && reveal < page.indexOf("<Ip "), "audit before any read or output");
  assert.match(page, /loadDevices\(prisma as never, account\.id, now, null, \{ fullIp: full \}\)/);
  assert.match(page, /<Ip key="ip" value=\{full && device\.ipFull \? device\.ipFull : device\.ipMasked\} \/>/);
  assert.match(page, /<SecurityCenterHeader active="devices" renderedAt=\{now\.toISOString\(\)\} fullIp=\{full\}/);
  assert.match(page, /<FullIpNotice wanted=\{wantsFull && Boolean\(account\)\} full=\{full\}\/>/);
  assert.match(page, /full \? R2\.ipFull : T\.columnIp/);
  assert.equal(DEVICES_2_REUSED.ipFull, "IP", "the Girişlər tab's column name");
  const data = read("lib/security-center-data.ts");
  assert.match(data, /page: "summary" \| "events" \| "logins" \| "devices", account\?: string/);
  assert.match(data, /metadata: account \? \{ page, account \} : \{ page \}/);
  const ui = read("components/security-center-ui.tsx");
  assert.match(ui, /const back = kept\.length \? `\$\{action\}\?\$\{new URLSearchParams\(kept\)\.toString\(\)\}` : action;/, "hiding keeps the account");
});

test("DEVICES-2 R4: retention clears a full session IP at most 30 days after it was written (expiresAt + 23 days), batched", () => {
  assert.deepEqual(sessionIpClearBefore(NOW), new Date(NOW.getTime() - 23 * 86_400_000));
  assert.equal(RETENTION.rawIpDays, 30);
  const jobs = read("lib/security-monitoring/jobs.ts");
  assert.match(jobs, /UPDATE "AuthSession" SET "ipFull" = NULL\s+WHERE "id" IN \(\s+SELECT "id" FROM "AuthSession"\s+WHERE "ipFull" IS NOT NULL AND "expiresAt" < \$\{utcTimestamp\(sessionIpClearBefore\(now\)\)\}\s+LIMIT \$\{SESSION_IP_BATCH\}/);
  // CLEANUP-1B (3) adds the admin-login IP masking right after it, in the same transaction.
  assert.match(jobs, /await applyRetention\(tx, now\);\r?\n\s+await clearOldSessionIps\(tx, now\);\r?\n\s+await maskOldAdminLoginIps\(tx, now\);\r?\n\s+await deleteOldSessions\(tx, now\);\r?\n\s+return true;/, "inside the locked maintenance transaction");
});

test("DEVICES-2 R4: migration = ONLY the ipFull column and its partial index; additive, idempotent, LF; schema matches", () => {
  const sql = read("prisma/migrations/20261205180000_session_full_ip/migration.sql");
  assert.ok(!sql.includes("\r"), "LF");
  const statements = sql.split("\n").filter((line) => line.trim() && !line.startsWith("--"));
  assert.deepEqual(statements, [
    'ALTER TABLE "AuthSession" ADD COLUMN IF NOT EXISTS "ipFull" VARCHAR(45);',
    'CREATE INDEX IF NOT EXISTS "AuthSession_ipFull_expiresAt_idx" ON "AuthSession"("expiresAt") WHERE "ipFull" IS NOT NULL;',
  ]);
  const schema = read("prisma/schema.prisma").replace(/\r\n/g, "\n");
  assert.match(schema, /\n\s+ipFull\s+String\?\s+@db\.VarChar\(45\)\n/);
});

test("DEVICES-2 R2: currentUser fills inside the ONE write it makes anyway (no extra read; header read only when writing)", () => {
  const current = currentUserSource();
  assert.match(current, /select: \{ userId: true, expiresAt: true, revokedAt: true, createdAt: true, lastSeenAt: true, deviceHash: true, userAgent: true, ipMasked: true/);
  assert.equal((current.match(/prisma\.authSession\.findUnique/g) ?? []).length, 1, "one session read");
  const write = current.slice(current.indexOf("const writeSeen = shouldWriteLastSeen(session.lastSeenAt, now);"));
  assert.match(write, /^const writeSeen = shouldWriteLastSeen\(session\.lastSeenAt, now\);\r?\n\s+if \(writeSeen \|\| linkHash\) \{\r?\n\s+const fill = sessionClientFill\(session, await sessionClientMetadata\(\)\);/);
  assert.match(write, /data: \{ \.\.\.\(writeSeen \? \{ lastSeenAt: now \} : \{\}\), \.\.\.fill, \.\.\.\(linkHash \? \{ deviceHash: linkHash \} : \{\}\) \}/);
  assert.equal((current.match(/sessionClientMetadata\(\)/g) ?? []).length, 1, "headers only inside the write branch");
  // Before the block check nothing is written for linking; a blocked device still ends the session.
  const link = current.slice(current.indexOf("if (!session.deviceHash)"), current.indexOf("const writeSeen"));
  assert.match(link, /revokedAt: now/);
  assert.doesNotMatch(link, /data: \{ deviceHash/);
});

// ------------------------------------------------------------------------------------------------- R1 seller list
test("DEVICES-2 R1: search text, page number and the full-e-mail shortcut", () => {
  assert.equal(sellerSearchText("  moda  "), "moda");
  assert.equal(sellerSearchText("x".repeat(300)).length, 100);
  assert.equal(sellerSearchText(undefined), "");
  assert.deepEqual(["2", "0", "-3", "abc", undefined, "2.7", "99999"].map(sellerPageNumber), [2, 1, 1, 1, 1, 2, 10_000]);
  assert.ok(looksLikeFullEmail("seller@example.az"));
  for (const partial of ["seller@", "@example.az", "seller", "seller@example", "a b@example.az"]) assert.ok(!looksLikeFullEmail(partial), partial);
});

test("DEVICES-2 R1: the page query starts from the seller rows, joins User by its key, escapes the pattern, no COUNT", () => {
  const query = sellerPageQuery("50%_off", 3);
  const sql = query.text.replace(/\s+/g, " ");
  assert.match(sql, /FROM "VendorProfile" vp JOIN "User" u ON u\."id" = vp\."userId" WHERE u\."role" = 'VENDOR' AND \(vp\."displayName" ILIKE \$1 OR u\."email" ILIKE \$2 OR EXISTS \(SELECT 1 FROM "Store" s WHERE s\."vendorId" = vp\."id" AND s\."name" ILIKE \$3\)\) ORDER BY vp\."id" DESC LIMIT \$4 OFFSET \$5/);
  const escaped = String.raw`%50\%\_off%`;
  assert.deepEqual(query.values, [escaped, escaped, escaped, SELLER_PAGE_SIZE + 1, 40], "wildcards typed by the admin match literally");
  assert.doesNotMatch(sql, /COUNT\(/i);
  const list = sellerPageQuery("", 1).sql.replace(/\s+/g, " ");
  assert.doesNotMatch(list, /ILIKE/, "no search: no filter");
  const stats = sellerSessionStatsQuery(["u1"], NOW).text.replace(/\s+/g, " ");
  assert.match(stats, /COUNT\(DISTINCT COALESCE\("deviceHash", "id"\)\) FILTER \(WHERE "revokedAt" IS NULL AND "expiresAt" > \(\$1::timestamptz AT TIME ZONE 'UTC'\)\)::int AS "openDevices", MAX\("lastSeenAt"\) AS "lastActive" FROM "AuthSession" WHERE "userId" = ANY\(\$2::text\[\]\) GROUP BY "userId"/);
});

test("DEVICES-2 R1: loadSellerPage = 3 queries for any page size (no N+1); stores, +n, open devices, honest activity", async () => {
  const sellers = Array.from({ length: SELLER_PAGE_SIZE + 1 }, (_, i) => ({ vendorId: `v${i}`, userId: `u${i}`, displayName: `Satıcı ${i}`, email: `s${i}@example.az`, isActive: i !== 1 }));
  const queries: string[] = [];
  const db = {
    $queryRaw: async (query: Prisma.Sql) => {
      queries.push(query.sql);
      if (query.sql.includes('FROM "VendorProfile"')) return sellers;
      if (query.sql.includes('FROM "Store"')) return ["A", "B", "C", "D", "E"].map((name) => ({ vendorId: "v0", name })).concat([{ vendorId: "v2", name: "Tək" }]);
      return [{ userId: "u0", openDevices: 2, lastActive: ago(3) }, { userId: "u2", openDevices: 0, lastActive: null }];
    },
  };
  const page = await loadSellerPage(db as never, { q: "", page: 1, now: NOW });
  assert.equal(queries.length, 3);
  assert.equal(page.hasNext, true);
  assert.equal(page.rows.length, SELLER_PAGE_SIZE, "the extra row only signals the next page");
  assert.deepEqual(page.rows[0], { userId: "u0", displayName: "Satıcı 0", email: "s0@example.az", isActive: true, stores: ["A", "B", "C"], moreStores: 2, openDevices: 2, lastActive: ago(3) });
  assert.deepEqual([page.rows[1].isActive, page.rows[1].stores, page.rows[1].openDevices, page.rows[1].lastActive], [false, [], 0, null]);
  assert.deepEqual([page.rows[2].stores, page.rows[2].lastActive], [["Tək"], null], "no recorded activity stays null");
  const empty = await loadSellerPage({ $queryRaw: async () => [] } as never, { q: "yox", page: 1, now: NOW });
  assert.deepEqual(empty, { rows: [], page: 1, hasNext: false });
});

test("DEVICES-2 R1: the tab lists sellers until one is picked; rows open ?u=<id>; full e-mail and old ?email= still open any account", () => {
  const page = read("app/admin/security-center/devices/page.tsx");
  assert.match(page, /const sellers = account \|\| selectedId \|\| legacy \? null : await loadSellerPage\(prisma, \{ q, page, now \}\);/);
  assert.match(page, /\? await prisma\.user\.findUnique\(\{ where: \{ id: selectedId \} \}\)\r?\n\s+: email \? await findUserByLoginEmail\(prisma, email\) : null;/);
  assert.match(page, /const email = legacy \|\| \(looksLikeFullEmail\(q\) \? q\.toLowerCase\(\) : ""\);/);
  assert.match(page, /href=\{hrefWith\(\{ u: row\.userId, \.\.\.listQuery \}\)\}/, "the row link carries the id, never the e-mail");
  assert.doesNotMatch(page, /hrefWith\(\{[^}]*email/, "no e-mail in any built link");
  assert.match(page, /keep=\{\{ u: account\.id, \.\.\.\(q \? \{ q \} : \{\}\) \}\}/, "the reveal keeps the selected account");
  assert.match(page, /\{T2\.backToList\}/);
  assert.match(page, /\{q && page === 1 && sellers\.hasNext && <p className="text-xs text-fg-secondary">\{T2\.firstResults\}<\/p>\}/);
  assert.match(page, /key: row\.userId/, "row keys are ids, never IPs");
});

// ------------------------------------------------------------------------------------------------- texts
test("DEVICES-2 texts: N1-N11 + N15 exactly as approved (N2, N9, N10 in the owner's wording)", () => {
  assert.deepEqual({ ...DEVICES_2_TEXT, moreStores: DEVICES_2_TEXT.moreStores(4) }, {
    searchLabel: "Satıcını axtarın: e-poçt, satıcı adı və ya mağaza adı",
    searchHint: "Sözün istənilən hissəsini yazın. Müştəri hesabı üçün tam e-poçtu yazın.",
    columnOpenDevices: "Açıq cihazlar",
    noMatch: "Uyğun satıcı tapılmadı.",
    noSellers: "Satıcı hesabı yoxdur.",
    firstResults: "İlk 20 nəticə göstərilir. Daha dəqiq yazın.",
    backToList: "← Satıcı siyahısı",
    unknownTime: "məlum deyil",
    moreStores: "+4 mağaza",
    activityNote: "Son fəaliyyət 5 dəqiqəyə qədər gec göstərilə bilər. Satıcı paneli açıq olanda özü yenilənir.",
    unknownDeviceNote: "«Naməlum cihaz» cihaz qeydi başlamazdan əvvəlki girişdir. Növbəti istifadədə brauzer və IP yazılacaq.",
    stateExpired: "Müddəti bitib",
  });
  assert.equal(SELLER_PAGE_SIZE, 20, "N6 says 20");
});

test("DEVICES-2 texts: reused texts are the existing ones, unchanged", () => {
  assert.deepEqual(DEVICES_2_REUSED, { sellers: "Satıcılar", seller: "Satıcı", email: "E-poçt", stores: "Mağazalar", previous: "Əvvəlki", next: "Növbəti", pages: "Səhifələr", ipFull: "IP" });
  const vendors = read("app/admin/_sections/vendors.tsx");
  for (const text of ['title="Satıcılar"', 'label:"Satıcı"', 'label:"E-poçt"', 'label:"Mağazalar"']) assert.ok(vendors.includes(text), text);
  const audit = read("app/admin/security-center/audit/page.tsx");
  for (const text of ['aria-label="Səhifələr"', ">Əvvəlki</Link>", ">Növbəti</Link>"]) assert.ok(audit.includes(text), text);
  assert.match(read("app/admin/security-center/logins/page.tsx"), /"Cihaz", "IP", "Vəziyyət"/);
});

test("DEVICES-2 N9/N10/N15: notes on the admin tab (N10 only when an unnamed device is listed); expired state on both pages", () => {
  const page = read("app/admin/security-center/devices/page.tsx");
  assert.match(page, /\{devices\.some\(\(device\) => !device\.label\) && <p [^>]*>\{T2\.unknownDeviceNote\}<\/p>\}/);
  assert.match(page, /<p className="text-xs leading-5 text-fg-secondary">\{T2\.activityNote\}<\/p>/);
  assert.match(page, /expired: \{ tone: "neutral", label: T2\.stateExpired \}/);
  assert.match(read("components/seller-devices.tsx"), /expired: \{ tone: "neutral", label: T2\.stateExpired \}/);
  // The block button still shows for an expired device (blocking stops a later login from that browser).
  assert.match(read("components/admin-user-devices-actions.tsx"), /\{device\.state !== "blocked" && device\.blockable && device\.sessionId && <button/);
  const devices = groupDevices([
    session(1, { deviceHash: HASH_A, expiresAt: ago(1) }),
    session(2, { deviceHash: HASH_B, revokedAt: ago(2), expiresAt: later(1) }),
    session(3, { deviceHash: "c".repeat(64), createdAt: ago(900), revokedAt: ago(800) }),
    session(4, { deviceHash: "c".repeat(64), createdAt: ago(100), expiresAt: ago(1) }),
  ], [], NOW, null);
  assert.deepEqual(Object.fromEntries(devices.map((device) => [device.sessionId, device.state])), { [uuid(1)]: "expired", [uuid(2)]: "closed", [uuid(4)]: "expired" }, "the newest session decides");
});
