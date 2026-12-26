"use client";

import Link from "next/link";
import { useFreshPage } from "@/components/use-fresh-page";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, FolderInput, Pencil, Plus, Trash2 } from "lucide-react";
import { CategoryGlyph, CategoryIcon } from "@/components/category-icon";
import { AdminCategoryIconPicker } from "@/components/admin-category-icon-picker";
import { AdminCategoryPhotoPicker } from "@/components/admin-category-photo-picker";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { ResultMessage } from "@/components/admin-ui/result-message";
import { buttonClass, cardClass, inputClass } from "@/components/admin-ui/styles";
import { categorySlug } from "@/lib/category-tree";
import { categoryRequiresSize, SIZE_1_TEXT } from "@/lib/size-requirement";
import { revealElement } from "@/lib/reveal-on-open";

export type AdminCategoryRow = {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  isActive: boolean;
  sortOrder: number;
  iconKey: string | null;
  imageUrl: string | null;
  /** SIZE-1 S2: the category's own tick (a subcategory also needs a size when its parent is ticked). */
  requiresSize: boolean;
  /** Products directly in this category (all statuses). */
  productCount: number;
  /** Products in this category's scope (a top-level includes its subcategories), all statuses. */
  totalCount: number;
  /** Products visible on the storefront in this category's scope (rolled up for a top-level). */
  visibleCount: number;
  childCount: number;
};
export type AdminCategoryNode = AdminCategoryRow & { children: AdminCategoryRow[] };

type Editor = { mode: "create"; parentId: string | null } | { mode: "edit"; category: AdminCategoryRow };
type Feedback = { tone: "success" | "error"; text: string } | null;

const API = "/api/admin/category-tree";

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string }> {
  const response = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  return response.ok ? { ok: true } : { ok: false, error: result.error || "Əməliyyat uğursuz oldu." };
}

