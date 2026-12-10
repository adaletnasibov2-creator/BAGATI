"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { returnCheckStep, STILL_PROCESSING_TEXT, type ReturnCheckAnswer } from "@/lib/payment-return-check";

/**
 * After returning from the bank: asks the server to check the payment and shows its one answer for the whole order.
 * EPOINT-B2: the return link carries the order id only, so by default the server checks EVERY started store payment
 * of the order (EPOINT-B3 reconcile) and answers "Ödəniş tamamlanmayıb" while any store payment still waits. When the
 * caller knows which store order was paid (`storeOrderId`, for the pay buttons of task C2) only that one is checked.
 * The texts are the existing ones; the page below refreshes and shows one line per store.
 * EPOINT-FIX-1 (G3): while the bank try is still open (`processing`), it asks again a few times over about 10 seconds
 * (lib/payment-return-check.ts) before it shows a message; the page refreshes once, at the end.
 */
export function EpointReturnCheck({ orderId, storeOrderId }: { orderId: string; storeOrderId?: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("Ödəniş bankdan yoxlanılır");
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = (checksDone: number) => {
      fetch("/api/payments/epoint/reconcile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(storeOrderId ? { orderId, storeOrderId } : { orderId }) })
        .then(async (response) => ({ ...((await response.json()) as object), ok: response.ok }) as ReturnCheckAnswer)
        .then((data) => {
          if (cancelled) return;
          const step = returnCheckStep(data, checksDone + 1);
          if (step.kind === "wait") { timer = setTimeout(() => check(checksDone + 1), step.delayMs); return; }
          if (step.kind === "still") setMessage(STILL_PROCESSING_TEXT);
          else setMessage(data.message || "Ödəniş statusu yeniləndi");
          router.refresh();
        })
        .catch(() => { if (!cancelled) setMessage("Ödəniş statusu yenilənmədi. Səhifəni yenidən açın."); });
    };
    check(0);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [orderId, storeOrderId, router]);
  return <p data-epoint-return-check="" role="status" className="mt-3 text-sm text-muted">{message}</p>;
}
