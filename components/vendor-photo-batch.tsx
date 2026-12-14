"use client";

/**
 * IMPORT-PHOTOS-2: the seller's "Şəkilləri əlavə et" page: choose many photos or one ZIP, check which photo goes to which
 * product, confirm, result. Only owner-approved texts (lib/photo-batch-text.ts). Until the confirm nothing leaves the
 * device except the codes in the file names. Photos are sent one by one (two at a time) and saved 20 products at a time,
 * so a closed page loses at most the last few.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { Button, ButtonLink } from "@/components/ui/button";
import { useUnsavedGuard } from "@/components/use-unsaved-guard";
import { PHOTO_BATCH_ATTACH_PRODUCTS, PHOTO_BATCH_MAX_FILE_BYTES, PHOTO_BATCH_MAX_FILES, photoNameGuesses, photoTypeOf, planPhotos, type PhotoMatches, type PhotoMode, type PhotoPlan, type PhotoType } from "@/lib/photo-batch";
import { photoThumbnail, photoToSend } from "@/lib/photo-batch-shrink";
import { PHOTO_BATCH_ERRORS, PHOTO_BATCH_EXISTING as EXISTING, PHOTO_BATCH_REASONS as REASONS, PHOTO_BATCH_TEXT as T, type PhotoReason } from "@/lib/photo-batch-text";
import { isSameFile } from "@/lib/photo-shrink";
import { readPhotoZip, type PhotoSource } from "@/lib/photo-zip";
import { removeUnusedUploads } from "@/lib/unused-uploads";

type Photo = { key: number; name: string; source: PhotoSource; type: PhotoType | null; thumb: string; reason: PhotoReason | null; twin?: number };
type Failure = { name: string; reason: string };
type View = { kind: "start" } | { kind: "busy"; text: string } | { kind: "preview"; photos: Photo[]; matches: PhotoMatches } | { kind: "done"; photos: number; products: number; failures: Failure[]; complete: boolean };

const card = "grid gap-4 rounded-card border border-line bg-white p-4 sm:p-6";
const heading = "text-lg font-semibold text-fg";
const PAGE = 48;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function VendorPhotoBatch({ storeId, hasProducts }: { storeId: string; hasProducts: boolean }) {
  const base = `/api/vendor/${encodeURIComponent(storeId)}`;
  const { confirm, dialog } = useConfirmDialog();
  const [view, setView] = useState<View>({ kind: "start" });
  const [mode, setMode] = useState<PhotoMode>("add");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const thumbs = useRef<string[]>([]);
  useUnsavedGuard(view.kind === "busy");
  const forgetThumbs = () => { for (const url of thumbs.current) URL.revokeObjectURL(url); thumbs.current = []; };
  useEffect(() => forgetThumbs, []);

  const post = async <Result,>(path: string, body: object): Promise<Result> => {
    const response = await fetch(`${base}/photos/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({})) as { error?: unknown };
    if (!response.ok) throw new Error(typeof data.error === "string" && data.error ? data.error : EXISTING.failed);
    return data as Result;
  };

  async function sourcesOf(files: readonly File[]): Promise<PhotoSource[]> {
    const sources: PhotoSource[] = [];
    for (const file of files) {
      const isZip = /\.zip$/i.test(file.name) || /^application\/(?:x-)?zip/.test(file.type);
      sources.push(...(isZip ? await readPhotoZip(file) : [{ name: file.name, size: file.size, read: async () => file }]));
      if (sources.length > PHOTO_BATCH_MAX_FILES) throw new Error(PHOTO_BATCH_ERRORS.tooManyFiles);
    }
    return sources;
  }

  /** The real type, a small picture, and the reason when it cannot be used. */
  async function look(key: number, source: PhotoSource, earlier: readonly Photo[]): Promise<Photo> {
    const photo: Photo = { key, name: source.name, source, type: null, thumb: "", reason: null };
    if (source.size > PHOTO_BATCH_MAX_FILE_BYTES) return { ...photo, reason: "TOO_BIG" };
    try {
      const file = await source.read();
      const type = photoTypeOf(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
      if (type === "heic") return { ...photo, reason: "HEIC" };
      if (!type) return { ...photo, reason: "NOT_PHOTO" };
      for (const other of earlier) {
        if (other.source.size !== source.size || other.reason) continue;
        if (source.print && other.source.print ? source.print === other.source.print : await isSameFile(new File([file], "a"), new File([await other.source.read()], "a"))) return { ...photo, type, thumb: other.thumb, twin: other.twin ?? other.key };
      }
      const thumb = await photoThumbnail(file);
      thumbs.current.push(thumb);
      return { ...photo, type, thumb };
    } catch { return { ...photo, reason: "BROKEN" }; }
  }

  async function choose(files: readonly File[]) {
    if (!files.length) return;
    setError(""); setMode("add"); forgetThumbs(); setView({ kind: "busy", text: T.checking(0, files.length) });
    try {
      const sources = await sourcesOf(files);
      if (!sources.length) throw new Error(PHOTO_BATCH_ERRORS.zip);
      const photos: Photo[] = [];
      for (const [key, source] of sources.entries()) {
        photos.push(await look(key, source, photos));
        setView({ kind: "busy", text: T.checking(key + 1, sources.length) });
      }
      const codes = [...new Set(photos.filter((photo) => !photo.reason).flatMap((photo) => photoNameGuesses(photo.name).map((guess) => guess.code)))];
      setView({ kind: "preview", photos, matches: await post<PhotoMatches>("match", { codes }) });
    } catch (cause) {
      forgetThumbs(); setView({ kind: "start" });
      setError(cause instanceof TypeError ? EXISTING.network : cause instanceof Error && cause.message ? cause.message : EXISTING.failed);
    }
  }

  /** One photo -> its address, or the reason. A lost connection or a busy server is tried again twice. */
  async function send(photo: Photo): Promise<{ url: string } | { reason: string; stop?: boolean }> {
    let body: Blob;
    try { body = await photoToSend(await photo.source.read(), photo.type!); } catch { return { reason: REASONS.BROKEN }; }
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch(`${base}/photos/upload`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
        const data = await response.json().catch(() => ({})) as { url?: unknown; error?: unknown };
        if (response.ok && typeof data.url === "string") return { url: data.url };
        if (response.status < 500 || attempt >= 2) return { reason: typeof data.error === "string" && data.error ? data.error : EXISTING.failed, stop: response.status === 429 || response.status === 403 };
      } catch { if (attempt >= 2) return { reason: EXISTING.network, stop: true }; }
      await pause(1500 * (attempt + 1));
    }
  }

  async function save(photos: readonly Photo[], plan: PhotoPlan, matches: PhotoMatches) {
    const total = plan.products.reduce((sum, item) => sum + item.keys.length, 0);
    if (!(await confirm({ message: T.confirm(total, plan.products.length), confirmLabel: T.confirmYes, cancelLabel: T.back, danger: mode === "replace" && plan.products.some((item) => item.product.photos > 0) }))) return;
    setError(""); setView({ kind: "busy", text: T.uploading(0, total) });
    const batch = crypto.randomUUID(), byKey = new Map(photos.map((photo) => [photo.key, photo]));
    const failures: Failure[] = plan.photos.filter((photo) => photo.reason).map((photo) => ({ name: photo.name, reason: REASONS[photo.reason!] }));
    const finished = new Set<string>();
    let sent = 0, savedPhotos = 0, stopped = "";
    for (let at = 0; at < plan.products.length; at += PHOTO_BATCH_ATTACH_PRODUCTS) {
      const part = plan.products.slice(at, at + PHOTO_BATCH_ATTACH_PRODUCTS);
      const urls = new Map<number, string>(), queue = part.flatMap((item) => item.keys);
      const worker = async () => {
        for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
          const photo = byKey.get(key)!;
          const result = stopped ? { reason: stopped } : await send(photo);
          if ("url" in result) urls.set(key, result.url);
          else { failures.push({ name: photo.name, reason: result.reason }); if ("stop" in result && result.stop) stopped = result.reason; }
          sent += 1;
          setView({ kind: "busy", text: T.uploading(sent, total) });
        }
      };
      await Promise.all([worker(), worker()]);
      const unused: string[] = [];
      const ready = part.flatMap((item) => {
        const own = item.keys.flatMap((key) => urls.get(key) ?? []);
        // "Replace" needs every new photo of the product; otherwise its old photos stay.
        if (mode === "replace" && item.product.photos > 0 && own.length < item.keys.length) {
          unused.push(...own);
          for (const key of item.keys) if (urls.has(key)) failures.push({ name: byKey.get(key)!.name, reason: EXISTING.failed });
          return [];
        }
        return own.length ? [{ item, request: { id: item.product.id, urls: own, seen: item.product.photos } }] : [];
      });
      if (ready.length) {
        const fail = (item: (typeof ready)[number]["item"], reason: string) => { for (const key of item.keys) { const url = urls.get(key); if (url) { unused.push(url); failures.push({ name: byKey.get(key)!.name, reason }); } } };
        try {
          const request = { batch, mode, products: ready.map((entry) => entry.request) };
          type Answer = { results: { id: string; added: number; reason: PhotoReason | null }[] };
          // Sending the same request again is safe: the server adds no photo twice.
          const answer = await post<Answer>("attach", request).catch(async () => { await pause(2000); return post<Answer>("attach", request); });
          for (const entry of ready) {
            const result = answer.results.find((row) => row.id === entry.request.id);
            if (result && !result.reason) { savedPhotos += result.added; finished.add(result.id); } else fail(entry.item, result?.reason ? REASONS[result.reason] : EXISTING.failed);
          }
        } catch { for (const entry of ready) fail(entry.item, EXISTING.failed); }
      }
      if (unused.length) await removeUnusedUploads(`${base}/assets`, unused);
    }
    forgetThumbs();
    const left = matches.withoutPhoto.total - plan.products.filter((item) => item.product.photos === 0 && finished.has(item.product.id)).length;
    setView({ kind: "done", photos: savedPhotos, products: finished.size, failures, complete: left <= 0 });
  }

  const start = () => { forgetThumbs(); setError(""); setView({ kind: "start" }); };
  return <div className="relative grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6" data-photo-batch={view.kind}>
    {/* The formats are named, so an iPhone hands over a JPG by itself. */}
    <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,.zip,application/zip" className="sr-only" tabIndex={-1} aria-hidden="true" data-photo-batch-input="" onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void choose(files); }}/>
    {error && <p role="alert" className="rounded-control bg-danger-subtle px-4 py-3 text-sm font-medium text-danger">{error}</p>}
    {view.kind === "busy" && <p role="status" aria-live="polite" className={`${card} text-sm font-medium text-fg`}>{view.text}</p>}
    {view.kind === "start" && (hasProducts ? <section className={card}>
      <p className="text-sm font-medium text-fg">{T.example}</p>
      <p className="text-sm text-fg-secondary">{T.limits}</p>
      <Button pill={false} className="w-full sm:w-fit" onClick={() => input.current?.click()}>{T.choose}</Button>
    </section> : <p className={`${card} text-sm text-fg-secondary`}>{EXISTING.noProducts}</p>)}
    {view.kind === "preview" && <Preview photos={view.photos} matches={view.matches} mode={mode} onMode={setMode} onSave={(plan) => void save(view.photos, plan, view.matches)} onCancel={start}/>}
    {view.kind === "done" && <section className={card} data-photo-batch-result="">
      <p role="status" className="text-sm font-semibold text-primary">{T.done(view.photos, view.products)}</p>
      {view.complete && <p className="text-sm text-fg-secondary">{T.allHavePhotos}</p>}
      {view.failures.length > 0 && <div className="grid gap-3"><h2 className={heading}>{T.notAdded}</h2><Pages items={view.failures} list={(items) => <ul className="divide-y divide-line rounded-control border border-line text-sm">{items.map((item, index) => <li key={index} className="grid gap-1 px-3 py-2.5"><span className="font-medium text-fg [overflow-wrap:anywhere]">{item.name}</span><span className="text-fg-secondary">{item.reason}</span></li>)}</ul>}/></div>}
      <div className="flex flex-col gap-3 sm:flex-row"><Button pill={false} onClick={start}>{T.again}</Button><ButtonLink href={`/vendor/${storeId}/products`} variant="secondary" size="md" pill={false}>{T.toProducts}</ButtonLink></div>
    </section>}
    {dialog}
  </div>;
}

