"use client";

import Image from "next/image";
import { Check } from "lucide-react";
import { CATEGORY_SEED } from "@/lib/category-seed";
import { SHIPPED_SUBCATEGORY_PHOTO_PATHS } from "@/lib/subcategory-photos";

/** Subcategory name of a shipped picture (its slug is the file name), for the button's accessible name. */
const NAMES: Readonly<Record<string, string>> = Object.fromEntries(CATEGORY_SEED.flatMap((top) => top.children.map((child) => [`/images/subcategories/${child.slug}.webp`, child.name])));

/**
 * SUBCATEGORY-ICONS-1 (owner-approved heading "Hazır şəkillər", 2026-12-24): the shipped subcategory pictures as a
 * grid in the admin category dialog. A click stores that picture's exact path in the image field (the server accepts
 * only these exact paths, lib/subcategory-photos.ts); a second click on the chosen one clears it.
 */
export function AdminCategoryPhotoPicker({ value, onChange }: { value: string; onChange: (path: string) => void }) {
  if (!SHIPPED_SUBCATEGORY_PHOTO_PATHS.length) return null;
  return (
    <div className="grid min-w-0 gap-1.5" data-category-photo-picker="">
      <p className="text-sm">Hazır şəkillər</p>
      <div role="group" aria-label="Hazır şəkillər" className="grid max-h-48 grid-cols-4 gap-1.5 overflow-y-auto rounded-control border border-line bg-surface-page p-1.5">
        {SHIPPED_SUBCATEGORY_PHOTO_PATHS.map((path) => {
          const selected = value === path;
          return (
            <button key={path} type="button" aria-pressed={selected} aria-label={NAMES[path] ?? path} title={NAMES[path]} onClick={() => onChange(selected ? "" : path)}
              className={`relative aspect-square min-w-0 overflow-hidden rounded-control border-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus ${selected ? "border-primary" : "border-transparent hover:border-line-strong"}`}>
              <Image src={path} alt="" width={96} height={96} unoptimized loading="lazy" decoding="async" draggable={false} className="h-full w-full object-cover" />
              {selected && <Check aria-hidden="true" size={14} className="absolute right-0.5 top-0.5 rounded-full bg-primary p-0.5 text-white" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