export default function AdminCategoryManager({ tree, canDelete = true }: { tree: AdminCategoryNode[]; /** ADMIN-STAFF-2: deleting is owner-only. */ canDelete?: boolean }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  // Optimistic Aktiv/Deaktiv: the switch flips at once; reverted if the server refuses. Cleared after refresh.
  const [activeOverride, setActiveOverride] = useState<Record<string, boolean>>({});
  const [switching, setSwitching] = useState<string | null>(null);
  // ADMIN-EDIT-SCROLL-1: the form opens above the list, so a click far down the page scrolls to it (a counter, so
  // clicking the same pencil again still scrolls). The clicked button is kept so that cancel or a successful save
  // brings that row back into view; closing for any other reason (reorder, delete) does not move the page.
  const [openCount, setOpenCount] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  const returnToOpener = useRef(false);

  function openEditor(next: Editor, button: HTMLElement | null) {
    opener.current = button;
    returnToOpener.current = false;
    setFeedback(null);
    setEditor(next);
    setOpenCount((count) => count + 1);
  }

  function cancelEditor() {
    returnToOpener.current = true;
    setEditor(null);
  }

  async function submitEditor(url: string, method: string, body: unknown, success: string) {
    returnToOpener.current = true;
    const ok = await run(() => send(url, method, body), success);
    if (!ok) returnToOpener.current = false;
    return ok;
  }

  useEffect(() => {
    if (editor) return;
    const button = opener.current;
    const reveal = returnToOpener.current;
    opener.current = null;
    returnToOpener.current = false;
    if (reveal) revealElement(button, { block: "center", focus: button });
  }, [editor]);

  async function run(action: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    setBusy(true);
    setFeedback(null);
    const result = await action();
    if (result.ok) await freshPage();
    setBusy(false);
    setFeedback(result.ok ? { tone: "success", text: success } : { tone: "error", text: result.error ?? "Əməliyyat uğursuz oldu." });
    if (result.ok) setEditor(null);
    return result.ok;
  }

  async function toggleActive(category: AdminCategoryRow) {
    const current = activeOverride[category.id] ?? category.isActive;
    const next = !current;
    // Confirm only when deactivating something that has products or subcategories.
    if (!next && (category.totalCount > 0 || category.childCount > 0)) {
      const ok = await confirm({ title: "Kateqoriyanı deaktiv et", message: deactivateMessage(category), confirmLabel: "Deaktiv et", danger: true });
      if (!ok) return;
    }
    setSwitching(category.id);
    setFeedback(null);
    setActiveOverride((map) => ({ ...map, [category.id]: next }));
    const result = await send(`${API}/${category.id}`, "PATCH", { isActive: next });
    if (result.ok) await freshPage();
    // Another switch may have been pressed while this one waited: only this one is unlocked.
    setSwitching((current) => (current === category.id ? null : current));
    if (!result.ok) {
      setActiveOverride((map) => { const copy = { ...map }; delete copy[category.id]; return copy; });
      setFeedback({ tone: "error", text: result.error ?? "Əməliyyat uğursuz oldu." });
      return;
    }
    setFeedback({ tone: "success", text: next ? `“${category.name}” aktiv edildi və mağazada yenidən görünür.` : `“${category.name}” deaktiv edildi və mağazada gizləndi.` });
  }

  async function remove(category: AdminCategoryRow) {
    if (category.productCount || category.childCount) {
      setFeedback({
        tone: "error",
        text: `“${category.name}” silinə bilməz: ${[category.productCount ? `${category.productCount} məhsul bu kateqoriyadadır` : "", category.childCount ? `${category.childCount} alt kateqoriyası var` : ""].filter(Boolean).join(", ")}. Məhsulları köçürün və ya kateqoriyanı deaktiv edin.`,
      });
      return;
    }
    const ok = await confirm({ title: "Kateqoriyanı sil", message: `“${category.name}” birdəfəlik silinsin? Bu geri qaytarılmır.`, confirmLabel: "Sil", danger: true });
    if (ok) await run(() => send(`${API}/${category.id}`, "DELETE"), "Kateqoriya silindi.");
  }

  const reorder = (category: AdminCategoryRow, direction: "up" | "down") =>
    run(() => send(`${API}/${category.id}/reorder`, "POST", { direction }), "Sıra yeniləndi.");

  const tops: AdminCategoryRow[] = tree;
  const rowActions: RowActions = {
    busy,
    reorder,
    edit: (category, button) => openEditor({ mode: "edit", category }, button),
    addChild: (category, button) => openEditor({ mode: "create", parentId: category.id }, button),
    toggleActive,
    remove: canDelete ? remove : null,
    switching,
    activeOf: (category) => activeOverride[category.id] ?? category.isActive,
  };


  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-secondary">{tree.length} üst kateqoriya · {tree.reduce((sum, top) => sum + top.children.length, 0)} alt kateqoriya</p>
        <button type="button" className={buttonClass("primary")} disabled={busy} onClick={(event) => openEditor({ mode: "create", parentId: null }, event.currentTarget)}><Plus aria-hidden="true" size={16} />Üst kateqoriya əlavə et</button>
      </div>
      {feedback && <ResultMessage tone={feedback.tone}>{feedback.text}</ResultMessage>}
      {editor && <CategoryEditor key={editor.mode === "edit" ? editor.category.id : `new-${editor.parentId ?? "top"}`} editor={editor} revealKey={openCount} tops={tops} busy={busy} onCancel={cancelEditor} onSubmit={submitEditor} />}
      <ol className="grid gap-3">
        {tree.map((top, index) => (
          <li key={top.id} className={cardClass}>
            <CategoryRow category={top} siblings={tops} index={index} parent={null} actions={rowActions} />
            {top.children.length > 0 && (
              <ol className="mt-4 grid gap-3 border-t border-line pt-4 sm:ml-6">
                {top.children.map((child, childIndex) => (
                  <li key={child.id}><CategoryRow category={child} siblings={top.children} index={childIndex} parent={top} actions={rowActions} /></li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ol>
      {dialog}
    </div>
  );
}

/**
 * What deactivating means, in the confirm. Checked in code (2026-11-15): products are never deleted or moved; cart,
 * checkout, the product page, search, the unfiltered product list, store pages and the seller list do not depend on
 * the category being active. Only publishing a DRAFT product in an inactive category is blocked until it is active.
 */
export function deactivateMessage(category: Pick<AdminCategoryRow, "name" | "parentId" | "totalCount" | "childCount">): string {
  const lines = [`“${category.name}” mağazada (menyular, kateqoriyalar, filtrlər, axtarış seçimi) gizlənəcək.`];
  if (category.childCount > 0) lines.push(`${category.childCount} alt kateqoriyası da mağazada gizlənəcək; onların öz statusu dəyişmir və üst kateqoriya yenidən aktiv olanda əvvəlki kimi qayıdır.`);
  if (category.totalCount > 0) {
    lines.push(`${category.totalCount} məhsul silinmir və köçürülmür: məhsul səhifəsi, axtarış, mağaza səhifəsi, səbət və sifariş əvvəlki kimi işləyir; yalnız bu kateqoriyanın səhifəsində görünmür.`);
    lines.push("Bu kateqoriyadakı qaralama məhsullar kateqoriya yenidən aktiv olunana və ya başqa kateqoriyaya köçürülənə qədər yayımlana bilməz.");
  }
  return lines.join("\n");
}

type RowActions = {
  busy: boolean;
  reorder: (category: AdminCategoryRow, direction: "up" | "down") => unknown;
  edit: (category: AdminCategoryRow, button: HTMLElement) => void;
  addChild: (category: AdminCategoryRow, button: HTMLElement) => void;
  toggleActive: (category: AdminCategoryRow) => unknown;
  switching: string | null;
  activeOf: (category: AdminCategoryRow) => boolean;
  remove: ((category: AdminCategoryRow) => unknown) | null;
};

const iconButton = "grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-line bg-white text-primary hover:bg-surface-page disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus";

function CategoryRow({ category, siblings, index, parent, actions }: { category: AdminCategoryRow; siblings: AdminCategoryRow[]; index: number; parent: AdminCategoryRow | null; actions: RowActions }) {
const { busy, reorder, edit, addChild, toggleActive, remove, switching, activeOf } = actions;
  const active = activeOf(category);
  const parentInactive = Boolean(parent && !activeOf(parent));
  const shownPublicly = active && !parentInactive;
  const isOther = category.name.trim().toLocaleLowerCase("az-AZ") === "digər";
  const lastMovable = siblings.filter((row) => row.name.trim().toLocaleLowerCase("az-AZ") !== "digər").length - 1;
  const directOnTopWithChildren = !parent && category.childCount > 0 ? category.productCount : 0;
  return (
    <div className={`flex min-w-0 flex-col gap-3 rounded-control sm:flex-row sm:items-center ${shownPublicly ? "" : "bg-surface-page p-2 -m-2"}`} data-category-active={active ? "true" : "false"}>
      <div className={`flex min-w-0 flex-1 items-center gap-3 ${shownPublicly ? "" : "opacity-60 grayscale"}`}>
        {parent ? (
          // SUBCATEGORY-ICONS-1: the same tile as a top-level row: picture, else colour icon, else line icon.
          <CategoryIcon category={{ ...category, parentIconKey: parent.iconKey }} size="small" />
        ) : (
          <CategoryIcon category={category} size="small" />
        )}
        <div className="min-w-0">
          <p className="flex min-w-0 flex-wrap items-center gap-2 font-semibold text-fg">
            <span className="min-w-0 truncate">{category.name}</span>
            {!active && <span className="rounded-full bg-line px-2 py-0.5 text-xs font-medium text-fg-body">Deaktiv</span>}
            {active && parentInactive && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">Üst kateqoriya deaktivdir</span>}
            {categoryRequiresSize({ requiresSize: category.requiresSize, parent }) && <span data-category-requires-size="" className="rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-medium text-primary-hover">{SIZE_1_TEXT.categoryRequiresSize}</span>}
          </p>
          <p className="truncate text-xs text-fg-secondary">/{category.slug} · {category.totalCount} məhsul · mağazada {category.visibleCount}</p>
          {directOnTopWithChildren > 0 && (
            <Link href={`/admin/categories/move?from=${encodeURIComponent(category.id)}`} className="mt-1 inline-flex min-h-8 items-center rounded-full bg-amber-50 px-2.5 text-xs font-medium text-amber-900 hover:bg-amber-100">
              Alt kateqoriyasız: {directOnTopWithChildren} məhsul → köçür
            </Link>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={iconButton} disabled={busy || isOther || index === 0} aria-label={`${category.name}: yuxarı`} onClick={() => reorder(category, "up")}><ArrowUp aria-hidden="true" size={16} /></button>
        <button type="button" className={iconButton} disabled={busy || isOther || index >= lastMovable} aria-label={`${category.name}: aşağı`} onClick={() => reorder(category, "down")}><ArrowDown aria-hidden="true" size={16} /></button>
        <button type="button" className={iconButton} disabled={busy} aria-label={`${category.name}: redaktə et`} onClick={(event) => edit(category, event.currentTarget)}><Pencil aria-hidden="true" size={16} /></button>
        {!parent && <button type="button" className={buttonClass("ghost", "min-h-10 px-2.5")} disabled={busy} onClick={(event) => addChild(category, event.currentTarget)}><Plus aria-hidden="true" size={16} />Alt</button>}
        {category.productCount > 0 && <Link href={`/admin/categories/move?from=${encodeURIComponent(category.id)}`} className={buttonClass("ghost", "min-h-10 px-2.5")} aria-label={`${category.name}: məhsulları köçür`}><FolderInput aria-hidden="true" size={16} />Köçür</Link>}
        <button
          type="button"
          role="switch"
          aria-checked={active}
          aria-label={`${category.name}: ${active ? "aktivdir, deaktiv et" : "deaktivdir, aktiv et"}`}
          disabled={busy || switching === category.id}
          onClick={() => toggleActive(category)}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-medium text-primary hover:bg-surface-page disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
        >
          <span aria-hidden="true" className={`relative inline-block h-6 w-11 shrink-0 rounded-full transition-colors motion-reduce:transition-none ${active ? "bg-primary-hover" : "bg-line-strong"}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left] motion-reduce:transition-none ${active ? "left-[22px]" : "left-0.5"}`} />
          </span>
          {active ? "Aktiv" : "Deaktiv"}
        </button>
        {remove && <button type="button" className={iconButton} disabled={busy} aria-label={`${category.name}: sil`} title={category.productCount || category.childCount ? "Məhsulu və ya alt kateqoriyası olan kateqoriya silinmir" : "Sil"} onClick={() => remove(category)}><Trash2 aria-hidden="true" size={16} className={category.productCount || category.childCount ? "text-fg-muted" : "text-red-700"} /></button>}
      </div>
    </div>
  );
}

function CategoryEditor({
  editor,
  revealKey,
  tops,
  busy,
  onCancel,
  onSubmit,
}: {
  editor: Editor;
  /** ADMIN-EDIT-SCROLL-1: changes on every open (also the same row again), so the form is scrolled to each time. */
  revealKey: number;
  tops: AdminCategoryRow[];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (url: string, method: string, body: unknown, success: string) => Promise<boolean>;
}) {
  const current = editor.mode === "edit" ? editor.category : null;
  const [name, setName] = useState(current?.name ?? "");
  const [slug, setSlug] = useState(current?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(Boolean(current));
  const [parentId, setParentId] = useState<string | null>(current ? current.parentId : editor.mode === "create" ? editor.parentId : null);
  const [iconKey, setIconKey] = useState<string | null>(current?.iconKey ?? null);
  const [imageUrl, setImageUrl] = useState(current?.imageUrl ?? "");
  const [isActive, setIsActive] = useState(current?.isActive ?? true);
  const [requiresSize, setRequiresSize] = useState(current?.requiresSize ?? false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  // ADMIN-EDIT-SCROLL-1: scroll to the form (scroll-mt-24 keeps it below the 68 px sticky admin header) and put the
  // cursor in "Ad".
  useEffect(() => { revealElement(formRef.current); }, [revealKey]);
  const effectiveSlug = slugTouched ? slug : categorySlug(name);
  const parent = tops.find((top) => top.id === parentId) ?? null;
  const cannotMove = Boolean(current && current.parentId === null && current.childCount > 0);
  // SIZE-1 S2: under a ticked parent the box shows ticked and locked (inherited); the category's own value is kept.
  const inherited = Boolean(parent?.requiresSize);
  const title = current ? `Redaktə: ${current.name}` : parentId ? `Yeni alt kateqoriya: ${parent?.name ?? ""}` : "Yeni üst kateqoriya";

  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setUploadError("");
    const form = new FormData();
    form.set("file", file);
    const response = await fetch("/api/admin/homepage/assets", { method: "POST", body: form });
    const result = await response.json().catch(() => ({}));
    setUploading(false);
    if (response.ok && result.asset?.url) setImageUrl(result.asset.url);
    else setUploadError(result.error || "Şəkil yüklənmədi.");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = { name: name.trim(), slug: effectiveSlug, parentId, iconKey, imageUrl: imageUrl.trim() || null, isActive, requiresSize };
    if (current) {
      const changes: Record<string, unknown> = {};
      if (body.name !== current.name) changes.name = body.name;
      if (body.slug !== current.slug) changes.slug = body.slug;
      if (body.parentId !== current.parentId) changes.parentId = body.parentId;
      if (body.iconKey !== current.iconKey) changes.iconKey = body.iconKey;
      if (body.imageUrl !== current.imageUrl) changes.imageUrl = body.imageUrl;
      if (body.isActive !== current.isActive) changes.isActive = body.isActive;
      if (body.requiresSize !== current.requiresSize) changes.requiresSize = body.requiresSize;
      await onSubmit(`${API}/${current.id}`, "PATCH", changes, changes.parentId !== undefined ? "Kateqoriya köçürüldü." : "Kateqoriya yeniləndi.");
    } else {
      await onSubmit(API, "POST", body, "Kateqoriya əlavə edildi.");
    }
  }

  const preview = { name: name || "Önbaxış", slug: effectiveSlug, parentId, iconKey, imageUrl: imageUrl.trim() || null, parentIconKey: parent?.iconKey ?? null };
  return (
    <form ref={formRef} onSubmit={submit} className={`${cardClass} grid scroll-mt-24 gap-4 border-primary`} aria-label={title}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm">Ad<input required minLength={2} maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className={inputClass} /></label>
        <label className="grid gap-1 text-sm">Slug (URL)
          <input required minLength={2} maxLength={120} value={effectiveSlug} onChange={(event) => { setSlugTouched(true); setSlug(event.target.value); }} className={inputClass} />
          <span className="text-xs text-fg-secondary">Kiçik latın hərfləri və tire; addan avtomatik. Dəyişsə köhnə link işləməz.</span>
        </label>
        <label className="grid gap-1 text-sm">Üst kateqoriya
          <select value={parentId ?? ""} disabled={cannotMove} onChange={(event) => setParentId(event.target.value || null)} className={inputClass}>
            <option value="">Yoxdur (üst səviyyə)</option>
            {tops.filter((top) => top.id !== current?.id).map((top) => <option key={top.id} value={top.id}>{top.name}</option>)}
          </select>
          {cannotMove && <span className="text-xs text-fg-secondary">Alt kateqoriyaları olan kateqoriya başqasının altına köçürülə bilməz (yalnız iki səviyyə).</span>}
        </label>
        <label className="flex min-h-11 items-center gap-2 self-end text-sm"><input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} className="h-4 w-4" />Aktiv (mağazada görünə bilər)</label>
        <div className="grid gap-1 text-sm md:col-span-2">
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="requiresSize" checked={inherited || requiresSize} disabled={inherited} onChange={(event) => setRequiresSize(event.target.checked)} className="h-4 w-4" />{SIZE_1_TEXT.categoryRequiresSize}</label>
          <span className="text-xs text-fg-secondary">{SIZE_1_TEXT.categoryRequiresSizeHint}</span>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_220px]">
        <AdminCategoryIconPicker value={iconKey} onChange={setIconKey} />
        {/* SUBCATEGORY-ICONS-1: minmax(0,1fr) keeps the picture grid and the long preview name inside the 220 px card. */}
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-3 rounded-control border border-line p-3">
          <p className="text-sm font-medium">Önbaxış</p>
          <div className="flex items-center gap-3">
            <CategoryIcon category={preview} size="large" />
            <span className="inline-flex min-w-0 items-center gap-2 text-sm"><CategoryGlyph category={preview} size={18} className="text-primary-hover" /><span className="truncate">{preview.name}</span></span>
          </div>
          <AdminCategoryPhotoPicker value={imageUrl} onChange={setImageUrl} />
          <label className="grid gap-1 text-sm">Şəkil (istəyə bağlı)
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => void upload(event.target.files?.[0])} className="text-xs" />
          </label>
          <input value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} placeholder="və ya şəkil ünvanı (https)" className={inputClass} aria-label="Şəkil ünvanı" />
          {imageUrl && <button type="button" onClick={() => setImageUrl("")} className={buttonClass("ghost", "min-h-9 justify-start px-2")}>Şəkli sil</button>}
          {uploading && <p className="text-xs text-fg-secondary">Yüklənir…</p>}
          {uploadError && <p role="alert" className="text-xs text-red-700">{uploadError}</p>}
          <p className="text-xs text-fg-secondary">Şəkil yoxdursa ikon göstərilir. Alt kateqoriya ikonsuzdursa üst kateqoriyanın ikonu istifadə olunur.</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || uploading} className={buttonClass("primary")}>{busy ? "Saxlanılır…" : current ? "Yadda saxla" : "Əlavə et"}</button>
        <button type="button" onClick={onCancel} className={buttonClass("secondary")}>Ləğv et</button>
      </div>
    </form>
  );
}
