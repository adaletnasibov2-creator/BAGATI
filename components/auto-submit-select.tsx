"use client";

import type { SelectHTMLAttributes } from "react";

/**
 * STORE-FRONT-1: a <select> that submits its GET form as soon as the choice changes (the store page sort). Without
 * JavaScript it is a plain select and the form's <noscript> button submits it.
 */
export function AutoSubmitSelect(props: Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange">) {
  return <select {...props} onChange={(event) => event.currentTarget.form?.requestSubmit()}/>;
}
