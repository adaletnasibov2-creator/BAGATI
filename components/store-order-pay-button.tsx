"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { payRefusalView, startStoreOrderPayment, STORE_ORDER_PAY_TEXT } from "@/lib/payments/store-order-pay";

/**
 * EPOINT-C2: "Ödəniş et" for ONE store order (customer order page). The server page renders it only while Epoint is
 * enabled, only for the owner's order and only for a store order whose own payment is PENDING; this component gets
 * the store order id and nothing else (no amount, no key, no flag it could trust). A click asks the server to start
 * the payment and goes to the bank page it returns; a refusal shows the approved text, or refreshes the page when
 * the store order was paid or cancelled meanwhile. A failed or abandoned try keeps the same button.
 * APPLE-GOOGLE-PAY-1: `wallet` (decided by the server page) adds a second button for the same payment; the server checks
 * again on the click. Without it the markup is exactly as before.
 */
export function StoreOrderPayButton({ storeOrderId, wallet = false }: { storeOrderId: string; wallet?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "card" | "wallet">("");
  const [message, setMessage] = useState("");

  async function pay(method: "card" | "wallet") {
    if (busy) return;
    setBusy(method);
    setMessage("");
    const started = await startStoreOrderPayment(storeOrderId, undefined, method === "wallet" ? "wallet" : undefined);
    if (started.ok) {
      // The button stays busy until the browser leaves for the bank page.
      window.location.assign(started.redirectUrl);
      return;
    }
    const view = payRefusalView(started.code);
    if (view.kind === "refresh") router.refresh();
    else setMessage(view.text);
    setBusy("");
  }

  return <div data-store-order-pay="" className="mt-1 w-full">
    <Button size="sm" loading={busy === "card"} disabled={busy === "wallet"} onClick={() => void pay("card")}>{STORE_ORDER_PAY_TEXT.button}</Button>
    {wallet && <div className="mt-2"><Button size="sm" variant="secondary" data-store-order-pay-wallet="" loading={busy === "wallet"} disabled={busy === "card"} onClick={() => void pay("wallet")}>{STORE_ORDER_PAY_TEXT.walletButton}</Button></div>}
    <p className="mt-2 text-xs leading-5 text-fg-muted">{STORE_ORDER_PAY_TEXT.note}</p>
    {message && <p role="alert" data-store-order-pay-error="" className="mt-2 text-sm font-medium text-danger">{message}</p>}
  </div>;
}
