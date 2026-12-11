import { Section } from "@/components/admin-ui/section";
import { publicStorePolicyText, STORE_POLICY_TEXT } from "@/lib/store-policy";

/**
 * STORE-FRONT-1 commit 9: the admin store page shows the seller's own conditions read-only (exactly what the public
 * page shows: the same cleaning). Plain text, escaped by React, line breaks kept. "—" when a field is empty. The admin
 * cannot edit them here; only the seller writes them.
 */
export function AdminStorePolicies({ returnPolicy, deliveryNote }: { returnPolicy: string | null; deliveryNote: string | null }) {
  const rows = [
    { key: "returnPolicy", label: STORE_POLICY_TEXT.returnPolicyLabel, text: publicStorePolicyText(returnPolicy) },
    { key: "deliveryNote", label: STORE_POLICY_TEXT.deliveryNoteLabel, text: publicStorePolicyText(deliveryNote) },
  ];
  return <div data-admin-store-policies="" className="mt-5"><Section title={STORE_POLICY_TEXT.sectionTitle}>
    <dl className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
      {rows.map((row) => <div key={row.key} data-admin-store-policy={row.key} className="min-w-0">
        <dt className="text-sm font-semibold text-fg">{row.label}</dt>
        <dd className="mt-1 whitespace-pre-line break-words text-sm leading-6 text-fg-body [overflow-wrap:anywhere]">{row.text ?? "—"}</dd>
      </div>)}
    </dl>
  </Section></div>;
}
