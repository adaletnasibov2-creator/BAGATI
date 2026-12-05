"use client";

/**
 * SELLER-VARIANTS-2: the simple colour x size editor (owner-approved texts, release-output/seller-variants-audit-1-report.md
 * section 8). Same props and the same hidden `variants` / `variantsEnabled` inputs as components/vendor-variant-editor.tsx,
 * which stays unchanged as the advanced mode (other options, old-format products). Logic in lib/variant-editor-state.ts.
 */
import { useState, type ReactNode } from "react";
import VendorImageUploader from "@/components/vendor-image-uploader";
import VendorVariantEditor from "@/components/vendor-variant-editor";
import { VendorFormSection, vendorCheckbox, vendorHint, vendorInput, vendorLabel, vendorNotice, vendorOptional } from "@/components/vendor-form";
// PRODUCT-ENTRY-P3: G2 labels; prices are text inputs read with the form price rules (lib/product-entry-p3.ts).
import { PRODUCT_ENTRY_P3_TEXT as P3 } from "@/lib/product-entry-p3";
import { buttonClass } from "@/components/ui/button";
import { suggestedVariantValues } from "@/lib/vendor-variant-suggestions";
import { normalizeVariantText, type ExistingVariant } from "@/lib/variant-matrix";
import {
  applyStockToAll, gridSize, hasActiveVariants, payloadRows, rebuild, rowKey, savedActiveRowsWith, selectedInGroup, sizeAutoOpenChange, startEditor, submittedVariantsEnabled,
  toAdvancedInitial, withAllValues, withoutGroupValues, type RowText, type SimpleState,
} from "@/lib/variant-editor-state";
import { SIZE_1_TEXT } from "@/lib/size-requirement";

const SHOE_SIZES = Array.from({ length: 12 }, (_, index) => String(35 + index)); // 35-46
const ONE_SIZE = "Tək ölçü";
const chip = (selected: boolean) => `min-h-11 rounded-full border px-4 py-2 text-sm font-medium transition-colors ${selected ? "border-primary bg-primary text-white" : "border-line-strong bg-white text-fg hover:border-primary"}`;
const smallButton = "inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong bg-white px-4 text-sm font-medium text-fg transition-colors hover:border-primary hover:text-primary";
const EMPTY: SimpleState = { colourKey: "Rəng", sizeKey: "Ölçü", colours: [], sizes: [], colourPhotos: {}, rows: [], text: {}, autoOff: [], flaggedPhotos: [] };

/**
 * SIZE-1 S4: `requiresSize` (the chosen category or its parent needs a size): the block opens by itself with hint Z5
 * and the sizes first. Opened by itself with nothing chosen, the form still sends "no variants" (submittedVariantsEnabled).
 * Every preset group has "Hamısını seç" / "Seçilənləri sil"; both go through rebuild (buildVariants), so the rows,
 * saved rows, the 100-variant limit and its message and the confirm for saved variants are the same as single clicks.
 */
