import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";

/**
 * The one section heading of the home page: a bold title and an optional "Hamısına bax" link with a 44 px target. The small
 * line above the title starts at 640 px (DESIGN-PRO-1, owner decision: hidden on phones, where it was cut off). `children`
 * sits next to the link (for example the shelf arrows or "Xəritəyə bax"). `wrapOnPhone` (DESIGN-POLISH-1B): with a button that
 * also shows on phones, the link and the button move together under a title that leaves them no room.
 */
export function HomeSectionHeading({ id, eyebrow, title, href, actionLabel = "Hamısına bax", wrapOnPhone = false, children }: {
  id: string;
  eyebrow: string;
  title: string;
  href?: string;
  actionLabel?: string;
  wrapOnPhone?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={cx("mb-1 flex items-center justify-between gap-2 sm:mb-4 sm:items-end sm:gap-3", wrapOnPhone && "max-sm:mb-3 max-sm:flex-wrap max-sm:gap-x-4 max-sm:gap-y-1")}>
      <div className="min-w-0">
        <p className="hidden truncate text-kicker uppercase text-gold-700 sm:block">{eyebrow}</p>
        <h2 id={id} className="text-xl font-bold tracking-tight text-fg sm:mt-1 sm:text-h2 sm:font-bold">{title}</h2>
      </div>
      {(href || children) && (
        <div className={cx("flex shrink-0 items-center gap-1 sm:gap-2", wrapOnPhone && "max-sm:-ml-2 max-sm:gap-3")}>
          {href && (
            <Link href={href} className={cx(wrapOnPhone ? "" : "-mr-2 sm:mr-0", "inline-flex min-h-11 items-center gap-0.5 whitespace-nowrap rounded-full px-2 text-sm font-semibold text-primary transition-[background-color,transform] motion-safe:active:scale-[0.97] hover:bg-primary-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none")}>
              {actionLabel}<ChevronRight aria-hidden="true" size={16} />
            </Link>
          )}
          {children}
        </div>
      )}
    </div>
  );
}
