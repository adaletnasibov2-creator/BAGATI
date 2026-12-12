/**
 * FIRST-DAY-1: store web addresses. Azerbaijani letters are written with latin ones, a taken address gets an ending, and
 * nothing recomputes the address of a store that already exists.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { freeStoreSlug, STORE_SLUG_SUGGESTION_MAX, storeSlug } from "../lib/store-slug";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
/** The rule the seller profile route accepts (app/api/vendor/[storeId]/[section]/route.ts). */
const ACCEPTED = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

test("every Azerbaijani letter has a latin one, in both cases", () => {
  for (const [letter, latin] of [["ə", "e"], ["Ə", "e"], ["ı", "i"], ["I", "i"], ["i", "i"], ["İ", "i"], ["ö", "o"], ["Ö", "o"], ["ü", "u"], ["Ü", "u"], ["ğ", "g"], ["Ğ", "g"], ["ş", "s"], ["Ş", "s"], ["ç", "c"], ["Ç", "c"]]) {
    assert.equal(storeSlug(letter), latin, letter);
  }
});

test("real store names", () => {
  for (const [name, slug] of [["Gəncə", "gence"], ["Aysel Zərgərlik", "aysel-zergerlik"], ["İŞIQLI ÇÖRƏK", "isiqli-corek"], ["Uşaq Dünyası №1", "usaq-dunyasi-no1"], ["  Gül & Butik  ", "gul-butik"], ["baki-moda", "baki-moda"], ["Əli", "eli"]]) {
    assert.equal(storeSlug(name), slug, name);
    assert.match(storeSlug(name), ACCEPTED, name);
  }
  // The same letters typed as letter + separate mark.
  assert.equal(storeSlug("Gül Şirniyyat".normalize("NFD")), "gul-sirniyyat");
});

test("nothing unsafe survives; a name without usable letters is empty (the callers then use \"magaza\")", () => {
  for (const value of ["../../admin", "<script>alert(1)</script>", "a?b=c#d", "a%2Fb", "x@y.z", "a\nb"]) assert.match(storeSlug(value), ACCEPTED, value);
  for (const value of ["", "   ", "---", "магазин", "!!!"]) assert.equal(storeSlug(value), "", JSON.stringify(value));
});

test("the length limit never leaves a hyphen at the end", () => {
  const long = storeSlug(`${"a".repeat(59)} bcd`, STORE_SLUG_SUGGESTION_MAX);
  assert.equal(long, "a".repeat(59));
  assert.equal(storeSlug("ə".repeat(200), STORE_SLUG_SUGGESTION_MAX).length, 60);
});

test("a free address is kept; a taken one gets an ending; two names that fold to the same text stay apart", async () => {
  assert.equal(await freeStoreSlug("gence", async () => false), "gence");
  const taken = new Set<string>();
  const create = async (name: string) => { const slug = await freeStoreSlug(storeSlug(name), async (candidate) => taken.has(candidate)); assert.ok(!taken.has(slug)); taken.add(slug); return slug; };
  assert.equal(await create("Gəncə"), "gence");
  const second = await create("Gence"), third = await create("GƏNCƏ");
  assert.match(second, /^gence-[0-9a-f]{8}$/); assert.match(third, /^gence-[0-9a-f]{8}$/);
  assert.equal(taken.size, 3);
  for (const slug of taken) assert.match(slug, ACCEPTED);
});

test("the ending is drawn again while it is taken, with a bounded number of looks", async () => {
  const endings = ["one", "two"]; let looks = 0;
  assert.equal(await freeStoreSlug("a", async (slug) => { looks += 1; return slug === "a" || slug === "a-one"; }, () => endings.shift()!), "a-two");
  assert.equal(looks, 3);
  looks = 0;
  await freeStoreSlug("a", async () => { looks += 1; return true; });
  assert.equal(looks, 5, "then the unique index refuses the insert (P2002, existing message)");
});

test("every place that creates a store uses the shared rule; the old letter-dropping copies are gone", () => {
  for (const path of ["app/api/vendor/stores/route.ts", "app/api/admin/vendors/route.ts", "app/api/admin/[...resource]/route.ts", "components/vendor-store-create-form.tsx", "components/vendor-store-profile-editor.tsx"]) assert.match(read(path), /from "@\/lib\/store-slug"/, path);
  for (const path of ["app/api/vendor/stores/route.ts", "app/api/admin/vendors/route.ts", "components/vendor-store-create-form.tsx"]) assert.doesNotMatch(read(path), /normalize\("NFKD"\)/, path);
  assert.match(read("app/api/vendor/stores/route.ts"), /error\.code === "P2002"\) return NextResponse\.json\(\{ error: "Bu mağaza adı üçün unikal ünvan yaradıla bilmədi\. Başqa ad sınayın\." \}, \{ status: 409 \}\)/);
  assert.match(read("app/api/admin/vendors/route.ts"), /slug: `\$\{base\}-\$\{crypto\.randomUUID\(\)\.slice\(0, 8\)\}`/, "admin-created stores keep their random ending");
  assert.match(read("prisma/schema.prisma"), /model Store \{[\s\S]*?\n\s+slug\s+String\s+@unique/);
});

test("existing stores keep their address: the profile starts from the saved one and saves only what the seller typed", () => {
  const editor = read("components/vendor-store-profile-editor.tsx");
  assert.match(editor, /const \[storeSlug,setStoreSlug\]=useState\(store\.slug\);/);
  assert.equal(editor.match(/setStoreSlug\(/g)?.length, 1, "changed only by typing in the address field");
  const route = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.match(route, /if\(d\.slug!==undefined&&d\.slug!==owned\.slug\)\{\n\s*const slugInUse=/, "a taken address is still refused");
  assert.doesNotMatch(route, /store-slug/);
});
