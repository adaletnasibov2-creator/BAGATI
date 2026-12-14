/**
 * IMPORT-PHOTOS-2: the photos of a ZIP, read on the seller's own device. Only the list of files is read at first; each
 * photo is taken out when it is needed (File.slice), so a big ZIP does not fill a phone's memory, and the ZIP itself is
 * never sent anywhere. The ZIP of the Excel import keeps its own reader and rules (lib/catalog-image-archive.ts).
 * Folders are allowed: only the last part of a name is used, and nothing is ever written to a path.
 */
import { PHOTO_BATCH_MAX_FILE_BYTES, PHOTO_BATCH_MAX_ZIP_BYTES } from "@/lib/photo-batch";
import { PHOTO_BATCH_ERRORS } from "@/lib/photo-batch-text";
import { crc32 } from "@/lib/xlsx-lite";

export type PhotoSource = { name: string; size: number; /** Equal for two copies of one ZIP entry. */ print?: string; read: () => Promise<File> };

const MAX_ENTRIES = 5000;
const SYSTEM_FILE = /^(?:thumbs\.db|desktop\.ini|\._.*|\.ds_store)$/i;
const bad = () => new Error(PHOTO_BATCH_ERRORS.zip);
const bytesOf = async (file: Blob, from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer());

async function inflate(packed: Uint8Array, size: number): Promise<Uint8Array> {
  const reader = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw" as CompressionFormat)).getReader();
  const out = new Uint8Array(size);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // Never more than the ZIP declared (at most PHOTO_BATCH_MAX_FILE_BYTES, checked before): no "ZIP bomb".
    if (at + value.byteLength > size) { await reader.cancel(); throw bad(); }
    out.set(value, at);
    at += value.byteLength;
  }
  if (at !== size) throw bad();
  return out;
}

export async function readPhotoZip(file: File): Promise<PhotoSource[]> {
  if (file.size < 22 || file.size > PHOTO_BATCH_MAX_ZIP_BYTES) throw bad();
  const tail = await bytesOf(file, Math.max(0, file.size - 65_557), file.size), end = new DataView(tail.buffer);
  let at = tail.length - 22;
  while (at >= 0 && end.getUint32(at, true) !== 0x06054b50) at--;
  if (at < 0) throw bad();
  const count = end.getUint16(at + 10, true), listSize = end.getUint32(at + 12, true), listAt = end.getUint32(at + 16, true);
  if (count > MAX_ENTRIES || listAt + listSize > file.size) throw bad();
  const list = await bytesOf(file, listAt, listAt + listSize), view = new DataView(list.buffer), decoder = new TextDecoder();
  const photos: PhotoSource[] = [];
  let cursor = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > list.length || view.getUint32(cursor, true) !== 0x02014b50) throw bad();
    const flags = view.getUint16(cursor + 8, true), method = view.getUint16(cursor + 10, true), crc = view.getUint32(cursor + 16, true);
    const packed = view.getUint32(cursor + 20, true), size = view.getUint32(cursor + 24, true), nameLength = view.getUint16(cursor + 28, true);
    const localAt = view.getUint32(cursor + 42, true), path = decoder.decode(list.slice(cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
    const name = path.split(/[/\\]/).pop() ?? "";
    if (!name || path.startsWith("__MACOSX/") || SYSTEM_FILE.test(name)) continue;
    // Locked, an unknown packing, or ZIP64: the whole file cannot be read.
    if (flags & 1 || (method !== 0 && method !== 8) || packed === 0xffffffff || size === 0xffffffff) throw bad();
    photos.push({ name, size, print: `${crc}:${size}`, read: async () => {
      if (size > PHOTO_BATCH_MAX_FILE_BYTES || packed > PHOTO_BATCH_MAX_FILE_BYTES + 65_536) throw bad();
      const head = await bytesOf(file, localAt, localAt + 30);
      const local = new DataView(head.buffer);
      if (head.length < 30 || local.getUint32(0, true) !== 0x04034b50) throw bad();
      const dataAt = localAt + 30 + local.getUint16(26, true) + local.getUint16(28, true), raw = await bytesOf(file, dataAt, dataAt + packed);
      const bytes = method === 8 ? await inflate(raw, size) : raw;
      if (bytes.length !== size || crc32(bytes) !== crc) throw bad();
      return new File([bytes as BlobPart], name);
    } });
  }
  return photos;
}
