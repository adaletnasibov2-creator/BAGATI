"use client";

/**
 * DEVICES-1 "Cihazlarım" on /vendor/security: the seller's own devices (POST /api/vendor/devices). Close one OTHER
 * device or all other devices; the device in use is marked "Bu cihaz" and never offered (to leave it, log out).
 * Sellers never block (owner decision Q2). Texts: lib/devices-text.ts (D9, D10, D19, D26-D30 + existing ones).
 */
import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DEVICES_1_REUSED as R, DEVICES_1_TEXT as T, DEVICES_2_TEXT as T2 } from "@/lib/devices-text";

export type SellerDeviceRow = {
  key: string;
  sessionId: string | null;
  label: string | null;
  ipMasked: string | null;
  firstLogin: string;
  lastActive: string;
  state: "active" | "closed" | "expired" | "blocked";
  current: boolean;
};

const STATE = { active: { tone: "primary", label: R.active }, closed: { tone: "neutral", label: T.stateClosed }, expired: { tone: "neutral", label: T2.stateExpired }, blocked: { tone: "danger", label: T.stateBlocked } } as const;

export function SellerDevices({ devices }: { devices: SellerDeviceRow[] }) {
  const freshPage = useFreshPage();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const others = devices.filter((device) => !device.current && device.state === "active");

  async function run(body: { action: "close"; sessionId: string } | { action: "close-others" }, question: string) {
    if (busy || !window.confirm(question)) return;
    setBusy(true); setResult(null);
    try {
      const response = await fetch("/api/vendor/devices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (response.ok) await freshPage();
      setResult(response.ok ? { ok: true, text: data.message || T.closed } : { ok: false, text: data.error || R.failed });
    } catch { setResult({ ok: false, text: R.failed }); }
    finally { setBusy(false); }
  }

  return <div className="grid gap-3" data-seller-devices="">
    <p className="text-sm text-fg-secondary">{T.sellerDescription}</p>
    <ul className="grid gap-2">{devices.map((device) => <li key={device.key} data-seller-device={device.state} className="grid min-w-0 gap-2 rounded-control border border-line p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0 text-sm">
        <p className="flex flex-wrap items-center gap-2 font-medium text-fg">
          <span className="min-w-0 break-words">{device.label ?? R.unknownDevice}</span>
          {device.current && <Badge tone="gold">{T.thisDevice}</Badge>}
          <Badge tone={STATE[device.state].tone}>{STATE[device.state].label}</Badge>
        </p>
        <p className="mt-1 break-words text-xs text-fg-secondary">{T.columnIp}: <span className="font-mono">{device.ipMasked ?? "—"}</span> · {T.columnFirstLogin}: {device.firstLogin} · {T.columnLastActive}: {device.lastActive}</p>
      </div>
      {!device.current && device.state === "active" && device.sessionId && <button type="button" disabled={busy} onClick={() => void run({ action: "close", sessionId: device.sessionId! }, T.confirmClose)} className={buttonClass({ variant: "secondary", size: "sm" })}>{busy ? R.closing : R.close}</button>}
    </li>)}</ul>
    {others.length > 0 && <button type="button" disabled={busy} onClick={() => void run({ action: "close-others" }, R.confirmCloseOthers)} className={`${buttonClass({ variant: "secondary", size: "sm" })} w-fit`}>{T.closeOthers}</button>}
    {result && <p role={result.ok ? "status" : "alert"} className={`text-sm ${result.ok ? "text-primary" : "text-danger"}`}>{result.text}</p>}
    <p className="text-xs text-fg-secondary">{T.timesNote}</p>
  </div>;
}