function Preview({ photos, matches, mode, onMode, onSave, onCancel }: { photos: readonly Photo[]; matches: PhotoMatches; mode: PhotoMode; onMode: (mode: PhotoMode) => void; onSave: (plan: PhotoPlan) => void; onCancel: () => void }) {
  const plan = useMemo(() => planPhotos(photos, matches, mode), [photos, matches, mode]);
  const thumbs = useMemo(() => new Map(photos.map((photo) => [photo.key, photo.thumb])), [photos]);
  const products = useMemo(() => new Map(matches.products.map((product) => [product.id, product])), [matches]);
  // In the order they will be saved: product by product, main photo first.
  const planned = new Map(plan.photos.map((photo) => [photo.key, photo]));
  const good = plan.products.flatMap((item) => item.keys.map((key) => planned.get(key)!)), bad = plan.photos.filter((photo) => photo.reason);
  const [chosen, setChosen] = useState<"matched" | "unmatched">(good.length ? "matched" : "unmatched");
  const filter = chosen === "matched" ? (good.length ? "matched" : "unmatched") : bad.length ? "unmatched" : "matched";
  // Products that already have photos, also when none of their new photos fits any more (12 are there).
  const withPhotos = new Set(plan.photos.flatMap((photo) => (photo.productId && !products.get(photo.productId)!.archived && products.get(photo.productId)!.photos > 0 ? [photo.productId] : [])));
  const replaced = plan.products.filter((item) => item.product.photos > 0).length;
  const getting = new Set(plan.products.map((item) => item.product.id));
  const without = matches.withoutPhoto.items.filter((item) => !getting.has(item.id));
  const withoutTotal = matches.withoutPhoto.total - plan.products.filter((item) => item.product.photos === 0).length;
  return <section className={card} data-photo-batch-preview="">
    <div><h2 className={heading}>{T.previewTitle}</h2><p className="mt-1 text-sm text-fg-secondary">{T.nothingYet}</p></div>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{([["added", good.length], ["products", plan.products.length], ["unmatched", bad.length]] as const).map(([key, value]) => <div key={key} className="rounded-control border border-line px-3 py-2.5" data-photo-batch-count={key}>
      <dt className="text-xs text-fg-secondary">{T.counts[key]}</dt><dd className="mt-0.5 text-xl font-semibold tabular-nums text-fg">{value}</dd>
    </div>)}</dl>
    {withPhotos.size > 0 && <fieldset className="grid gap-1 rounded-control border border-line p-4" data-photo-batch-mode="">
      <legend className="px-1 text-sm font-semibold text-fg">{T.existingTitle}</legend>
      {(["add", "replace"] as const).map((value) => <label key={value} className="flex min-h-11 items-center gap-3 text-sm text-fg-body"><input type="radio" name="photo-batch-mode" value={value} checked={mode === value} onChange={() => onMode(value)} className="h-5 w-5 shrink-0 accent-primary"/>{T[value]}</label>)}
      {mode === "replace" && replaced > 0 && <p role="alert" className="rounded-control border border-gold-200 bg-gold-100 px-3 py-2 text-sm font-medium text-gold-700">{T.replaceWarning(replaced)}</p>}
    </fieldset>}
    <div className="flex flex-wrap gap-2">{([["matched", good.length], ["unmatched", bad.length]] as const).map(([key, value]) => <Button key={key} size="sm" variant={filter === key ? "primary" : "secondary"} aria-pressed={filter === key} disabled={value === 0} onClick={() => setChosen(key)} data-photo-batch-filter={key}>{T.filters[key]}</Button>)}</div>
    <Pages key={`${filter}:${mode}`} items={filter === "matched" ? good : bad} list={(items) => <ul className="grid gap-2 lg:grid-cols-2">{items.map((photo) => {
      const product = photo.productId ? products.get(photo.productId) : undefined, thumb = thumbs.get(photo.key);
      return <li key={photo.key} className="flex min-w-0 items-center gap-3 rounded-control border border-line p-2.5 text-sm" data-photo-batch-row={photo.reason ?? "OK"}>
        <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-control border border-line bg-surface-page">
          {/* eslint-disable-next-line @next/next/no-img-element -- a blob: picture of this device */}
          {thumb ? <img src={thumb} alt="" className="h-full w-full object-contain"/> : <span aria-hidden="true" className="text-fg-muted">—</span>}
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span className="text-xs text-fg-secondary [overflow-wrap:anywhere]">{photo.name}</span>
          {product && <span className="font-semibold text-fg [overflow-wrap:anywhere]">{product.name}</span>}
          {photo.reason ? <span className="text-danger">{REASONS[photo.reason]}</span> : <span className="text-xs text-fg-secondary">{product!.photos ? T.hasPhotos(product!.photos) : T.noPhoto}</span>}
        </span>
      </li>;
    })}</ul>}/>
    {withoutTotal > 0 ? <details className="rounded-control border border-line px-4 py-3 text-sm" data-photo-batch-without=""><summary className="min-h-6 cursor-pointer font-semibold text-fg">{T.stillWithout(withoutTotal)}</summary><ul className="mt-2 max-h-72 list-disc space-y-1 overflow-y-auto pl-5 text-fg-secondary">{without.map((item) => <li key={item.id} className="[overflow-wrap:anywhere]">{item.name}</li>)}{withoutTotal > without.length && <li aria-hidden="true">…</li>}</ul></details> : <p className="text-sm text-fg-secondary">{T.allHavePhotos}</p>}
    <div className="flex flex-col gap-3 sm:flex-row">
      {good.length > 0 && <Button pill={false} onClick={() => onSave(plan)} data-photo-batch-save="">{T.save(good.length)}</Button>}
      <Button variant="secondary" pill={false} onClick={onCancel} data-photo-batch-cancel="">{T.cancel}</Button>
    </div>
  </section>;
}

function Pages<Item>({ items, list }: { items: readonly Item[]; list: (items: readonly Item[]) => ReactNode }) {
  const [wanted, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / PAGE)), page = Math.min(wanted, pages - 1);
  return <div className="grid min-w-0 gap-3">
    {list(items.slice(page * PAGE, (page + 1) * PAGE))}
    {pages > 1 && <div className="flex flex-wrap items-center gap-3 text-sm text-fg-secondary"><Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>{EXISTING.previous}</Button><span className="tabular-nums">{page + 1} / {pages}</span><Button size="sm" variant="secondary" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>{EXISTING.next}</Button></div>}
  </div>;
}
