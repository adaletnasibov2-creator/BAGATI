/**
 * EPOINT-FIX-1: the customer's way back from the bank and the proof of payment. Code only; Epoint stays off.
 * No network and no database (fakes only).
 * (G2) the order page's login link keeps that order and its payment-return check, never an open redirect.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { orderPageLoginPath, orderPageNextPath } from "../lib/order-page-login";
import { safeOAuthNextPath } from "../lib/google-oauth";

const read = (path: string) => readFileSync(path, "utf8");

test("(G2) a signed-out return from the bank keeps the order and the payment-return check", () => {
  assert.equal(orderPageNextPath("cmorder1", {}), "/orders/cmorder1");
  assert.equal(orderPageNextPath("cmorder1", { payment: "return" }), "/orders/cmorder1?payment=return");
  assert.equal(orderPageNextPath("cmorder1", { payment: "return", store: "cmstore_2-x" }), "/orders/cmorder1?payment=return&store=cmstore_2-x");
  assert.equal(orderPageLoginPath("cmorder1", { payment: "return", store: "s1" }), `/login?next=${encodeURIComponent("/orders/cmorder1?payment=return&store=s1")}`);
  // Only payment=return is kept; any other query is dropped.
  assert.equal(orderPageNextPath("cmorder1", { payment: "other", store: "s1" }), "/orders/cmorder1");
  // The login page's own check keeps the whole path (same-site), so the return check runs after login.
  assert.equal(safeOAuthNextPath(orderPageNextPath("cmorder1", { payment: "return", store: "s1" }), "customer"), "/orders/cmorder1?payment=return&store=s1");
});

test("(G2) never an open redirect: a bad order id gives /orders, a bad store id is dropped", () => {
  for (const bad of ["", "//evil.example", "https://evil.example", "a/b", "a?b", "a b", "%2F%2Fevil", "..", "x".repeat(81), null, 5, undefined]) {
    assert.equal(orderPageNextPath(bad as unknown, { payment: "return" }), "/orders", String(bad));
  }
  for (const bad of ["//evil.example", "a&next=//evil", "a#b", "a b", "x".repeat(81), ["s1"], 7]) {
    assert.equal(orderPageNextPath("cmorder1", { payment: "return", store: bad }), "/orders/cmorder1?payment=return", String(bad));
  }
  for (const path of [orderPageNextPath("cmorder1", { payment: "return", store: "s1" }), orderPageNextPath("//x", {})]) {
    assert.ok(path.startsWith("/orders") && !path.startsWith("//"), path);
  }
});

test("(G2) the order page reads the order id before the login check and uses the helper", () => {
  const page = read("app/(customer)/orders/[orderId]/page.tsx");
  assert.match(page, /redirect\(orderPageLoginPath\(orderId,query\)\)/);
  assert.doesNotMatch(page, /login\?next=\$\{encodeURIComponent\("\/orders"\)\}/);
  assert.ok(page.indexOf("const {orderId}=await params;") < page.indexOf("redirect(orderPageLoginPath"));
});
