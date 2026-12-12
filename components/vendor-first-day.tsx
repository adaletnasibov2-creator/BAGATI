import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { focusRing } from "@/components/ui/cx";
import { FIRST_DAY_TEXT } from "@/lib/first-day-text";

/**
 * FIRST-DAY-1: small parts of the seller dashboard and store list (D3, D4). They only show what the server already
 * computed for the seller's own store; nothing here approves, sends or publishes anything.
 */

/** D3: what a draft or rejected store needs before "Yoxlamaya göndər": the legal fields, then sending. */
export function VendorReviewNeeds({ storeId, missingLegalFields }: { storeId: string; missingLegalFields: string[] }) {
  const legalDone = missingLegalFields.length === 0;
  const link = `font-semibold text-primary underline-offset-2 hover:underline ${focusRing} rounded-sm`;
  const Mark = legalDone ? CheckCircle2 : Circle;
  return <div data-vendor-review-needs="" className="mt-3">
    <h2 className="font-sans text-sm font-semibold text-fg">{FIRST_DAY_TEXT.neededForReview}</h2>
    <ul className="mt-1.5 grid gap-1 text-sm leading-6 text-fg-body">
      <li className="flex items-start gap-2"><Mark size={16} aria-hidden="true" className={`mt-1 shrink-0 ${legalDone ? "text-primary" : "text-line-strong"}`}/><span className="min-w-0 break-words">Hüquqi məlumatlar{legalDone ? <span className="sr-only"> — tamamlanıb</span> : <>. Çatışmır: {missingLegalFields.join(", ")}. <Link href={`/vendor/${storeId}/profile`} className={link}>Hüquqi məlumatı daxil et</Link></>}</span></li>
      <li className="flex items-start gap-2"><Circle size={16} aria-hidden="true" className="mt-1 shrink-0 text-line-strong"/><Link href={`/vendor/${storeId}/profile`} className={link}>Yoxlamaya göndər</Link></li>
    </ul>
  </div>;
}

/** D4: the points only the administrator can finish. */
export function VendorAdminChecks({ points, className = "mt-3" }: { points: string[]; className?: string }) {
  if (!points.length) return null;
  return <div data-vendor-admin-checks="" className={className}>
    <p className="text-sm font-semibold text-fg">{FIRST_DAY_TEXT.adminChecks}</p>
    <ul className="mt-1 list-inside list-disc space-y-0.5 text-sm text-fg-body">{points.map((point) => <li key={point}>{point}</li>)}</ul>
  </div>;
}

/** D6: before approval, on the seller's own product pages: ready drafts go live by themselves when the store is approved. */
export function VendorAutoPublishNotice({ className = "mt-5" }: { className?: string }) {
  return <p data-vendor-auto-publish="" role="note" className={`rounded-card border border-gold-200 bg-[#faf5ec] px-4 py-3 text-sm leading-6 text-fg-body ${className}`}>{FIRST_DAY_TEXT.draftsGoLive}</p>;
}

/** D3: "Məcburi" / "İstəyə bağlı" tag of one checklist step. */
export function VendorStepTag({ required }: { required: boolean }) {
  return <Badge tone={required ? "gold" : "neutral"} data-vendor-step-tag={required ? "required" : "optional"}>{required ? FIRST_DAY_TEXT.required : FIRST_DAY_TEXT.optional}</Badge>;
}
