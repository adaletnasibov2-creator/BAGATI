/**
 * PUBLISH-REHEARSAL-1 P2: when "Hazır qaralamaları yayımla" fails (transaction timeout, database error), the route
 * writes exactly one log line with the store id and the error NAME only (never the message), and the admin answer is
 * unchanged (500, existing text). No database: in-memory deps.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { handlePublishStoreDrafts, type PublishDraftsRouteDeps } from "../lib/admin-store-publish-drafts";

function deps(transaction: PublishDraftsRouteDeps["transaction"]): PublishDraftsRouteDeps {
  return { requireAdmin: async () => ({ id: "admin-1" }), csrf: () => null, allow: () => true, transaction, onPublished: () => undefined };
}

async function withCapturedErrors(run: () => Promise<Response>) {
  const lines: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { lines.push(args); };
  try { return { response: await run(), lines }; } finally { console.error = original; }
}

test("P2: a failed publish logs one line with store id and error name only; the answer is unchanged", async () => {
  class PrismaClientKnownRequestError extends Error { name = "PrismaClientKnownRequestError"; }
  const { response, lines } = await withCapturedErrors(() => handlePublishStoreDrafts("store-1", deps(async () => {
    throw new PrismaClientKnownRequestError("Transaction already closed: buyer@example.invalid +994501234567");
  })));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Qaralama məhsulları yoxlamaq mümkün olmadı." });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].length, 1);
  const logged = String(lines[0][0]);
  assert.deepEqual(JSON.parse(logged), { event: "admin_store_publish_drafts_failed", storeId: "store-1", error: "PrismaClientKnownRequestError" });
  assert.ok(!/Transaction already closed|@|994/.test(logged), "the error message must not be logged");
});

test("P2: a non-Error throw logs its type, not its value", async () => {
  const { response, lines } = await withCapturedErrors(() => handlePublishStoreDrafts("store-2", deps(async () => { throw "plain string value"; })));
  assert.equal(response.status, 500);
  assert.deepEqual(JSON.parse(String(lines[0][0])), { event: "admin_store_publish_drafts_failed", storeId: "store-2", error: "string" });
});

test("P2: success, refusals and not-found write no error line", async () => {
  const done = await withCapturedErrors(() => handlePublishStoreDrafts("store-1", deps(async () => ({ kind: "DONE", products: { totalDrafts: 0, published: [], skipped: [] } }) as never)));
  assert.equal(done.response.status, 200);
  const notFound = await withCapturedErrors(() => handlePublishStoreDrafts("store-1", deps(async () => ({ kind: "NOT_FOUND" }) as never)));
  assert.equal(notFound.response.status, 404);
  const badId = await withCapturedErrors(() => handlePublishStoreDrafts("bad id!", deps(async () => { throw new Error("never"); })));
  assert.equal(badId.response.status, 422);
  assert.equal(done.lines.length + notFound.lines.length + badId.lines.length, 0);
});
