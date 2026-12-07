/**
 * CLEANUP-2 (December): after a photo import the wizard asks the server to delete its uploads that no product uses. The photos
 * in use used to come back as 409, red in the browser console; now 200 {deleted: false}. What is deleted did not change.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { handleAdminStoreAssetDelete, type AdminStoreAssetDeps } from "../lib/admin-store-assets";
import { asksUnusedOnly, removeUnusedUploads } from "../lib/unused-uploads";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

test("the wizard asks for every uploaded photo, one after another, with unusedOnly; a failed call does not stop the rest", async () => {
  const calls: Array<[string, string | undefined, unknown]> = [];
  let open = 0;
  const send = (async (url: string, init?: RequestInit) => {
    assert.equal(open++, 0, "one at a time, as before");
    await new Promise((done) => setImmediate(done));
    open--;
    calls.push([url, init?.method, JSON.parse(String(init?.body))]);
    if (calls.length === 1) throw new Error("offline");
    return new Response(null, { status: 503 });
  }) as typeof fetch;
  await removeUnusedUploads("/api/x/assets", ["a", "b", "c"], send);
  assert.deepEqual(calls, ["a", "b", "c"].map((url) => ["/api/x/assets", "DELETE", { url, unusedOnly: true }]));
  const wizard = read("components/vendor-import.tsx");
  assert.equal(wizard.match(/removeUnusedUploads\((?:`\/api\/vendor\/\$\{encodeURIComponent\(storeId\)\}\/assets`|assetsUrl!?), uploadedUrls\);/g)?.length, 4, "after and on failure, seller and admin");
  assert.doesNotMatch(wizard, /method: "DELETE"[^\n]*JSON\.stringify\(\{ url/);
});

test("only a real true counts as unusedOnly", () => {
  assert.equal(asksUnusedOnly({ url: "a", unusedOnly: true }), true);
  for (const body of [null, undefined, "unusedOnly", [], {}, { unusedOnly: "true" }, { unusedOnly: 1 }, { unusedOnly: false }]) assert.equal(asksUnusedOnly(body), false, JSON.stringify(body));
});

const URL_OF_STORE = "/uploads/vendors/store-1/0f3c2a1b-1111-4222-8333-444455556666.png";
async function adminDelete(body: Record<string, unknown>, used: boolean) {
  const log: string[] = [];
  const deps = {
    requireAdmin: async () => ({ id: "admin-1" }), csrf: () => null, allow: () => true, storeExists: async () => true, activeDriver: () => "local",
    isReferenced: async () => { log.push("checked"); return used; },
    audited: async (_row: unknown, work: () => Promise<unknown>) => { log.push("audit"); return work(); },
    storage: () => ({ save: async () => { throw new Error("no upload here"); }, delete: async () => { log.push("deleted"); } }),
  } as unknown as AdminStoreAssetDeps;
  const response = await handleAdminStoreAssetDelete(new Request("http://localhost/x", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), "store-1", deps);
  return { status: response.status, answer: await response.json() as unknown, log };
}

test("admin route: a photo in use is never deleted; with unusedOnly that is 200 {deleted:false}, without it still 409", async () => {
  assert.deepEqual(await adminDelete({ url: URL_OF_STORE, unusedOnly: true }, true), { status: 200, answer: { deleted: false }, log: ["checked"] });
  assert.deepEqual(await adminDelete({ url: URL_OF_STORE }, true), { status: 409, answer: { error: "İstifadə olunan şəkli əvvəlcə mağaza və məhsul məlumatlarından çıxarın" }, log: ["checked"] });
  for (const body of [{ url: URL_OF_STORE, unusedOnly: true }, { url: URL_OF_STORE }]) assert.deepEqual(await adminDelete(body, false), { status: 200, answer: { deleted: true }, log: ["checked", "audit", "deleted"] });
  // Another store's photo is refused before anything else, with or without the flag.
  assert.equal((await adminDelete({ url: URL_OF_STORE.replace("store-1", "store-2"), unusedOnly: true }, true)).status, 404);
});

test("seller route: the same order - the three usage checks, then the kept answer, then the old 409, then the delete", () => {
  const route = read("app/api/vendor/[storeId]/assets/route.ts"), del = route.slice(route.indexOf("export async function DELETE"));
  const order = [
    "isStorefrontAssetReferenced(access.storeId, url),", "prisma.product.findFirst({ where: { images: { has: url } }", "prisma.productVariant.findFirst({ where: { images: { has: url } }",
    "const referenced = Boolean(storeReference || productReference || variantReference);",
    "if (referenced && asksUnusedOnly(body)) return NextResponse.json({ deleted: false });",
    'if (referenced) return NextResponse.json({ error: "İstifadə olunan şəkli silməzdən əvvəl onu məhsuldan və mağaza profilindən çıxarın" }, { status: 409 });',
    ".delete(access.storeId, key);",
  ].map((text) => del.indexOf(text));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), order.join());
});
