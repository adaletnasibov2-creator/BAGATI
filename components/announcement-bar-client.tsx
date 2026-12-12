"use client";

import { useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { ANNOUNCEMENT_DISMISS_KEY, type AnnouncementView } from "@/lib/announcement";
import { ANNOUNCEMENT_TONE_CLASSES } from "@/components/announcement-tones";

/**
 * The visible bar with its dismiss button. Text is plain text (React escapes it). The dismissal is remembered for this
 * browser session and this signature only; storage errors (private mode, blocked storage) are ignored.
 */
export default function AnnouncementBarClient({ bar, signature }: { bar: AnnouncementView; signature: string }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  function dismiss() {
    try { sessionStorage.setItem(ANNOUNCEMENT_DISMISS_KEY, signature); } catch { /* storage unavailable: hide for this page view only */ }
    setDismissed(true);
  }
  const external = bar.href?.startsWith("https://");
  const text = bar.href
    ? external
      ? <a href={bar.href} className="underline underline-offset-2" rel="noopener noreferrer">{bar.text}</a>
      : <Link href={bar.href} className="underline underline-offset-2">{bar.text}</Link>
    : bar.text;
  return <div className={`bagati-focus-current ${ANNOUNCEMENT_TONE_CLASSES[bar.tone]} text-sm`}>
    <div className="container flex min-h-10 items-center gap-3 py-0.5">
      <p className="min-w-0 flex-1 break-words py-2 text-center font-medium leading-5">{text}</p>
      <button type="button" onClick={dismiss} aria-label="Elanı bağla" className="-mr-3 grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-black/10 focus-visible:outline-offset-[-2px]focus-visible:outline focus-visible:outline-2 focus-visible:outline-current">
        <X size={20} aria-hidden="true" />
      </button>
    </div>
  </div>;
}
