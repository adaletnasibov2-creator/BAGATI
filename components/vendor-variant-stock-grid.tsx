"use client";

import { memo } from "react";
import { vendorHint, vendorInput, vendorLabel, vendorOptional } from "@/components/vendor-form";
import { PRODUCT_ENTRY_P3_TEXT as P3 } from "@/lib/product-entry-p3";
import type { RowText } from "@/lib/variant-editor-state";
import { colourDot } from "@/lib/variant-size-sets";
import type { OptionField } from "@/lib/variant-form-check";
import { VARIANTS_UX_TEXT as T } from "@/lib/variants-ux-text";

/** The round colour sign (decoration; the word stands next to it). An own colour gets a striped one. */
export const ColourDot = memo(function ColourDot({ colour }: { colour: string }) {
  const dot = colourDot(colour);
  return <span aria-hidden="true" className="inline-block h-[18px] w-[18px] shrink-0 rounded-full border border-black/20 ring-1 ring-white" style={{ background: dot ?? "repeating-linear-gradient(45deg,#c9d3ce 0 4px,#fff 4px 8px)" }}/>;
});

export type StockCell = { key: string; /** Above the field: the size, or the colour of a product without sizes. */ label: string; /** "Mavi, XL" for the screen reader. */ name: string; value: string; missing: boolean; wrong: boolean };
type GroupProps = { colour: string; cells: StockCell[]; picking: boolean; canPick: boolean; onStock: (key: string, value: string) => void; onMissing: (key: string, missing: boolean) => void; onPick: (colour: string) => void };

/** The stock fields of one colour. Redrawn only when one of its own values changes (100 options stay quick). */
export const StockGroup = memo(function StockGroup({ colour, cells, picking, canPick, onStock, onMissing, onPick }: GroupProps) {
  return <div role="group" aria-label={colour || T.howMany} className="grid gap-2">
    {(colour || canPick) && <div className="flex min-h-11 items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2 break-words text-sm font-semibold text-fg">{colour && <><ColourDot colour={colour}/>{colour}</>}</span>
      {canPick && <button type="button" aria-label={colour ? `${colour}: ${picking ? T.pickDone : T.pickMissing}` : undefined} aria-expanded={picking} onClick={() => onPick(colour)} className="min-h-11 shrink-0 px-1 text-sm font-semibold text-primary underline underline-offset-2 hover:text-primary-hover">{picking ? T.pickDone : T.pickMissing}</button>}
    </div>}
    <div className="grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))]">{cells.map((cell) => picking
      ? <button key={cell.key} type="button" aria-pressed={!cell.missing} onClick={() => onMissing(cell.key, !cell.missing)} className={`min-h-12 min-w-11 break-words rounded-control border px-2 text-sm font-semibold ${cell.missing ? "border-dashed border-line-strong bg-white text-fg-muted line-through" : "border-primary bg-primary text-white"}`}>{cell.label}</button>
      : cell.missing
        ? <div key={cell.key} className="grid min-w-0 content-end gap-1 text-center text-xs font-semibold text-fg-muted"><span className="break-words">{cell.label}</span><span className="grid min-h-12 place-items-center rounded-control border border-dashed border-line-strong font-normal">{T.missing}</span></div>
        : <label key={cell.key} className="grid min-w-0 content-end gap-1 text-center text-xs font-semibold text-fg"><span className="break-words">{cell.label}</span><input data-stock-input="" className={`${vendorInput} !px-1 text-center !text-base aria-[invalid=true]:!border-2 aria-[invalid=true]:!bg-danger-subtle`} type="text" inputMode="numeric" autoComplete="off" enterKeyHint="next" maxLength={7} aria-label={`${cell.name}: ${T.howMany}`} aria-invalid={cell.wrong || undefined} value={cell.value} onChange={(event) => onStock(cell.key, event.target.value)}/></label>)}</div>
  </div>;
}, (before, after) => before.colour === after.colour && before.picking === after.picking && before.canPick === after.canPick && before.onStock === after.onStock && before.onMissing === after.onMissing && before.onPick === after.onPick
  && before.cells.length === after.cells.length && before.cells.every((cell, index) => { const next = after.cells[index]; return cell.key === next.key && cell.label === next.label && cell.value === next.value && cell.missing === next.missing && cell.wrong === next.wrong; }));

export type ExtraRow = { key: string; name: string; price: string; discountPrice: string; sku: string; threshold: string; wrong: ReadonlySet<OptionField> };
/** One line for a whole size ("XXL": Qara, Ağ, Mavi) and then its options one by one; `shared` only when there are several colours. */
export type ExtraGroup = { title: string; shared: { name: string; keys: string[]; price: string; discountPrice: string } | null; rows: ExtraRow[] };

/** V16: own price, discount, code and warning level. Closed at the start; most products do not need it. */
export function OptionExtras({ groups, onText }: { groups: ExtraGroup[]; onText: (keys: string[], values: RowText) => void }) {
  const field = (label: string, value: string, change: (value: string) => void, wrong = false, numeric: "decimal" | "numeric" | "text" = "decimal", optional = false) => <label className={vendorLabel}><span>{label}{optional && <span className={vendorOptional}> (istəyə bağlı)</span>}</span><input className={vendorInput} type="text" inputMode={numeric} autoComplete="off" aria-invalid={wrong || undefined} value={value} onChange={(event) => change(event.target.value)}/></label>;
  return <div className="grid gap-4">
    <p className={vendorHint}>Qiymət boşdursa, əsas qiymət istifadə olunur.</p>
    {groups.map((group) => <div key={group.title} role="group" aria-label={group.title || T.extras} className="grid gap-3 rounded-control border border-line bg-surface-page p-3">
      {group.title && <h4 className="text-sm font-semibold text-fg">{group.title}</h4>}
      {group.shared && <div role="group" aria-label={group.shared.name} className="grid gap-2 border-b border-line pb-3">
        <p className="break-words text-sm font-medium text-fg">{group.shared.name}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {field(P3.price, group.shared.price, (price) => onText(group.shared!.keys, { price }))}
          {field(P3.discountPrice, group.shared.discountPrice, (discountPrice) => onText(group.shared!.keys, { discountPrice }))}
        </div>
      </div>}
      {group.rows.map((row) => <div key={row.key} role="group" aria-label={row.name} className="grid gap-2">
        <p className="break-words text-sm font-medium text-fg">{row.name}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {field(P3.price, row.price, (price) => onText([row.key], { price }), row.wrong.has("price"))}
          {field(P3.discountPrice, row.discountPrice, (discountPrice) => onText([row.key], { discountPrice }), row.wrong.has("discountPrice"))}
          {field(P3.sku, row.sku, (sku) => onText([row.key], { sku }), row.wrong.has("sku"), "text", true)}
          {field(P3.lowStock, row.threshold, (threshold) => onText([row.key], { threshold }), row.wrong.has("lowStockThreshold"), "numeric")}
        </div>
      </div>)}
    </div>)}
  </div>;
}
