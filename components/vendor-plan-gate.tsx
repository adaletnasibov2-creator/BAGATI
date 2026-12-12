import Link from "next/link";

/**
 * `messageOnly` (FIRST-DAY-1): before approval, or with the admin's free grant, only the sentence itself; no "not in your
 * package" title and no link to the plans. The server decides it (entitlementErrorResponse hidePlanWording).
 */
export default function VendorPlanGate({ storeId, message, messageOnly = false }: { storeId: string; message: string; messageOnly?: boolean }) {
  if (messageOnly) return <section data-vendor-plan-gate="message" className="mt-5 rounded-card border border-gold-200 bg-[#faf5ec] p-5 text-sm leading-6 text-fg-body" role="status"><p>{message}</p></section>;
  return <section className="mt-5 rounded-2xl border border-[#e8d9b5] bg-[#fbf8f0] p-5" role="status">
    <h2 className="font-semibold text-[#142d38]">Bu imkan paketinizə daxil deyil</h2>
    <p className="mt-2 text-sm text-slate-600">{message}</p>
    <Link href={`/vendor/${storeId}/subscription`} className="mt-4 inline-flex rounded-xl bg-[#173c40] px-4 py-2.5 text-sm font-semibold text-white">Abunəlik planlarına bax</Link>
  </section>;
}