export default function VendorVariantMatrixEditor({ initial, storeId, name = "variants", categoryName = "", error, assetsUrl, requiresSize = false, autoOpenAtStart = true }: { initial: ExistingVariant[]; storeId: string; name?: string; categoryName?: string; error?: ReactNode; assetsUrl?: string; requiresSize?: boolean; autoOpenAtStart?: boolean }) {
  // Parsed once: the create form passes a new array on every render.
  const [start] = useState(() => startEditor(initial ?? []));
  const [mode, setMode] = useState<"simple" | "advanced">(start.mode);
  const [advancedInitial, setAdvancedInitial] = useState<ExistingVariant[]>(start.mode === "advanced" ? start.initial : []);
  const [state, setState] = useState<SimpleState>(start.mode === "simple" ? start.state : EMPTY);
  // VARIANTS-FIX-1 F1: ticked only when a saved variant is switched on (all switched off = the box was unticked).
  const [hadActive] = useState(() => hasActiveVariants(initial ?? []));
  const [enabled, setEnabled] = useState(hadActive);
  const [message, setMessage] = useState("");
  const [customColour, setCustomColour] = useState("");
  const [customSize, setCustomSize] = useState("");
  const [sameStock, setSameStock] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // SIZE-1 S4: opened by itself for a size category (only a product without saved variants; closed again when the
  // category changes to one without the rule and nothing was chosen). Adjusted during render (derived state).
  // VARIANTS-FIX-1: the edit form passes autoOpenAtStart=false (the box follows the saved variants; before, it re-opened
  // by itself after every save in a size category). A box the seller ticked or unticked is never changed for them.
  const [autoOpened, setAutoOpened] = useState(false);
  const [userChose, setUserChose] = useState(false);
  const [seenRequiresSize, setSeenRequiresSize] = useState(autoOpenAtStart ? false : requiresSize);
  if (requiresSize !== seenRequiresSize) {
    setSeenRequiresSize(requiresSize);
    const change = sizeAutoOpenChange({ requiresSize, enabled, autoOpened, hadActive, userChose, anyActiveRow: state.rows.some((row) => row.isActive) });
    if (change === "open") { setEnabled(true); setAutoOpened(true); }
    else if (change === "close") { setEnabled(false); setAutoOpened(false); }
  }

  if (mode === "advanced") return <>
    {start.mode === "advanced" && <p className={vendorNotice}>Bu məhsulun seçimləri köhnə qaydada saxlanıb. Onları aşağıda əvvəlki kimi dəyişə bilərsiniz.</p>}
    {requiresSize && <p data-size-required-hint="" className={vendorNotice}>{SIZE_1_TEXT.formHint}</p>}
    <VendorVariantEditor initial={advancedInitial} storeId={storeId} name={name} categoryName={categoryName} error={error} assetsUrl={assetsUrl}/>
  </>;

  const errorText = (code: string) => code === "DUPLICATE_COLOUR" ? "Bu rəng artıq əlavə olunub." : code === "DUPLICATE_SIZE" ? "Bu ölçü artıq əlavə olunub." : code === "TOO_MANY_VARIANTS" ? "Bir məhsul üçün ən çox 100 variant ola bilər. Rəng və ya ölçü sayını azaldın." : "";
  const apply = (change: Partial<Pick<SimpleState, "colours" | "sizes" | "colourPhotos">>) => {
    const result = rebuild(state, change, storeId);
    if (!result.ok) { setMessage(errorText(result.error)); return false; }
    setState(result.state); setMessage(""); return true;
  };
  const has = (list: string[], value: string) => list.some((item) => normalizeVariantText(item) === normalizeVariantText(value));
  const confirmRemove = (axis: "colour" | "size", value: string) => !savedActiveRowsWith(state, axis, value) || window.confirm(`${value} üçün variantlar saytdan gizlədiləcək. Köhnə sifarişlər dəyişməyəcək. Davam edək?`);

  function addColour(raw: string) {
    const value = raw.trim(); if (!value) return;
    if (has(state.colours, value)) { setMessage("Bu rəng artıq əlavə olunub."); return; }
    if (apply({ colours: [...state.colours, value] })) setCustomColour("");
  }
  function removeColour(value: string) {
    if (!confirmRemove("colour", value)) return;
    const photos = { ...state.colourPhotos }; delete photos[value];
    apply({ colours: state.colours.filter((item) => item !== value), colourPhotos: photos });
  }
  function toggleColour(value: string) {
    const existing = state.colours.find((item) => normalizeVariantText(item) === normalizeVariantText(value));
    if (existing) removeColour(existing); else addColour(value);
  }
  // "Hamısını seç": one rebuild with every value of the group (TOO_MANY_VARIANTS shows the existing message, nothing
  // changes). "Seçilənləri sil": the group's selected values go, except a saved switched-on one the seller keeps.
  function selectAll(axis: "colour" | "size", group: readonly string[]) {
    if (axis === "colour") apply({ colours: withAllValues(state.colours, group) });
    else apply({ sizes: withAllValues(state.sizes, group) });
  }
  function clearSelected(axis: "colour" | "size", group: readonly string[]) {
    const list = axis === "colour" ? state.colours : state.sizes;
    const keep = new Set(selectedInGroup(list, group).filter((value) => !confirmRemove(axis, value)));
    const next = withoutGroupValues(list, group, (value) => keep.has(value));
    if (axis === "size") { apply({ sizes: next }); return; }
    const photos = Object.fromEntries(Object.entries(state.colourPhotos).filter(([colour]) => next.includes(colour)));
    apply({ colours: next, colourPhotos: photos });
  }
  const groupButtons = (axis: "colour" | "size", label: string, group: readonly string[]) => {
    const list = axis === "colour" ? state.colours : state.sizes;
    const chosen = selectedInGroup(list, group).length;
    return <span className="flex flex-wrap gap-2">
      <button type="button" disabled={chosen === group.length} aria-label={`${label}: ${SIZE_1_TEXT.selectAll}`} onClick={() => selectAll(axis, group)} className={`${smallButton} disabled:opacity-50`}>{SIZE_1_TEXT.selectAll}</button>
      <button type="button" disabled={chosen === 0} aria-label={`${label}: ${SIZE_1_TEXT.clearSelected}`} onClick={() => clearSelected(axis, group)} className={`${smallButton} disabled:opacity-50`}>{SIZE_1_TEXT.clearSelected}</button>
    </span>;
  };
  function addSize(raw: string) {
    const value = raw.trim(); if (!value) return;
    if (has(state.sizes, value)) { setMessage("Bu ölçü artıq əlavə olunub."); return; }
    if (apply({ sizes: [...state.sizes, value] })) setCustomSize("");
  }
  function removeSize(value: string) {
    if (!confirmRemove("size", value)) return;
    apply({ sizes: state.sizes.filter((item) => item !== value) });
  }
  function toggleSize(value: string) {
    const existing = state.sizes.find((item) => normalizeVariantText(item) === normalizeVariantText(value));
    if (existing) removeSize(existing); else addSize(value);
  }
  const setText = (key: string, values: RowText) => setState((current) => ({ ...current, text: { ...current.text, [key]: { ...current.text[key], ...values } } }));
  const setActive = (index: number, isActive: boolean) => setState((current) => ({ ...current, rows: current.rows.map((row, i) => (i === index ? { ...row, isActive } : row)) }));

  const inGrid = gridSize(state.colours, state.sizes);
  const gridRows = state.rows.slice(0, inGrid);
  // VARIANTS-FIX-1 F1: "on" is decided from the switched-on rows; when it is off, no row is sent (the server refuses a
  // list with variantsEnabled=false), so the old switched-off rows never travel alone.
  const submitEnabled = submittedVariantsEnabled({ enabled, autoOpened, payloadRows: state.rows.filter((row) => row.isActive).length });
  const payload = submitEnabled ? payloadRows(state) : [];
  const groups = state.colours.length ? state.colours.map((colour) => ({ colour, rows: gridRows.map((row, index) => ({ row, index })).filter(({ row }) => row.options[state.colourKey] === colour) })) : [{ colour: "", rows: gridRows.map((row, index) => ({ row, index })) }];
  const anyOff = gridRows.some((row) => !row.isActive) || state.rows.length > inGrid;
  const sizePresets: Array<[string, string[]]> = [["Geyim ölçüləri", suggestedVariantValues("Ölçü")], ["Ayaqqabı ölçüləri", SHOE_SIZES], ["Tək ölçü", [ONE_SIZE]]];
  const colourPresets = suggestedVariantValues("Rəng");

  const sizesSection = <section className="grid gap-3" aria-labelledby="variant-sizes-title">
    <div><h3 id="variant-sizes-title" className="text-sm font-semibold text-fg">Ölçülər</h3><p className={vendorHint}>Satdığınız ölçüləri seçin.</p></div>
    {sizePresets.map(([label, values]) => <div key={label} className="grid gap-2"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-medium text-fg-secondary">{label}</p>{values.length > 1 && groupButtons("size", label, values)}</div><div className="flex flex-wrap gap-2">{values.map((value) => <button key={value} type="button" aria-pressed={has(state.sizes, value)} onClick={() => toggleSize(value)} className={chip(has(state.sizes, value))}>{value}</button>)}</div></div>)}
    <div className="grid gap-2 sm:grid-cols-[1fr_auto]"><input className={vendorInput} value={customSize} placeholder="Başqa ölçü yazın" aria-label="Başqa ölçü yazın" onChange={(event) => setCustomSize(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addSize(customSize); } }}/><button type="button" onClick={() => addSize(customSize)} className={smallButton}>+ Ölçü əlavə et</button></div>
    {state.sizes.length ? <div className="flex flex-wrap gap-2">{state.sizes.map((size) => <span key={normalizeVariantText(size)} className="inline-flex min-h-11 items-center gap-1 rounded-full border border-brand-200 bg-primary-tint pl-4 pr-1 text-sm font-medium text-primary">{size}<button type="button" aria-label={`${size} ölçüsünü sil`} onClick={() => removeSize(size)} className="inline-flex h-11 min-w-11 items-center justify-center rounded-full font-semibold hover:bg-white">×</button></span>)}</div> : <p className="text-sm text-fg-muted">Hələ ölçü əlavə edilməyib.</p>}
  </section>;

  return <VendorFormSection title="Məhsul seçimləri" bodyClassName="gap-5">
    <input type="hidden" name={name} value={JSON.stringify(payload)}/>
    <input type="hidden" name={`${name}Enabled`} value={String(submitEnabled)}/>
    <label className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-control border px-4 py-3 text-sm font-medium text-fg transition-colors ${enabled ? "border-primary bg-primary-subtle" : "border-line-strong bg-white hover:border-primary"}`}><input type="checkbox" checked={enabled} onChange={(event) => { setEnabled(event.target.checked); setAutoOpened(false); setUserChose(true); }} className={vendorCheckbox}/> Bu məhsulun fərqli rəngləri və ya ölçüləri var</label>
    {requiresSize && <p data-size-required-hint="" className={vendorNotice}>{SIZE_1_TEXT.formHint}</p>}
    {enabled ? <>
      {requiresSize && sizesSection}
      <section className="grid gap-3" aria-labelledby="variant-colours-title">
        <div><h3 id="variant-colours-title" className="text-sm font-semibold text-fg">Rənglər</h3><p className={vendorHint}>Satdığınız rəngləri seçin. Hər rəngin öz şəkillərini yükləyin.</p></div>
        {groupButtons("colour", "Rənglər", colourPresets)}
        <div className="flex flex-wrap gap-2">{colourPresets.map((value) => <button key={value} type="button" aria-pressed={has(state.colours, value)} onClick={() => toggleColour(value)} className={chip(has(state.colours, value))}>{value}</button>)}</div>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]"><input className={vendorInput} value={customColour} placeholder="Başqa rəng yazın" aria-label="Başqa rəng yazın" onChange={(event) => setCustomColour(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addColour(customColour); } }}/><button type="button" onClick={() => addColour(customColour)} className={smallButton}>+ Rəng əlavə et</button></div>
        {!state.colours.length && <p className="text-sm text-fg-muted">Hələ rəng əlavə edilməyib.</p>}
        <div className="grid gap-3 lg:grid-cols-2">{state.colours.map((colour) => <article key={normalizeVariantText(colour)} className="grid min-w-0 gap-3 rounded-control border border-line bg-surface-page p-4">
          <div className="flex items-center justify-between gap-2"><h4 className="min-w-0 break-words font-semibold text-fg">{colour}</h4><button type="button" aria-label={`${colour} rəngini sil`} onClick={() => removeColour(colour)} className="inline-flex h-11 min-w-11 items-center justify-center rounded-full border border-[#f1b9b9] bg-white text-lg font-semibold text-danger hover:bg-danger-subtle">×</button></div>
          <VendorImageUploader key={`photos-${normalizeVariantText(colour)}`} storeId={storeId} name={null} label={`${colour} rəngin şəkilləri`} initialUrls={state.colourPhotos[colour] ?? []} onChange={(urls) => setState((current) => { const result = rebuild(current, { colourPhotos: { ...current.colourPhotos, [colour]: urls } }, storeId); return result.ok ? result.state : current; })} endpointUrl={assetsUrl}/>
        </article>)}</div>
        {state.flaggedPhotos.length > 0 && <p role="status" className={vendorNotice}>Bu şəkil başqa saytdandır və yeni ölçüyə köçürülə bilməz. Şəkli yenidən yükləyin.</p>}
      </section>

      {!requiresSize && sizesSection}

      {message && <p role="status" className="rounded-control bg-primary-subtle px-3 py-2 text-sm text-primary">{message}</p>}

      {inGrid > 0 && <section className="grid gap-3" aria-labelledby="variant-stock-title">
        <div><h3 id="variant-stock-title" className="text-sm font-semibold text-fg">Stok və qiymət</h3><p className={vendorHint}>Hər rəng və ölçü üçün stoku yazın. Qiymət boşdursa, əsas qiymət istifadə olunur.</p></div>
        {state.colours.length > 0 && state.sizes.length > 0 && <p className="text-sm font-medium text-fg" aria-live="polite">{`${inGrid} variant: ${state.colours.length} rəng × ${state.sizes.length} ölçü`}</p>}
        <div className="flex flex-wrap items-end gap-2"><label className={vendorLabel}>Hamısına eyni stok<input className={`${vendorInput} w-32`} type="number" min="0" step="1" inputMode="numeric" value={sameStock} onChange={(event) => setSameStock(event.target.value)}/></label><button type="button" onClick={() => setState((current) => applyStockToAll(current, sameStock))} className={buttonClass({ variant: "secondary", size: "sm" })}>Tətbiq et</button></div>
        {groups.map(({ colour, rows }) => <div key={colour || "all"} className="grid gap-2 rounded-control border border-line bg-surface-page p-3">
          {colour && <h4 className="font-semibold text-fg">{colour}</h4>}
          {rows.map(({ row, index }) => {
            const key = rowKey(row), text = state.text[key] ?? {}, more = Boolean(open[key]);
            const label = row.options[state.sizeKey] ?? row.options[state.colourKey] ?? row.name;
            return <div key={key} className="grid gap-2 rounded-control bg-white p-3">
              <div className="grid grid-cols-[minmax(3rem,auto)_1fr] items-end gap-3 sm:grid-cols-[minmax(4rem,auto)_10rem_auto_auto] sm:items-center">
                <span className="self-center text-sm font-semibold text-fg">{label}</span>
                <label className={vendorLabel}>Stok<input className={vendorInput} type="number" min="0" step="1" inputMode="numeric" value={text.quantity ?? String(row.quantity)} onChange={(event) => setText(key, { quantity: event.target.value })}/></label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-fg"><input type="checkbox" checked={row.isActive} onChange={(event) => setActive(index, event.target.checked)} className={vendorCheckbox}/> Satışda aktiv</label>
                <button type="button" aria-expanded={more} onClick={() => setOpen((current) => ({ ...current, [key]: !more }))} className={smallButton}>{more ? "Daha az" : "Daha çox"}</button>
              </div>
              {more && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className={vendorLabel}>{P3.price}<input className={vendorInput} type="text" inputMode="decimal" autoComplete="off" value={text.price ?? (row.price == null ? "" : String(row.price))} onChange={(event) => setText(key, { price: event.target.value })}/></label>
                <label className={vendorLabel}>{P3.discountPrice}<input className={vendorInput} type="text" inputMode="decimal" autoComplete="off" value={text.discountPrice ?? (row.discountPrice == null ? "" : String(row.discountPrice))} onChange={(event) => setText(key, { discountPrice: event.target.value })}/></label>
                <label className={vendorLabel}><span>{P3.sku} <span className={vendorOptional}>(istəyə bağlı)</span></span><input className={vendorInput} value={text.sku ?? (row.sku ?? "")} onChange={(event) => setText(key, { sku: event.target.value })}/></label>
                <label className={vendorLabel}>Az stok həddi<input className={vendorInput} type="number" min="0" step="1" inputMode="numeric" value={text.threshold ?? String(row.lowStockThreshold)} onChange={(event) => setText(key, { threshold: event.target.value })}/></label>
              </div>}
            </div>;
          })}
        </div>)}
        {anyOff && <p className={vendorHint}>Söndürülmüş variant saytda görünmür, amma silinmir.</p>}
      </section>}

      <section className="grid gap-2" aria-labelledby="variant-advanced-title">
        <h3 id="variant-advanced-title" className="text-sm font-semibold text-fg">Başqa seçimlər (məsələn, material)</h3>
        <div><button type="button" onClick={() => { setAdvancedInitial(toAdvancedInitial(state)); setMode("advanced"); }} className={smallButton}>+ Başqa seçim əlavə et</button></div>
      </section>
    </> : <p className="text-sm text-fg-muted">Seçimləri söndürdükdə əvvəlkilər deaktiv ediləcək. Seçim yoxdursa, əsas məhsulun stoku istifadə olunur.</p>}
    {error}
  </VendorFormSection>;
}
