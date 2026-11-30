"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BellOff, BellPlus, BellRing } from "lucide-react";
import { cx, focusRing } from "@/components/ui/cx";

/**
 * PUSH-1: "Telefona bildiriş ver" in the seller panel header, next to "Səs bildirişi".
 * Rendered only when the VAPID settings exist (app/vendor/[storeId]/layout.tsx passes the public key).
 * - Nothing happens on load except reading the current state: no permission prompt, no service-worker registration.
 *   Permission is asked ONLY after a click; then /sw.js is registered (scope "/") and the browser subscribes.
 * - States: off → "Telefona bildiriş ver"; on → "Bildirişlər açıqdır" + "Söndür"; unsupported browser, permission
 *   denied, and iPhone not installed to the home screen each show their one sentence in a small panel.
 * - While on, the subscription is re-sent once per tab session, so the server list heals after a clean-up.
 * The button has a fixed 44 px height like the sound button; the panel is position: fixed and portalled to <body>
 * (the header's backdrop-filter would trap it), so nothing in the page moves.
 */
export const VENDOR_PUSH_TEXT = {
  enable: "Telefona bildiriş ver",
  enabled: "Bildirişlər açıqdır",
  disable: "Söndür",
  unsupported: "Bu brauzer bildirişləri dəstəkləmir.",
  denied: "Bildiriş icazəsi verilmədi. Telefonun brauzer ayarlarından icazə verə bilərsiniz.",
  iosInstall: "iPhone-da əvvəlcə saytı Ana ekrana əlavə edin.",
} as const;

type PushState = "loading" | "idle" | "busy" | "on" | "unsupported" | "denied" | "ios-install";

const syncedKey = (storeId: string) => `bagati.vendor.push.synced.${storeId}`;

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = window.atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const current = subscription.options?.applicationServerKey;
  if (!current) return true;
  const a = new Uint8Array(current), b = keyBytes(publicKey);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return Boolean(window.matchMedia?.("(display-mode: standalone)").matches) || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function pushSupported(): boolean {
  return window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export function VendorPushControl({ storeId, publicKey }: { storeId: string; publicKey: string }) {
  const [state, setState] = useState<PushState>("loading");
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const endpoint = `/api/vendor/${encodeURIComponent(storeId)}/push`;

  const save = useCallback(async (subscription: PushSubscription) => {
    const json = subscription.toJSON();
    const response = await fetch(endpoint, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } }),
    });
    return response.ok;
  }, [endpoint]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!pushSupported()) return setState(isIos() && !isStandalone() ? "ios-install" : "unsupported");
      if (Notification.permission === "denied") return setState("denied");
      let subscription: PushSubscription | null = null;
      try { subscription = Notification.permission === "granted" ? await currentSubscription() : null; } catch { subscription = null; }
      if (cancelled) return;
      if (!subscription || !sameKey(subscription, publicKey)) return setState("idle");
      setState("on");
      try {
        if (window.sessionStorage.getItem(syncedKey(storeId)) !== "1" && (await save(subscription))) window.sessionStorage.setItem(syncedKey(storeId), "1");
      } catch { /* the next visit tries again */ }
    })();
    return () => { cancelled = true; };
  }, [publicKey, save, storeId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!wrapper.current?.contains(target) && !panel.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onPointer); };
  }, [open]);

  async function enable() {
    setState("busy");
    try {
      // Asked only here, inside the click.
      const permission = await Notification.requestPermission();
      if (permission === "denied") { setState("denied"); setOpen(true); return; }
      if (permission !== "granted") { setState("idle"); return; }
      await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (subscription && !sameKey(subscription, publicKey)) { await subscription.unsubscribe().catch(() => false); subscription = null; }
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      if (!(await save(subscription))) { await subscription.unsubscribe().catch(() => false); setState("idle"); return; }
      try { window.sessionStorage.setItem(syncedKey(storeId), "1"); } catch { /* private mode */ }
      setState("on");
    } catch {
      setState("Notification" in window && Notification.permission === "denied" ? "denied" : "idle");
    }
  }

  async function disable() {
    setOpen(false);
    setState("busy");
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        await fetch(endpoint, { method: "DELETE", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: subscription.endpoint }) }).catch(() => undefined);
        await subscription.unsubscribe().catch(() => false);
      }
      try { window.sessionStorage.removeItem(syncedKey(storeId)); } catch { /* private mode */ }
    } catch { /* the browser side is what matters; a stale server row is removed on the next 404/410 */ }
    setState("idle");
  }

  function onClick() {
    if (state === "idle") { void enable(); return; }
    if (state === "on" || state === "unsupported" || state === "denied" || state === "ios-install") setOpen((value) => !value);
  }

  const on = state === "on";
  const blocked = state === "unsupported" || state === "denied" || state === "ios-install";
  const label = on ? VENDOR_PUSH_TEXT.enabled : VENDOR_PUSH_TEXT.enable;
  const message = state === "unsupported" ? VENDOR_PUSH_TEXT.unsupported : state === "denied" ? VENDOR_PUSH_TEXT.denied : state === "ios-install" ? VENDOR_PUSH_TEXT.iosInstall : null;
  const Icon = on ? BellRing : blocked ? BellOff : BellPlus;

  return <div ref={wrapper} className="shrink-0" data-vendor-push="" data-state={state}>
    <button type="button" onClick={onClick} disabled={state === "loading" || state === "busy"} aria-busy={state === "busy" || undefined}
      aria-label={label} title={label} aria-expanded={on || blocked ? open : undefined}
      className={cx("inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-sm font-medium transition-colors hover:bg-primary-subtle disabled:cursor-wait", on ? "text-primary" : "text-fg-secondary", focusRing)}>
      <Icon size={18} aria-hidden="true"/>
      <span className="hidden whitespace-nowrap xl:inline">{label}</span>
    </button>
    {open && (on || message) && createPortal(<div ref={panel} role="status" aria-live="polite" data-vendor-push-panel=""
      className="fixed inset-x-4 top-20 z-50 rounded-card border border-line bg-white p-4 shadow-overlay sm:inset-x-auto sm:right-6 sm:w-80">
      {on ? <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-fg"><BellRing size={16} aria-hidden="true" className="text-primary"/>{VENDOR_PUSH_TEXT.enabled}</p>
        <button type="button" onClick={() => void disable()} className={cx("inline-flex h-11 shrink-0 items-center rounded-control border border-line px-4 text-sm font-medium text-fg-secondary transition-colors hover:border-brand-200 hover:text-fg", focusRing)}>{VENDOR_PUSH_TEXT.disable}</button>
      </div> : <p className="text-sm text-fg-body">{message}</p>}
    </div>, document.body)}
  </div>;
}
