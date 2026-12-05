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
  assert.deepEqual({ state: b.state, last: b.lastActive }, { state: "closed", last: ago(50) });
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
  assert.match(page, /full \? "IP" : T\.columnIp/);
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
  assert.match(jobs, /await applyRetention\(tx, now\);\r?\n\s+await clearOldSessionIps\(tx, now\);\r?\n\s+return true;/, "inside the locked maintenance transaction");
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
