"use client";

/**
 * ADMIN-STAFF-3: the owner's new-device alerts as a strip on every admin page (owner decision 2026-12-21). It asks the
 * server only when the page belongs to the owner (`enabled`; staff pages never ask) and again after each page change.
 * Nothing is drawn while there is no open alert. Fixed under the top bar, so it never moves the page's content (no
 * layout shift). "Tanıyıram" closes one alert; "İşçilər" opens the security center tab. Texts T41, T42, X2, T28.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { STAFF_DEVICES_REUSED as R, STAFF_DEVICES_TEXT as T } from "@/lib/staff-devices-text";

type Alert = { sessionId: string; text: string };
const ALERTS_URL = "/api/admin/staff-alerts";

export function AdminNewDeviceStrip({ enabled }: { enabled: boolean }) {
  const path = usePathname();
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    fetch(ALERTS_URL, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { alerts?: unknown } | null) => {
        if (stopped || !data || !Array.isArray(data.alerts)) return;
        setAlerts(data.alerts.filter((item): item is Alert => Boolean(item) && typeof item.sessionId === "string" && typeof item.text === "string"));
      })
      .catch(() => undefined);
    return () => { stopped = true; };
  }, [enabled, path]);

  async function acknowledge(sessionId: string) {
    if (busy) return;
    setBusy(sessionId); setError("");
    try {
      const response = await fetch(ALERTS_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId }) });
      if (!response.ok) throw new Error();
      setAlerts((list) => list.filter((item) => item.sessionId !== sessionId));
    } catch { setError(R.failed); }
    finally { setBusy(""); }
  }

  if (!enabled || !alerts.length) return null;
  return <div className="pointer-events-none fixed inset-x-0 top-[68px] z-20 px-4 pt-2 sm:px-7 lg:left-[264px]" data-new-device-strip="">
    <section aria-label={T.alertsTitle} className="pointer-events-auto mx-auto max-w-[1600px] rounded-card border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{T.alertsTitle}</h2>
        <Link href="/admin/security-center/staff" prefetch={false} className="font-medium text-amber-900 underline">{T.tab}</Link>
      </div>
      <ul className="mt-2 grid gap-2">
        {alerts.map((alert) => <li key={alert.sessionId} className="flex flex-wrap items-center justify-between gap-2" data-new-device-alert="">
          <span className="min-w-0 break-words">{alert.text}</span>
          <button type="button" disabled={Boolean(busy)} onClick={() => void acknowledge(alert.sessionId)} className="min-h-11 rounded-control border border-amber-400 bg-white px-3 font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-60">{T.acknowledge}</button>
        </li>)}
      </ul>
      {error && <p role="alert" className="mt-2 text-xs text-red-800">{error}</p>}
    </section>
  </div>;
}
