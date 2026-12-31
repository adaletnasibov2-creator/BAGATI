"use client";

/** ADMIN-STAFF-2: own password, then the phone (2-step login); only then the panel. The token leaves the address bar at once. */
import { useEffect, useState, type FormEvent } from "react";
import AdminTwoFactorEnrollment from "@/components/admin-two-factor-enrollment";
import { buttonClass, inputClass } from "@/components/admin-ui/styles";
import { PasswordInput } from "@/components/password-input";
import { finishAuthNavigation } from "@/lib/auth-client";
import { STAFF_REUSED_TEXT as R, STAFF_TEXT as T } from "@/lib/staff-text";

const field = "grid gap-1.5 text-sm font-medium text-fg-body";

export function AdminStaffSetup() {
  const [token, setToken] = useState<string | null>(null);
  const [step, setStep] = useState<"password" | "phone">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    setToken((current) => current || value || "");
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget), password = String(values.get("password") ?? "");
    if (password !== String(values.get("again") ?? "")) { setError(R.mismatch); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/setup", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", referrerPolicy: "no-referrer", body: JSON.stringify({ token, password }) });
      const data = await response.json().catch(() => ({}));
      if (response.ok) setStep("phone"); else setError(data.error || R.failed);
    } catch { setError(R.offline); }
    finally { setBusy(false); }
  }

  if (token === null) return null;
  if (!token) return <p role="alert" className="mt-6 rounded-control bg-red-50 p-4 text-sm text-red-800">{T.badLink}</p>;
  if (step === "phone") return <div className="mt-4 grid gap-5"><p className="text-sm leading-6 text-fg-secondary">{T.phoneStep}</p><AdminTwoFactorEnrollment mode="login" onFinished={() => finishAuthNavigation("/admin")} /></div>;
  return <form onSubmit={submit} className="mt-3 grid gap-4">
    <p className="text-sm leading-6 text-fg-secondary">{T.setupHint}</p>
    <div className={field}><label htmlFor="staff-setup-password">{T.password}</label><PasswordInput id="staff-setup-password" name="password" autoComplete="new-password" required minLength={12} maxLength={128} className={inputClass} /></div>
    <div className={field}><label htmlFor="staff-setup-again">{T.passwordAgain}</label><PasswordInput id="staff-setup-again" name="again" autoComplete="new-password" required minLength={12} maxLength={128} className={inputClass} /></div>
    {error && <p role="alert" className="rounded-control bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <button disabled={busy} className={buttonClass("primary", "min-h-11 w-full")}>{busy ? R.busy : T.continue}</button>
  </form>;
}
