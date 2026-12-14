/**
 * REVIEWS-1: five stars for a rating. Only whole stars, rounded DOWN (4.6 -> four), so the picture never shows more than
 * the reviews say. The one text a screen reader hears is `label`. No hooks: usable on the server and in the browser.
 */
import { cx } from "@/components/ui/cx";

export function ReviewStars({ value, label, className }: { value: number; label: string; className?: string }) {
  const full = Math.max(0, Math.min(5, Math.floor(value)));
  return <span role="img" aria-label={label} className={cx("tracking-widest text-gold-700", className)}>
    {"★".repeat(full)}<span className="text-line-strong">{"★".repeat(5 - full)}</span>
  </span>;
}
