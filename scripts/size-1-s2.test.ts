/**
 * SIZE-1 S2: Category.requiresSize (migration, admin tick box Z1 + hint Z2, audit, cache) and the inheritance rule
 * (a subcategory needs a size when it or its parent is ticked). Old categories (requiresSize false) behave as before.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createCategory, createCategorySchema, updateCategory, updateCategorySchema } from "../lib/admin-category-service";
import { categoryIdRequiresSize, categoryRequiresSize, SIZE_1_TEXT } from "../lib/size-requirement";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

type Row = { id: string; name: string; slug: string; parentId: string | null; isActive: boolean; sortOrder: number; iconKey: string | null; imageUrl: string | null; requiresSize: boolean };

function fakeDb(rows: Row[]) {
  const audits: { action: string; entityId: string | null; metadata: unknown }[] = [];
  const creates: Record<string, unknown>[] = [];
  const state = { rows: rows.map((row) => ({ ...row })) };
  const tx = {
    $queryRaw: async () => [],
    category: {
      findUnique: async ({ where }: { where: { id: string } }) => { const row = state.rows.find((r) => r.id === where.id); return row ? { ...row } : null; },
      findMany: async ({ where }: { where?: { parentId?: string | null } }) => state.rows.filter((row) => !where || !("parentId" in where) || row.parentId === where.parentId).map((row) => ({ ...row })),
      // Like the database: a column not given gets its default (false).
      create: async ({ data }: { data: Omit<Row, "id" | "requiresSize"> & { requiresSize?: boolean } }) => { creates.push({ ...data }); const row = { id: `new-${state.rows.length}`, requiresSize: false, ...data } as Row; state.rows.push(row); return { ...row }; },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => { const row = state.rows.find((r) => r.id === where.id)!; Object.assign(row, data); return { ...row }; },
    },
    auditLog: { create: async ({ data }: { data: { action: string; entityId: string | null; metadata: unknown } }) => { audits.push(data); } },
  };
  const db = { $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) };
  return { db: db as never, state, audits, creates };
}

const base = (): Row[] => [
  { id: "geyim", name: "Geyim", slug: "geyim", parentId: null, isActive: true, sortOrder: 10, iconKey: null, imageUrl: null, requiresSize: false },
  { id: "kisi", name: "Kişi geyimi", slug: "kisi-geyimi", parentId: "geyim", isActive: true, sortOrder: 10, iconKey: null, imageUrl: null, requiresSize: false },
];

test("SIZE-1 S2: migration adds one boolean column, default false, idempotent, LF; schema default false", () => {
  const sql = read("prisma/migrations/20261204120000_category_requires_size/migration.sql");
  const statements = sql.split("\n").filter((line) => line.trim() && !line.startsWith("--"));
  assert.deepEqual(statements, ['ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "requiresSize" BOOLEAN NOT NULL DEFAULT false;']);
  assert.ok(!sql.includes("\r"), "LF only");
  const model = read("prisma/schema.prisma").replace(/\r\n/g, "\n").split("model Category {")[1].split("\n}")[0];
  assert.match(model, /\n\s+requiresSize Boolean @default\(false\)\n/);
});

test("SIZE-1 S2: a create without the tick writes and audits exactly as before (no requiresSize key)", async () => {
  const { db, audits, creates, state } = fakeDb(base());
  await createCategory(db, "admin", { name: "Qadın geyimi", parentId: "geyim" });
  assert.equal("requiresSize" in creates[0], false);
  assert.equal(state.rows.at(-1)!.requiresSize, false);
  assert.equal(audits[0].action, "CATEGORY_CREATE");
  assert.equal("requiresSize" in (audits[0].metadata as Record<string, unknown>), false);
  // The form always sends the box; false is the same as not sending it.
  const second = fakeDb(base());
  await createCategory(second.db, "admin", { name: "Uşaq geyimi", parentId: "geyim", requiresSize: false });
  assert.equal("requiresSize" in second.creates[0], false);
  assert.equal("requiresSize" in (second.audits[0].metadata as Record<string, unknown>), false);
});

test("SIZE-1 S2: a create with the tick stores it and records it in the CATEGORY_CREATE audit row", async () => {
  const { db, audits, state } = fakeDb(base());
  await createCategory(db, "admin", { name: "Ayaqqabı", requiresSize: true });
  assert.equal(state.rows.at(-1)!.requiresSize, true);
  assert.deepEqual((audits[0].metadata as Record<string, unknown>).requiresSize, true);
});

test("SIZE-1 S2: ticking / unticking is one CATEGORY_UPDATE audit row with before/after; same value writes nothing", async () => {
  const { db, audits, state } = fakeDb(base());
  await updateCategory(db, "admin", "geyim", { requiresSize: true });
  assert.equal(state.rows[0].requiresSize, true);
  assert.deepEqual(audits.at(-1), { actorId: "admin", action: "CATEGORY_UPDATE", entityType: "Category", entityId: "geyim", metadata: { before: { requiresSize: false }, after: { requiresSize: true } } });
  await updateCategory(db, "admin", "geyim", { requiresSize: true });
  assert.equal(audits.length, 1, "unchanged value: no write, no audit");
  await updateCategory(db, "admin", "geyim", { requiresSize: false });
  assert.deepEqual(audits.at(-1)!.metadata, { before: { requiresSize: true }, after: { requiresSize: false } });
  // The subcategory's own value never changes when the parent is ticked.
  assert.equal(state.rows[1].requiresSize, false);
});

test("SIZE-1 S2: the admin schemas accept only a boolean", () => {
  assert.equal(updateCategorySchema.safeParse({ requiresSize: "yes" }).success, false);
  assert.equal(createCategorySchema.safeParse({ name: "Ab", requiresSize: 1 }).success, false);
  assert.equal(updateCategorySchema.safeParse({ requiresSize: true }).success, true);
});

test("SIZE-1 S2: inheritance parent -> child; nothing ticked = no rule", () => {
  assert.equal(categoryRequiresSize(null), false);
  assert.equal(categoryRequiresSize({ requiresSize: false, parent: null }), false);
  assert.equal(categoryRequiresSize({ requiresSize: false, parent: { requiresSize: false } }), false);
  assert.equal(categoryRequiresSize({ requiresSize: true, parent: null }), true);
  assert.equal(categoryRequiresSize({ requiresSize: false, parent: { requiresSize: true } }), true, "child of a ticked parent");
  const rows = [
    { id: "geyim", parentId: null, requiresSize: true },
    { id: "kisi", parentId: "geyim", requiresSize: false },
    { id: "ev", parentId: null, requiresSize: false },
    { id: "metbex", parentId: "ev", requiresSize: false },
    { id: "kitab", parentId: null },
  ];
  assert.equal(categoryIdRequiresSize(rows, "kisi"), true);
  assert.equal(categoryIdRequiresSize(rows, "geyim"), true);
  assert.equal(categoryIdRequiresSize(rows, "metbex"), false);
  assert.equal(categoryIdRequiresSize(rows, "kitab"), false, "a row without the field (old data) needs no size");
  assert.equal(categoryIdRequiresSize(rows, ""), false);
  assert.equal(categoryIdRequiresSize(rows, "missing"), false);
});

test("SIZE-1 S2: admin screen has Z1 + Z2, sends requiresSize only when changed; edits go through the cache-invalidating wrapper", () => {
  assert.equal(SIZE_1_TEXT.categoryRequiresSize, "Ölçü tələb olunur");
  assert.equal(SIZE_1_TEXT.categoryRequiresSizeHint, "Bu kateqoriyada məhsul yalnız hər variantın ölçüsü göstərildikdə yayımlanır. Alt kateqoriyalara da aiddir.");
  const manager = read("components/admin-category-manager.tsx");
  assert.match(manager, /\{SIZE_1_TEXT\.categoryRequiresSize\}/);
  assert.match(manager, /\{SIZE_1_TEXT\.categoryRequiresSizeHint\}/);
  assert.match(manager, /if \(body\.requiresSize !== current\.requiresSize\) changes\.requiresSize = body\.requiresSize;/);
  assert.match(manager, /checked=\{inherited \|\| requiresSize\} disabled=\{inherited\}/);
  assert.match(read("app/admin/_sections/categories.tsx"), /requiresSize: true, _count/);
  const route = read("app/api/admin/category-tree/[categoryId]/route.ts");
  assert.match(route, /requireRole\("ADMIN"\)/);
  assert.match(route, /runCategoryAdmin\(request, "admin_category_update", \(body\) => updateCategory\(/);
  assert.match(read("lib/admin-category-route.ts"), /invalidatePublicCategoryCache\(\);/);
});
