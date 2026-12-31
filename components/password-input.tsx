"use client";

import { useCallback, useEffect,useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { flushSync } from "react-dom";
import { cx, focusRing } from "@/components/ui/cx";

export const SHOW_PASSWORD_LABEL = "Şifrəni göstər";
export const HIDE_PASSWORD_LABEL = "Şifrəni gizlət";

export type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** Outer margin belongs here, not in `className`: the button is centred on the wrapper. */
  wrapperClassName?: string;
  /** For a field outside a <form>: true while its request is sent; the password is hidden again. */
  submitting?: boolean;
};

type Selection = { start: number; end: number; direction: "forward" | "backward" | "none" };

/**
 * SHOW-PASSWORD-1: the password control of the whole site (ui/field `Input type="password"` renders it too).
 * `className` styles the input. Do not put it inside a <label>: the button's name would join the field's name, so
 * use <label htmlFor>. The shown state is never remembered: submitting the form or leaving the page hides it.
 */
export function PasswordInput({ className, wrapperClassName, submitting = false, disabled, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selection = useRef<Selection | null>(null);

  const change = useCallback((next: boolean) => {
    const element = input.current;
    // Browsers may move the caret when `type` changes; only a focused field has a caret to keep.
    selection.current = element && element === document.activeElement
      ? { start: element.selectionStart ?? 0, end: element.selectionEnd ?? 0, direction: element.selectionDirection ?? "none" }
      : null;
    setVisible(next);
  }, []);

  useLayoutEffect(() => {
    const kept = selection.current;
    selection.current = null;
    if (kept) input.current?.setSelectionRange(kept.start, kept.end, kept.direction);
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    if (submitting) { change(false); return; }
    const form = input.current?.form;
    const hide = () => change(false);
    // Synchronous: the back button can bring this page back exactly as it was left.
    const leave = () => flushSync(hide);
    form?.addEventListener("submit", hide);
    window.addEventListener("pagehide", leave);
    return () => {
      form?.removeEventListener("submit", hide);
      window.removeEventListener("pagehide", leave);
    };
  }, [visible, submitting, change]);

  // Input and button share one grid cell. w-full: without it the wider padding makes the input itself wider than a
  // narrow card (admin login at 320 px). Edge's own eye (::-ms-reveal) is switched off, or there would be two.
  return <span className={cx("grid", wrapperClassName)} data-password-input="">
    <input autoCapitalize="none" autoCorrect="off" spellCheck={false} {...props} ref={input} type={visible ? "text" : "password"} disabled={disabled} className={cx("col-start-1 row-start-1", className, "w-full pr-12 [&::-ms-reveal]:hidden")} />
    <button
      type="button"
      disabled={disabled}
      aria-pressed={visible}
      aria-label={visible ? HIDE_PASSWORD_LABEL : SHOW_PASSWORD_LABEL}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => change(!visible)}
      className={cx("col-start-1 row-start-1 mr-0.5 inline-flex h-11 w-11 items-center justify-center self-center justify-self-end rounded-control text-fg-secondary hover:text-fg disabled:opacity-50", focusRing, "focus-visible:!-outline-offset-4")}
    >
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
        <circle cx="12" cy="12" r="3" />
        {visible && <path d="M4 4l16 16" />}
      </svg>
    </button>
  </span>;
}
