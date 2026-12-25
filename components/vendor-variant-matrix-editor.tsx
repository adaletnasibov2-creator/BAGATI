"use client";

/**
 * VARIANTS-UX-1 commit 5: the "Rəng, ölçü və stok" block (PRODUCT-FORM-SIMPLE-2 T1) of the four product forms (seller and admin, new and edit).
 * PRODUCT-FORM-SIMPLE-1: first the colour of the main product. VARIANTS-FIX-2: then one card per colour with its photos, its OWN
 * sizes and a number box per size; the main colour has the first card by itself. Without a colour the sizes stand on top. No colour and no size = one plain stock box. The main colour is `colours[0]`; the database has
 * no such mark (lib/variant-editor-state.ts oldestFirst). An empty box = does not exist.
 * Tapping never asks anything: what the save would hide stands under the cards, and the form asks once, at the save, only
 * about options with stock or old orders (`hideRef`). It is the only place for stock:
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
  bringBack, colourSizes, copyFirstColour, EMPTY_STATE, fromAdvanced, gridSize, hasActiveVariants, hiddenOptions, isOwnedStoreImage, oldestFirst, payloadRows, rebuild, rowKey, rowOn, sellsInOptions, setMainColour, standsFor, startEditor, stockText, toAdvancedInitial, typeStock,
  type HiddenOption, type RowText, type SavedOption, type SimpleState,
} from "@/lib/variant-editor-state";
import { optionProblems, type OptionField } from "@/lib/variant-form-check";
import { addColour, addSize, categorySizeType, colourChips, sameSize, SIZE_TYPES, sizeChips, sizeRanges, sizeTypeFor, withRange, wrongForShoes, type SizeType } from "@/lib/variant-size-sets";
import { SIZE_1_TEXT } from "@/lib/size-requirement";
import { ONE_SIZE_VALUE } from "@/lib/size-values";
import { PRODUCT_FORM_SIMPLE_TEXT as F } from "@/lib/product-form-simple-text";
import { PRODUCT_FORM_SIMPLE_2_TEXT as F2 } from "@/lib/product-form-simple-2";
import { PLAIN_STOCK_TEXT as P, VARIANTS_SIMPLE_TEXT as S } from "@/lib/variants-simple-text";
import { VARIANTS_UX_TEXT as T } from "@/lib/variants-ux-text";
import { VARIANTS_FIX_2_TEXT } from "@/lib/variants-fix-2-text";
import { VARIANTS_FIX_3_TEXT } from "@/lib/variants-fix-3-text";
import { presentStockQuantity } from "@/lib/stock-quantity";
import { mainColourFollowsProductPhotos, samePhotoList } from "@/lib/main-colour-photos";

const chip = (chosen: boolean) => `inline-flex min-h-[46px] min-w-[46px] max-w-full items-center justify-center gap-2 break-words rounded-full border px-4 text-sm font-semibold transition-colors ${chosen ? "border-primary bg-primary text-white" : "border-line-strong bg-white text-fg hover:border-primary"}`;
const tab = (chosen: boolean) => `min-h-[46px] rounded-control border px-2 text-sm font-semibold transition-colors ${chosen ? "border-primary bg-primary text-white" : "border-line-strong bg-white text-fg hover:border-primary"}`;
const rangeChip = "inline-flex min-h-[46px] items-center justify-center rounded-full border border-dashed border-primary bg-primary-subtle px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary-tint";
const addCardButton = "min-h-14 w-full rounded-card border-2 border-dashed border-primary bg-primary-subtle px-4 text-base font-semibold text-primary transition-colors hover:bg-primary-tint";
const link = "min-h-11 justify-self-start px-1 text-left text-sm font-semibold text-primary underline underline-offset-2 hover:text-primary-hover";
const stepTitle = "text-base font-semibold text-fg";
const NO_FIELDS: ReadonlySet<OptionField> = new Set();
/** Asked about at the save: it would really disappear, and it has stock or was ordered. */
const matters = (item: HiddenOption) => item.gone && (item.stock > 0 || item.orders > 0);

