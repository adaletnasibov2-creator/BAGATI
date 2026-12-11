"use client";

import { useState } from "react";
import { vendorHint, vendorLabel, vendorOptional, vendorTextarea } from "@/components/vendor-form";
import { cleanStorePolicyText, STORE_POLICY_MAX, STORE_POLICY_TEXT, storePolicyLength, type StorePolicyField } from "@/lib/store-policy";

export type StorePolicyValues = { returnPolicy?: string | null; deliveryNote?: string | null };

const FIELDS: { field: StorePolicyField; label: string; hint: string }[] = [
  { field: "returnPolicy", label: STORE_POLICY_TEXT.returnPolicyLabel, hint: STORE_POLICY_TEXT.returnPolicyHint },
  { field: "deliveryNote", label: STORE_POLICY_TEXT.deliveryNoteLabel, hint: STORE_POLICY_TEXT.deliveryNoteHint },
];

/**
 * STORE-FRONT-1 commit 9: the store's own conditions in the seller profile editor, two optional plain-text fields.
 * They are part of the profile form (their names are the Store columns), so the normal "save" sends them; the server
 * cleans them and refuses more than 1000 characters. The counter counts the text as it will be saved (cleaned,
 * trimmed); over the limit the approved error shows and the field is marked invalid. No maxLength: a longer paste is
 * not cut silently.
 */
export function VendorStorePolicyFields({ store }: { store: StorePolicyValues }) {
  const [values, setValues] = useState<Record<StorePolicyField, string>>({ returnPolicy: store.returnPolicy ?? "", deliveryNote: store.deliveryNote ?? "" });
  return <>{FIELDS.map(({ field, label, hint }) => {
    const count = storePolicyLength(cleanStorePolicyText(values[field]));
    const tooLong = count > STORE_POLICY_MAX;
    return <label key={field} data-store-policy-field={field} className={`${vendorLabel} sm:col-span-2`}>
      <span>{label} <span className={vendorOptional}>(istəyə bağlı)</span></span>
      <textarea name={field} rows={4} value={values[field]} onChange={(event) => { const next = event.target.value; setValues((previous) => ({ ...previous, [field]: next })); }}
        aria-describedby={`${field}-hint ${field}-count${tooLong ? ` ${field}-error` : ""}`} aria-invalid={tooLong || undefined} className={vendorTextarea}/>
      <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span id={`${field}-hint`} className={vendorHint}>{hint}</span>
        <span id={`${field}-count`} className={`text-xs font-normal tabular-nums ${tooLong ? "font-semibold text-danger" : "text-fg-muted"}`}>{STORE_POLICY_TEXT.counter(count)}</span>
      </span>
      {tooLong && <span id={`${field}-error`} role="alert" className="text-xs font-medium leading-5 text-danger">{STORE_POLICY_TEXT.tooLong}</span>}
    </label>;
  })}</>;
}
