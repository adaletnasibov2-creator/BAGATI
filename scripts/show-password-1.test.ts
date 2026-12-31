// SHOW-PASSWORD-1: every password field of the site is the shared PasswordInput with the show/hide button.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HIDE_PASSWORD_LABEL, PasswordInput, SHOW_PASSWORD_LABEL } from "../components/password-input";
import { Input } from "../components/ui/field";

(globalThis as { React?: typeof React }).React = React;
const h = React.createElement;
const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r?\n/g, "\n");
const SHARED = "components/password-input.tsx";

/** Fields written with the shared `Input` of ui/field, which renders PasswordInput for type="password". */
const VIA_INPUT: Record<string, string[]> = {
  "components/login-form.tsx": ["login-password"],
  "components/register-form.tsx": ["register-password"],
  "components/reset-password-form.tsx": ["reset-password", "reset-password-confirm"],
  "components/password-change-form.tsx": ["password-change-current", "password-change-new"],
  "components/google-link-form.tsx": ["google-link-password"],
  "components/vendor-login-form.tsx": ["vendor-login-password"],
  "components/vendor-api-keys.tsx": ["seller-api-password"],
};
/** Fields that use PasswordInput directly (their own look). */
const DIRECT: Record<string, string[]> = {
  "components/admin-login-form.tsx": ["admin-login-password"],
  "components/admin-staff-setup.tsx": ["staff-setup-password", "staff-setup-again"],
  "components/admin-two-factor-enrollment.tsx": ["two-factor-setup-password"],
  "components/admin-two-factor-settings.tsx": ["two-factor-disable-password"],
  "components/vendor-register-form.tsx": ["vendor-register-password"],
};
/** The generic admin form: its `type:"password"` fields (app/admin/_sections/vendors-new.tsx). */
const GENERIC = "components/admin-mutation-form.tsx";

const tsx = ["app", "components"].flatMap((folder) => (readdirSync(join(root, folder), { recursive: true }) as string[])
  .map((name) => `${folder}/${name.replace(/\\/g, "/")}`)).filter((path) => path.endsWith(".tsx"));

test("every listed field uses the shared component", () => {
  for (const [path, ids] of Object.entries(VIA_INPUT)) {
    const source = read(path);
    assert.match(source, /import \{[^}]*\bInput\b[^}]*\} from "@\/components\/ui\/field";/, path);
    const found = [...source.matchAll(/<Input id="([^"]+)"[^\n]*? type="password"/g)].map((match) => match[1]);
    assert.deepEqual(found, ids, path);
  }
  for (const [path, ids] of Object.entries(DIRECT)) {
    const source = read(path);
    assert.match(source, /import \{ PasswordInput \} from "@\/components\/password-input";/, path);
    assert.deepEqual([...source.matchAll(/<PasswordInput id="([^"]+)"/g)].map((match) => match[1]), ids, path);
    for (const id of ids) assert.match(source, new RegExp(`<label htmlFor="${id}">`), `${path}: the label is not around the button`);
  }
  const generic = read(GENERIC);
  assert.match(generic, /field\.type==="password"\?<div [\s\S]*?<label htmlFor=\{`\$\{formId\}-\$\{field\.name\}`\}>\{field\.label\}<\/label><PasswordInput /);
  assert.match(read("components/ui/field.tsx"), /type === "password" \? <PasswordInput \{\.\.\.control\} \/> : <input \{\.\.\.control\} type=\{type\} \/>/);
});

test("no other file has a password field, and none has a plain <input type=\"password\">", () => {
  const known = new Set([...Object.keys(VIA_INPUT), ...Object.keys(DIRECT), GENERIC, "components/ui/field.tsx"]);
  assert.ok(tsx.length > 200, "the scan sees the whole site");
  for (const path of tsx) {
    if (path === SHARED) continue;
    const source = read(path);
    assert.doesNotMatch(source, /<input\b(?:(?!\/>)[\s\S])*?type=(?:"password"|'password'|\{["']password["']\})/, path);
    if (/type=["']password["']|<PasswordInput\b/.test(source)) assert.ok(known.has(path), `${path}: add the new password field to this test`);
  }
});

test("hidden by default; the button never submits and has its name and state", () => {
  assert.equal(SHOW_PASSWORD_LABEL, "Şifrəni göstər");
  assert.equal(HIDE_PASSWORD_LABEL, "Şifrəni gizlət");
  const html = renderToStaticMarkup(h(PasswordInput, { id: "p", name: "password", autoComplete: "current-password", required: true, minLength: 12, className: "px-4" }));
  const [input] = html.match(/<input[^>]*>/)!;
  const [button] = html.match(/<button[^>]*>/)!;
  for (const part of ['type="password"', 'id="p"', 'name="password"', 'autoComplete="current-password"', 'required=""', 'minLength="12"', 'spellCheck="false"']) assert.ok(input.includes(part), `${part} in ${input}`);
  assert.match(input, /class="[^"]*px-4 w-full pr-12 /, "text never runs under the button; the field never gets wider than its card");
  for (const part of ['type="button"', 'aria-pressed="false"', `aria-label="${SHOW_PASSWORD_LABEL}"`]) assert.ok(button.includes(part), `${part} in ${button}`);
  assert.match(button, /class="[^"]*\bh-11 w-11\b[^"]*focus-visible:outline-focus/, "44 x 44 px and a visible focus ring");
  assert.ok(html.indexOf("<input") < html.indexOf("<button"), "Tab: the field, then its button");
  assert.match(html, /<svg aria-hidden="true"/);
});

test("the shown state: same focus and caret, both labels, hidden again on submit and on leaving", () => {
  const source = read(SHARED);
  assert.match(source, /type=\{visible \? "text" : "password"\}/);
  assert.match(source, /aria-pressed=\{visible\}\n\s*aria-label=\{visible \? HIDE_PASSWORD_LABEL : SHOW_PASSWORD_LABEL\}/);
  assert.match(source, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}/);
  assert.match(source, /setSelectionRange\(kept\.start, kept\.end, kept\.direction\)/);
  assert.match(source, /addEventListener\("submit", hide\)/);
  assert.match(source, /addEventListener\("pagehide", leave\)/);
  assert.match(source, /if \(submitting\) \{ change\(false\); return; \}/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|document\.cookie|lucide/);
});

test("ui/field Input: only type=\"password\" gets the button; hint and error stay tied to the field", () => {
  const password = renderToStaticMarkup(h(Input, { id: "a", label: "A", hint: "H", error: "E", type: "password" }));
  assert.match(password, /<label for="a"[^>]*>A<\/label><span[^>]*data-password-input=""><input/);
  assert.match(password, /aria-invalid="true" aria-describedby="a-hint a-error"/);
  for (const type of ["text", "email", undefined]) assert.doesNotMatch(renderToStaticMarkup(h(Input, { id: "a", label: "A", type })), /<button|data-password-input/);
});
