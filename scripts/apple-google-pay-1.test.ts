/**
 * APPLE-GOOGLE-PAY-1: the Apple Pay / Google Pay button of one store order. Off by default; "test" = named accounts only.
 * No real Epoint and no database: a fake Epoint on 127.0.0.1 (real HTTP through the real transport), an in-memory stand-in
 * for Prisma, keys made at run time. lib/prisma is loaded only after the stand-in is in place (never the .env database).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { OrderPaymentLines } from "../components/order-payment-lines";
import { readEpointConfig, type EpointConfig } from "../lib/payments/epoint-config";
import { encodeEpointData, epointSignature } from "../lib/payments/epoint-signature";
import { buildEpointSplitPayload, decideSplitSettlement, splitCallbackAmountMatches, type SplitSettlementPayment } from "../lib/payments/epoint-split";
import { buildEpointWalletSplitPayload, epointWalletConfig, epointWalletMode, EPOINT_WALLET_SPLIT_REQUEST_URL_DEFAULT, requestEpointWalletSplitPayment, WALLET_SPLIT_ANSWER_FIELDS, WALLET_SPLIT_REQUEST_FIELDS } from "../lib/payments/epoint-wallet";
import { payRefusalView, startStoreOrderPayment, STORE_ORDER_PAY_TEXT } from "../lib/payments/store-order-pay";

(globalThis as { React?: typeof React }).React = React;
const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

const KEY = randomBytes(24).toString("hex");
const CARD_ON = { NODE_ENV: "production", EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: KEY, EPOINT_CREATE_PAYMENT_URL: "https://epoint.az/api/1/request", EPOINT_STATUS_URL: "https://epoint.az/api/1/get-status", APP_BASE_URL: "https://shopbagati.com" };
const env = (extra: Record<string, string> = {}) => ({ ...CARD_ON, ...extra }) as unknown as NodeJS.ProcessEnv;
const OWNER = "owner@example.test";
const TEST_MODE = { EPOINT_WALLET_PAYMENTS: "test", EPOINT_WALLET_TEST_EMAILS: ` Other@example.test , ${OWNER.toUpperCase()} ` };
const decode = (data: string) => JSON.parse(Buffer.from(data, "base64").toString("utf8")) as Record<string, unknown>;

// ------------------------------------------------------------------------------------------------ the switch

test("switch: off by default and for every typing mistake; test = only the named accounts; on = everybody; never without Epoint", () => {
  for (const value of [undefined, "", "0", "1", "true", "yes", "tset", "off"]) assert.equal(epointWalletMode(value), "off", String(value));
  assert.deepEqual([epointWalletMode(" TEST "), epointWalletMode("On")], ["test", "on"]);
  assert.equal(epointWalletConfig(OWNER, env()), null, "nothing set: off");
  assert.equal(epointWalletConfig(OWNER, env({ EPOINT_WALLET_TEST_EMAILS: OWNER })), null, "the list alone switches nothing on");
  assert.ok(epointWalletConfig(OWNER, env(TEST_MODE)));
  assert.ok(epointWalletConfig(" Owner@Example.test ", env(TEST_MODE)));
  for (const other of ["buyer@example.test", "xowner@example.test", "owner@example.test.evil", "", null, undefined, ","]) assert.equal(epointWalletConfig(other, env(TEST_MODE)), null, String(other));
  for (const list of ["", " ", ",", " , "]) for (const email of [OWNER, "", null]) assert.equal(epointWalletConfig(email, env({ EPOINT_WALLET_PAYMENTS: "test", EPOINT_WALLET_TEST_EMAILS: list })), null, "an empty list is nobody");
  assert.ok(epointWalletConfig("buyer@example.test", env({ EPOINT_WALLET_PAYMENTS: "on" })));
  assert.equal(epointWalletConfig(OWNER, env({ EPOINT_WALLET_PAYMENTS: "on", EPOINT_PAYMENTS_ENABLED: "0" })), null, "Epoint off: wallets off");
});

test("address: the documented one by default; an address that does not split the money switches wallets off; the card is untouched", () => {
  const wallet = epointWalletConfig(OWNER, env(TEST_MODE))!;
  assert.equal(wallet.splitRequestUrl, "https://epoint.az/api/1/token/split-payment");
  assert.equal(EPOINT_WALLET_SPLIT_REQUEST_URL_DEFAULT, wallet.splitRequestUrl);
  assert.equal(readEpointConfig(env(TEST_MODE))!.splitRequestUrl, "https://epoint.az/api/1/split-request");
  for (const bad of ["https://epoint.az/api/1/request", "https://epoint.az/api/1/token/payment", "https://EPOINT.az/API/1/token/widget/", "http://epoint.az/api/1/token/split-payment", "nonsense"]) assert.equal(epointWalletConfig(OWNER, env({ ...TEST_MODE, EPOINT_WALLET_SPLIT_REQUEST_URL: bad })), null, bad);
  // The amount setting of wallets is its own: neither one changes the other.
  assert.equal(epointWalletConfig(OWNER, env({ ...TEST_MODE, EPOINT_SPLIT_AMOUNT_MODE: "total" }))!.splitAmountMode, "sum");
  const total = env({ ...TEST_MODE, EPOINT_WALLET_SPLIT_AMOUNT_MODE: "total" });
  assert.deepEqual([epointWalletConfig(OWNER, total)!.splitAmountMode, readEpointConfig(total)!.splitAmountMode], ["total", "sum"]);
});

// ------------------------------------------------------------------------------------------------ the request

const input = { attemptOrderId: "pay1.abc-0123abcd", amount: "1.80", splitAmount: "1.62", splitUser: "i000000002", orderId: "cmorderabcdef12ab34cd", storeOrderId: "so1" };

test("request: exactly the documented fields, today the same as the card request; signature over our key; nothing about card or wallet data", () => {
  const config = epointWalletConfig(OWNER, env(TEST_MODE))!;
  const { data, signature } = buildEpointWalletSplitPayload(config, input);
  const sent = decode(data);
  assert.deepEqual(Object.keys(sent).sort(), ["amount", "currency", "description", "error_redirect_url", "language", "order_id", "public_key", "split_amount", "split_user", "success_redirect_url"]);
  assert.deepEqual(sent, decode(buildEpointSplitPayload(config, input).data));
  assert.deepEqual([sent.amount, sent.split_amount, sent.split_user, sent.order_id], ["0.18", "1.62", "i000000002", input.attemptOrderId]);
  assert.equal(signature, epointSignature(KEY, data));
  assert.ok(!JSON.stringify(sent).includes(KEY));
  assert.deepEqual([decode(buildEpointWalletSplitPayload({ ...config, splitAmountMode: "total" }, input).data).amount], ["1.80"]);
  for (const bad of [{ splitUser: "x y" }, { splitAmount: "1.80" }, { attemptOrderId: "pay1" }, { orderId: "a/b" }]) assert.throws(() => buildEpointWalletSplitPayload(config, { ...input, ...bad }), /EPOINT_REQUEST_INVALID/);
});

test("answer: only success + transaction + HTTPS page is accepted", async () => {
  const config = epointWalletConfig(OWNER, env(TEST_MODE))!;
  const ok = { status: "success", redirect_url: "https://epoint.example.test/w", transaction: "te1", trace_id: "t1" };
  assert.deepEqual(await requestEpointWalletSplitPayment(config, input, async (url) => { assert.equal(url, config.splitRequestUrl); return ok; }), { redirectUrl: ok.redirect_url, transaction: "te1", traceId: "t1" });
  for (const bad of [null, "x", {}, { ...ok, status: "error" }, { ...ok, redirect_url: undefined }, { ...ok, redirect_url: "http://epoint.example.test/w" }, { ...ok, redirect_url: "javascript:alert(1)" }, { ...ok, transaction: "" }, { ...ok, transaction: "claim:x" }]) await assert.rejects(requestEpointWalletSplitPayment(config, input, async () => bad), /EPOINT_RESPONSE_INVALID/, JSON.stringify(bad));
});

test("one place: the wallet field names and address are written in lib/payments/epoint-wallet.ts only, and the unproven ones are marked", () => {
  const source = read("lib/payments/epoint-wallet.ts");
  assert.ok((source.match(/\[not proven\]/g) ?? []).length >= 8);
  assert.deepEqual(Object.values(WALLET_SPLIT_REQUEST_FIELDS).length, 10); assert.deepEqual(Object.values(WALLET_SPLIT_ANSWER_FIELDS), ["status", "redirect_url", "transaction", "trace_id"]);
  const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => { const path = `${dir}/${name}`; return statSync(join(root, path)).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []; });
  for (const file of ["app", "components", "lib"].flatMap(files)) if (file !== "lib/payments/epoint-wallet.ts") assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /token\/split-payment|EPOINT_WALLET_/, file);
});

// ------------------------------------------------------------------------------------------------ the amount rule

test("amount: a wallet try is PAID by the full price only; BAGATI's part alone is refused (a card try still accepts it)", () => {
  const p: SplitSettlementPayment = { id: "pay1", orderId: "o1", storeOrderId: "so1", status: "PENDING", amount: "1.80", currency: "AZN", providerReference: "te1", storeOrderStatus: "NEW", orderStatus: "PENDING", sellerAmount: "1.62", attemptMode: "sum", attemptMethod: "wallet" };
  assert.equal(splitCallbackAmountMatches(p, "1.80"), "full");
  for (const other of ["0.18", "1.62", "3.42", "0.00", "x"]) assert.equal(splitCallbackAmountMatches(p, other), null, other);
  assert.equal(splitCallbackAmountMatches({ ...p, attemptMethod: null }, "0.18"), "primary");
  const result = { paymentId: "pay1", transaction: "te1", providerStatus: "success" as const, amount: "0.18" };
  assert.deepEqual(decideSplitSettlement(p, result), { type: "reject", code: "AMOUNT" });
});

// ------------------------------------------------------------------------------------------------ the page

const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
const render = (wallet?: boolean, payable = ["soB"]) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(OrderPaymentLines, { lines: [
  { payment: { id: "p1", status: "PAID", amount: "20.00", currency: "AZN", storeOrderId: "soA" }, storeName: "Mağaza A" },
  { payment: { id: "p2", status: "PENDING", amount: "80.00", currency: "AZN", storeOrderId: "soB" }, storeName: "Mağaza B" },
], payableStoreOrderIds: payable, wallet })));

test("page: without the permission the markup is byte-identical; with it one more button per payable store, the note once", () => {
  assert.equal(render(false), render());
  assert.doesNotMatch(render(false), /Apple|Google|pay-wallet/);
  assert.equal(render(true, []), render(false, []), "nothing to pay: no button at all");
  const on = render(true);
  assert.equal(on.match(/<button\b/g)?.length, 2);
  assert.equal(on.match(/>Apple Pay \/ Google Pay ilə ödə<\/button>/g)?.length, 1);
  assert.ok(on.indexOf("Ödəniş et") < on.indexOf("Apple Pay") && on.indexOf("Apple Pay") < on.indexOf(STORE_ORDER_PAY_TEXT.note));
  assert.equal(on.split(STORE_ORDER_PAY_TEXT.note).length, 2);
  assert.equal(on.replace(/<div class="mt-2"><button[\s\S]*?<\/button><\/div>/, ""), render(false), "only the button is added");
  // The page gives the browser a yes / no only, decided from the signed-in account; checkout is not touched.
  const page = read("app/(customer)/orders/[orderId]/page.tsx");
  assert.match(page, /const walletAllowed=epointWalletConfig\(user\.email\)!==null;/);
  assert.doesNotMatch(read("components/checkout-form.tsx"), /wallet|Apple Pay/i);
});

test("click: the browser sends the store order id and \"wallet\", never an amount; a refusal shows the existing sentence", async () => {
  const bodies: string[] = [];
  const answer = async (_url: string, init: { body: string }) => { bodies.push(init.body); return { ok: true, json: async () => ({ redirectUrl: "https://bank.example.test/1" }) }; };
  await startStoreOrderPayment("so1", answer, "wallet"); await startStoreOrderPayment("so1", answer);
  assert.deepEqual(bodies, ['{"storeOrderId":"so1","method":"wallet"}', '{"storeOrderId":"so1"}']);
  assert.deepEqual(payRefusalView("WALLET_NOT_AVAILABLE"), { kind: "text", text: "Ödəniş başladılmadı" });
  const route = read("app/api/payments/epoint/initiate/route.ts");
  assert.match(route, /const walletSchema = z\.object\(\{ storeOrderId: z\.string\(\)\.min\(1\)\.max\(80\), method: z\.literal\("wallet"\) \}\)\.strict\(\);/);
  assert.ok(route.indexOf('requireRole("CUSTOMER")') < route.indexOf("walletSchema.safeParse(raw)") && route.indexOf("consumePaymentRateLimit(`initiate:") < route.indexOf("walletSchema.safeParse(raw)"));
});

// ------------------------------------------------------------------------------------------------ whole flow, local fake Epoint

test("flow: start, double click, callback, repeated callback, wrong amount, decline, two windows, two stores (local fake Epoint, real code)", async (t) => {
  // The fake Epoint: /wallet, /split and /status, on 127.0.0.1 only.
  const received: { path: string; fields: Record<string, unknown> }[] = [], status = new Map<string, { status: string; amount: string }>();
  let next = 0, down = false;
  const server = createServer((request, response) => {
    let body = ""; request.on("data", (part) => { body += part; });
    request.on("end", () => {
      const fields = decode(new URLSearchParams(body).get("data")!); received.push({ path: request.url!, fields });
      if (down) { response.writeHead(400, { "content-type": "application/json" }); response.end('{"status":"error","message":"not enabled"}'); return; }
      response.writeHead(200, { "content-type": "application/json" });
      if (request.url === "/status") { response.end(JSON.stringify({ code: "000", ...status.get(String(fields.transaction)), transaction: fields.transaction, trace_id: "s" })); return; }
      next += 1; response.end(JSON.stringify({ status: "success", redirect_url: `http://127.0.0.1:1/window/${next}`, transaction: `te${next}`, trace_id: `t${next}` }));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const ENV: Record<string, string> = { EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "sandbox", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: KEY, EPOINT_CREATE_PAYMENT_URL: `${base}/request`, EPOINT_STATUS_URL: `${base}/status`, EPOINT_SPLIT_REQUEST_URL: `${base}/split`, EPOINT_WALLET_SPLIT_REQUEST_URL: `${base}/wallet`, EPOINT_WALLET_PAYMENTS: "test", EPOINT_WALLET_TEST_EMAILS: OWNER, APP_BASE_URL: "http://localhost:3999" };
  const saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));

  // The stand-in for Prisma: only what the start and the settlement use.
  const D = (value: string) => new Prisma.Decimal(value);
  type Row = { id: string; orderId: string; storeOrderId: string; status: string; amount: Prisma.Decimal; sellerAmount: Prisma.Decimal; platformAmount: Prisma.Decimal; commissionRateSnapshot: Prisma.Decimal; currency: string; providerReference: string | null; splitRefusal: null; splitUser: string };
  const rows: Row[] = ["1", "2", "3", "4"].map((n) => ({ id: `pay${n}`, orderId: "order1", storeOrderId: `so${n}`, status: "PENDING", amount: D("1.80"), sellerAmount: D("1.62"), platformAmount: D("0.18"), commissionRateSnapshot: D("0.1000"), currency: "AZN", providerReference: null, splitRefusal: null, splitUser: "i000000002" }));
  const audits: { action: string; entityType: string; entityId: string; metadata: Record<string, unknown> }[] = [];
  let writes = 0;
  const fake: Record<string, unknown> = {
    storeOrder: { findUnique: async ({ where }: { where: { id: string } }) => { const own = rows.filter((row) => row.storeOrderId === where.id); return own.length ? { id: where.id, status: "NEW", subtotal: own[0].amount, order: { id: "order1", userId: "u1", status: "PENDING" }, payments: own.map((row) => ({ ...row })) } : null; } },
    payment: {
      updateMany: async ({ where, data }: { where: { id: string; status: string; providerReference: string | null }; data: Partial<Row> }) => { const row = rows.find((item) => item.id === where.id && item.status === where.status && item.providerReference === where.providerReference); if (!row) return { count: 0 }; writes += 1; Object.assign(row, data); return { count: 1 }; },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => { writes += 1; Object.assign(rows.find((item) => item.id === where.id)!, data); },
      findUnique: async ({ where }: { where: { id: string } }) => { const row = rows.find((item) => item.id === where.id); return row ? { ...row, storeOrder: { status: "NEW" }, order: { status: "PENDING" } } : null; },
    },
    auditLog: {
      create: async ({ data }: { data: (typeof audits)[number] }) => { audits.push(data); },
      findFirst: async ({ where }: { where: { action: string; entityId: string; metadata: { equals: string } } }) => audits.find((item) => item.action === where.action && item.entityId === where.entityId && item.metadata.transaction === where.metadata.equals) ?? null,
    },
    $queryRaw: async () => [], $executeRaw: async () => 1,
  };
  fake.$transaction = async (work: (tx: unknown) => Promise<unknown>) => work(fake);
  (globalThis as { prisma?: unknown }).prisma = fake;
  const quiet = { info: console.info, error: console.error, warn: console.warn }; const logs: string[] = [];
  console.info = console.error = console.warn = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
  try {
    Object.assign(process.env, ENV);
    assert.equal((await import("../lib/prisma")).prisma as unknown, fake, "never a real client");
    const { startStoreOrderWalletCheckout: wallet, startStoreOrderEpointCheckout: card, acceptEpointCallback } = await import("../lib/payments/epoint-checkout");
    const owner = { id: "u1", email: OWNER };
    const callback = (orderId: string, transaction: string, amount: string, providerStatus = "success", key = KEY) => { const data = encodeEpointData(JSON.stringify({ order_id: orderId, status: providerStatus, transaction, amount, operation_code: "100", code: "000" })); return acceptEpointCallback(data, epointSignature(key, data)); };
    const audit = (action: string, id: string) => audits.filter((item) => item.action === action && item.entityId === id);

    await t.test("not allowed or not the owner: nothing is sent, nothing is written", async () => {
      assert.deepEqual(await wallet({ id: "u1", email: "buyer@example.test" }, "so1"), { ok: false, code: "WALLET_NOT_AVAILABLE" });
      process.env.EPOINT_WALLET_PAYMENTS = "";
      assert.deepEqual(await wallet(owner, "so1"), { ok: false, code: "WALLET_NOT_AVAILABLE" });
      process.env.EPOINT_WALLET_PAYMENTS = "test";
      assert.deepEqual(await wallet({ id: "u2", email: OWNER }, "so1"), { ok: false, code: "STORE_ORDER_NOT_FOUND" });
      assert.deepEqual([received.length, writes, audits.length], [0, 0, 0]);
    });
    await t.test("Epoint refuses the wallet (not enabled): the payment is free again and the card still works", async () => {
      down = true;
      assert.deepEqual(await wallet(owner, "so1"), { ok: false, code: "EPOINT_REQUEST_FAILED" });
      down = false;
      assert.equal(rows[0].providerReference, null);
    });
    await t.test("double click: one try; then the callback with the full price pays this store only, once", async () => {
      received.length = 0;
      const both = await Promise.all([wallet(owner, "so1"), wallet(owner, "so1")]);
      assert.deepEqual(both.map((item) => item.ok).sort(), [false, true]);
      assert.deepEqual(received.map((item) => [item.path, item.fields.amount, item.fields.split_amount]), [["/wallet", "0.18", "1.62"]]);
      const [started] = audit("EPOINT_SPLIT_ATTEMPT_STARTED", "pay1"); assert.equal(started.metadata.method, "wallet");
      const orderId = String(started.metadata.attemptOrderId), transaction = String(started.metadata.transaction);
      // A wrong signature, and a signed message the status check does not confirm: nothing changes.
      status.set(transaction, { status: "new", amount: "1.80" });
      assert.equal((await callback(orderId, transaction, "1.80", "success", "wrong-key")).code, "EPOINT_SIGNATURE_INVALID");
      await callback(orderId, transaction, "1.80"); assert.equal(rows[0].status, "PENDING");
      status.set(transaction, { status: "success", amount: "1.80" });
      assert.equal((await callback(orderId, transaction, "1.80")).code, "PAID");
      assert.equal((await callback(orderId, transaction, "1.80")).code, "UNCHANGED");
      assert.deepEqual(rows.map((row) => row.status), ["PAID", "PENDING", "PENDING", "PENDING"]);
      const paid = audit("EPOINT_SPLIT_PAID", "pay1"); assert.deepEqual([paid.length, paid[0].metadata.method, paid[0].metadata.amountMatched], [1, "wallet", "full"]);
      assert.deepEqual(await wallet(owner, "so1"), { ok: false, code: "ALREADY_PAID" });
    });
    await t.test("Epoint reports only BAGATI's part: not paid, one review row even when repeated", async () => {
      await wallet(owner, "so2");
      const { attemptOrderId, transaction } = audit("EPOINT_SPLIT_ATTEMPT_STARTED", "pay2")[0].metadata as { attemptOrderId: string; transaction: string };
      status.set(transaction, { status: "success", amount: "0.18" });
      for (let i = 0; i < 2; i += 1) assert.equal((await callback(attemptOrderId, transaction, "0.18")).code, "AMOUNT");
      const review = audit("EPOINT_SPLIT_AMOUNT_MISMATCH", "pay2");
      assert.deepEqual([rows[1].status, review.length, review[0].metadata.method, review[0].metadata.reportedAmount], ["PENDING", 1, "wallet", "0.18"]);
    });
    await t.test("declined: a new try may start; a card window and a wallet window both paid: the second is for manual refund", async () => {
      await wallet(owner, "so3");
      const first = audit("EPOINT_SPLIT_ATTEMPT_STARTED", "pay3")[0].metadata as { attemptOrderId: string; transaction: string };
      status.set(first.transaction, { status: "failed", amount: "1.80" });
      assert.equal((await callback(first.attemptOrderId, first.transaction, "1.80", "failed")).code, "ATTEMPT_FAILED");
      assert.deepEqual([rows[2].status, rows[2].providerReference], ["PENDING", null]);
      assert.equal((await card("u1", "so3")).ok, true); assert.equal(received.at(-1)!.path, "/split");
      assert.equal((await wallet(owner, "so3")).ok, true);
      const [, cardTry, walletTry] = audit("EPOINT_SPLIT_ATTEMPT_STARTED", "pay3").map((item) => item.metadata as { attemptOrderId: string; transaction: string; method?: string });
      assert.deepEqual([cardTry.method, walletTry.method], [undefined, "wallet"]);
      // The older card window keeps the card's amount rule, although a wallet try was started after it.
      status.set(cardTry.transaction, { status: "success", amount: "0.18" }); status.set(walletTry.transaction, { status: "success", amount: "1.80" });
      assert.equal((await callback(cardTry.attemptOrderId, cardTry.transaction, "0.18")).code, "PAID");
      assert.equal((await callback(walletTry.attemptOrderId, walletTry.transaction, "1.80")).code, "UNCHANGED");
      assert.equal(audit("EPOINT_SPLIT_DUPLICATE_PAID", "pay3").length, 1);
    });
    await t.test("above 1500: refused before anything is sent", async () => {
      Object.assign(rows[3], { amount: D("1500.01"), sellerAmount: D("1350.01"), platformAmount: D("150.00") });
      const before = received.length;
      assert.deepEqual(await wallet(owner, "so4"), { ok: false, code: "OVER_LIMIT" });
      assert.equal(received.length, before);
    });
    assert.ok(!logs.join("\n").includes(KEY) && !JSON.stringify(audits).includes(KEY), "the key is never logged or stored");
  } finally {
    Object.assign(console, quiet);
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    server.closeAllConnections(); await new Promise((done) => server.close(done));
  }
});

// The type says it too: a wallet configuration is a card configuration with another address and amount setting.
export type WalletConfigIsCardConfig = ReturnType<typeof epointWalletConfig> extends EpointConfig | null ? true : never;
