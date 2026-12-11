import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal-document";
import { SELLER_API_DOCS_TEXT as D, SELLER_API_TEXT as T } from "@/lib/seller-api-text";
import { SELLER_API_ERROR_MESSAGES, SELLER_API_ERROR_STATUS } from "@/lib/seller-api-http";
import { SELLER_API_ITEM_MESSAGES } from "@/lib/seller-api-stock-price";

/**
 * SELLER-API-1 commit 11: the public docs page for the seller's developer. noindex until launch (owner decision), no
 * menu link except "API təlimatı" (T13) on the seller's "API açarları" page. Texts: T19 + D1-D12 (lib/seller-api-text.ts)
 * word for word; examples are code; both error tables are generated from the API's own fixed English messages (T20),
 * so the page can never disagree with the API. Static: no database read.
 */
export const metadata: Metadata = { title: T.docsTitle, description: T.docsSubtitle, robots: { index: false, follow: false } };

const BASE = "https://shopbagati.com/api/seller/v1";
const CURL = `# ${"GET /ping"}
curl -s -H "Authorization: Bearer $BAGATI_KEY" ${BASE}/ping

# ${"POST /stock-price"}
curl -s -X POST ${BASE}/stock-price \\
  -H "Authorization: Bearer $BAGATI_KEY" \\
  -H "Idempotency-Key: sync-2026-12-12T10-00" \\
  -H "Content-Type: application/json" \\
  -d '{"items":[
        {"sku":"1001-RED-M","onHand":14,"asOf":"2026-12-12T09:59:30Z"},
        {"variantId":"cmv0example","price":"42.90","discountPrice":null}
      ]}'

# ${"GET /orders"}
curl -s -H "Authorization: Bearer $BAGATI_KEY" "${BASE}/orders?updatedSince=2026-12-12T00:00:00Z&limit=50"`;

const NODE = `const BASE = "${BASE}";
const headers = { Authorization: \`Bearer \${process.env.BAGATI_KEY}\`, "Content-Type": "application/json" };

async function pushStock(items, idempotencyKey) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(\`\${BASE}/stock-price\`, {
      method: "POST",
      headers: { ...headers, "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ items }),
    });
    if (response.status === 429 || response.status === 503) {
      const wait = Number(response.headers.get("Retry-After") ?? 60);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    const body = await response.json();
    if (!response.ok) throw new Error(\`\${body.error.code}: \${body.error.message}\`);
    return body; // { summary, items: [{ index, status, code?, message? }], requestId }
  }
  throw new Error("still busy");
}

await pushStock([{ sku: "1001-RED-M", onHand: 14, asOf: new Date().toISOString() }], \`sync-\${Date.now()}\`);`;

const pre = "overflow-x-auto rounded-control border border-line bg-surface-sunken p-4 font-mono text-xs leading-5 text-fg";
const cell = "border-b border-line px-3 py-2 align-top";

export default function SellerApiDocsPage() {
  const requestErrors = Object.entries(SELLER_API_ERROR_MESSAGES) as Array<[keyof typeof SELLER_API_ERROR_MESSAGES, string]>;
  const itemErrors = Object.entries(SELLER_API_ITEM_MESSAGES);
  return <LegalDocument title={T.docsTitle}>
    <p><strong>{T.docsSubtitle}</strong></p>
    <p>{D.audience}</p>

    <h2>{D.sections.start}</h2>
    <p>{D.start}</p>

    <h2>{D.sections.address}</h2>
    <p>{D.address}</p>

    <h2>{D.sections.codes}</h2>
    <p>{D.codes}</p>

    <h2>{D.sections.stockModes}</h2>
    <p>{D.stockModes}</p>

    <h2>{D.sections.latest}</h2>
    <p>{D.latest}</p>

    <h2>{D.sections.repeat}</h2>
    <p>{D.repeat}</p>

    <h2>{D.sections.limits}</h2>
    <p>{D.limits}</p>

    <h2>{D.sections.endpoints}</h2>
    <ul>{D.endpoints.split(/(?<=\.) (?=(?:GET|POST) \/)/).map((line) => <li key={line}>{line}</li>)}</ul>

    <h2>{D.sections.examples}</h2>
    <pre className={pre} data-seller-api-example="curl"><code>{CURL}</code></pre>
    <pre className={pre} data-seller-api-example="node"><code>{NODE}</code></pre>

    <h2>{D.sections.errors}</h2>
    <p>{D.errors}</p>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-sm" data-seller-api-error-table="request">
        <thead><tr><th scope="col" className={cell}>HTTP</th><th scope="col" className={cell}>code</th><th scope="col" className={cell}>message</th></tr></thead>
        <tbody>{requestErrors.map(([code, message]) => <tr key={code}><td className={cell}>{SELLER_API_ERROR_STATUS[code]}</td><td className={`${cell} font-mono text-xs`}>{code}</td><td className={cell}>{message}</td></tr>)}</tbody>
      </table>
    </div>
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-sm" data-seller-api-error-table="item">
        <thead><tr><th scope="col" className={cell}>code</th><th scope="col" className={cell}>message</th></tr></thead>
        <tbody>{itemErrors.map(([code, message]) => <tr key={code}><td className={`${cell} font-mono text-xs`}>{code}</td><td className={cell}>{message}</td></tr>)}</tbody>
      </table>
    </div>

    <h2>{D.sections.security}</h2>
    <p>{D.security}</p>
  </LegalDocument>;
}
