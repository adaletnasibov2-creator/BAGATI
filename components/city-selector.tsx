"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, MapPin } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { chosenStoreCity, storeCityHref } from "@/lib/store-city-choice";

type City = { id: string; name: string; slug: string };
type MenuPosition = { top: number; left: number; width: number; maxHeight: number };

/**
 * Opens the stores of one city, or of all cities (REGION-ALL-PRODUCTS-1). It never changes an address by itself and
 * never saves or restores a city, so no page is narrowed without the buyer's own choice (lib/store-city-choice.ts).
 * Looks (DESIGN-PRO-1): `compact` = only the map pin, on phones (the name stays the button's label, and a yellow dot marks
 * a chosen city); `onHeader` = white text on the green header; otherwise a bordered field (the phone menu).
 */
export function CitySelector({ cities, compact = false, onHeader = false }: { cities: City[]; compact?: boolean; onHeader?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const menuId = `city-menu-${useId().replace(/:/g, "")}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const activeCity = chosenStoreCity(pathname, params, cities);

  useEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const viewportPadding = 12;
      const width = Math.min(Math.max(rect.width, 220), window.innerWidth - viewportPadding * 2);
      const maxHeight = Math.min(320, window.innerHeight - viewportPadding * 2);
      const left = Math.min(
        Math.max(viewportPadding, rect.right - width),
        window.innerWidth - width - viewportPadding,
      );
      const below = rect.bottom + 8;
      const top = below + maxHeight <= window.innerHeight - viewportPadding
        ? below
        : Math.max(viewportPadding, rect.top - maxHeight - 8);
      setPosition({ top, left, width, maxHeight });
    };

    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function chooseCity(city: City | null) {
    setOpen(false);
    router.push(storeCityHref(pathname, params, city?.slug ?? null));
  }

  // The first choice (id "") is "all cities": the way back from one city's stores to every store.
  const choices: { id: string; name: string; city: City | null }[] = [
    { id: "", name: "Bütün şəhərlər", city: null },
    ...cities.map((city) => ({ id: city.id, name: city.name, city })),
  ];

  const look = compact
    ? "relative grid h-[46px] w-[46px] place-items-center rounded-control bg-white text-primary hover:bg-primary-subtle active:bg-primary-tint"
    : `inline-flex h-11 min-w-0 items-center gap-2 rounded-full px-3 text-left text-sm font-semibold ${onHeader
      ? "max-w-[176px] text-white hover:bg-white/10 active:bg-white/20"
      : "w-[176px] border border-line-strong bg-white text-fg-body hover:border-primary hover:bg-primary-subtle"}`;

  return (
    <div className="min-w-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label={activeCity ? `Şəhər: ${activeCity.name}` : "Şəhər seçin"}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        className={`${look} transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none`}
      >
        {compact ? <>
          <MapPin aria-hidden="true" size={20} />
          {activeCity && <span aria-hidden="true" data-city-chosen="" className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-head-accent ring-2 ring-white" />}
        </> : <>
          <MapPin aria-hidden="true" size={16} className={`shrink-0 ${onHeader ? "" : "text-primary"}`} />
          <span className="min-w-0 flex-1 truncate">
            {activeCity?.name ?? "Şəhər seçin"}
          </span>
          <ChevronDown aria-hidden="true" size={16} className={`shrink-0 transition-transform motion-reduce:transition-none ${onHeader ? "" : "text-fg-muted"} ${open ? "rotate-180" : ""}`} />
        </>}
      </button>

      {open && position && typeof document !== "undefined" && createPortal(
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Şəhər seçin"
          style={{ position: "fixed", top: position.top, left: position.left, width: position.width, maxHeight: position.maxHeight, zIndex: 10000 }}
          className="overflow-y-auto rounded-card border border-line bg-white p-1.5 shadow-overlay"
        >
          {cities.length === 0 ? (
            <p role="menuitem" aria-disabled="true" className="px-3 py-3 text-sm text-fg-muted">
              Aktiv şəhər tapılmadı.
            </p>
          ) : choices.map(({ id, name, city }) => {
            const isSelected = (city?.slug ?? null) === (activeCity?.slug ?? null);
            return (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => chooseCity(city)}
                className={`flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus ${isSelected ? "bg-primary-subtle text-primary" : "text-fg-body hover:bg-primary-subtle hover:text-primary"}`}
              >
                <span className="min-w-0 flex-1">{name}</span>
                {isSelected && <Check aria-hidden="true" size={16} className="shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </div>
  );
}