export type OwnStock = { quantity: string; threshold: string };
/** Where a value is chosen or written: the main colour, the sizes, or another colour under the cards. */
type Place = "colour" | "size" | "extra";
const PLACE_BUTTON: Readonly<Record<Place, string>> = { colour: "options-other-colour", size: "options-other-size", extra: "options-add-colour" };
/** `colour`: whose sizes ("" for the other places and for a product without a colour). */
type Note = { place: Place; colour: string; text: string; wrong: boolean } | null;
/** The size type a card shows: opened by a tap, and the type its chosen sizes belong to (null: read from the sizes). */
type CardTypes = { picked: SizeType | null; chosen: SizeType | null };
const NO_TYPES: CardTypes = { picked: null, chosen: null };
type Props = {
  /** `_count.orderItems`: how often a saved option was ordered (the edit pages send it). */
  initial: SavedOption[]; storeId: string; name?: string; categoryName?: string; assetsUrl?: string; requiresSize?: boolean;
  /** A new product (or a copy): a size category needs a size (V19). An edit follows the saved options. */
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
  /** SMALL-FIXES-2 (B): the photos of "Şəkillər" as they are now. Given: the main colour uses them (lib/main-colour-photos.ts). */
  productPhotos?: readonly string[];
  /** VARIANTS-FIX-3: the form's "Şəkillər" uploader: it stands inside the main product's card (above the older form otherwise). */
  photos?: ReactNode;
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

export default function VendorVariantMatrixEditor({ initial, storeId, name = "variants", categoryName = "", assetsUrl, requiresSize = false, isNew = true, ownStock = { quantity: "", threshold: "5" }, error, ownError, showProblems = false, mainPrice = null, plan = null, onChanged, onUploading, codeTaken = false, flushRef, hideRef, productPhotos, photos }: Props) {
  // Parsed once: the create form passes a new array on every render.
  const [start] = useState(() => startEditor(oldestFirst(initial ?? [])));
  const [mode, setMode] = useState<"simple" | "advanced">(start.mode);
  const [advancedInitial, setAdvancedInitial] = useState<SavedOption[]>(start.mode === "advanced" ? start.initial : []);
  const [state, setState] = useState<SimpleState>(start.mode === "simple" ? start.state : EMPTY_STATE);
  const [hadActive] = useState(() => hasActiveVariants(initial ?? []));
  const [savedCount] = useState(() => (initial ?? []).filter((variant) => variant.id && variant.isActive !== false).length);
  const enabled = sellsInOptions(state, isNew && requiresSize);
  const [own, setOwn] = useState<OwnStock>(ownStock);
  /** Per colour. Opening another type changes nothing until one of its sizes is tapped. */
  const [types, setTypes] = useState<Readonly<Record<string, CardTypes>>>({});
  const [note, setNote] = useState<Note>(null);
  const [other, setOther] = useState<{ place: Place; colour: string; text: string } | null>(null);
  /** The list of colours behind "+ Başqa rəng əlavə et" is open. */
  const [adding, setAdding] = useState(false);
  /** S11 is shown after a refused save; the saved options whose new boxes are red after "Saytda qalsın". */
  const [noNumber, setNoNumber] = useState(false);
  /** T1 / T2 stand on their cards after a refused save (they go away as the card is corrected). */
  const [showCards, setShowCards] = useState(false);
  const [wanted, setWanted] = useState<readonly string[]>([]);
  const { confirm, dialog } = useConfirmDialog();
  const [extras, setExtras] = useState(() => start.mode === "simple" && start.state.rows.some((row) => row.isActive && (row.price !== null || row.discountPrice !== null)));

  // SMALL-FIXES-2 (B): photos asked once. Decided when the main colour is first seen (and again when another colour becomes
  // the main one): its photos follow "Şəkillər" when they are empty or the same; otherwise its own line stays as before.
  // Only the store's own photos are used: an option never takes a link to another site (it would show the "başqa saytdandır" note).
  const ownProductPhotos = useMemo(() => productPhotos?.filter((url) => isOwnedStoreImage(storeId, url)), [productPhotos, storeId]);
  const mainColour = state.colours[0];
  const [follow, setFollow] = useState(() => ({ colour: mainColour, on: mainColourFollowsProductPhotos(mainColour ? state.colourPhotos[mainColour] : undefined, ownProductPhotos) }));
  if (follow.colour !== mainColour) setFollow({ colour: mainColour, on: mainColourFollowsProductPhotos(mainColour ? state.colourPhotos[mainColour] : undefined, ownProductPhotos) });
  // A "Şəkillər" list with a link to another site (admin imports): the main colour keeps its own line, as before.
  const mainFollows = follow.on && follow.colour === mainColour && Boolean(mainColour) && Boolean(ownProductPhotos) && ownProductPhotos?.length === productPhotos?.length;
  useEffect(() => {
    if (!mainFollows || !mainColour || !ownProductPhotos) return;
    setState((current) => {
      if (samePhotoList(current.colourPhotos[mainColour] ?? [], ownProductPhotos)) return current;
      const result = rebuild(current, { colourPhotos: { ...current.colourPhotos, [mainColour]: [...ownProductPhotos] } }, storeId);
      return result.ok ? result.state : current;
    });
  }, [mainFollows, mainColour, ownProductPhotos, storeId]);

  // Another category: the size type follows it again as long as no size is chosen.
  const [seenCategory, setSeenCategory] = useState(categoryName);
  if (categoryName !== seenCategory) { setSeenCategory(categoryName); if (!state.sizes.length) setTypes({}); }

  // The grid with its keys, only worked out again when the options change (not for a typed stock). Colour-major order.
  const { rows: allRows, colours, sizes, sizesOf } = state;
  const grid = useMemo(() => allRows.slice(0, gridSize(colours, sizes, sizesOf)).map((row) => ({ row, key: rowKey(row) })), [allRows, colours, sizes, sizesOf]);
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
  const pending = mode === "simple" && other?.text.trim() ? other : null;
  // Also with nothing chosen any more: the saved options are named and can be brought back.
  const hidden = useMemo(() => (mode === "simple" ? hiddenOptions(state, initial ?? []) : []), [mode, state, initial]);
  const numberMissing = mode === "simple" && enabled && grid.length > 0 && !grid.some(({ row, key }) => rowOn(state, row, key));
  /** Why a colour card cannot be saved: no size although other colours have sizes (T2), or no number at all (T1). */
  const cardProblem = (colour: string): string | null => {
    if (mode !== "simple" || !colour) return null;
    if (sizes.length > 0 && !colourSizes(state, colour).length) return VARIANTS_FIX_2_TEXT.colourWithoutSize(colour);
    const own = grid.filter(({ row }) => normalizeVariantText(row.options[state.colourKey] ?? "") === normalizeVariantText(colour));
    return numberMissing || own.some(({ row, key }) => rowOn(state, row, key)) ? null : VARIANTS_FIX_2_TEXT.colourWithoutStock(colour);
  };
  const cardsWrong = colours.some((colour) => cardProblem(colour) !== null);
  const ask = useRef<() => Promise<boolean>>(async () => true);
  useEffect(() => {
    flush.current = () => {
      let added = true;
      if (pending) flushSync(() => { added = addOther(true); });
      if (added && cardsWrong) { setShowCards(true); return false; }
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
    {photos && <VendorFormSection title="Şəkillər">{photos}</VendorFormSection>}
    {start.mode === "advanced" && <p className={vendorNotice}>Bu məhsulun seçimləri köhnə qaydada saxlanıb. Onları aşağıda əvvəlki kimi dəyişə bilərsiniz.</p>}
    {requiresSize && <p data-size-required-hint="" className={vendorNotice}>{SIZE_1_TEXT.formHint}</p>}
    <VendorVariantEditor initial={advancedInitial} storeId={storeId} name={name} categoryName={categoryName} error={error} assetsUrl={assetsUrl} ownFields={ownFields} plainStock={plainStock} startOn={start.mode === "simple" || hadActive} showProblems={showProblems} mainPrice={mainPrice} onChanged={onChanged} onUploading={onUploading} simpleOf={(rows) => fromAdvanced(rows, initial ?? [])} onSimple={(next) => { setState(next); setNote(null); setOther(null); setAdding(false); setTypes({}); setMode("simple"); }}/>
  </div>;

  /** The typed field, an own chip or a card disappears: the keyboard stays in that part, on its "+ Başqa ..." button. */
  function keepFocus(place: Place, colour = "") { document.getElementById(buttonId(place, colour))?.focus(); }
  function buttonId(place: Place, colour = "") { const at = place === "size" ? state.colours.indexOf(colour) : 0; return at > 0 ? `${PLACE_BUTTON[place]}-${at}` : PLACE_BUTTON[place]; }
  function apply(change: Partial<Pick<SimpleState, "colours" | "sizesOf">>, place: Place, colour = ""): boolean {
    const result = rebuild(state, change, storeId);
    if (!result.ok) {
      if (result.error === "TOO_MANY_VARIANTS") setNote({ place, colour, text: T.tooMany(place === "size" ? "size" : "colour", gridSize(change.colours ?? state.colours, state.sizes, { ...state.sizesOf, ...change.sizesOf })), wrong: true });
      return false;
    }
    setState(result.state); setNote(null);
    return true;
  }
  const applySizes = (colour: string, list: string[]) => apply({ sizesOf: { [normalizeVariantText(colour)]: list } }, "size", colour);
  const setCardTypes = (colour: string, change: Partial<CardTypes>) => setTypes((current) => ({ ...current, [normalizeVariantText(colour)]: { ...(current[normalizeVariantText(colour)] ?? NO_TYPES), ...change } }));
  /** S7 / S10: these saved options are chosen again (with 100 combinations there may be no room: V27 says so). */
  function restore(items: readonly HiddenOption[]) {
    const next = bringBack(state, items, storeId);
    if (next === null) { setNote({ place: "colour", colour: "", text: T.tooMany("colour", grid.length + items.length), wrong: true }); return; }
    setState(next); setNote(null); setTypes({});
  }
  function addTypedColour(raw: string, place: "colour" | "extra"): boolean {
    const result = addColour(state.colours, raw);
    if (result.status === "empty") return true;
    // The main colour may be one that already has a card: it only moves to the first place.
    if (result.status === "duplicate" && (place === "extra" || result.value === state.colours[0])) { setNote({ place, colour: "", text: T.duplicate(result.value), wrong: true }); return false; }
    if (place === "colour") return chooseMain(result.value);
    if (!apply({ colours: [...state.colours, result.value] }, "extra")) return false;
    setAdding(false);
    return true;
  }
  /** One card's sizes and the type it shows. A colour without sizes opens the type of the main colour's sizes. */
  function sizeView(colour: string) {
    const own = colourSizes(state, colour), held = types[normalizeVariantText(colour)] ?? NO_TYPES;
    const byMain = own.length ? own : colourSizes(state, state.colours[0] ?? ""), typeOfSizes = sizeTypeFor(own.length || sizeTypeFor(byMain, categoryName, requiresSize) === "one" ? own : byMain, categoryName, requiresSize);
    // PRODUCT-FORM-SIMPLE-2: the S, M, L chips are open by themselves (no tab to tap first); no size chosen still means no size,
    // and "Ölçü yoxdur" is one tap away. Shoes and children's sizes still open by the category.
    const automatic: SizeType = typeOfSizes === "none" ? "letters" : typeOfSizes;
    const open: SizeType = held.picked !== null && !(held.picked === "none" && requiresSize) ? held.picked : automatic;
    // D11: sizes of another type are not mixed in. They make way for the first size of the open type; what was saved is named under the cards.
    return { own, open, keep: open === (held.chosen ?? automatic) ? own : [] };
  }
  function addTypedSize(raw: string, colour: string): boolean {
    const { own, open, keep } = sizeView(colour), result = addSize(own, raw);
    if (result.status === "empty") return true;
    if (result.status === "duplicate") { setNote({ place: "size", colour, text: T.duplicate(result.value), wrong: true }); return false; }
    if (!applySizes(colour, [...(result.status === "otherType" ? [] : keep), result.value])) return false;
    // A letter typed among shoe sizes: the open type follows the sizes again.
    const fits = result.status !== "otherType" || open === sizeTypeFor([result.value], categoryName, requiresSize);
    setCardTypes(colour, fits ? { chosen: open } : NO_TYPES);
    if (!result.known) setNote({ place: "size", colour, text: T.unusualSize(result.value), wrong: false });
    return true;
  }
  function chooseType(type: SizeType, colour: string) {
    if (type === sizeView(colour).open) return;
    // "Tək ölçü" and "Ölçü yoxdur" are answers; the other types only show their sizes.
    const answered = (type === "one" || type === "none") && applySizes(colour, type === "one" ? [ONE_SIZE_VALUE] : []);
    setCardTypes(colour, { picked: type, ...(answered ? { chosen: type } : {}) }); setOther(null);
  }
  /** One main colour at a time (setMainColour has the rules). Replacing it never makes more options, so there is always room. */
  function chooseMain(label: string): boolean {
    const result = setMainColour(state, label, storeId);
    if (!result.ok) return false;
    setState(result.state); setNote(null);
    if (!result.state.colours.length) setAdding(false);
    return true;
  }
  function tapMain(label: string) {
    const own = !colourChips([]).some((item) => item.label === label);
    if (chooseMain(label) && own) keepFocus("colour");
  }
  function addCard(label: string) {
    if (!apply({ colours: [...state.colours, label] }, "extra")) return;
    setAdding(false); setOther(null); keepFocus("extra");
  }
  function takeOut(label: string) {
    if (apply({ colours: state.colours.filter((colour) => colour !== label) }, "extra")) keepFocus("extra");
  }
  function toggleSize(label: string, colour: string) {
    const { own, open } = sizeView(colour);
    if (own.includes(label)) {
      if (applySizes(colour, own.filter((size) => size !== label)) && !sizeChips(open, [], kidsShoes).some((item) => item.label === label)) keepFocus("size", colour);
    } else if (!own.some((size) => sameSize(size, label))) addTypedSize(label, colour);
  }
  /** `saving`: a value that is already chosen needs no message then, it is simply there. */
  function addOther(saving = false): boolean {
    if (!other) return true;
    const held = saving && (other.place === "size" ? addSize(colourSizes(state, other.colour), other.text) : addColour(state.colours, other.text)).status === "duplicate";
    const added = held || (other.place === "size" ? addTypedSize(other.text, other.colour) : addTypedColour(other.text, other.place));
    if (added) { setOther(null); if (!saving) keepFocus(other.place, other.colour); }
    return added;
  }

  const kidsShoes = Boolean(categorySizeType(categoryName)?.kidsShoes);
  const sizeTypes = SIZE_TYPES.filter((type) => type !== "none" || !requiresSize);
  const problems = showProblems ? optionProblems(payload, { mainPrice, needsSize: isNew && requiresSize && !state.sizes.length }) : null;
  const wrongFields = new Map(problems?.text ? payload.map((row, index) => [rowKey(row), problems.fields[index]] as const) : []);
  const wrongOf = (key: string) => wrongFields.get(key) ?? NO_FIELDS;
  type GridRow = (typeof grid)[number];
  const activeGrid = grid.filter(({ row, key }) => rowOn(state, row, key));
  // "Saytda qalsın" on an option that now has sizes: the boxes that stand for it stay red until one of them has a number.
  const unanswered = hidden.filter((item) => wanted.includes(item.id) && matters(item));
  const wrongStock = (row: GridRow["row"], key: string) => wrongOf(key).has("quantity") || unanswered.some((item) => standsFor(row.options, item.options));
  const both = colours.length > 0 && sizes.length > 0;
  /** T2 is shown: a new product that needs a size and has none yet. */
  const sizesFirst = isNew && requiresSize && !sizes.length;
  const cell = ({ row, key }: GridRow, label: string): StockCell => ({ key, label, name: [row.options[state.colourKey], row.options[state.sizeKey]].filter(Boolean).join(", "), value: stockText(state, row, key), wrong: wrongStock(row, key) });
  const groups = (colours.length ? colours : [""]).reduce<{ from: number; list: { colour: string; own: string[]; cells: StockCell[] }[] }>(({ from, list }, colour) => {
    const own = colourSizes(state, colour), to = from + Math.max(own.length, 1);
    return { from: to, list: [...list, { colour, own, cells: grid.slice(from, to).map((item) => cell(item, item.row.options[state.sizeKey] ?? "")) }] };
  }, { from: 0, list: [] }).list;
  /** Other colours have sizes and this one has none yet: its boxes come with its sizes (a saved number stays in sight). */
  const asksSizes = (group: (typeof groups)[number]) => group.colour !== "" && sizes.length > 0 && !group.own.length && !group.cells.some((item) => item.value.trim());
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
    ? sizes.map((size) => {
      const rows = grid.filter(({ row, key }) => rowOn(state, row, key) && row.options[state.sizeKey] !== undefined && sameSize(row.options[state.sizeKey], size)).map((item) => extraRow(item, item.row.options[state.colourKey]));
      return { title: size, rows, shared: rows.length > 1 ? { name: rows.map((row) => row.name).join(", "), keys: rows.map((row) => row.key), price: common(rows.map((row) => row.price)), discountPrice: common(rows.map((row) => row.discountPrice)) } : null };
    }).filter((group) => group.rows.length > 0)
    : [{ title: "", shared: null, rows: activeGrid.map((item) => extraRow(item, item.row.options[state.colourKey] ?? item.row.options[state.sizeKey])) }];
  const samePrice = !extrasOpen && mainPrice !== null && activeGrid.length > 0 && payload.every((row) => !row.isActive || (row.price === null && row.discountPrice === null));
  const planLeft = plan ? Math.max(0, plan.limit - plan.used - (payload.filter((row) => row.isActive).length - savedCount)) : null;

  const noteLine = (place: Place, colour = "") => note?.place === place && note.colour === colour && <p data-problem={note.wrong ? "" : undefined} role={note.wrong ? "alert" : "status"} className={note.wrong ? vendorFieldError : vendorNotice}>{note.text}</p>;
  const otherField = (place: Place, placeholder: string, colour = "") => other?.place === place && other.colour === colour && <div className="flex flex-wrap gap-2">
    <input autoFocus data-other-value="" className={`${vendorInput} !w-auto min-w-0 flex-[1_1_10rem]`} value={other.text} placeholder={placeholder} aria-label={placeholder} maxLength={40} onChange={(event) => setOther({ place, colour, text: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addOther(); } }}/>
    <button type="button" onClick={() => addOther()} className={chip(false)}>{T.add}</button>
  </div>;
  const openOther = (place: Place, colour: string) => setOther((current) => (current?.place === place && current.colour === colour ? null : { place, colour, text: "" }));
  const otherChip = (place: Place, text: string, colour = "") => <button id={place === "extra" ? undefined : buttonId(place, colour)} type="button" aria-expanded={other?.place === place && other.colour === colour} onClick={() => openOther(place, colour)} className={chip(false)}>{text}</button>;
  /** The sizes of one colour, on its card; of the product itself (above the boxes) when it has no colour. */
  const sizeStep = (colour: string, at: number) => {
    const { own, open, keep } = sizeView(colour), id = at > 0 ? `options-sizes-${at}` : "options-sizes";
    return <section role="group" aria-label={colour ? `${colour}: ${F.colourSizes}` : undefined} aria-labelledby={colour ? undefined : id} data-size-step={colour} className="grid min-w-0 content-start gap-3">
      <h3 id={id} className={stepTitle}>{colour ? F.colourSizes : F.mainSizes}</h3>
      <div role="group" aria-labelledby={id} className="grid grid-cols-2 gap-1.5 min-[480px]:grid-cols-[repeat(auto-fit,minmax(5.75rem,1fr))]">{sizeTypes.map((type) => <button key={type} type="button" aria-pressed={open === type} onClick={() => chooseType(type, colour)} className={tab(open === type)}>{T.sizeTypes[type]}</button>)}</div>
      {open !== "none" && open !== "one" && <>
        {sizeRanges(open, kidsShoes).length > 0 && <div className="flex flex-wrap gap-2">{sizeRanges(open, kidsShoes).map(([first, last]) => <button key={first} type="button" onClick={() => { if (applySizes(colour, withRange(keep, open, first, last, kidsShoes))) setCardTypes(colour, { chosen: open }); }} className={rangeChip}>{T.range(first, last)}</button>)}</div>}
        <div className="flex flex-wrap gap-2">{sizeChips(open, own, kidsShoes).map((item) => <button key={item.label} type="button" aria-pressed={item.chosen} onClick={() => toggleSize(item.label, colour)} className={chip(item.chosen)}>{item.label}</button>)}{otherChip("size", T.otherSize, colour)}</div>
        {otherField("size", T.writeSize, colour)}
      </>}
      {noteLine("size", colour)}
      {wrongForShoes(own, categoryName) && <p role="status" className={vendorNotice}>{T.notForShoes}</p>}
      {at === 0 && problems?.sizeNeeded && <p data-problem="" role="alert" className={vendorFieldError}>{T.sizeNeeded}</p>}
    </section>;
  };
  // Clothes and shoes never need the older form (memory, material), and neither does a product that already has sizes.
  const offersOlderForm = !requiresSize && !sizes.length && categorySizeType(categoryName) === null;

  const leavingLine = leaving.length > 0 && <div data-will-hide="" role="status" className={`${vendorNotice} grid gap-1`}>
    <p className="break-words">{S.willHide(leaving.map((item) => item.name).join("; "))}</p>
    <button type="button" onClick={() => restore(leaving)} className={link}>{S.bringBack}</button>
  </div>;

  /** The photos of one colour; the main colour has its own line only when its photos are not the product's ("Şəkillər"). */
  const photoLine = (colour: string, title: ReactNode) => <VendorImageUploader storeId={storeId} name={null} label={`${colour} rəngin şəkilləri`} lineTitle={title} initialUrls={state.colourPhotos[colour] ?? []} onChange={(urls) => setState((current) => { const result = rebuild(current, { colourPhotos: { ...current.colourPhotos, [colour]: urls } }, storeId); return result.ok ? result.state : current; })} endpointUrl={assetsUrl} onUploading={onUploading}/>;
  /** "Neçə ədəd var?" of one card: a number box per size. */
  const stockStep = (group: (typeof groups)[number], at: number) => {
    const id = at > 0 ? `options-stock-${at}` : "options-stock";
    return <section role="group" aria-labelledby={id} className="grid min-w-0 gap-3">
      <div className="grid gap-1"><h3 id={id} className={stepTitle}>{T.howMany}</h3>{at === 0 && sizesFirst && <p data-sizes-first="" className={vendorHint}>{F2.sizesFirst}</p>}{at === 0 && <p className={vendorHint}>{S.emptyMeans}</p>}</div>
      {at === 0 && plainStock}
      {at === 0 && beforeLine(replaced.filter((item) => !colours.some((colour) => ofColour(item, colour))))}
      {beforeLine(replaced.filter((item) => ofColour(item, group.colour)))}
      {asksSizes(group) ? <p data-sizes-first="" className={vendorHint}>{F2.sizesFirst}</p> : <StockGroup colour={group.colour} cells={group.cells} onStock={onStock}/>}
      {showCards && cardProblem(group.colour) && <p data-problem="" role="alert" className={vendorFieldError}>{cardProblem(group.colour)}</p>}
      {group.cells.length > 1 && <SameStock colour={group.colour} onWrite={(quantity) => writeAll(group.cells, quantity)}/>}
      {at === 0 && groups.length > 1 && group.cells.some((item) => item.value.trim()) && <button type="button" onClick={() => setState((current) => typeStock(current, copyFirstColour(current), storeId))} className={link}>{S.copyToColours}</button>}
    </section>;
  };
  const sumOf = (cells: StockCell[]) => cells.reduce((sum, item) => sum + (presentStockQuantity(item.value) ?? 0), 0);
  const cardTotal = (total: number) => <span data-card-total="" className="text-sm font-semibold text-fg-secondary">{S.total(total)}</span>;
  const main = colours[0] ?? "";

  // VARIANTS-FIX-3 (owner, 2026-12-25): the main product first, in one card with its colour, photos, sizes and stock; then one card
  // per other colour with the same parts; then "+ Başqa rəng əlavə et".
  return <div className="min-w-0" onKeyDown={onBlockKey}><VendorFormSection title={T.title} bodyClassName="gap-5">
    <input type="hidden" name={name} value={payloadText}/>
    <input type="hidden" name={`${name}Enabled`} value={String(enabled)}/>
    <div data-main-card="" data-colour-card={enabled && grid.length > 0 ? main : undefined} className="min-w-0 overflow-hidden rounded-card border-2 border-primary bg-white">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-primary-subtle px-4 py-3 sm:px-5">
        {main && <span className="flex min-w-0 items-center gap-2 break-words text-lg font-semibold text-fg"><ColourDot colour={main}/>{main}</span>}
        <span className={main ? "rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-white" : "text-lg font-semibold text-fg"}>{VARIANTS_FIX_3_TEXT.mainProduct}</span>
        <span className="ml-auto">{cardTotal(enabled ? sumOf(groups[0]?.cells ?? []) : presentStockQuantity(own.quantity) ?? 0)}</span>
      </div>
      <div className="grid min-w-0 gap-6 p-4 sm:p-5">
        <section role="group" aria-labelledby="options-colours" className="grid min-w-0 content-start gap-3">
          <h3 id="options-colours" className={stepTitle}>{F.mainColour}</h3>
          <div className="flex flex-wrap gap-2">{colourChips(state.colours.slice(0, 1)).map((item) => <button key={item.label} type="button" aria-pressed={item.chosen} onClick={() => tapMain(item.label)} className={chip(item.chosen)}><ColourDot colour={item.label}/>{item.label}</button>)}{otherChip("colour", T.otherColour)}</div>
          {otherField("colour", T.writeColour)}
          {noteLine("colour")}
          {requiresSize && !state.colours.length && <p className={vendorHint}>{T.noColourHint}</p>}
          {!requiresSize && <p className={vendorHint}>{F.emptyIsFine}</p>}
        </section>
        {photos}
        {main && !mainFollows && photoLine(main, <><ColourDot colour={main}/>{main}</>)}
        {sizeStep(main, 0)}
        {!enabled ? ownFields : grid.length > 0 ? stockStep(groups[0], 0) : <section role="group" aria-labelledby="options-stock" className="grid min-w-0 gap-1">
          {/* PRODUCT-FORM-SIMPLE-2: a new product in a size category before any size is tapped: T2 stands where the number boxes come. */}
          <h3 id="options-stock" className={stepTitle}>{T.howMany}</h3>
          <p data-sizes-first="" className={vendorHint}>{F2.sizesFirst}</p>
          {plainStock}
        </section>}
      </div>
    </div>
    {enabled && grid.length > 0 && groups.slice(1).map((group, index) => <div key={normalizeVariantText(group.colour)} data-colour-card={group.colour} className="min-w-0 overflow-hidden rounded-card border-2 border-line bg-white">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-surface-page px-4 py-2 sm:px-5">
        <span className="flex min-w-0 items-center gap-2 break-words text-lg font-semibold text-fg"><ColourDot colour={group.colour}/>{group.colour}</span>
        <span className="ml-auto">{cardTotal(sumOf(group.cells))}</span>
        <button type="button" aria-label={`${group.colour}: ${F.takeOut}`} onClick={() => takeOut(group.colour)} className={link}>{F.takeOut}</button>
      </div>
      <div className="grid min-w-0 gap-6 p-4 sm:p-5">
        {photoLine(group.colour, "Şəkillər")}
        {sizeStep(group.colour, index + 1)}
        {stockStep(group, index + 1)}
      </div>
    </div>)}
    {enabled && colours.length > 0 && <div data-other-colours="" className="grid gap-3">
      {sizes.length > 0 && <p className={vendorHint}>{F.otherColours}</p>}
      <button id={PLACE_BUTTON.extra} type="button" aria-expanded={adding} onClick={() => { setAdding(!adding); setOther(null); }} className={addCardButton}>{F.addColour}</button>
      {adding && <div role="group" aria-labelledby={PLACE_BUTTON.extra} className="flex flex-wrap gap-2">{colourChips(state.colours).filter((item) => !item.chosen).map((item) => <button key={item.label} type="button" onClick={() => addCard(item.label)} className={chip(false)}><ColourDot colour={item.label}/>{item.label}</button>)}{otherChip("extra", T.otherColour)}</div>}
      {adding && otherField("extra", T.writeColour)}
      {noteLine("extra")}
    </div>}
    {!enabled || !grid.length ? leavingLine : <div className="grid min-w-0 gap-4">
        {state.flaggedPhotos.length > 0 && <p role="status" className={vendorNotice}>Bu şəkil başqa saytdandır və yeni ölçüyə köçürülə bilməz. Şəkli yenidən yükləyin.</p>}
        {(problems?.text === T.stockNeeded || unanswered.length > 0) && <p data-problem="" role="alert" className={vendorFieldError}>{T.stockNeeded}</p>}
        {noNumber && numberMissing && !unanswered.length && <p data-problem="" role="alert" className={vendorFieldError}>{S.noNumber}</p>}
        {leavingLine}
        {planLeft !== null && planLeft < 200 && <p role="status" className={vendorNotice}>{T.planLeft(planLeft)}</p>}
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><button type="button" aria-expanded={extrasOpen} onClick={() => setExtras(!extrasOpen)} className={link}>{extrasOpen ? T.extrasClose : T.extras}</button>{samePrice && <span className="text-sm text-fg-muted">{T.allPrice(Number.isInteger(mainPrice) ? String(mainPrice) : mainPrice!.toFixed(2))}</span>}</div>
          {extrasOpen && <OptionExtras groups={extraGroups} onText={onText}/>}
        </div>
    </div>}
    {offersOlderForm && <button type="button" onClick={() => { setAdvancedInitial(toAdvancedInitial(state)); setMode("advanced"); }} className={link}>{T.toAdvanced}</button>}
    {error}
  </VendorFormSection>{dialog}</div>;
}
