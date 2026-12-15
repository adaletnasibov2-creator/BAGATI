"use client";

/**
 * VARIANTS-UX-1 commit 5: the "Rəng, ölçü və stok" block of the four product forms (seller and admin, new and edit).
 * One question, then (VARIANTS-SIMPLE-1) colours, sizes, and one card per colour with its photos and a number box per size;
 * an empty box = does not exist. Tapping never asks anything: what the save would hide stands under the cards, and the form
 * asks once, at the save, only about options with stock or old orders (`hideRef`). It is the only place for stock:
 * without options it holds the product's own stock (form fields `quantity` / `lowStockThreshold`), with options the stock
 * of every option (hidden `variants` JSON, `variantsEnabled`), as the routes have always taken them.
 * Logic: lib/variant-editor-state.ts, lib/variant-size-sets.ts, lib/variant-form-check.ts. Texts: lib/variants-ux-text.ts.
 * Other options (memory, material) and old-format products use components/vendor-variant-editor.tsx (advanced form).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import VendorImageUploader from "@/components/vendor-image-uploader";
import VendorVariantEditor from "@/components/vendor-variant-editor";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { ColourDot, OptionExtras, SameStock, StockGroup, type ExtraGroup, type StockCell } from "@/components/vendor-variant-stock-grid";
import { VendorFormSection, vendorFieldError, vendorHint, vendorInput, vendorLabel, vendorNotice } from "@/components/vendor-form";
import { PRODUCT_ENTRY_P3_TEXT as P3 } from "@/lib/product-entry-p3";
import { normalizeVariantText } from "@/lib/variant-matrix";
import {
  bringBack, copyFirstColour, EMPTY_STATE, fromAdvanced, gridSize, hasActiveVariants, hiddenOptions, payloadRows, rebuild, rowKey, rowOn, sizeAutoOpenChange, standsFor, startEditor, stockText, toAdvancedInitial, typeStock,
  type HiddenOption, type RowText, type SavedOption, type SimpleState,
} from "@/lib/variant-editor-state";
import { optionProblems, type OptionField } from "@/lib/variant-form-check";
import { addColour, addSize, categorySizeType, colourChips, sameColour, sameSize, SIZE_TYPES, sizeChips, sizeRanges, sizeTypeFor, withRange, wrongForShoes, type SizeType } from "@/lib/variant-size-sets";
import { SIZE_1_TEXT } from "@/lib/size-requirement";
import { ONE_SIZE_VALUE } from "@/lib/size-values";
import { PLAIN_STOCK_TEXT as P, VARIANTS_SIMPLE_TEXT as S } from "@/lib/variants-simple-text";
import { VARIANTS_UX_TEXT as T } from "@/lib/variants-ux-text";

const chip = (chosen: boolean) => `inline-flex min-h-[46px] min-w-[46px] max-w-full items-center justify-center gap-2 break-words rounded-full border px-4 text-sm font-semibold transition-colors ${chosen ? "border-primary bg-primary text-white" : "border-line-strong bg-white text-fg hover:border-primary"}`;
const tab = (chosen: boolean) => `min-h-[46px] rounded-control border px-2 text-sm font-semibold transition-colors ${chosen ? "border-primary bg-primary text-white" : "border-line-strong bg-white text-fg hover:border-primary"}`;
const rangeChip = "inline-flex min-h-[46px] items-center justify-center rounded-full border border-dashed border-primary bg-primary-subtle px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary-tint";
const link = "min-h-11 justify-self-start px-1 text-left text-sm font-semibold text-primary underline underline-offset-2 hover:text-primary-hover";
const stepTitle = "text-base font-semibold text-fg";
const NO_FIELDS: ReadonlySet<OptionField> = new Set();
/** Asked about at the save: it would really disappear, and it has stock or was ordered. */
const matters = (item: HiddenOption) => item.gone && (item.stock > 0 || item.orders > 0);

