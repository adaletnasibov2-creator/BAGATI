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
 */
export function StoreOrderPayButton({ storeOrderId }: { storeOrderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function pay() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    const started = await startStoreOrderPayment(storeOrderId);
    if (started.ok) {
      // The button stays busy until the browser leaves for the bank page.
      window.location.assign(started.redirectUrl);
      return;
    }
    const view = payRefusalView(started.code);
    if (view.kind === "refresh") router.refresh();
    else setMessage(view.text);
    setBusy(false);
  }

  return <div data-store-order-pay="" className="mt-1 w-full">
    <Button size="sm" loading={busy} onClick={() => void pay()}>{STORE_ORDER_PAY_TEXT.button}</Button>
    <p className="mt-2 text-xs leading-5 text-fg-muted">{STORE_ORDER_PAY_TEXT.note}</p>
    {message && <p role="alert" data-store-order-pay-error="" className="mt-2 text-sm font-medium text-danger">{message}</p>}
  </div>;
}
