/**
 * FIRST-DAY-1: the seller's import pages. No English fallback text in the wizard.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");

test("import wizard: the three English fallbacks became the existing \"Əməliyyat alınmadı.\"", () => {
  const wizard = read("components/vendor-import.tsx");
  assert.doesNotMatch(wizard, /Import action failed|Import processing failed/);
  assert.equal(wizard.match(/"Əməliyyat alınmadı\."/g)?.length, 3);
  // Every fallback text the wizard can show (after `||`, `:` or `??`, or thrown) has an Azerbaijani letter.
  const shown = [...wizard.matchAll(/(?:\|\||\?\?|message :) "([^"]{8,})"/g)].map(([, text]) => text).filter((text) => / /.test(text));
  assert.ok(shown.length >= 10, `found ${shown.length}`);
  for (const text of shown) assert.match(text, /[əğıöşüçƏĞİÖŞÜÇ]/, text);
});
