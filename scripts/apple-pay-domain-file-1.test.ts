/**
 * APPLE-PAY-DOMAIN-FILE-1: the Apple Pay domain verification file from Epoint, served by Next.js from public/ at
 * https://shopbagati.com/.well-known/apple-developer-merchantid-domain-association.txt (plain 200, no redirect, no login).
 * The file is kept byte for byte: pinned sha256, CRLF line endings as delivered, Git never converts it (.gitattributes).
 * Pure: no database, no network.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { isStaticAssetPath } from "../lib/static-asset-paths";
import { isMaintenanceExempt } from "../lib/maintenance";
import { canonicalHostRedirectUrl } from "../lib/host-policy";

const ROOT = join(__dirname, "..");
const URL_PATH = "/.well-known/apple-developer-merchantid-domain-association.txt";
const FILE = join(ROOT, "public", ".well-known", "apple-developer-merchantid-domain-association.txt");
/** The owner's original as received from Epoint (sha256 printed in the task report). */
const PINNED_SHA256 = "d4cc111b822002784c5fcc5830095ce346d517265ae31ecab2dc00b233c593ef";
/** The owner's copy on this machine; compared when present (other machines skip that comparison). */
const OWNER_SOURCE = "C:/Users/Lenovo/Desktop/apple-merchantid.txt.txt";

test("the file exists byte for byte: size, pinned sha256, and the same bytes as the owner's source when present", () => {
  assert.ok(existsSync(FILE), "public/.well-known/apple-developer-merchantid-domain-association.txt exists");
  const bytes = readFileSync(FILE);
  assert.equal(bytes.length, 5744);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), PINNED_SHA256);
  if (existsSync(OWNER_SOURCE)) assert.ok(bytes.equals(readFileSync(OWNER_SOURCE)), "identical to the owner's source file");
});

test("line endings and encoding are exactly as delivered (no BOM, ASCII, CR only as part of CRLF, same count as the source)", () => {
  const bytes = readFileSync(FILE);
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "no BOM");
  assert.ok(bytes.every((byte) => byte < 0x80), "ASCII only");
  const text = bytes.toString("latin1");
  const crlf = (text.match(/\r\n/g) ?? []).length;
  assert.equal((text.match(/\r/g) ?? []).length, crlf, "every CR belongs to a CRLF");
  assert.equal((text.match(/\n/g) ?? []).length, crlf, "every LF belongs to a CRLF");
  assert.equal(crlf, 74, "74 line breaks, CRLF, as in the source");
  assert.ok(text.endsWith("\r\n"), "ends with the source's final CRLF");
  if (existsSync(OWNER_SOURCE)) {
    const source = readFileSync(OWNER_SOURCE);
    assert.equal(bytes.includes(0x0d), source.includes(0x0d), "CR present exactly when the source has CR");
  }
});

test("Git keeps the file as it is: a -text rule for exactly this path", () => {
  const attributes = readFileSync(join(ROOT, ".gitattributes"), "utf8");
  assert.match(attributes, /^public\/\.well-known\/apple-developer-merchantid-domain-association\.txt -text\r?$/m);
});

test("nothing in the app intercepts the URL: middleware skips it, maintenance exempts it, no host redirect on the apex", async () => {
  const { config } = await import("../middleware");
  assert.equal(config.matcher.length, 1);
  const matcher = new RegExp(`^${config.matcher[0]}$`);
  assert.equal(matcher.test(URL_PATH), false, "the middleware never runs for the file");
  assert.equal(isStaticAssetPath(URL_PATH), true, "listed as a static file (personalised headers never apply)");
  assert.equal(isMaintenanceExempt(URL_PATH), true, "reachable during maintenance as well");
  assert.equal(canonicalHostRedirectUrl(`https://shopbagati.com${URL_PATH}`, "shopbagati.com"), null, "no redirect on the apex host");
  // Only the real folder: lookalikes still go through the middleware.
  for (const path of ["/.well-knownx", "/well-known/x", "/products/.well-known/x"]) assert.equal(matcher.test(path), true, path);
});

test("next.config adds no redirect, rewrite or trailing-slash rule that could move the URL", () => {
  const nextConfig = readFileSync(join(ROOT, "next.config.ts"), "utf8");
  assert.doesNotMatch(nextConfig, /\b(redirects|rewrites)\s*\(|trailingSlash\s*:\s*true|basePath\s*:/);
});