export type OwnStock = { quantity: string; threshold: string };
type Note = { axis: "size" | "colour"; text: string; wrong: boolean } | null;
type Props = {
  /** `_count.orderItems`: how often a saved option was ordered (the edit pages send it). */
  initial: SavedOption[]; storeId: string; name?: string; categoryName?: string; assetsUrl?: string; requiresSize?: boolean;
  /** A new product (or a copy): a size category opens the steps by itself and needs a size (V19). An edit follows the saved options. */
  isNew?: boolean;
  /** The product's own stock as loaded; a new product starts empty (D4) with the warning level 5. */
  ownStock?: OwnStock;
  /** Messages of the form: of the options, of the product's own stock. */
  error?: ReactNode; ownError?: ReactNode;
  /** A save was refused: the wrong fields are red from now on (they clear themselves as they are corrected). */
  showProblems?: boolean;
  /** The main price as typed (null = none or unreadable): V16 and the discount check. */
  mainPrice?: number | null;
  /** Seller only: the plan's option places (V28). */
  plan?: { used: number; limit: number } | null;
  onChanged?: () => void;
  onUploading?: (change: 1 | -1) => void;
  /** The server said that a code is taken: the extra part is opened so the codes can be seen. */
  codeTaken?: boolean;
  /**
   * The form calls this before it reads itself: a colour or size that was typed but not added yet is added now (and shown).
   * false = it could not be added (its message is on the page), so the save stops.
   */
  flushRef?: RefObject<(() => boolean) | null>;
  /** The form calls this right before its request: false = the seller keeps what the save would hide (or looks again). */
  hideRef?: RefObject<(() => Promise<boolean>) | null>;
};

/** Enter never saves the form from inside the block: it goes to the next stock field, and from the last one nowhere. */
function onBlockKey(event: KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  if (event.key !== "Enter" || event.defaultPrevented || target.tagName !== "INPUT" || (target as HTMLInputElement).type === "file") return;
  event.preventDefault();
  const fields = [...event.currentTarget.querySelectorAll<HTMLInputElement>("[data-stock-input]")];
  const next = fields[fields.indexOf(target as HTMLInputElement) + 1];
  if (fields.includes(target as HTMLInputElement) && next) { next.focus(); next.select(); }
}

