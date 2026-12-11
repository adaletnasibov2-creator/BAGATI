"use client";

import { useState } from "react";
import { vendorHint, vendorInput, vendorLabel, vendorOptional } from "@/components/vendor-form";
import { normalizeStoreSocialUrl, STORE_SOCIAL_FIELDS, STORE_SOCIAL_PLATFORMS, type StoreSocialPlatform } from "@/lib/store-social-links";
import { STOREFRONT_TEXT } from "@/lib/storefront-text";

export type StoreSocialValues = { instagramUrl?: string | null; facebookUrl?: string | null; tiktokUrl?: string | null; websiteUrl?: string | null };

/**
 * STORE-FRONT-1 commit 7: the store's four optional social links in the seller profile editor (V10 labels, V11 hint).
 * The inputs are part of the profile form (their names are the Store columns), so the normal "save" sends them; the
 * server normalises them again and refuses a wrong host with V12. Here the same rule shows V12 under the field when
 * it loses focus, so the seller sees the problem before saving.
 */
export function VendorStoreSocialFields({ store }: { store: StoreSocialValues }) {
  const [errors, setErrors] = useState<Partial<Record<StoreSocialPlatform, string>>>({});
  const check = (platform: StoreSocialPlatform, value: string) => {
    const result = normalizeStoreSocialUrl(platform, value);
    setErrors((previous) => ({ ...previous, [platform]: result.ok ? undefined : result.error }));
  };
  return <div data-store-social-fields="" className="grid min-w-0 gap-4 sm:col-span-2 sm:grid-cols-2">
    {STORE_SOCIAL_PLATFORMS.map((platform) => {
      const field = STORE_SOCIAL_FIELDS[platform];
      const errorId = `${field}-error`;
      return <label key={platform} className={vendorLabel}>
        <span>{STOREFRONT_TEXT.socialFields[platform]} <span className={vendorOptional}>(istəyə bağlı)</span></span>
        <input name={field} type="text" inputMode="url" autoComplete="off" maxLength={1000} defaultValue={store[field] ?? ""}
          aria-describedby={errors[platform] ? `store-social-hint ${errorId}` : "store-social-hint"} aria-invalid={errors[platform] ? true : undefined}
          onBlur={(event) => check(platform, event.currentTarget.value)} className={vendorInput}/>
        {errors[platform] && <span id={errorId} role="alert" className="text-xs font-medium leading-5 text-danger">{errors[platform]}</span>}
      </label>;
    })}
    <p id="store-social-hint" className={`${vendorHint} sm:col-span-2`}>{STOREFRONT_TEXT.socialHint}</p>
  </div>;
}
