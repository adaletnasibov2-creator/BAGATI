import { STORE_POLICY_TEXT } from "@/lib/store-policy";

/**
 * STORE-FRONT-1 commit 9: "Mağaza şərtləri" at the very bottom of the public store page. Two sub-blocks, each only when
 * the seller filled it; nothing at all (no placeholder) when both are empty. Plain text: React escapes it, no HTML is
 * interpreted and no link is made clickable; line breaks are kept (whitespace-pre-line) and long words wrap.
 */
export type StorefrontPolicyInfo = { returnPolicy: string | null; deliveryNote: string | null };

export default function StorefrontPolicies({ info }: { info: StorefrontPolicyInfo }) {
  const all: { key: string; title: string; text: string | null }[] = [
    { key: "returnPolicy", title: STORE_POLICY_TEXT.returnPolicyTitle, text: info.returnPolicy },
    { key: "deliveryNote", title: STORE_POLICY_TEXT.deliveryNoteTitle, text: info.deliveryNote },
  ];
  const blocks = all.filter((block): block is { key: string; title: string; text: string } => Boolean(block.text));
  if (!blocks.length) return null;
  return <section id="store-policies" data-store-policies="" aria-labelledby="store-policies-title" className="mt-10 scroll-mt-6 rounded-card border border-line bg-white p-5 sm:p-7">
    <h2 id="store-policies-title" className="font-display text-h3 text-fg">{STORE_POLICY_TEXT.sectionTitle}</h2>
    <div className={`mt-4 grid grid-cols-[minmax(0,1fr)] gap-5 ${blocks.length === 2 ? "md:grid-cols-2" : ""}`}>
      {blocks.map((block) => <div key={block.key} data-store-policy={block.key} className="min-w-0">
        <h3 className="text-sm font-semibold text-fg">{block.title}</h3>
        <p className="mt-2 whitespace-pre-line break-words text-sm leading-7 text-fg-body [overflow-wrap:anywhere]">{block.text}</p>
      </div>)}
    </div>
    <p className="mt-5 border-t border-line pt-3 text-xs text-fg-muted">{STORE_POLICY_TEXT.note}</p>
  </section>;
}
