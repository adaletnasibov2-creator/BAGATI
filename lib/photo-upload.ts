/**
 * PHOTOS-VIEW-1 stage B: the photo list of one uploader and its upload queue. No React (components/vendor-image-uploader.tsx
 * shows it) and no DOM except sendPhoto at the end.
 * - The photos (stored files, in order) and the files on their way are two lists. A finished file is added to the photos as
 *   they are at that moment, so whatever was removed or moved meanwhile stays so (F1).
 * - One file after another: on a phone network two at once are not faster, and the order stays the chosen one.
 * - A failed file keeps its card with the reason; it is never part of what the form saves.
 */
import { PHOTOS_VIEW_TEXT } from "@/lib/photos-view-text";

export const PHOTO_LIMIT = 12;
export const PHOTO_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];
/** Existing texts: the same words as the upload routes and the other forms. */
export const UPLOAD_REASON = {
  type: "Yalnız JPEG, PNG və WebP şəkilləri qəbul edilir",
  network: "Bağlantı xətası. Yenidən cəhd edin.",
  unknown: "Yükləmə uğursuz oldu",
} as const;

export type UploadItem = {
  id: number; name: string; file: File;
  /** The file itself, shown before it is uploaded (blob: address). */
  preview: string;
  status: "waiting" | "uploading" | "failed";
  percent: number;
  reason: string;
  /** False when the same file can only fail again (wrong format, too big). */
  canRetry: boolean;
};
export type UploadState = {
  photos: readonly string[];
  items: readonly UploadItem[];
  /** What was not added, e.g. more than 12. */
  notices: readonly string[];
  /** How many files of the last choice are uploaded, once all are done (0 = say nothing). */
  finished: number;
  busy: boolean;
};
export type SendResult = { ok: true; url: string } | { ok: false; reason: string; canRetry: boolean };
export type PhotoQueueDeps = {
  send: (file: File, onPercent: (percent: number) => void, signal: AbortSignal) => Promise<SendResult>;
  makePreview: (file: File) => string;
  releasePreview: (preview: string) => void;
  /** The list changed here (not by `setPhotos`). */
  onPhotos: (photos: string[]) => void;
  /** +1 when uploading starts, -1 when nothing is on its way any more. */
  onBusy: (change: 1 | -1) => void;
};

export class PhotoQueue {
  private state: UploadState;
  private listeners = new Set<() => void>();
  private nextId = 1;
  private current: { id: number; abort: AbortController } | null = null;
  private done = 0;
  /** Stored photo -> the same picture already on this device, so it is not downloaded again for its card. */
  private previews = new Map<string, string>();

  constructor(photos: readonly string[], private readonly deps: PhotoQueueDeps) {
    this.state = { photos, items: [], notices: [], finished: 0, busy: false };
  }

  getState = (): UploadState => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(change: Partial<UploadState>) {
    this.state = { ...this.state, ...change };
    for (const listener of [...this.listeners]) listener();
  }
  private setItem(id: number, change: Partial<UploadItem>) {
    this.set({ items: this.state.items.map((item) => (item.id === id ? { ...item, ...change } : item)) });
  }
  private change(photos: string[]) { this.set({ photos }); this.deps.onPhotos(photos); }

  previewOf(url: string): string { return this.previews.get(url) ?? url; }

  /** The form gave a new list (a saved product, a colour's photos). */
  setPhotos(photos: readonly string[]) { if (photos.join("\n") !== this.state.photos.join("\n")) this.set({ photos }); }
  remove(index: number) { this.change(this.state.photos.filter((_, at) => at !== index)); }
  makeMain(index: number) {
    const { photos } = this.state;
    if (index > 0 && index < photos.length) this.change([photos[index], ...photos.filter((_, at) => at !== index)]);
  }
  move(index: number, direction: -1 | 1) {
    const photos = [...this.state.photos], target = index + direction;
    if (index < 0 || target < 0 || index >= photos.length || target >= photos.length) return;
    [photos[index], photos[target]] = [photos[target], photos[index]];
    this.change(photos);
  }

  /** Free places: photos and files on their way count, failed files do not. */
  private room() { return PHOTO_LIMIT - this.state.photos.length - this.state.items.filter((item) => item.status !== "failed").length; }

