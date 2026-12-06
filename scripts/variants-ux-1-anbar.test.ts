/** VARIANTS-UX-1 stage B (A1): the "Anbar qalığı" page follows the rule of lib/stock-changes.ts (sold stock does not come back). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { changedStock } from "../lib/stock-changes";
import { updateStockRow } from "../lib/vendor-stock-update";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
function shop(quantity: number, reserved = 0) {
  const row = { id: "inv-1", quantity, reserved, lowStockThreshold: 5 }, history: Record<string, unknown>[] = [], steps: string[] = [];
  const tx = {
    $queryRaw: async () => { steps.push("lock"); return []; },
    inventory: {
      findUnique: async ({ where }: { where: { id: string } }) => { steps.push("read"); return where.id === row.id ? { ...row } : null; },
      update: async ({ data }: { data: Partial<typeof row> }) => { steps.push("write"); Object.assign(row, data); return { ...row }; },
    },
    inventoryAdjustment: { create: async ({ data }: { data: Record<string, unknown> }) => { history.push(data); return data; } },
  };
  const save = (typed: number, shown: number, lowStockThreshold = 5) => updateStockRow(tx as never, { inventoryId: "inv-1", actorUserId: "seller-1", reason: "Yeni mal gəldi", lowStockThreshold, ...changedStock(typed, shown) });
  return { row, history, steps, tx, save };
}

test("only the warning level is changed after a sale 7 -> 4: the stock stays 4, no history line", async () => {
  const s = shop(4);
  await s.save(7, 7, 2);
  assert.deepEqual([s.row.quantity, s.row.lowStockThreshold, s.history], [4, 2, []]);
  assert.deepEqual(s.steps, ["lock", "read", "write"], "read under the row lock");
});

test("a changed stock: saved with one history line; after a sale of the same row nothing is saved (V21)", async () => {
  const ok = shop(7);
  await ok.save(20, 7);
  assert.equal(ok.row.quantity, 20);
  assert.deepEqual(ok.history, [{ inventoryId: "inv-1", actorUserId: "seller-1", delta: 13, previousQuantity: 7, newQuantity: 20, reason: "Yeni mal gəldi" }]);
  const sold = shop(4);
  await assert.rejects(sold.save(20, 7, 1), /^Error: STOCK_CHANGED$/);
  assert.deepEqual([sold.row.quantity, sold.row.lowStockThreshold, sold.history, sold.steps], [4, 5, [], ["lock", "read"]]);
});

test("the other refusals are the same; a page opened before this change (no seenQuantity) saves as before", async () => {
  await assert.rejects(shop(7, 5).save(3, 7), /STOCK_BELOW_RESERVED/);
  const gone = shop(7);
  await assert.rejects(updateStockRow(gone.tx as never, { inventoryId: "other", actorUserId: "seller-1", reason: "xx", quantity: 1 }), /INVENTORY_NOT_FOUND/);
  const old = shop(4);
  await updateStockRow(old.tx as never, { inventoryId: "inv-1", actorUserId: "seller-1", reason: "xx", quantity: 9 });
  assert.equal(old.row.quantity, 9);
});

test("page and route: changedStock with the shown number; 409 with V21; an empty stock is still stopped on the page", () => {
  const panel = read("components/vendor-inventory-panel.tsx"), route = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.ok(panel.includes("body: JSON.stringify({ id: row.id, ...changedStock(quantity, row.quantity), lowStockThreshold, reason })"));
  assert.ok(panel.indexOf("if (quantity === null) return fail(") < panel.indexOf("changedStock(quantity, row.quantity)"));
  assert.ok(route.includes('if(error instanceof Error&&error.message==="STOCK_CHANGED")return NextResponse.json({error:VARIANTS_UX_TEXT.stockChanged},{status:409});'));
  assert.ok(route.includes("const item=await db.$transaction((tx:Prisma.TransactionClient)=>updateStockRow(tx,{inventoryId:prior.id,actorUserId:access.user.id,...stock}));"));
});
