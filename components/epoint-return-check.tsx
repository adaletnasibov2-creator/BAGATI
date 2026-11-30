"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * After returning from the bank: asks the server to check the payment and shows its one answer for the whole order.
 * EPOINT-B2: the return link carries the order id only, so by default the server checks EVERY started store payment
 * of the order (EPOINT-B3 reconcile) and answers "Ödəniş tamamlanmayıb" while any store payment still waits. When the
 * caller knows which store order was paid (`storeOrderId`, for the pay buttons of task C2) only that one is checked.
 * The texts are the existing ones; the page below refreshes and shows one line per store.
 */
export function EpointReturnCheck({ orderId, storeOrderId }: { orderId: string; storeOrderId?: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("Ödəniş bankdan yoxlanılır");
  useEffect(() => {
    let cancelled = false;
    fetch("/api/payments/epoint/reconcile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(storeOrderId ? { orderId, storeOrderId } : { orderId }) })
      .then((response) => response.json())
      .then((data: { message?: string }) => { if (!cancelled) { setMessage(data.message || "Ödəniş statusu yeniləndi"); router.refresh(); } })
      .catch(() => { if (!cancelled) setMessage("Ödəniş statusu yenilənmədi. Səhifəni yenidən açın."); });
    return () => { cancelled = true; };
  }, [orderId, storeOrderId, router]);
  return <p className="mt-3 text-sm text-muted">{message}</p>;
}
