"use client";
/**
 * REVIEWS-1: the review of one bought item on the buyer's order page: the buyer's own review when it exists, else
 * "Rəy yaz" with a small form. The server decides `allowed` (lib/reviews.ts reviewAllowed) and checks everything again
 * on the POST. Comment = plain text (React escapes it; links are never made clickable). No optimistic UI.
 */
import { useRouter } from "next/navigation";
import { useFreshPage } from "@/components/use-fresh-page";
import { type FormEvent, useId, useRef, useState } from "react";
import { PenLine } from "lucide-react";
import { ReviewStars } from "@/components/review-stars";
import { Button, buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Textarea } from "@/components/ui/field";
import { REVIEW_COMMENT_MAX, REVIEW_TEXT } from "@/lib/review-text";

type OwnReview = { rating: number; comment: string | null };

export function OrderItemReview({ orderId, orderItemId, productName, allowed, review }: { orderId: string; orderItemId: string; productName: string; allowed: boolean; review: OwnReview | null }) {
  const router = useRouter();
  const freshPage = useFreshPage();
  const id = useId();
  const firstStar = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<OwnReview | null>(null);
  // Keyboard focus follows the form: to the first star when it opens, back to the button when it is closed.
  const [closed, setClosed] = useState(false);

  const own = sent ?? review;
  if (own) {
    return <div data-order-review="own" className="mt-4 rounded-control bg-surface-page p-4">
      {sent && <p role="status" className="mb-2 text-sm font-medium text-primary">{REVIEW_TEXT.sent}</p>}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-fg">{REVIEW_TEXT.own}<ReviewStars value={own.rating} label={REVIEW_TEXT.star(own.rating)}/></p>
      <p className="mt-1 whitespace-pre-line break-words text-sm leading-6 text-fg-body">{own.comment || REVIEW_TEXT.noComment}</p>
    </div>;
  }
  if (!allowed) return null;

  if (!open) {
    return <button type="button" data-order-review="open" autoFocus={closed} aria-label={`${REVIEW_TEXT.open}: ${productName}`} onClick={() => setOpen(true)} className={cx(buttonClass({ variant: "secondary", size: "sm" }), "mt-4 min-h-11 w-full sm:w-auto")}>
      <PenLine aria-hidden="true" size={16} strokeWidth={2}/>{REVIEW_TEXT.open}
    </button>;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!rating) { setError(REVIEW_TEXT.ratingRequired); firstStar.current?.focus(); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(orderItemId)}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rating, comment }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.review?.rating !== "number") {
        setError(typeof data.error === "string" ? data.error : REVIEW_TEXT.failed);
        // Reviewed in another tab: the refreshed page shows that review instead of the form.
        if (data.code === "ALREADY_REVIEWED") router.refresh();
        return;
      }
      await freshPage();
      setSent({ rating: data.review.rating, comment: typeof data.review.comment === "string" ? data.review.comment : null });
    } catch {
      setError(REVIEW_TEXT.failed);
    } finally {
      setBusy(false);
    }
  }

  return <form data-order-review="form" aria-label={`${REVIEW_TEXT.open}: ${productName}`} onSubmit={(event) => void submit(event)} className="mt-4 grid gap-4 rounded-control border border-line bg-surface-page p-4">
    <fieldset className="min-w-0">
      <legend className="text-sm font-medium text-fg">{REVIEW_TEXT.ratingLabel}</legend>
      <div className="mt-1 flex flex-wrap items-center gap-x-3">
        <div className="-ml-2 flex">
          {[1, 2, 3, 4, 5].map((value) => <label key={value} className="relative grid h-11 w-11 cursor-pointer place-items-center rounded-control text-2xl focus-within:outline focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-focus">
            <input ref={value === 1 ? firstStar : undefined} autoFocus={value === 1} type="radio" name={`${id}-rating`} value={value} checked={rating === value} onChange={() => { setRating(value); setError(""); }} aria-label={REVIEW_TEXT.star(value)} className="sr-only"/>
            <span aria-hidden="true" className={value <= rating ? "text-gold-700" : "text-line-strong"}>★</span>
          </label>)}
        </div>
        {rating > 0 && <span aria-hidden="true" className="text-sm text-fg-secondary">{REVIEW_TEXT.star(rating)}</span>}
      </div>
    </fieldset>
    <Textarea id={`${id}-comment`} label={REVIEW_TEXT.commentLabel} hint={REVIEW_TEXT.note} value={comment} onChange={(event) => setComment(event.target.value)} maxLength={REVIEW_COMMENT_MAX} rows={4}/>
    {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
    <div className="flex flex-col gap-2 sm:flex-row">
      <Button type="submit" size="sm" loading={busy} loadingLabel={REVIEW_TEXT.sending} className="min-h-11">{REVIEW_TEXT.submit}</Button>
      <button type="button" disabled={busy} onClick={() => { setOpen(false); setClosed(true); setError(""); }} className={cx(buttonClass({ variant: "secondary", size: "sm" }), "min-h-11")}>{REVIEW_TEXT.close}</button>
    </div>
  </form>;
}
