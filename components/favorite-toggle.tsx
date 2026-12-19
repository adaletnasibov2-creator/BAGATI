"use client";
import { useEffect, useState } from "react";
import { HeartIcon } from "@/components/header-icons";

const KEY = "bagati_favorites";
function readFavorites(): string[] { try { const parsed = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []; } catch { return []; } }
/** `compact` (product cards, DESIGN-PRO-1): the same 44 px target with a smaller 34 px disc, so it covers less of the photo. */
export function FavoriteToggle({ productId, compact = false }: { productId: string; compact?: boolean }) {
  const [saved, setSaved] = useState(false);
  useEffect(() => { setSaved(readFavorites().includes(productId)); const sync = () => setSaved(readFavorites().includes(productId)); window.addEventListener("bagati:favorites", sync); return () => window.removeEventListener("bagati:favorites", sync); }, [productId]);
  function toggle() { const favorites = readFavorites(); const next = favorites.includes(productId) ? favorites.filter((id) => id !== productId) : [...favorites, productId]; localStorage.setItem(KEY, JSON.stringify(next)); setSaved(next.includes(productId)); window.dispatchEvent(new Event("bagati:favorites")); }
  const label = saved ? "Sevimlilərdən çıxar" : "Sevimlilərə əlavə et";
  if (compact) return <button type="button" aria-label={label} aria-pressed={saved} onClick={toggle} className="group/heart grid h-11 w-11 place-items-center rounded-full text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-focus"><span className="grid h-[34px] w-[34px] place-items-center rounded-full bg-white/95 transition-[background-color,transform] duration-150 group-hover/heart:bg-brand-100 motion-safe:group-active/heart:scale-90 group-aria-pressed/heart:bg-gold-100 group-aria-pressed/heart:ring-1 group-aria-pressed/heart:ring-gold-600 motion-reduce:transition-none"><HeartIcon size={20} filled={saved} /></span></button>;
  return <button type="button" aria-label={label} aria-pressed={saved} onClick={toggle} className="grid h-11 w-11 place-items-center rounded-full border border-line bg-white text-primary shadow-subtle transition-[background-color,border-color,transform] duration-150 hover:border-brand-300 hover:bg-brand-50 active:bg-brand-100 motion-safe:active:scale-95 aria-pressed:border-gold-600 aria-pressed:bg-gold-100 aria-pressed:hover:bg-gold-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"><HeartIcon size={20} filled={saved} /></button>;
}
