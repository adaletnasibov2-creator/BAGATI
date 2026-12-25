/**
 * VARIANTS-UX-1 commit 6: nothing is saved half-way by mistake. The behaviour itself (Enter, running uploads, a value typed
 * but not added, moving to the first wrong field) is checked in a real browser (stage B report); these checks keep the wiring.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isCodeMessage, OPTION_CHECK_TEXT, optionErrorField, type OptionRow } from "../lib/variant-form-check";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const FORMS = ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"];
const order = (source: string, ...parts: string[]) => parts.reduce((from, part) => { const at = source.indexOf(part, from); assert.ok(at >= from && at >= 0, part); return at + 1; }, 0);

test("server messages: about options -> the block; a taken code -> the block only when an option has a code; nothing without options", () => {
  const row = (sku: string | null): OptionRow => ({ options: { Ölçü: "S" }, isActive: true, sku });
  assert.equal(optionErrorField(OPTION_CHECK_TEXT.discount, [row(null)], true), "variants");
  assert.equal(optionErrorField(OPTION_CHECK_TEXT.code, [row("A-1")], true), "variants");
  assert.equal(optionErrorField(OPTION_CHECK_TEXT.code, [row(null)], true), "sku");
  assert.equal(optionErrorField("Məhsul və ya variant SKU-su həmin unikal sahədə artıq istifadə olunur", [row("A-1")], true), "variants");
  assert.equal(optionErrorField("PRO paketində maksimum 10 000 aktiv variant mümkündür.", [row(null)], true), "variants");
  assert.equal(optionErrorField(OPTION_CHECK_TEXT.code, [], false), null);
  assert.equal(optionErrorField("Brend tapılmadı", [row(null)], true), null);
  assert.deepEqual([isCodeMessage(OPTION_CHECK_TEXT.code), isCodeMessage(OPTION_CHECK_TEXT.discount)], [true, false]);
});

test("both forms: wait for uploads, add a typed value, then read the form; move to the first wrong field at the end", () => {
  for (const path of FORMS) {
    const source = read(path);
    order(source, "event.preventDefault();", "if (options.uploading || flushOptions.current?.() === false) return;", "new FormData(event.currentTarget)", "optionProblems(", "VARIANTS_FIX_2_TEXT.publishWithoutStock", "fetch(");
    assert.match(source, /void (submit|save)\(event\)\.finally\(\(\) => focusFirstProblem\(formRef\.current\)\);/, path);
    assert.equal(source.split("onUploading={options.onUploading}").length - 1, 2, `${path}: the product photos and the block`);
    assert.ok(source.includes("{VARIANTS_UX_TEXT.uploading}"), path);
    for (const button of source.match(/<button (type="submit" )?(name="intent" value="[^"]*" )?disabled=\{busy[^}]*\}/g) ?? []) assert.match(button, /options\.uploading/, `${path}: ${button}`);
  }
  // PHOTOS-VIEW-1 stage B: the upload queue tells it (+1 / -1 in every case: scripts/photos-view-1-upload.test.ts).
  assert.ok(read("components/vendor-image-uploader.tsx").includes("onBusy: (change) => latest.current.onUploading?.(change),"));
});

test("VARIANTS-FIX-2 T4 (instead of V22) refuses publishing only: the create button 'Yayımla' and the seller's status change to 'Aktiv'", () => {
  assert.ok(read(FORMS[0]).includes("if (shouldPublish && (variantsEnabled ? allOptionsZero(variants) : quantity === 0)) { setError(VARIANTS_FIX_2_TEXT.publishWithoutStock);"));
  assert.ok(read(FORMS[1]).includes('if (!admin && form.status === "ACTIVE" && data?.product?.status !== "ACTIVE" && (variantsEnabled ? allOptionsZero(variants) : quantity === 0)) { setError('));
});

test("both forms re-read themselves once, shortly after the last change (100 options stay quick)", () => {
  for (const path of FORMS) order(read(path), "window.clearTimeout(rereadTimer.current);", "rereadTimer.current = window.setTimeout(() => {", "readView(form);", "}, 80);");
});

test("the photo line: a success is only for the screen reader, a problem is shown; the focus stays in the step", () => {
  // PHOTOS-VIEW-1 stage B: both uploaders share these lines.
  const uploader = read("components/vendor-image-uploader.tsx");
  assert.ok(uploader.includes('{finished > 0 && <p role="status" className={line ? "sr-only" : "text-sm text-fg-secondary"}>'));
  assert.ok(uploader.includes('{notices.length > 0 && <div role="alert" data-photo-notices="" className="grid gap-1 text-sm font-medium text-danger">'));
  const block = read("components/vendor-variant-matrix-editor.tsx");
  // PRODUCT-FORM-SIMPLE-1: a third place, the other colours under the cards; each place has its own button.
  assert.ok(block.includes('{ colour: "options-other-colour", size: "options-other-size", extra: "options-add-colour" }') && block.includes("id={PLACE_BUTTON.extra}"));
  for (const place of ["size", "colour", "extra"]) assert.ok(block.includes(place === "size" ? 'keepFocus("size", colour)' : `keepFocus("${place}")`), place);
});

test("the block: Enter never submits (simple and advanced), it goes to the next stock field", () => {
  const block = read("components/vendor-variant-matrix-editor.tsx");
  assert.equal(block.split("onKeyDown={onBlockKey}").length - 1, 2);
  order(block, "function onBlockKey(", "event.preventDefault();", 'querySelectorAll<HTMLInputElement>("[data-stock-input]")', "next.focus(); next.select();");
});
