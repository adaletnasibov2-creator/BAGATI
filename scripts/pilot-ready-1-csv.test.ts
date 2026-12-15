/**
 * PILOT-READY-1 item 5: seller orders CSV (GET /api/vendor/{storeId}/orders-export). DB-free: the handler gets fake
 * dependencies, the CSV is built from in-memory rows.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { RATE_LIMITED_MESSAGE } from "../lib/rate-limit-response";
import {
  allowSellerOrdersExport, buildSellerOrdersCsv, handleSellerOrdersExport, SELLER_ORDERS_EXPORT_HEADERS, SELLER_ORDERS_EXPORT_MAX_ROWS,
  SELLER_ORDERS_EXPORT_RATE_LIMIT, sellerOrderBuyer, sellerOrdersExportArgs, type SellerExportOrder,
} from "../lib/seller-orders-export";
import { addedVisibleStrings, atItem, itemFiles, read } from "./pilot-ready-1-helpers";

const at = (path: string) => atItem("csv", path);
const BOM = "﻿";
const d = (value: string) => new Prisma.Decimal(value);

const ORDERS: SellerExportOrder[] = [
  {
    id: "so1", status: "NEW", subtotal: d("50.00"), deliveryFee: d("3.00"), createdAt: new Date("2026-11-30T10:05:00.000Z"),
    order: { id: "cmorderaaaa1111bbbb", addressSnapshot: { recipientName: "=HYPERLINK(\"http://evil\")", phone: "055 761 43 32", line1: "Nizami küç. 5", line2: "mən. 12", city: "Bakı", postalCode: "AZ1000", latitude: 40.4, longitude: 49.8 }, user: { customerProfile: { firstName: "Leyla", lastName: "Məmmədova", phone: "+994501112233" } } },
    items: [
      { productName: "Yay donu", variantName: "Qırmızı / M", quantity: 2, unitPrice: d("20.00") },
      { productName: "+Kəmər", variantName: null, quantity: 1, unitPrice: d("10.00") },
    ],
  },
  {
    id: "so2", status: "DELIVERED", subtotal: d("12.50"), deliveryFee: d("0.00"), createdAt: new Date("2026-11-29T20:30:00.000Z"),
    order: { id: "cmordercccc2222dddd", addressSnapshot: { line1: "Xətai pr. 1", city: "Bakı" }, user: { customerProfile: { firstName: "Aysel", lastName: null, phone: "0103334455" } } },
    items: [{ productName: "Fincan", variantName: "", quantity: 1, unitPrice: d("12.50") }],
  },
];

test("CSV: BOM, English column names, one row per line, Baku time, status label, store total and fee; formula cells guarded", () => {
  const { csv, rowCount, orderCount, truncated } = buildSellerOrdersCsv(ORDERS);
  assert.deepEqual([rowCount, orderCount, truncated], [3, 2, false]);
  assert.ok(csv.startsWith(BOM), "Excel reads the BOM as UTF-8");
  assert.equal(csv, BOM + [
    '"order_number","date_baku","status","product","variant","quantity","unit_price","total","buyer_name","phone","delivery_address","delivery_fee"',
    // A cell starting with = + - @ gets a leading apostrophe (the admin exports' rule), so Excel shows it as text and
    // never runs it. This includes the phone in its page form "+994 …" (Excel would read it as a formula).
    '"#1111BBBB","30.11.2026, 14:05","Yeni","Yay donu","Qırmızı / M",2,"20.00","53.00","\'=HYPERLINK(""http://evil"")","\'+994 55 761 43 32","Nizami küç. 5, mən. 12, Bakı, AZ1000","3.00"',
    '"#1111BBBB","30.11.2026, 14:05","Yeni","\'+Kəmər","",1,"10.00","53.00","\'=HYPERLINK(""http://evil"")","\'+994 55 761 43 32","Nizami küç. 5, mən. 12, Bakı, AZ1000","3.00"',
    // DELIVERY-OUT-OF-PAYMENT-1: no stored fee (every new order) = an empty cell, never "0.00"; an older fee stays.
    '"#2222DDDD","30.11.2026, 00:30","Çatdırıldı","Fincan","",1,"12.50","12.50","Aysel","\'+994 10 333 44 55","Xətai pr. 1, Bakı",""',
  ].join("\r\n") + "\r\n");
  assert.deepEqual([...SELLER_ORDERS_EXPORT_HEADERS], ["order_number", "date_baku", "status", "product", "variant", "quantity", "unit_price", "total", "buyer_name", "phone", "delivery_address", "delivery_fee"]);
  assert.doesNotMatch(csv, /40\.4|49\.8|@|evil"\)"[^"]/, "no map pin, no e-mail");
});

test("buyer: the seller order page's fallbacks (address name/phone first, then the profile); empty instead of placeholder words", () => {
  assert.deepEqual(sellerOrderBuyer({ id: "o", addressSnapshot: null, user: { customerProfile: { firstName: "Aysel", lastName: "Quliyeva", phone: "0557614332" } } }), { name: "Aysel Quliyeva", phone: "+994 55 761 43 32", address: "" });
  assert.deepEqual(sellerOrderBuyer({ id: "o", addressSnapshot: [], user: null }), { name: "", phone: "", address: "" });
  assert.deepEqual(sellerOrderBuyer({ id: "o", addressSnapshot: { phone: "12345" }, user: null }), { name: "", phone: "12345", address: "" }, "an unparsable number is shown as stored, like the page");
  // The page builds the same three values from the same fields.
  const page = read("app/vendor/[storeId]/orders/[storeOrderId]/page.tsx");
  assert.match(page, /const customerName = textValue\(address\.recipientName\) \|\| \[profile\?\.firstName, profile\?\.lastName\]\.filter\(Boolean\)\.join\(" "\)/);
  assert.match(page, /const customerPhone = textValue\(address\.phone\) \|\| profile\?\.phone \|\| null;/);
  assert.match(page, /const addressLines = \[address\.line1, address\.line2, address\.city, address\.postalCode\]\.map\(textValue\)\.filter\(Boolean\);/);
});

test("cap: whole orders only, at most the row limit; older orders beyond the read are reported as truncated", () => {
  const capped = buildSellerOrdersCsv(ORDERS, 2);
  assert.deepEqual([capped.rowCount, capped.orderCount, capped.truncated], [2, 1, true], "order 1 (2 lines) fits, order 2 does not");
  const none = buildSellerOrdersCsv(ORDERS, 1);
  assert.deepEqual([none.rowCount, none.orderCount, none.truncated], [0, 0, true], "an order is never cut in half");
  const many = Array.from({ length: 4 }, (_, index) => ({ ...ORDERS[1], id: `so${index}` }));
  assert.equal(buildSellerOrdersCsv(many, 3).truncated, true, "more orders read than the limit");
  assert.equal(SELLER_ORDERS_EXPORT_MAX_ROWS, 5000);
  assert.equal(buildSellerOrdersCsv([]).csv, `${BOM}${SELLER_ORDERS_EXPORT_HEADERS.map((h) => `"${h}"`).join(",")}\r\n`, "no orders: the header only");
});

test("read: this store only, newest first, at most 5001 orders, only the exported columns (no e-mail, no pin, no payments)", () => {
  const args = sellerOrdersExportArgs("s1");
  assert.deepEqual(args.where, { storeId: "s1" });
  assert.deepEqual(args.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.equal(args.take, 5001);
  assert.deepEqual(args.select, {
    id: true, status: true, subtotal: true, deliveryFee: true, createdAt: true,
    order: { select: { id: true, addressSnapshot: true, user: { select: { customerProfile: { select: { firstName: true, lastName: true, phone: true } } } } } },
    // SIZE-2 S7b: + the line's option snapshot, so the variant column shows the ordered size.
    items: { select: { productName: true, variantName: true, variantOptions: true, quantity: true, unitPrice: true }, orderBy: { id: "asc" } },
  });
  assert.doesNotMatch(JSON.stringify(args), /email|payments|latitude|password|token/i);
});

function deps(over: Partial<Parameters<typeof handleSellerOrdersExport>[0]> = {}) {
  const calls = { read: [] as string[], allow: [] as string[] };
  return {
    calls,
    value: {
      requireSeller: async () => ({ user: { id: "u1", role: "VENDOR" }, storeId: "s1" }),
      signedIn: async () => true,
      allow: (userId: string) => { calls.allow.push(userId); return true; },
      readOrders: async (storeId: string) => { calls.read.push(storeId); return ORDERS; },
      now: () => new Date("2026-11-30T21:30:00.000Z"),
      ...over,
    },
  };
}

test("handler: signed out 401, another store 404, flood cap 429 (existing text); nothing read in those cases", async () => {
  const out = deps({ requireSeller: async () => null, signedIn: async () => false });
  const r401 = await handleSellerOrdersExport(out.value);
  assert.equal(r401.status, 401);
  assert.equal(r401.headers.get("cache-control"), "private, no-store");
  const other = deps({ requireSeller: async () => null });
  assert.equal((await handleSellerOrdersExport(other.value)).status, 404);
  const customer = deps({ requireSeller: async () => ({ user: { id: "u2", role: "CUSTOMER" }, storeId: "s1" }) });
  assert.equal((await handleSellerOrdersExport(customer.value)).status, 404);
  const limited = deps({ allow: () => false });
  const r429 = await handleSellerOrdersExport(limited.value);
  assert.equal(r429.status, 429);
  assert.equal((await r429.json()).error, RATE_LIMITED_MESSAGE);
  for (const item of [out, other, customer, limited]) assert.deepEqual(item.calls.read, []);
});

test("handler: 200 CSV download for the seller's own store, private, dated by Baku day, row counts in headers", async () => {
  const ok = deps();
  const response = await handleSellerOrdersExport(ok.value);
  assert.equal(response.status, 200);
  assert.deepEqual(ok.calls.read, ["s1"], "the store from the access check");
  assert.deepEqual(ok.calls.allow, ["u1"]);
  assert.equal(response.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="bagati-orders-2026-12-01.csv"', "21:30 UTC = 01:30 next day in Baku");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual([response.headers.get("x-export-rows"), response.headers.get("x-export-orders"), response.headers.get("x-export-truncated")], ["3", "2", "0"]);
  const body = new TextDecoder().decode(await response.arrayBuffer());
  assert.equal(body, buildSellerOrdersCsv(ORDERS).csv.replace(/^﻿/, ""), "TextDecoder drops the BOM; the bytes start with it");
  const bytes = new Uint8Array(await (await handleSellerOrdersExport(deps().value)).arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
});

test("flood cap: per seller account (and per trusted IP), 10 a minute, in-process limiter by default", () => {
  const keys: string[] = [];
  const consume = (key: string, limit: number, windowMs: number) => { keys.push(`${key}|${limit}|${windowMs}`); return true; };
  const previous = process.env.BAGATI_TRUST_CLOUDFLARE_IP;
  delete process.env.BAGATI_TRUST_CLOUDFLARE_IP;
  try {
    assert.equal(allowSellerOrdersExport("u1", new Headers({ "cf-connecting-ip": "203.0.113.9" }), consume), true);
    assert.deepEqual(keys, ["seller-orders-export:user:u1|10|60000"], "untrusted IP header ignored");
    assert.equal(allowSellerOrdersExport("u1", new Headers(), () => false), false);
  } finally {
    if (previous === undefined) delete process.env.BAGATI_TRUST_CLOUDFLARE_IP; else process.env.BAGATI_TRUST_CLOUDFLARE_IP = previous;
  }
  assert.deepEqual(SELLER_ORDERS_EXPORT_RATE_LIMIT, { limit: 10, windowMs: 60_000 });
});

test("wiring: route = requireStoreAccess + flood cap + one findMany; button = plain download link on the orders page", () => {
  const route = at("app/api/vendor/[storeId]/orders-export/route.ts");
  assert.match(route, /requireSeller: \(\) => requireStoreAccess\(storeId\),/);
  assert.match(route, /allow: \(userId\) => allowSellerOrdersExport\(userId, request\.headers\),/);
  assert.match(route, /readOrders: async \(ownStoreId\) => \(await prisma\.storeOrder\.findMany\(sellerOrdersExportArgs\(ownStoreId\)\)\) as SellerExportOrder\[\],/);
  assert.equal(route.match(/prisma\./g)?.length, 1, "one query");
  assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)/, "read-only");
  const orders = at("components/vendor-orders.tsx");
  assert.match(orders, /action=\{<a href=\{`\/api\/vendor\/\$\{encodeURIComponent\(storeId\)\}\/orders-export`\} download data-orders-csv="" className=\{buttonClass\(\{ variant: "secondary", size: "sm" \}\)\}><Download aria-hidden="true" size=\{16\}\/>\{PILOT_READY_TEXT\.ordersCsv\}<\/a>\}\/>/);
  assert.match(read("lib/personal-api-cache.ts"), /"\/api\/vendor"/, "private, no-store from the middleware too");
});

const FILES = ["app/api/vendor/[storeId]/orders-export/route.ts", "components/vendor-orders.tsx", "lib/seller-orders-export.ts"];
/** Not visible text: HTTP header names/values, the file name pattern, the access error code and a TS generic. */
const CODE = /^(Unauthorized|Cache-Control|Content-Type|Content-Disposition|X-Content-Type-Options|X-Export-Rows|X-Export-Orders|X-Export-Truncated|private, no-store|text\/csv; charset=utf-8|attachment; filename="bagati-orders-\$\{.*\}\.csv"|\): Promise|Promise)$/;

test("scope and texts: exact files; no new visible words (the button text is in lib/pilot-ready-text.ts)", () => {
  assert.deepEqual(itemFiles("csv"), [...FILES, "scripts/delivery-location-routes.test.ts", "scripts/multi-process.test.ts", "scripts/pilot-ready-1-csv.test.ts"].sort());
  const added = addedVisibleStrings("csv", FILES).filter((line) => !CODE.test(line.slice(line.indexOf(": ") + 2)));
  assert.deepEqual(added, []);
});