  add(files: readonly File[]) {
    if (!files.length) return;
    let room = this.room(), over = 0;
    const added: UploadItem[] = [];
    for (const file of files) {
      const right = PHOTO_TYPES.includes(file.type);
      if (right && room <= 0) { over += 1; continue; }
      if (right) room -= 1;
      added.push({ id: this.nextId++, name: file.name, file, preview: this.deps.makePreview(file), status: right ? "waiting" : "failed", percent: 0, reason: right ? "" : UPLOAD_REASON.type, canRetry: right });
    }
    if (!this.state.busy) this.done = 0;
    this.set({ items: [...this.state.items, ...added], notices: over ? [PHOTOS_VIEW_TEXT.tooMany(over)] : [], finished: 0 });
    void this.run();
  }
  retry(id: number) {
    const item = this.state.items.find((other) => other.id === id);
    if (item?.status !== "failed" || !item.canRetry) return;
    if (this.room() <= 0) { this.set({ notices: [PHOTOS_VIEW_TEXT.tooMany(1)] }); return; }
    if (!this.state.busy) this.done = 0;
    this.setItem(id, { status: "waiting", percent: 0, reason: "" });
    this.set({ notices: [], finished: 0 });
    void this.run();
  }
  /** Takes a file out of the queue: waiting, on its way (the upload is stopped) or failed. */
  cancel(id: number) {
    const item = this.state.items.find((other) => other.id === id);
    if (!item) return;
    this.deps.releasePreview(item.preview);
    this.set({ items: this.state.items.filter((other) => other.id !== id), notices: [] });
    if (this.current?.id === id) this.current.abort.abort();
  }
  /** The uploader goes away: nothing more is uploaded or added. It can be used again afterwards (React runs effects twice). */
  stop() {
    for (const item of this.state.items) this.deps.releasePreview(item.preview);
    for (const preview of this.previews.values()) this.deps.releasePreview(preview);
    this.previews.clear();
    if (this.state.items.length) this.set({ items: [] });
    this.current?.abort.abort();
  }

  private async run() {
    if (this.state.busy) return;
    this.set({ busy: true });
    this.deps.onBusy(1);
    try {
      for (let item = this.waiting(); item; item = this.waiting()) await this.upload(item);
    } finally {
      this.set({ busy: false, finished: this.state.items.some((item) => item.status === "failed") ? 0 : this.done });
      this.deps.onBusy(-1);
    }
  }
  private waiting() { return this.state.items.find((item) => item.status === "waiting"); }
  private async upload({ id, file }: UploadItem) {
    const abort = new AbortController();
    this.current = { id, abort };
    this.setItem(id, { status: "uploading", percent: 0 });
    let result: SendResult;
    try {
      result = await this.deps.send(file, (percent) => { if (this.state.items.some((item) => item.id === id && item.percent !== percent)) this.setItem(id, { percent }); }, abort.signal);
    } catch {
      result = { ok: false, reason: UPLOAD_REASON.unknown, canRetry: true };
    }
    this.current = null;
    const item = this.state.items.find((other) => other.id === id);
    if (!item) return; // Cancelled meanwhile: not added, even when the server already has it.
    if (!result.ok) { this.setItem(id, { status: "failed", reason: result.reason, canRetry: result.canRetry }); return; }
    this.done += 1;
    this.previews.set(result.url, item.preview);
    const photos = [...this.state.photos, result.url];
    this.set({ items: this.state.items.filter((other) => other.id !== id), photos });
    this.deps.onPhotos(photos);
  }
}

/** Nothing sent and no answer for this long = the connection is lost. */
const STALL_MS = 60_000;

/** One upload (XMLHttpRequest, because fetch cannot tell how much is sent). Never rejects. */
export function sendPhoto(url: string, file: File, onPercent: (percent: number) => void, signal: AbortSignal): Promise<SendResult> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>;
    const end = (result: SendResult) => { clearTimeout(timer); resolve(result); };
    const lost = () => end({ ok: false, reason: UPLOAD_REASON.network, canRetry: true });
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => { lost(); request.abort(); }, STALL_MS); };
    request.upload.onprogress = (event) => { alive(); if (event.lengthComputable) onPercent(Math.round((event.loaded / event.total) * 100)); };
    request.onerror = lost;
    request.onload = () => {
      let answer: { asset?: { url?: unknown }; error?: unknown } | null = null;
      try { answer = JSON.parse(request.responseText); } catch { /* Not from the upload route (a proxy page). */ }
      const stored = answer?.asset?.url;
      if (request.status >= 200 && request.status < 300 && typeof stored === "string") end({ ok: true, url: stored });
      else end({ ok: false, reason: typeof answer?.error === "string" && answer.error ? answer.error : UPLOAD_REASON.unknown, canRetry: request.status !== 413 && request.status !== 415 });
    };
    signal.addEventListener("abort", () => { lost(); request.abort(); }, { once: true });
    const form = new FormData();
    form.set("file", file);
    request.open("POST", url);
    request.send(form);
    alive();
  });
}