export default function VendorVariantMatrixEditor({ initial, storeId, name = "variants", categoryName = "", assetsUrl, requiresSize = false, isNew = true, ownStock = { quantity: "", threshold: "5" }, error, ownError, showProblems = false, mainPrice = null, plan = null, onChanged, onUploading, codeTaken = false, flushRef, hideRef }: Props) {
  // Parsed once: the create form passes a new array on every render.
  const [start] = useState(() => startEditor(initial ?? []));
  const [mode, setMode] = useState<"simple" | "advanced">(start.mode);
  const [advancedInitial, setAdvancedInitial] = useState<SavedOption[]>(start.mode === "advanced" ? start.initial : []);
  const [state, setState] = useState<SimpleState>(start.mode === "simple" ? start.state : EMPTY_STATE);
  const [hadActive] = useState(() => hasActiveVariants(initial ?? []));
  const [savedCount] = useState(() => (initial ?? []).filter((variant) => variant.id && variant.isActive !== false).length);
  const [enabled, setEnabled] = useState(hadActive);
  const [own, setOwn] = useState<OwnStock>(ownStock);
  const [pickedType, setPickedType] = useState<SizeType | null>(null);
  /** The type whose sizes are chosen (null: read from the sizes). Opening another type changes nothing until one of its sizes is tapped. */
  const [chosenType, setChosenType] = useState<SizeType | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [other, setOther] = useState<{ axis: "size" | "colour"; text: string } | null>(null);
  /** S11 is shown after a refused save; the saved options whose new boxes are red after "Saytda qalsın". */
  const [noNumber, setNoNumber] = useState(false);
  const [wanted, setWanted] = useState<readonly string[]>([]);
  const { confirm, dialog } = useConfirmDialog();
  const [extras, setExtras] = useState(() => start.mode === "simple" && start.state.rows.some((row) => row.isActive && (row.price !== null || row.discountPrice !== null)));

  // A new product in a size category opens by itself; once the question was answered by hand nothing changes it again.
  const [autoOpened, setAutoOpened] = useState(false);
  const [userChose, setUserChose] = useState(false);
  const [seenRequiresSize, setSeenRequiresSize] = useState(isNew ? false : requiresSize);
  if (isNew && requiresSize !== seenRequiresSize) {
    setSeenRequiresSize(requiresSize);
    const change = sizeAutoOpenChange({ requiresSize, enabled, autoOpened, hadActive, userChose, anyActiveRow: state.colours.length + state.sizes.length > 0 });
    if (change === "open") { setEnabled(true); setAutoOpened(true); } else if (change === "close") { setEnabled(false); setAutoOpened(false); }
  }
  // Another category: the size type follows it again as long as no size is chosen.
  const [seenCategory, setSeenCategory] = useState(categoryName);
  if (categoryName !== seenCategory) { setSeenCategory(categoryName); if (!state.sizes.length) setPickedType(null); }

  // The grid with its keys, only worked out again when the options change (not for a typed stock). Colour-major order.
  const { rows: allRows, colours, sizes } = state;
  const grid = useMemo(() => allRows.slice(0, gridSize(colours, sizes)).map((row) => ({ row, key: rowKey(row) })), [allRows, colours, sizes]);
  const payload = useMemo(() => (enabled ? payloadRows(state) : []), [enabled, state]);
  const payloadText = useMemo(() => JSON.stringify(payload), [payload]);
  // The form re-reads itself after typing and clicking; a finished photo upload has no such event, so the block reports every change.
  const reported = useRef(`${enabled}:${payloadText}`);
  useEffect(() => {
    const now = `${enabled}:${payloadText}`;
    if (now === reported.current) return;
    reported.current = now; onChanged?.();
  }, [enabled, payloadText, onChanged]);

  const onStock = useCallback((key: string, quantity: string) => setState((current) => typeStock(current, { [key]: quantity }, storeId)), [storeId]);
  const onText = useCallback((keys: string[], values: RowText) => setState((current) => ({ ...current, text: keys.reduce((text, key) => ({ ...text, [key]: { ...text[key], ...values } }), current.text) })), []);

  const ownFields = <div className="grid gap-4 sm:grid-cols-2">
    <label className={vendorLabel}>{T.howMany}<input name="quantity" className={vendorInput} type="text" inputMode="numeric" autoComplete="off" maxLength={7} aria-invalid={Boolean(ownError) || undefined} value={own.quantity} onChange={(event) => { const quantity = event.target.value; setOwn((current) => ({ ...current, quantity })); }}/></label>
    <label className={vendorLabel}>{P3.lowStock}<input name="lowStockThreshold" className={vendorInput} type="text" inputMode="numeric" autoComplete="off" maxLength={7} value={own.threshold} onChange={(event) => { const threshold = event.target.value; setOwn((current) => ({ ...current, threshold })); }}/></label>
    {ownError && <div className="sm:col-span-2">{ownError}</div>}
  </div>;

  // VARIANTS-SIMPLE-2: a saved product with options that still holds its first stock: shown and editable above the cards, sent as
  // the same `quantity` field, never part of a total (buyers cannot buy it). It goes away once a 0 was saved.
  const plainStock = !isNew && Number(ownStock.quantity) > 0 && <div data-plain-stock="" className={`${vendorNotice} grid gap-2`}>
    <div className="flex flex-wrap items-center gap-3">
      <label htmlFor="options-plain-stock" className="text-sm font-semibold text-fg">{P.title}</label>
      <input id="options-plain-stock" name="quantity" aria-describedby="options-plain-stock-help" className={`${vendorInput} !w-24 !px-1 text-center !text-base`} type="text" inputMode="numeric" autoComplete="off" maxLength={7} aria-invalid={Boolean(ownError) || undefined} value={own.quantity} onChange={(event) => { const quantity = event.target.value; setOwn((current) => ({ ...current, quantity })); }}/>
      <button type="button" disabled={own.quantity.trim() === "0"} onClick={() => { setOwn((current) => ({ ...current, quantity: "0" })); onChanged?.(); }} className="inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong bg-white px-4 text-sm font-semibold text-fg transition-colors hover:border-primary disabled:opacity-50">{P.setZero}</button>
    </div>
    <p id="options-plain-stock-help">{P.help}</p>
    {ownError}
  </div>;

  // Always the newest values: the form calls it from its submit handler.
  const flush = useRef<() => boolean>(() => true);
  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = () => flush.current();
    return () => { flushRef.current = null; };
  }, [flushRef]);
  const pending = mode === "simple" && enabled && other?.text.trim() ? other : null;
  const hidden = useMemo(() => (mode === "simple" && enabled ? hiddenOptions(state, initial ?? []) : []), [mode, enabled, state, initial]);
  const numberMissing = mode === "simple" && enabled && grid.length > 0 && !grid.some(({ row, key }) => rowOn(state, row, key));
  const ask = useRef<() => Promise<boolean>>(async () => true);
  useEffect(() => {
    flush.current = () => {
      let added = true;
      if (pending) flushSync(() => { added = addOther(true); });
      // A new product that needs a size and has none gets V19 from the form.
      if (added && numberMissing && !(isNew && requiresSize && !state.sizes.length)) { setNoNumber(true); return false; }
      return added;
    };
    ask.current = async () => {
      const list = hidden.filter(matters);
      if (!list.length) return true;
      const message = [...list.map((item) => (item.stock > 0 ? S.hideStock(item.name, item.stock) : S.hideSold(item.name))), "", S.ordersKept].join("\n");
      if (await confirm({ title: S.hideTitle, message, confirmLabel: S.hide, cancelLabel: S.keep })) return true;
      restore(list); setWanted(list.map((item) => item.id));
      return false;
    };
  });
  useEffect(() => {
    if (!hideRef) return;
    hideRef.current = () => ask.current();
    return () => { hideRef.current = null; };
  }, [hideRef]);

  if (mode === "advanced") return <div className="grid gap-5" onKeyDown={onBlockKey}>
    {start.mode === "advanced" && <p className={vendorNotice}>Bu məhsulun seçimləri köhnə qaydada saxlanıb. Onları aşağıda əvvəlki kimi dəyişə bilərsiniz.</p>}
    {requiresSize && <p data-size-required-hint="" className={vendorNotice}>{SIZE_1_TEXT.formHint}</p>}
    <VendorVariantEditor initial={advancedInitial} storeId={storeId} name={name} categoryName={categoryName} error={error} assetsUrl={assetsUrl} ownFields={ownFields} plainStock={plainStock} startOn={start.mode === "simple" || hadActive} showProblems={showProblems} mainPrice={mainPrice} onChanged={onChanged} onUploading={onUploading} simpleOf={(rows) => fromAdvanced(rows, initial ?? [])} onSimple={(next) => { setState(next); setEnabled(true); setNote(null); setOther(null); setPickedType(null); setChosenType(null); setMode("simple"); }}/>
  </div>;

  /** The typed field or an own chip disappears: the keyboard stays in the step, on its "+ Başqa ..." button. */
  function keepFocus(axis: "size" | "colour") { document.getElementById(`options-other-${axis}`)?.focus(); }
  function apply(change: Partial<Pick<SimpleState, "colours" | "sizes">>, axis: "size" | "colour"): boolean {
    const result = rebuild(state, change, storeId);
    if (!result.ok) {
      if (result.error === "TOO_MANY_VARIANTS") setNote({ axis, text: T.tooMany(axis, gridSize(change.colours ?? state.colours, change.sizes ?? state.sizes)), wrong: true });
      return false;
    }
    setState(result.state); setNote(null);
    return true;
  }
  /** S7 / S10: these saved options are chosen again (with 100 combinations there may be no room: V27 says so). */
  function restore(items: readonly HiddenOption[]) {
    const next = bringBack(state, items, storeId);
    if (next === null) { setNote({ axis: "colour", text: T.tooMany("colour", gridSize([...new Set([...state.colours, ...items.flatMap((item) => item.options[state.colourKey] ?? [])])], [...new Set([...state.sizes, ...items.flatMap((item) => item.options[state.sizeKey] ?? [])])])), wrong: true }); return; }
    setState(next); setNote(null); setChosenType(null); setPickedType(null);
  }
  function addTypedColour(raw: string): boolean {
    const result = addColour(state.colours, raw);
    if (result.status === "empty") return true;
    if (result.status === "duplicate") { setNote({ axis: "colour", text: T.duplicate(result.value), wrong: true }); return false; }
    return apply({ colours: [...state.colours, result.value] }, "colour");
  }
  function addTypedSize(raw: string): boolean {
    const result = addSize(state.sizes, raw);
    if (result.status === "empty") return true;
    if (result.status === "duplicate") { setNote({ axis: "size", text: T.duplicate(result.value), wrong: true }); return false; }
    if (!apply({ sizes: [...(result.status === "otherType" ? [] : sizesToKeep()), result.value] }, "size")) return false;
    // A letter typed among shoe sizes: the open type follows the sizes again.
    const fits = result.status !== "otherType" || openType === sizeTypeFor([result.value], categoryName, requiresSize);
    if (!fits) setPickedType(null);
    setChosenType(fits ? openType : null);
    if (!result.known) setNote({ axis: "size", text: T.unusualSize(result.value), wrong: false });
    return true;
  }
  /** D11: sizes of another type are not mixed in. They make way for the first size of the open type; what was saved is named under the cards. */
  function sizesToKeep(): string[] { return openType === (chosenType ?? automaticType) ? state.sizes : []; }
  function chooseType(type: SizeType) {
    if (type === openType) return;
    // "Tək ölçü" and "Ölçü yoxdur" are answers; the other types only show their sizes.
    if ((type === "one" || type === "none") && apply({ sizes: type === "one" ? [ONE_SIZE_VALUE] : [] }, "size")) setChosenType(type);
    setPickedType(type); setOther(null);
  }
  function toggleColour(label: string) {
    if (state.colours.includes(label)) {
      if (apply({ colours: state.colours.filter((colour) => colour !== label) }, "colour") && !colourChips([]).some((item) => item.label === label)) keepFocus("colour");
    } else if (!state.colours.some((colour) => sameColour(colour, label))) apply({ colours: [...state.colours, label] }, "colour");
  }
  function toggleSize(label: string) {
    if (state.sizes.includes(label)) {
      if (apply({ sizes: state.sizes.filter((size) => size !== label) }, "size") && !sizeChips(openType, [], kidsShoes).some((item) => item.label === label)) keepFocus("size");
    } else if (!state.sizes.some((size) => sameSize(size, label))) addTypedSize(label);
  }
  /** `saving`: a value that is already chosen needs no message then, it is simply there. */
  function addOther(saving = false): boolean {
    if (!other) return true;
    const held = saving && (other.axis === "size" ? addSize(state.sizes, other.text) : addColour(state.colours, other.text)).status === "duplicate";
    const added = held || (other.axis === "size" ? addTypedSize(other.text) : addTypedColour(other.text));
    if (added) { setOther(null); if (!saving) keepFocus(other.axis); }
    return added;
  }

  const kidsShoes = Boolean(categorySizeType(categoryName)?.kidsShoes);
  const automaticType = sizeTypeFor(state.sizes, categoryName, requiresSize);
  const openType: SizeType = pickedType !== null && !(pickedType === "none" && requiresSize) ? pickedType : automaticType;
  const types = SIZE_TYPES.filter((type) => type !== "none" || !requiresSize);
  const problems = showProblems ? optionProblems(payload, { mainPrice, needsSize: isNew && requiresSize && !state.sizes.length }) : null;
  const wrongFields = new Map(problems?.text ? payload.map((row, index) => [rowKey(row), problems.fields[index]] as const) : []);
  const wrongOf = (key: string) => wrongFields.get(key) ?? NO_FIELDS;
  type GridRow = (typeof grid)[number];
  const activeGrid = grid.filter(({ row, key }) => rowOn(state, row, key));
  // "Saytda qalsın" on an option that now has sizes: the boxes that stand for it stay red until one of them has a number.
  const unanswered = hidden.filter((item) => wanted.includes(item.id) && matters(item));
  const wrongStock = (row: GridRow["row"], key: string) => wrongOf(key).has("quantity") || unanswered.some((item) => standsFor(row.options, item.options));
  const both = colours.length > 0 && sizes.length > 0;
  const cell = ({ row, key }: GridRow, label: string): StockCell => ({ key, label, name: [row.options[state.colourKey], row.options[state.sizeKey]].filter(Boolean).join(", "), value: stockText(state, row, key), wrong: wrongStock(row, key) });
  const width = Math.max(sizes.length, 1);
  const groups = (colours.length ? colours : [""]).map((colour, at) => ({ colour, cells: grid.slice(at * width, (at + 1) * width).map((item) => cell(item, item.row.options[state.sizeKey] ?? "")) }));
  const writeAll = (cells: StockCell[], quantity: string) => setState((current) => typeStock(current, Object.fromEntries(cells.map((item) => [item.key, quantity])), storeId));
  // S5: the saved stock of options that have other options now; by colour when they had one, else once above the cards.
  const replaced = hidden.filter((item) => item.replaced && item.stock > 0);
  const ofColour = (item: HiddenOption, colour: string) => colour !== "" && item.options[state.colourKey] !== undefined && normalizeVariantText(item.options[state.colourKey]) === normalizeVariantText(colour);
  const beforeLine = (items: HiddenOption[]) => items.length > 0 && <p data-stock-before="" className={vendorNotice}>{S.before(items.reduce((sum, item) => sum + item.stock, 0))}</p>;
  const leaving = hidden.filter((item) => !item.replaced);

  const extrasWrong = [...wrongFields.values()].some((fields) => fields.has("price") || fields.has("discountPrice") || fields.has("sku") || fields.has("lowStockThreshold"));
  const extrasOpen = extras || extrasWrong || codeTaken;
  const extraRow = ({ row, key }: GridRow, label: string) => { const text = state.text[key] ?? {}; return { key, name: label, price: text.price ?? (row.price === null ? "" : String(row.price)), discountPrice: text.discountPrice ?? (row.discountPrice === null ? "" : String(row.discountPrice)), sku: text.sku ?? (row.sku ?? ""), threshold: text.threshold ?? String(row.lowStockThreshold), wrong: wrongOf(key) }; };
  const common = (values: string[]) => (values.every((value) => value === values[0]) ? values[0] ?? "" : "");
  const extraGroups: ExtraGroup[] = !extrasOpen ? [] : both
    ? sizes.map((size, at) => {
      const rows = grid.filter(({ row, key }, index) => rowOn(state, row, key) && index % sizes.length === at).map((item) => extraRow(item, item.row.options[state.colourKey]));
      return { title: size, rows, shared: rows.length > 1 ? { name: rows.map((row) => row.name).join(", "), keys: rows.map((row) => row.key), price: common(rows.map((row) => row.price)), discountPrice: common(rows.map((row) => row.discountPrice)) } : null };
    }).filter((group) => group.rows.length > 0)
    : [{ title: "", shared: null, rows: activeGrid.map((item) => extraRow(item, item.row.options[state.colourKey] ?? item.row.options[state.sizeKey])) }];
  const samePrice = !extrasOpen && mainPrice !== null && activeGrid.length > 0 && payload.every((row) => !row.isActive || (row.price === null && row.discountPrice === null));
  const planLeft = plan ? Math.max(0, plan.limit - plan.used - (payload.filter((row) => row.isActive).length - savedCount)) : null;

  const noteLine = (axis: "size" | "colour") => note?.axis === axis && <p data-problem={note.wrong ? "" : undefined} role={note.wrong ? "alert" : "status"} className={note.wrong ? vendorFieldError : vendorNotice}>{note.text}</p>;
  const otherField = (axis: "size" | "colour", placeholder: string) => other?.axis === axis && <div className="flex flex-wrap gap-2">
    <input autoFocus data-other-value="" className={`${vendorInput} !w-auto min-w-0 flex-[1_1_10rem]`} value={other.text} placeholder={placeholder} aria-label={placeholder} maxLength={40} onChange={(event) => setOther({ axis, text: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addOther(); } }}/>
    <button type="button" onClick={() => addOther()} className={chip(false)}>{T.add}</button>
  </div>;
  const openOther = (axis: "size" | "colour") => setOther((current) => (current?.axis === axis ? null : { axis, text: "" }));

  const leavingLine = leaving.length > 0 && <div data-will-hide="" role="status" className={`${vendorNotice} grid gap-1`}>
    <p className="break-words">{S.willHide(leaving.map((item) => item.name).join("; "))}</p>
    <button type="button" onClick={() => restore(leaving)} className={link}>{S.bringBack}</button>
  </div>;

  return <div className="min-w-0" onKeyDown={onBlockKey}><VendorFormSection title={T.title} bodyClassName="gap-6">
    <input type="hidden" name={name} value={payloadText}/>
    <input type="hidden" name={`${name}Enabled`} value={String(enabled)}/>
    {(!isNew || !requiresSize || userChose) && <div role="group" aria-labelledby="options-question" className="grid gap-3">
      <h3 id="options-question" className={stepTitle}>{T.question}</h3>
      <div className="grid grid-cols-2 gap-2 sm:max-w-md">{([[false, T.no], [true, T.yes]] as const).map(([value, text]) => <button key={text} type="button" aria-pressed={enabled === value} onClick={() => { setEnabled(value); setAutoOpened(false); setUserChose(true); }} className={`${tab(enabled === value)} !min-h-14 !text-base`}>{text}</button>)}</div>
    </div>}
    {!enabled ? ownFields : <>
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
        <section role="group" aria-labelledby="options-colours" className="grid min-w-0 content-start gap-3">
          <h3 id="options-colours" className={stepTitle}>1. {T.coloursTitle}</h3>
          <div className="flex flex-wrap gap-2">{colourChips(state.colours).map((item) => <button key={item.label} type="button" aria-pressed={item.chosen} onClick={() => toggleColour(item.label)} className={chip(item.chosen)}><ColourDot colour={item.label}/>{item.label}</button>)}<button id="options-other-colour" type="button" aria-expanded={other?.axis === "colour"} onClick={() => openOther("colour")} className={chip(false)}>{T.otherColour}</button></div>
          {otherField("colour", T.writeColour)}
          {noteLine("colour")}
          {!state.colours.length && <p className={vendorHint}>{T.noColourHint}</p>}
        </section>
        <section role="group" aria-labelledby="options-sizes" className="grid min-w-0 content-start gap-3">
          <h3 id="options-sizes" className={stepTitle}>2. {T.sizesTitle}</h3>
          <div role="group" aria-labelledby="options-sizes" className="grid grid-cols-2 gap-1.5 min-[480px]:grid-cols-[repeat(auto-fit,minmax(5.75rem,1fr))]">{types.map((type) => <button key={type} type="button" aria-pressed={openType === type} onClick={() => chooseType(type)} className={tab(openType === type)}>{T.sizeTypes[type]}</button>)}</div>
          {openType !== "none" && openType !== "one" && <>
            {sizeRanges(openType, kidsShoes).length > 0 && <div className="flex flex-wrap gap-2">{sizeRanges(openType, kidsShoes).map(([first, last]) => <button key={first} type="button" onClick={() => { if (apply({ sizes: withRange(sizesToKeep(), openType, first, last, kidsShoes) }, "size")) setChosenType(openType); }} className={rangeChip}>{T.range(first, last)}</button>)}</div>}
            <div className="flex flex-wrap gap-2">{sizeChips(openType, state.sizes, kidsShoes).map((item) => <button key={item.label} type="button" aria-pressed={item.chosen} onClick={() => toggleSize(item.label)} className={chip(item.chosen)}>{item.label}</button>)}<button id="options-other-size" type="button" aria-expanded={other?.axis === "size"} onClick={() => openOther("size")} className={chip(false)}>{T.otherSize}</button></div>
            {otherField("size", T.writeSize)}
          </>}
          {noteLine("size")}
          {wrongForShoes(state.sizes, categoryName) && <p role="status" className={vendorNotice}>{T.notForShoes}</p>}
          {problems?.sizeNeeded && <p data-problem="" role="alert" className={vendorFieldError}>{T.sizeNeeded}</p>}
        </section>
      </div>
      {grid.length > 0 && <section role="group" aria-labelledby="options-stock" className="grid min-w-0 gap-4 border-t border-line pt-5">
        <div className="grid gap-1"><h3 id="options-stock" className={stepTitle}>3. {T.howMany}</h3><p className={vendorHint}>{S.emptyMeans}</p></div>
        {plainStock}
        {beforeLine(replaced.filter((item) => !colours.some((colour) => ofColour(item, colour))))}
        <div className="grid gap-3">{groups.map((group, at) => <div key={group.colour ? normalizeVariantText(group.colour) : "all"} data-colour-card={group.colour} className="grid min-w-0 gap-3 rounded-card border border-line bg-surface-page p-3">
          {group.colour && <VendorImageUploader storeId={storeId} name={null} label={`${group.colour} rəngin şəkilləri`} lineTitle={<><ColourDot colour={group.colour}/>{group.colour}</>} initialUrls={state.colourPhotos[group.colour] ?? []} onChange={(urls) => setState((current) => { const result = rebuild(current, { colourPhotos: { ...current.colourPhotos, [group.colour]: urls } }, storeId); return result.ok ? result.state : current; })} endpointUrl={assetsUrl} onUploading={onUploading}/>}
          {beforeLine(replaced.filter((item) => ofColour(item, group.colour)))}
          <StockGroup colour={group.colour} cells={group.cells} onStock={onStock}/>
          {group.cells.length > 1 && <SameStock colour={group.colour} onWrite={(quantity) => writeAll(group.cells, quantity)}/>}
          {at === 0 && groups.length > 1 && group.cells.some((item) => item.value.trim()) && <button type="button" onClick={() => setState((current) => typeStock(current, copyFirstColour(current), storeId))} className={link}>{S.copyToColours}</button>}
        </div>)}</div>
        {state.flaggedPhotos.length > 0 && <p role="status" className={vendorNotice}>Bu şəkil başqa saytdandır və yeni ölçüyə köçürülə bilməz. Şəkli yenidən yükləyin.</p>}
        {(problems?.text === T.stockNeeded || unanswered.length > 0) && <p data-problem="" role="alert" className={vendorFieldError}>{T.stockNeeded}</p>}
        {noNumber && numberMissing && !unanswered.length && <p data-problem="" role="alert" className={vendorFieldError}>{S.noNumber}</p>}
        {leavingLine}
        {planLeft !== null && planLeft < 200 && <p role="status" className={vendorNotice}>{T.planLeft(planLeft)}</p>}
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><button type="button" aria-expanded={extrasOpen} onClick={() => setExtras(!extrasOpen)} className={link}>{extrasOpen ? T.extrasClose : T.extras}</button>{samePrice && <span className="text-sm text-fg-muted">{T.allPrice(Number.isInteger(mainPrice) ? String(mainPrice) : mainPrice!.toFixed(2))}</span>}</div>
          {extrasOpen && <OptionExtras groups={extraGroups} onText={onText}/>}
        </div>
      </section>}
      {grid.length === 0 && plainStock}
      {grid.length === 0 && leavingLine}
      <button type="button" onClick={() => { setAdvancedInitial(toAdvancedInitial(state)); setMode("advanced"); }} className={link}>{T.toAdvanced}</button>
    </>}
    {error}
  </VendorFormSection>{dialog}</div>;
}
