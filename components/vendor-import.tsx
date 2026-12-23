"use client";

import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { chunkCatalogImportRows, offsetCatalogImportValidationRows } from "@/lib/catalog-import-client";
import { CatalogImageArchiveError, matchCatalogImagesToRows, parseCatalogImageArchive, type CatalogArchiveImage } from "@/lib/catalog-image-archive";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { ImportCategoryChoices, ImportFileCategory } from "@/components/import-category-choices";
import { needsFileCategory, withCategoryChoices, withFileCategory } from "@/lib/import-category-choice";
import { IMPORT_EASY_TEXT, IMPORT_FILE_CATEGORY_TEXT } from "@/lib/import-easy-text";
import { PHOTO_BATCH_TEXT } from "@/lib/photo-batch-text";
import { PRODUCT_LIFECYCLE_TEXT } from "@/lib/product-lifecycle-text";
import { PRODUCT_ENTRY_P2_TEXT } from "@/lib/product-entry-p2-text";
import { SMALL_FIXES_2_TEXT } from "@/lib/small-fixes-2-text";
import { HEADER_ROW_MESSAGE, readCatalogImportFile, type ImportTableCells } from "@/lib/catalog-import-file";
import { prepareImportRows, repeatedCodeRows } from "@/lib/import-cell-marks";
import { removeUnusedUploads } from "@/lib/unused-uploads";
import { CATALOG_TEMPLATE_GROUP_HELP, CATALOG_TEMPLATE_XLSX_FILENAME, catalogTemplateXlsxDataUrl, XLSX_MIME } from "@/lib/catalog-import-template";
import { groupImportRows, hasGroupColumns, importChoicesText, matchCatalogImagesToGroups, serverImportMapping, sourceRowFailures, type GroupedImportRows } from "@/lib/import-variant-groups";
import { adminStoreDraftsHref, archiveFileErrorText, buildImportErrorReport, ERROR_REPORT_FILENAME, IMPORT_PUBLISH_HINT, importBlockReason, importErrorText, importResultLines, unmatchedPhotosText, type ImportResultCounts } from "@/lib/catalog-import-wizard";
import { duplicateColumnMessage, duplicateMappedColumn, guessImportMapping, mappingIsExact, nothingGuessed } from "@/lib/catalog-import-mapping";
import { ADMIN_IMPORT_IMAGE_ERROR, IMPORT_DUPLICATE_NAME_WARNING, importCellPrefix, importFileDuplicateCodeError, repeatedNameRows } from "@/lib/catalog-import-values";

/** SELLER-UPLOAD-CHECK-1 owner-approved texts of this wizard (N7, N10; N9 is shared with the file reader). */
const UPLOAD_CHECK_TEXT = {
  categoriesHint: "Kateqoriyaların düzgün adları şablonun “Kateqoriyalar” vərəqindədir.",
  headerRowHint: HEADER_ROW_MESSAGE,
  onlyErrors: "Yalnız xətalı sətirləri göstər",
} as const;

/** IMPORT-STEP2-SIMPLE-1 owner-approved texts (T1, T2, T3): the column step collapsed for a template file. */
const STEP2_SIMPLE_TEXT = {
  autoChosen: "Sütunlar avtomatik seçildi. Davam etmək üçün “Yoxla və önbaxış” düyməsini basın.",
  showColumns: "Sütunları dəyiş",
  hideColumns: "Sütunları gizlət",
} as const;

// IMPORT-TEMPLATE-1: the .xlsx template is built in lib/catalog-import-template.ts. IMPORT-FIX-1: the CSV template link was
// removed (CSV files are still accepted on upload).

type Row = Record<string, string>;
type Validation = { index: number; status: "VALID" | "INVALID" | "WARNING"; errors: string[]; warnings: string[]; product: Record<string, unknown>; excelRow?: number; action?: "create" | "update" };
/** SMALL-FIXES-2 (E): a row with errors in the result box: the row number Excel shows and why. */
type ResultFailure = { row: number; errors: string[] };
type ImportMode = "create" | "update" | "mixed";
/** `undoableDrafts` (PRODUCT-ENTRY-P2): drafts this import created that "undo" would delete now (seller history only). */
type ImportJobSummary = { id: string; sourceName: string; status: string; totalRows: number; processedRows: number; createdRows: number; updatedRows: number; skippedRows: number; failedRows: number; lastError?: string | null; undoableDrafts?: number };
const importStatusLabels: Record<string, string> = { UPLOADING: "Fayl əlavə olunur", UPLOAD_FAILED: "Fayl əlavə edilmədi", QUEUED: "Növbədədir", PROCESSING: "Emal olunur", PAUSED: "Dayandırılıb", FAILED: "Xəta baş verdi", COMPLETED: "Tamamlandı", COMPLETED_WITH_ERRORS: "Xətalı sətirlər var", CANCELLED: "Ləğv edildi" };
const rowStatusLabels: Record<string, string> = { VALID: "Uyğundur", WARNING: "Yoxlayın", INVALID: "Xətalıdır" };
const fields: Record<string, string> = { name: "Məhsulun adı", sku: "Məhsul kodu (istəyə bağlı)", price: "Qiymət (AZN)", discountPrice: "Endirimli qiymət (AZN)", category: "Kateqoriya", groupCode: "Qrup kodu (istəyə bağlı)", colour: "Rəng (istəyə bağlı)", size: "Ölçü (istəyə bağlı)", brand: "Brend", quantity: "Anbar qalığı", lowStockThreshold: "Az stok xəbərdarlığı", description: "Məhsulun təsviri", images: "Şəkil ünvanları" };
const input = "w-full rounded-xl border border-[#ded9cf] bg-white px-3 py-2.5 text-sm";
// SELLER-UPLOAD-CHECK-1 S2: the automatic column choice lives in lib/catalog-import-mapping.ts (tested).

export default function VendorImport({ storeId, endpointUrl, assetEndpointUrl, onImported }: { storeId: string; endpointUrl?: string; assetEndpointUrl?: string; onImported?: () => Promise<void> | void }) {
  const [step, setStep] = useState(0), [fileName, setFileName] = useState(""), [fileSizeBytes, setFileSizeBytes] = useState(0), [sourceFormat, setSourceFormat] = useState<"csv" | "xlsx">("csv"), [headers, setHeaders] = useState<string[]>([]), [rows, setRows] = useState<Row[]>([]), [mapping, setMapping] = useState<Record<string, string>>({}), [mode, setMode] = useState<ImportMode>("create"), [checks, setChecks] = useState<Validation[]>([]), [message, setMessage] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false), [progress, setProgress] = useState(""), [jobs, setJobs] = useState<ImportJobSummary[]>([]), [completedJobId, setCompletedJobId] = useState(""), [imageArchive, setImageArchive] = useState<CatalogArchiveImage[]>([]);
  const activeJobRef = useRef("");
  // PRODUCT-ENTRY-P1: row numbers, column letters and date / number / merged cells of the loaded file. The rows SENT to
  // the server are prepareImportRows(rows, cells, mapping); `rows` stays the seller's own text (preview, error report).
  const [cells, setCells] = useState<ImportTableCells | null>(null);
  // IMPORT-EASY-1: the columns recognised by their header, and the seller's confirmed categories (file text -> our category).
  const [recognised, setRecognised] = useState<Record<string, string>>({});
  const [categoryChoices, setCategoryChoices] = useState<Record<string, string>>({});
  const preparedRows = useCallback(() => withCategoryChoices(prepareImportRows(rows, cells, Object.fromEntries(Object.entries(mapping).filter(([, column]) => column))), mapping.category, categoryChoices), [rows, cells, mapping, categoryChoices]);
  // SIZE-2 S7a-3: with a group / colour / size column chosen, the rows of one product become one sent row
  // (lib/import-variant-groups.ts). null = no such column: everything below is exactly as before.
  const groups = useMemo<GroupedImportRows | null>(() => hasGroupColumns(mapping) ? groupImportRows(preparedRows(), mapping) : null, [mapping, preparedRows]);
  // SMALL-FOLLOWUPS-1: no category column: the seller's one category for the whole file ("" = not chosen yet).
  const [fileCategory, setFileCategory] = useState("");
  const wholeFileCategory = needsFileCategory(mapping, mode);
  const sendRows = () => wholeFileCategory ? withFileCategory(sendFileRows(), fileCategory) : sendFileRows();
  const sendFileRows = () => {
    if (!groups) return { rows: preparedRows(), mapping: serverImportMapping(mapping) };
    if (jobUrl && groups.rows.some(row => new TextEncoder().encode(JSON.stringify(row)).byteLength > 8 * 1024)) throw new Error("Hər sətir 8 KB-dan kiçik olmalıdır. Təsvir və ya variant məlumatlarını qısaldın.");
    return groups;
  };
  /** The file row (index) a sent row starts at. */
  const sourceIndex = (index: number) => groups ? groups.sources[index]?.[0] ?? index : index;
  // IMPORT-FIX-1: counts for the result step (drafts created, updated, skipped, failed).
  const [resultCounts, setResultCounts] = useState<ImportResultCounts | null>(null);
  // SMALL-FIXES-2 (E): the job's own failed rows, when rows failed while being written (the preview did not know them).
  const [resultFailures, setResultFailures] = useState<ResultFailure[] | null>(null);
  // SELLER-UPLOAD-CHECK-1 S3: the template's "Kateqoriyalar" sheet (read-only route); without it, the template as before.
  const [categoryPaths, setCategoryPaths] = useState<string[]>([]);
  useEffect(() => {
    // Asked again at the next step when the first answer failed: without the list no category can be chosen.
    if (categoryPaths.length) return;
    let active = true;
    fetch("/api/catalog-import/categories", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => { if (active && Array.isArray(body?.paths)) setCategoryPaths(body.paths.filter((path: unknown): path is string => typeof path === "string")); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [step, categoryPaths.length]);
  const xlsxTemplateHref = useMemo(() => catalogTemplateXlsxDataUrl(categoryPaths), [categoryPaths]);
  // SELLER-UPLOAD-CHECK-1 S9: the preview can show only the rows with errors.
  const [onlyErrors, setOnlyErrors] = useState(false);
  // IMPORT-STEP2-SIMPLE-1: the seller opened the collapsed column list (T2); a new file closes it again.
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [imagePreviewUrls, setImagePreviewUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    const previews = Object.fromEntries(imageArchive.map(image => [image.filename, URL.createObjectURL(image.file)]));
    setImagePreviewUrls(previews);
    return () => Object.values(previews).forEach(url => URL.revokeObjectURL(url));
  }, [imageArchive]);
  const requestedJobActionRef = useRef<{ jobId: string; action: "pause" | "cancel" } | null>(null);
  const url = endpointUrl ?? `/api/vendor/${encodeURIComponent(storeId)}/imports`;
  const jobUrl = endpointUrl ? null : `/api/vendor/${encodeURIComponent(storeId)}/imports/jobs`;
  const assetsUrl = assetEndpointUrl ?? (jobUrl ? `/api/vendor/${encodeURIComponent(storeId)}/assets` : null);

  async function refreshImportedProducts() {
    try { await onImported?.(); }
    catch { setError("İdxal tamamlandı, lakin məhsul siyahısını yeniləmək alınmadı. Səhifəni yeniləyin."); }
  }

  const refreshJobs = useCallback(async () => {
    if (!jobUrl) return;
    const response = await fetch(jobUrl, { cache: "no-store" });
    if (response.ok) setJobs((await response.json()).items || []);
  }, [jobUrl]);
  useEffect(() => { void refreshJobs(); }, [refreshJobs]);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = ""; if (!file) return;
    if (file.size < 1 || file.size > 10 * 1024 * 1024) { setError("Fayl 10 MB-dan böyük olmamalıdır."); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const parsed = await readCatalogImportFile(file);
      if (!parsed.headers.length || !parsed.rows.length) throw new Error("Faylda başlıqlar və məhsul sətirləri olmalıdır.");
      if (parsed.headers.length > 50) throw new Error("Faylda maksimum 50 sütun qəbul edilir.");
      if (new Set(parsed.headers.map(header => header.toLocaleLowerCase())).size !== parsed.headers.length) throw new Error("Faylda eyni adlı sütunlar təkrarlanmamalıdır.");
      if (parsed.rows.length > (jobUrl ? 100_000 : 1000)) throw new Error(jobUrl ? "Bir idxalda maksimum 100 000 sətir qəbul edilir." : "Admin idxalında maksimum 1000 sətir qəbul edilir.");
      if (jobUrl && parsed.rows.some(row => new TextEncoder().encode(JSON.stringify(row)).byteLength > 8 * 1024)) throw new Error("Hər sətir 8 KB-dan kiçik olmalıdır. Təsvir və ya variant məlumatlarını qısaldın.");
      setFileName(file.name); setHeaders(parsed.headers); setRows(parsed.rows); setCells(parsed.cells);
      setFileSizeBytes(file.size); setSourceFormat(parsed.format);
      // SELLER-UPLOAD-CHECK-1 S2: template headers first, then the field's own words; one header never fills two fields.
      setMapping({ ...guessImportMapping(parsed.headers) }); setRecognised({ ...guessImportMapping(parsed.headers) }); setCategoryChoices({}); setFileCategory(""); setChecks([]); setOnlyErrors(false); setColumnsOpen(false); setStep(1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Fayl oxunmadı."); }
    finally { setBusy(false); }
  }

  async function uploadImageArchive(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = ""; if (!file) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const entries = await parseCatalogImageArchive(file);
      setImageArchive(entries);
      setMessage(`${entries.length} şəkil ZIP arxivindən oxundu. Fayllar məhsul kodu və ya təkrarlanmayan məhsul adı ilə uyğunlaşdırılacaq.`);
    } catch (reason) {
      setImageArchive([]);
      setError(reason instanceof Error ? archiveErrorMessage(reason.message, reason instanceof CatalogImageArchiveError ? reason.filename : null) : "Şəkil arxivi oxunmadı.");
    } finally { setBusy(false); }
  }

  function archiveErrorMessage(code: string, filename: string | null = null) {
    // PRODUCT-ENTRY-P2: the real reason with the photo's name (F5b-F5f); other codes keep their texts below.
    const named = archiveFileErrorText(code, filename);
    if (named) return named;
    const messages: Record<string, string> = {
      IMAGE_ARCHIVE_SIZE_INVALID: "ZIP arxivi boşdur və ya 25 MB limitini keçir.",
      IMAGE_ARCHIVE_STRUCTURE_UNSUPPORTED: "ZIP formatı dəstəklənmir; bir diskli adi ZIP istifadə edin.",
      IMAGE_ARCHIVE_PATH_UNSAFE: "ZIP daxilində qovluq və ya təhlükəli fayl yolu var. Şəkilləri arxivin kökündə saxlayın.",
      IMAGE_ARCHIVE_FILENAME_INVALID: "Şəkil faylının adını məhsul kodu.jpg və ya məhsul adı.jpg formasında yazın.",
      IMAGE_ARCHIVE_DUPLICATE_FILENAME: "ZIP daxilində eyni adlı fayl təkrar olunur.",
      IMAGE_ARCHIVE_DUPLICATE_SKU_IMAGE_ORDER: "Eyni məhsul kodu və sıra nömrəsi üçün təkrar şəkil var.",
      IMAGE_ARCHIVE_TOTAL_UNPACKED_SIZE_EXCEEDED: "Açılmış şəkillərin ümumi həcmi 50 MB limitini keçir.",
      IMAGE_ARCHIVE_ENTRY_SIZE_OR_METHOD_INVALID: "ZIP-də dəstəklənməyən format və ya 5 MB-dan böyük şəkil var.",
      IMAGE_ARCHIVE_ENCRYPTED_UNSUPPORTED: "Şifrələnmiş ZIP arxivi dəstəklənmir.",
      IMAGE_ARCHIVE_LINK_UNSUPPORTED: "ZIP-də simvolik keçid olan fayl aşkarlanıb.",
      IMAGE_ARCHIVE_ENTRY_CORRUPT: "ZIP daxilində zədələnmiş şəkil var.",
      IMAGE_ARCHIVE_DECOMPRESSION_UNAVAILABLE: "Bu brauzerdə ZIP sıxılmasını açmaq mümkün deyil.",
    };
    return messages[code] || "Şəkil arxivi oxunmadı; ZIP quruluşunu yoxlayın.";
  }

  // `rowIndex` = the sent row (a photo named after any size's code belongs to the whole product).
  const imageMatches = groups ? matchCatalogImagesToGroups(imageArchive, rows, groups.sources, mapping.sku, mapping.name) : matchCatalogImagesToRows(imageArchive, rows, mapping.sku, mapping.name);

  async function validate() {
    setBusy(true); setError(""); setMessage("");
    try {
      const resultRows: Validation[] = [];
      const { rows: prepared, mapping: sentMapping } = sendRows();
      for (let offset = 0; offset < prepared.length; offset += 100) {
        setProgress(`Yoxlanılır: ${Math.min(offset + 100, prepared.length)} / ${prepared.length}`);
        const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "validate", mode, sourceName: fileName, mapping: sentMapping, rows: prepared.slice(offset, offset + 100) }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Yoxlama tamamlanmadı.");
        resultRows.push(...offsetCatalogImportValidationRows(result.rows || [], offset));
      }
      // SELLER-UPLOAD-CHECK-1 S16: a name repeated in the file (row without a code) is a warning (N13); the server sees
      // only 100 rows at a time, the whole file is known here. The row is still imported.
      // SIZE-2 S7a-3: compared per product (a group's first row), not per size.
      const repeated = repeatedNameRows(groups ? groups.sources.map(([first]) => rows[first]) : rows, mapping.name, mapping.sku);
      const marked = resultRows.map(row => repeated.has(row.index - 2) && !row.warnings.includes(IMPORT_DUPLICATE_NAME_WARNING)
        ? { ...row, warnings: [...row.warnings, IMPORT_DUPLICATE_NAME_WARNING], status: row.status === "VALID" ? "WARNING" as const : row.status }
        : row);
      // PRODUCT-ENTRY-P1: a code repeated anywhere in the file (the server checks 100 rows at a time): the existing
      // text, with the cell (E3) when known. Not added twice when the server already found it in the same chunk.
      const repeatedCodes = repeatedCodeRows(rows, mapping.sku || undefined, cells);
      const withCodes = marked.map(row => {
        // A group is refused when the code of any of its rows is repeated.
        const source = (groups?.sources[row.index - 2] ?? [row.index - 2]).find(index => repeatedCodes.has(index));
        const code = source === undefined ? undefined : repeatedCodes.get(source);
        if (source === undefined || !code) return row;
        const text = importFileDuplicateCodeError(code);
        if (row.errors.some(error => error.endsWith(text))) return row;
        const letter = cells?.letters[mapping.sku];
        const excelRow = cells?.rowNumbers[source];
        const error = letter && excelRow ? `${importCellPrefix(`${letter}${excelRow}`, mapping.sku)}${text}` : text;
        return { ...row, status: "INVALID" as const, errors: [...row.errors, error] };
      });
      setChecks(withCodes); setOnlyErrors(false); setStep(2);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Yoxlama tamamlanmadı."); }
    finally { setBusy(false); setProgress(""); }
  }

  async function runJob(jobId: string, status: string, sourceRows: Row[] = rows): Promise<string> {
    if (!jobUrl) return "FAILED";
    activeJobRef.current = jobId;
    let jobFinalized = status !== "UPLOADING";
    setBusy(true); setError(""); setMessage("");
    try {
      if (status === "UPLOADING") {
        const chunks = chunkCatalogImportRows(sourceRows, 50);
        for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
          const chunk = chunks[chunkIndex];
          const offset = chunk[0]?.rowNumber - 1 || 0;
          setProgress(`Sətirlər göndərilir: ${Math.min(offset + chunk.length, sourceRows.length)} / ${sourceRows.length}`);
          const response = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}/rows`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: chunk }) });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Sətirlər saxlanmadı.");
          const requested = requestedJobActionRef.current;
          if (requested?.jobId === jobId) {
            const stopped = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: requested.action }) });
            const stoppedResult = await stopped.json();
            if (!stopped.ok) throw new Error(stoppedResult.error || "Əməliyyat alınmadı.");
            status = stoppedResult.job.status;
            requestedJobActionRef.current = null;
            break;
          }
        }
        if (status === "UPLOADING") {
        const finalized = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "finalize" }) });
        const finalResult = await finalized.json();
        if (!finalized.ok) throw new Error(finalResult.error || "İdxal işi başladılmadı.");
        status = finalResult.job.status;
        jobFinalized = true;
        }
      }
      while (status === "QUEUED" || status === "PROCESSING") {
        const response = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}/process`, { method: "POST" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "İdxal hissəsini emal etmək mümkün olmadı.");
        status = result.job.status;
        setProgress(`Məhsullar yazılır: ${result.job.processedRows} / ${result.job.totalRows}`);
        const requested = requestedJobActionRef.current;
        if (requested?.jobId === jobId && (status === "QUEUED" || status === "PROCESSING")) {
          const stopped = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: requested.action }) });
          const stoppedResult = await stopped.json();
          if (!stopped.ok) throw new Error(stoppedResult.error || "Əməliyyat alınmadı.");
          status = stoppedResult.job.status;
          requestedJobActionRef.current = null;
        }
      }
      const response = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}`, { cache: "no-store" });
      const result = await response.json();
      if (response.ok) {
        const job: ImportJobSummary = result.job;
        if (["COMPLETED", "COMPLETED_WITH_ERRORS"].includes(job.status)) {
          setMessage(`${job.createdRows} yaradıldı · ${job.updatedRows} yeniləndi · ${job.skippedRows} keçildi · ${job.failedRows} xətalı sətir`);
          setResultCounts({ created: job.createdRows, updated: job.updatedRows, skipped: job.skippedRows, failed: job.failedRows });
          setResultFailures(job.failedRows > checks.filter(row => row.status === "INVALID").length ? await loadJobFailures(job.id) : null);
          setCompletedJobId(job.id); setStep(3); await refreshImportedProducts();
        } else if (job.status === "PAUSED") {
          setMessage("İdxal dayandırılıb. Tarixçədən davam etdirə bilərsiniz.");
        } else if (job.status === "CANCELLED") {
          setMessage("İdxal ləğv edildi. Artıq yazılmış sətirlər saxlanılıb.");
        } else {
          throw new Error(job.lastError || "İdxal işi tamamlanmadı.");
        }
      }
      await refreshJobs();
      return status;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Əməliyyat alınmadı."); return jobFinalized ? "FAILED" : "UPLOAD_FAILED"; }
    finally { if (activeJobRef.current === jobId) activeJobRef.current = ""; setBusy(false); setProgress(""); }
  }

  function requestJobAction(jobId: string, action: "pause" | "cancel") {
    if (activeJobRef.current === jobId) {
      requestedJobActionRef.current = { jobId, action };
      setProgress(action === "pause" ? "Cari hissə tamamlandıqdan sonra idxal dayandırılacaq…" : "Cari hissə tamamlandıqdan sonra qalan sətirlər ləğv ediləcək…");
      return;
    }
    void updateJob(jobId, action);
  }

  async function startJob() {
    if (!jobUrl) return importRows();
    setBusy(true); setError(""); setProgress("İdxal işi yaradılır…");
    const uploadedUrls: string[] = [];
    let createdJobId = "";
    try {
      if (imageArchive.length && (imageMatches.unmatched.length || imageMatches.duplicates.length)) {
        throw new Error(imageMatches.duplicates.length ? "Təkrar məhsul kodu və ya adı var; şəkil uyğunluğu qeyri-müəyyəndir." : unmatchedPhotosText(imageMatches.unmatched.length, imageMatches.unmatched));
      }
      if (imageArchive.length && !mapping.sku && !mapping.name) throw new Error("ZIP şəkillərini uyğunlaşdırmaq üçün məhsul kodu və ya məhsul adı sütununu seçin.");
      const imageUrlsByRow = new Map<number, { order: number; url: string }[]>();
      for (let index = 0; index < imageMatches.matches.length; index++) {
        const image = imageMatches.matches[index];
        setProgress(`Şəkillər yüklənir: ${index + 1} / ${imageMatches.matches.length}`);
        const form = new FormData(); form.set("file", image.file);
        const uploaded = await fetch(`/api/vendor/${encodeURIComponent(storeId)}/assets`, { method: "POST", body: form });
        const result = await uploaded.json();
        if (!uploaded.ok || typeof result.asset?.url !== "string") throw new Error(result.error || `${image.filename}: şəkil yüklənmədi.`);
        uploadedUrls.push(result.asset.url);
        imageUrlsByRow.set(image.rowIndex, [...(imageUrlsByRow.get(image.rowIndex) || []), { order: image.order, url: result.asset.url }]);
      }
      const imageColumn = mapping.images || "__bagati_import_image_urls";
      // SELLER-UPLOAD-CHECK-1: only the chosen fields. The job route refuses an empty column name, and a field left on
      // "Uyğunlaşdırılmayıb" is "" here (before this, any file without all ten columns failed at this step).
      const { rows: prepared, mapping: sentMapping } = sendRows();
      const chosenMapping = Object.fromEntries(Object.entries(sentMapping).filter(([, column]) => column));
      const jobMapping = imageArchive.length ? { ...chosenMapping, images: imageColumn } : chosenMapping;
      // PRODUCT-ENTRY-P1: the marked copy (dates, number cells, merged cells, cell positions); the image column is
      // built from the seller's own cell text as before.
      const jobRows = imageArchive.length ? prepared.map((row, index) => {
        const urls = (imageUrlsByRow.get(index) || []).sort((left, right) => left.order - right.order).map((item) => item.url);
        const prior = mapping.images ? String(rows[sourceIndex(index)]?.[imageColumn] || "") : "";
        return { ...row, [imageColumn]: [prior, ...urls].filter(Boolean).join(",") };
      }) : prepared;
      const overLimit = imageUrlsByRow.size && [...imageUrlsByRow.values()].some((images) => images.length > 12);
      if (overLimit) throw new Error("Bir məhsula ən çox 12 şəkil bağlamaq olar.");
      const checksumBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(rows)));
      const sourceChecksum = Array.from(new Uint8Array(checksumBytes), byte => byte.toString(16).padStart(2, "0")).join("");
      const created = await fetch(jobUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceName: fileName, sourceFormat, sourceSizeBytes: fileSizeBytes, sourceChecksum, mode, mapping: jobMapping, chunkSize: 50 }) });
      const createdResult = await created.json();
      if (!created.ok) throw new Error(createdResult.error || "İdxal işi yaradılmadı.");
      createdJobId = createdResult.job.id;
      await refreshJobs();
      const finalStatus = await runJob(createdJobId, "UPLOADING", jobRows);
      if (finalStatus === "UPLOAD_FAILED") await fetch(`${jobUrl}/${encodeURIComponent(createdJobId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel" }) }).catch(() => undefined);
      if (["COMPLETED", "COMPLETED_WITH_ERRORS", "CANCELLED", "UPLOAD_FAILED"].includes(finalStatus)) {
        await removeUnusedUploads(`/api/vendor/${encodeURIComponent(storeId)}/assets`, uploadedUrls);
      }
    } catch (reason) {
      if (createdJobId) await fetch(`${jobUrl}/${encodeURIComponent(createdJobId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel" }) }).catch(() => undefined);
      await removeUnusedUploads(`/api/vendor/${encodeURIComponent(storeId)}/assets`, uploadedUrls);
      setError(reason instanceof Error ? reason.message : "İdxal başlamadı.");
    } finally { setBusy(false); setProgress(""); }
  }

  async function updateJob(jobId: string, action: "pause" | "resume" | "cancel" | "retry_failed") {
    if (!jobUrl) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "İdxal işi yenilənmədi.");
      if (action === "resume" || action === "retry_failed") await runJob(jobId, result.job.status);
      else await refreshJobs();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "İdxal işi yenilənmədi."); }
    finally { setBusy(false); }
  }

  // PRODUCT-ENTRY-P2 (Q5, seller only): delete the drafts one import created that nobody has edited, published or
  // ordered since (the server decides which, under lock; lib/catalog-import-undo.ts). The server deletes in small
  // transactions and answers how many are left; this loops until none are.
  const { confirm, dialog } = useConfirmDialog();
  const [undoNotice, setUndoNotice] = useState("");
  async function undoImport(job: ImportJobSummary) {
    if (!jobUrl || !job.undoableDrafts) return;
    if (!(await confirm({ message: PRODUCT_ENTRY_P2_TEXT.undoConfirm(job.undoableDrafts), confirmLabel: PRODUCT_LIFECYCLE_TEXT.remove, danger: true }))) return;
    setBusy(true); setError(""); setUndoNotice("");
    let deleted = 0;
    try {
      for (let round = 0; round < 200; round++) {
        const response = await fetch(`${jobUrl}/${encodeURIComponent(job.id)}/drafts`, { method: "DELETE" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "İdxal işi yenilənmədi.");
        deleted += Number(result.deleted) || 0;
        if (!result.remaining || !result.deleted) break;
      }
      setUndoNotice(PRODUCT_ENTRY_P2_TEXT.undoDone(deleted));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "İdxal işi yenilənmədi."); }
    finally { setBusy(false); await refreshJobs(); await refreshImportedProducts(); }
  }

  // SMALL-FIXES-2 (E): the failed rows of a finished job, with the row number Excel shows (grouped jobs send their own; else
  // job row N is the N-th row sent = the N-th data row of the loaded file). At most 200 rows and 200 pages are read.
  async function loadJobFailures(jobId: string): Promise<ResultFailure[] | null> {
    if (!jobUrl) return null;
    const found: ResultFailure[] = [];
    let after: number | null = null;
    for (let page = 0; page < 200 && found.length < 200; page++) {
      const query = new URLSearchParams({ take: "100" }); if (after) query.set("after", String(after));
      const response = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}?${query.toString()}`, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return null;
      for (const row of result.rows || []) if (row.status === "FAILED") found.push({ row: Number.isInteger(row.excelRow) ? row.excelRow : cells?.rowNumbers[row.rowNumber - 1] ?? row.rowNumber + 1, errors: importErrorText(row.errors).split("; ") });
      after = result.nextAfter ?? null;
      if (after === null) break;
    }
    return found.slice(0, 200);
  }

  // IMPORT-FIX-1: Azerbaijani .xlsx instead of the comma/English/JSON CSV. For the job imported from the file that is still
  // loaded in this wizard, the failed rows keep all their original columns (+ "Xəta"), so the seller can fix and re-upload;
  // for older jobs (file no longer loaded) the report has "Sətir" + "Xəta" (lib/catalog-import-wizard.ts).
  async function downloadErrorReport(jobId: string) {
    if (!jobUrl) return;
    try {
      const failures: { rowNumber: number; errors: unknown; excelRow?: number }[] = [];
      let after: number | null = null;
      do {
        const query = new URLSearchParams({ take: "100" }); if (after) query.set("after", String(after));
        const response = await fetch(`${jobUrl}/${encodeURIComponent(jobId)}?${query.toString()}`, { cache: "no-store" });
        const result = await response.json(); if (!response.ok) throw new Error(result.error || "Xəta hesabatı yüklənmədi.");
        for (const row of result.rows || []) if (row.status === "FAILED") failures.push({ rowNumber: row.rowNumber, errors: row.errors, ...(Number.isInteger(row.excelRow) ? { excelRow: row.excelRow } : {}) });
        after = result.nextAfter;
      } while (after !== null);
      const source = jobId === completedJobId && rows.length ? { headers, rows, rowNumbers: cells?.rowNumbers } : null;
      const { bytes } = buildImportErrorReport(source ? sourceRowFailures(failures, groups?.sources ?? null) : failures, source);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME }));
      link.download = ERROR_REPORT_FILENAME;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1_000);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Xəta hesabatı yüklənmədi."); }
  }

  // SELLER-UPLOAD-CHECK-1 S9: the rows with errors as the same .xlsx report, already in the preview (before importing).
  function downloadValidationReport() {
    const failures = checks.filter(row => row.status === "INVALID").map(row => ({ rowNumber: row.index - 1, errors: row.errors }));
    const { bytes } = buildImportErrorReport(sourceRowFailures(failures, groups?.sources ?? null), { headers, rows, rowNumbers: cells?.rowNumbers });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME }));
    link.download = ERROR_REPORT_FILENAME;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1_000);
  }

  async function importRows() {
    setBusy(true); setError(""); setMessage("");
    const uploadedUrls: string[] = [];
    try {
      // PRODUCT-ENTRY-P1: the marked copy, as in validate().
      const sent = sendRows();
      let importRowsData = sent.rows;
      let importMapping = sent.mapping;
      if (imageArchive.length) {
        if (!assetsUrl) throw new Error("ZIP şəkillərini bu idxalda yükləmək mümkün deyil.");
        if (!mapping.sku && !mapping.name) throw new Error("ZIP şəkillərini uyğunlaşdırmaq üçün məhsul kodu və ya məhsul adı sütununu seçin.");
        if (imageMatches.duplicates.length || imageMatches.unmatched.length) throw new Error(imageMatches.duplicates.length ? "Təkrar məhsul kodu və ya adı var; şəkil uyğunluğu qeyri-müəyyəndir." : unmatchedPhotosText(imageMatches.unmatched.length, imageMatches.unmatched));
        const imageUrlsByRow = new Map<number, { order: number; url: string }[]>();
        for (let index = 0; index < imageMatches.matches.length; index++) {
          const image = imageMatches.matches[index];
          setProgress("Şəkillər yüklənir: " + (index + 1) + " / " + imageMatches.matches.length);
          const form = new FormData(); form.set("file", image.file);
          const uploaded = await fetch(assetsUrl, { method: "POST", body: form });
          const result = await uploaded.json();
          if (!uploaded.ok || typeof result.asset?.url !== "string") throw new Error(result.error || image.filename + ": şəkil yüklənmədi.");
          uploadedUrls.push(result.asset.url);
          imageUrlsByRow.set(image.rowIndex, [...(imageUrlsByRow.get(image.rowIndex) || []), { order: image.order, url: result.asset.url }]);
        }
        if ([...imageUrlsByRow.values()].some((images) => images.length > 12)) throw new Error("Bir məhsula ən çox 12 şəkil bağlamaq olar.");
        const imageColumn = mapping.images || "__bagati_import_image_urls";
        importMapping = { ...sent.mapping, images: imageColumn };
        importRowsData = importRowsData.map((row, index) => {
          const urls = (imageUrlsByRow.get(index) || []).sort((left, right) => left.order - right.order).map((item) => item.url);
          const prior = mapping.images ? String(rows[sourceIndex(index)]?.[imageColumn] || "") : "";
          return { ...row, [imageColumn]: [prior, ...urls].filter(Boolean).join(",") };
        });
      }
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "import", mode, sourceName: fileName, mapping: importMapping, rows: importRowsData }) });
      const result = await response.json();
      if (!response.ok && response.status !== 207) throw new Error(result.error || "İdxal bazaya yazılmadı.");
      const created = result.created ?? result.successCount ?? 0;
      const updated = result.updated ?? 0;
      setMessage(String(created) + " yaradıldı" + (updated ? " · " + updated + " yeniləndi" : "") + " · " + (result.errorCount || 0) + " sətir xətası");
      setResultCounts({ created, updated, skipped: 0, failed: result.errorCount || 0 });
      setChecks(result.rows || checks); setStep(3); await refreshImportedProducts();
      // The API refuses to delete any asset that is now referenced. This removes
      // only unreferenced uploads (for example, images on rejected import rows).
      await removeUnusedUploads(assetsUrl!, uploadedUrls);
    } catch (reason) {
      if (assetsUrl) await removeUnusedUploads(assetsUrl, uploadedUrls);
      setError(reason instanceof Error ? reason.message : "İdxal bazaya yazılmadı.");
    } finally { setBusy(false); setProgress(""); }
  }

  function reset() { setStep(0); setFileName(""); setFileSizeBytes(0); setImageArchive([]); setCompletedJobId(""); setResultCounts(null); setResultFailures(null); setHeaders([]); setRows([]); setCells(null); setMapping({}); setRecognised({}); setCategoryChoices({}); setFileCategory(""); setMode("create"); setChecks([]); setMessage(""); setError(""); }
  const validCount = checks.filter(row => row.status !== "INVALID").length;
  const invalidCount = checks.filter(row => row.status === "INVALID").length;
  // SMALL-FIXES-2 (E1): what the import will do, from the server's own check (action per row).
  const newCount = checks.filter(row => row.status !== "INVALID" && row.action !== "update").length;
  const updateCount = checks.filter(row => row.status !== "INVALID" && row.action === "update").length;
  const resultRows: ResultFailure[] = resultFailures ?? checks.filter(row => row.status === "INVALID").map(row => ({ row: row.excelRow ?? row.index, errors: row.errors }));
  // IMPORT-FIX-1: why the import button is disabled, shown next to it (same texts startJob uses).
  const blockReason = importBlockReason({ validCount, archiveCount: imageArchive.length, unmatched: imageMatches.unmatched.length, duplicates: imageMatches.duplicates.length, skuOrNameMapped: Boolean(mapping.sku || mapping.name), unmatchedNames: imageMatches.unmatched });
  // SELLER-UPLOAD-CHECK-1 S2 (N3) and S6 (N9): one column chosen twice blocks "Yoxla"; nothing guessed -> header hint.
  const duplicateColumn = duplicateMappedColumn(mapping);
  const categoryMissing = wholeFileCategory && !fileCategory;
  // IMPORT-STEP2-SIMPLE-1: a template file (every chosen column is its exact template header, name/price/category
  // chosen, nothing twice) gets the column step collapsed: mode, T1, the T2/T3 toggle and the buttons. Otherwise the
  // full list as before. A change in the open list that makes the choice inexact shows the full list without toggle.
  const exactMapping = mappingIsExact(headers, mapping);
  const columnsCollapsed = exactMapping && !columnsOpen;
  // IMPORT-EASY-1 (D1-D4): what was recognised, and the file's columns that no field uses.
  const isRecognised = (key: string) => Boolean(mapping[key]) && mapping[key] === recognised[key];
  const recognisedCount = Object.keys(fields).filter(isRecognised).length;
  const unusedColumns = headers.filter(header => !Object.values(mapping).includes(header));
  const shownChecks = onlyErrors ? checks.filter(row => row.status === "INVALID") : checks;
  const badge = (status: string) => status === "VALID" ? "bg-emerald-50 text-emerald-800" : status === "WARNING" ? "bg-amber-50 text-amber-900" : "bg-red-50 text-red-800";

  return <section className="mt-5 rounded-2xl border border-[#e9e4da] bg-white p-5 sm:p-7"><div className="mb-5 grid grid-cols-4 gap-2 text-xs sm:text-sm">{["Yüklə", "Sütunlar", "Yoxlama", "Nəticə"].map((label, index) => <div key={label} className={`rounded-lg px-2 py-2 text-center ${step === index ? "bg-[#173c40] text-white" : "bg-[#f4f1ea] text-slate-500"}`}>{index + 1}. {label}</div>)}</div>
    {step === 0 && <div className="grid gap-3"><a className="w-fit text-sm font-semibold text-[#173c40] underline" href={xlsxTemplateHref} download={CATALOG_TEMPLATE_XLSX_FILENAME}>Excel şablonunu yüklə</a><p className="text-xs text-slate-500">Məcburi sütunlar məhsulun adı, qiyməti və kateqoriyasıdır. {IMPORT_FILE_CATEGORY_TEXT.firstStep} Şablonda iki nümunə sətri var: onları öz məlumatlarınızla əvəz edin. Məhsul kodunu boş saxlasanız, sistem özü yaradacaq. {UPLOAD_CHECK_TEXT.categoriesHint} {CATALOG_TEMPLATE_GROUP_HELP} {jobUrl ? "Şəkilləri aşağıdakı ZIP arxivi ilə əlavə edin. Cədvəldəki şəkil sütununa yalnız bu mağazaya artıq yüklənmiş şəkillərin ünvanlarını yazmaq olar; başqa saytlardakı şəkil linkləri qəbul edilmir." : ADMIN_IMPORT_IMAGE_ERROR}</p><label className="grid gap-2 text-sm">CSV və ya Excel (.xlsx) faylı<input className={input} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={event => void upload(event)}/><span className="text-xs text-slate-500">Maksimum 10 MB, {jobUrl ? "100 000" : "1000"} sətir və 50 sütun. Yeni məhsullar idxaldan sonra qaralama qalır; mövcud məhsulun statusu dəyişmir.</span></label>{assetsUrl && <label className="grid gap-2 text-sm">Məhsul kodu və ya adı ilə uyğunlaşdırmaq üçün ZIP şəkil arxivi<input className={input} type="file" accept=".zip,application/zip" disabled={busy} onChange={event => void uploadImageArchive(event)}/><span className="text-xs text-slate-500">Fayl adını məhsul kodu.jpg və ya cədvəldə təkrarlanmayan məhsul adı.jpg yazın. Əlavə şəkillər üçün __2, __3 və s. əlavə edin. ZIP maksimum 25 MB və 200 şəkildir; açıldıqda maksimum 50 MB, hər şəkil maksimum 5 MB ola bilər.</span>{imageArchive.length > 0 && <span role="status" className="text-xs text-emerald-800">{imageArchive.length} &#351;&#601;kil oxundu.</span>}</label>}</div>}
    {step === 1 && <>{!columnsCollapsed && <p className="text-sm text-slate-600"><b>{fileName}</b> · {rows.length} sətir oxundu. {["name", "price", "category"].every(isRecognised) ? IMPORT_EASY_TEXT.recognisedAll : IMPORT_EASY_TEXT.recognisedSome(recognisedCount)}</p>}{nothingGuessed(mapping) && <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{UPLOAD_CHECK_TEXT.headerRowHint}</p>}<label className="mt-4 grid max-w-xl gap-1 text-sm">İdxal rejimi<select className={input} value={mode} onChange={event => setMode(event.target.value as ImportMode)}><option value="create">Yalnız yeni məhsullar əlavə et</option><option value="update">Mövcud məhsulları məhsul koduna görə yenilə</option><option value="mixed">Mövcud məhsulları məhsul koduna görə yenilə, yenilərini əlavə et</option></select>{mode !== "create" && <span className="text-xs text-slate-600">{PRODUCT_ENTRY_P2_TEXT.emptyCellsKeep}</span>}{mode !== "create" && <span data-import-stock-note="" className="text-xs text-slate-600">{SMALL_FIXES_2_TEXT.stockNotChanged}</span>}</label>{exactMapping && <div className="mt-4 grid gap-2">{!columnsOpen && <p role="status" className="rounded-xl bg-[#f8f7f4] p-3 text-sm text-[#173c40]">{STEP2_SIMPLE_TEXT.autoChosen}</p>}<button type="button" aria-expanded={columnsOpen} aria-controls="import-column-fields" onClick={() => setColumnsOpen(open => !open)} className="min-h-11 w-fit text-sm font-semibold text-[#173c40] underline">{columnsOpen ? STEP2_SIMPLE_TEXT.hideColumns : STEP2_SIMPLE_TEXT.showColumns}</button></div>}{!columnsCollapsed && <div id="import-column-fields" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(fields).map(([key, label]) => <label key={key} className="grid content-end gap-1 text-sm">{label}{["name", "price", "category"].includes(key) && !(key === "category" && wholeFileCategory && fileCategory) && <span className="text-xs text-red-700">Tələb olunur</span>}{isRecognised(key) && <span data-import-recognised={key} className="w-fit rounded-full bg-[#e1ece8] px-2 py-0.5 text-xs font-semibold text-[#173c40]">✓ {IMPORT_EASY_TEXT.recognised}</span>}<select className={input} value={mapping[key] || ""} onChange={event => setMapping(current => ({ ...current, [key]: event.target.value }))}><option value="">Uyğunlaşdırılmayıb</option>{headers.map((header, index) => <option key={`${header}-${index}`} value={header}>{header}</option>)}</select></label>)}</div>}{!columnsCollapsed && unusedColumns.length > 0 && <p className="mt-3 break-words text-sm text-slate-600" data-import-unused="">{IMPORT_EASY_TEXT.unused(unusedColumns.join(", "))}</p>}{mapping.category && <ImportCategoryChoices rows={rows} column={mapping.category} paths={categoryPaths} choices={categoryChoices} onChoices={setCategoryChoices}/>}{wholeFileCategory && <ImportFileCategory paths={categoryPaths} value={fileCategory} onValue={setFileCategory}/>}{imageArchive.length > 0 && <div className="rounded-xl bg-[#f8f7f4] p-3 text-sm"><p className="font-medium">ZIP &#351;&#601;kil uy&#287;unlu&#287;u</p><p className="mt-1 text-xs text-slate-600">Məhsul kodu və ya adı seçildikdən sonra {imageMatches.matches.length} &#351;&#601;kil uy&#287;unla&#351;&#305;b; {imageMatches.unmatched.length} uy&#287;un olmayan fayl, {imageMatches.duplicates.length} təkrar uyğunluq var.</p>{imageMatches.unmatched.length > 0 && <p className="mt-1 break-words text-xs text-amber-800">{PRODUCT_ENTRY_P2_TEXT.unmatchedPhotos(imageMatches.unmatched.join(", "))}</p>}{imageMatches.matches.slice(0, 20).map(image => <p key={image.filename} className="mt-1 text-xs">{image.filename} &#8594; {rows[sourceIndex(image.rowIndex)]?.[mapping.sku || mapping.name] || "Məhsul"}</p>)}</div>}{duplicateColumn && <p id="import-duplicate-column" role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{duplicateColumnMessage(duplicateColumn)}</p>}<div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={busy || Boolean(duplicateColumn) || categoryMissing} aria-describedby={duplicateColumn ? "import-duplicate-column" : categoryMissing ? "import-category-missing" : undefined} onClick={() => void validate()} className="min-h-11 rounded-xl bg-[#173c40] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Yoxlanılır…" : "Yoxla və önbaxış"}</button><button type="button" onClick={() => setStep(0)} className="min-h-11 rounded-xl border px-4 py-3 text-sm">Başqa fayl seç</button>{categoryMissing && <p id="import-category-missing" role="status" className="basis-full text-sm text-amber-800">{IMPORT_FILE_CATEGORY_TEXT.missing}</p>}</div></>}
    {step === 2 && <><div className="flex flex-wrap justify-between gap-2 text-sm"><p>Önbaxış · {checks.length} sətir</p><p data-import-plan-counts="" className="text-slate-600">{SMALL_FIXES_2_TEXT.previewCounts(newCount, updateCount, invalidCount)}</p></div>{invalidCount > 0 && <div className="mt-3 flex flex-wrap items-center gap-3"><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={onlyErrors} onChange={event => setOnlyErrors(event.target.checked)} className="h-5 w-5"/>{UPLOAD_CHECK_TEXT.onlyErrors}</label><button type="button" onClick={downloadValidationReport} className="min-h-11 rounded-xl border px-4 py-2.5 text-sm">Xətalı sətirlərin hesabatını yüklə</button></div>}<div className="mt-3 max-h-[34rem] overflow-auto rounded-xl border"><table className="w-full min-w-[900px] text-left text-xs"><thead className="sticky top-0 bg-[#f8f7f4]"><tr>{["Sətir", "Vəziyyət", "Məhsul", "Məhsul kodu", "Qiymət", "Endirim", "Kateqoriya", "Şəkillər / variantlar", "Yoxlama qeydləri"].map(column => <th key={column} className="p-3">{column}</th>)}</tr></thead><tbody>{shownChecks.slice(0, 200).map(row => {const sourceRow=rows[sourceIndex(row.index-2)];const categoryColumn=mapping.category;const zippedImages=imageMatches.matches.filter(image=>image.rowIndex===row.index-2);return <tr key={row.index} className="border-t align-top"><td className="p-3">{row.excelRow ?? row.index}</td><td className="p-3"><span className={`rounded-full px-2 py-1 ${badge(row.status)}`}>{rowStatusLabels[row.status]}</span></td><td className="max-w-40 p-3">{String(row.product.name || "")}</td><td className="p-3">{String(row.product.sku || "—")}</td><td className="p-3">{String(row.product.price || "")}</td><td className="p-3">{String(row.product.discountPrice || "—")}</td><td className="p-3">{String(categoryColumn ? categoryChoices[(sourceRow?.[categoryColumn] || "").trim()] || sourceRow?.[categoryColumn] || "" : wholeFileCategory ? fileCategory : row.product.categoryId || "")}</td><td className="p-3">{(() => { const imageUrl = zippedImages[0] ? imagePreviewUrls[zippedImages[0].filename] : String(Array.isArray(row.product.images) ? row.product.images[0] || "" : ""); const imageCount = (Array.isArray(row.product.images) ? row.product.images.length : 0) + zippedImages.length; const choices = Array.isArray(row.product.variants) ? row.product.variants.length : 0; return <div className="flex min-w-36 items-center gap-2">{imageUrl && <Image src={imageUrl} alt="Məhsulun əsas şəkli" width={48} height={48} unoptimized className="h-12 w-12 rounded-lg border object-cover"/>}<span>{imageCount} şəkil · {choices} seçim</span></div>; })()}{importChoicesText(row.product.variants) && <span data-import-choices="" className="mt-1 block break-words text-slate-700">{importChoicesText(row.product.variants)}</span>}{zippedImages.length>0&&<span className="mt-1 block text-slate-500">{zippedImages.map(image=>image.filename).join(", ")}</span>}</td><td className="p-3">{row.errors.length || row.warnings.length ? <>{row.errors.length > 0 && <span className="block text-red-800">{row.errors.join(" · ")}</span>}{row.warnings.length > 0 && <span className="block text-amber-800">{row.warnings.join(" · ")}</span>}</> : "—"}</td></tr>})}</tbody></table></div>{shownChecks.length > 200 && <p className="mt-2 text-xs text-slate-500">İlkin baxışda ilk 200 sətir göstərilir; bütün {checks.length} sətir yoxlanılıb.</p>}<p className="mt-3 text-xs text-slate-500">{SMALL_FIXES_2_TEXT.onlyValidWritten} Mövcud variantları yeniləmək məhsulun ayrıca redaktə səhifəsində aparılır. Hər sətir serverdə yenidən yoxlanır.</p><div className="mt-4 flex flex-wrap items-center gap-2"><button type="button" disabled={busy || Boolean(blockReason)} aria-describedby={blockReason ? "import-block-reason" : undefined} onClick={() => void startJob()} className="min-h-11 rounded-xl bg-[#173c40] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Bazaya yazılır…" : `${validCount} məhsulu idxal et`}</button><button type="button" onClick={() => setStep(1)} className="min-h-11 rounded-xl border px-4 py-3 text-sm">Sütunlara qayıt</button>{blockReason && <p id="import-block-reason" role="status" className="basis-full text-sm text-amber-800">{blockReason}</p>}</div></>}
    {step === 3 && <div role="status"><h2 className="font-semibold">İdxal nəticəsi</h2>{resultCounts ? <div className="mt-2 space-y-1 text-sm text-slate-700">{importResultLines(resultCounts).map(line => <p key={line}>{line}</p>)}{jobUrl && resultCounts.created > 0 && <p className="text-slate-600">{IMPORT_PUBLISH_HINT}</p>}{jobUrl && resultCounts.created > 0 && <Link href={`/vendor/${encodeURIComponent(storeId)}/products`} className="inline-block pt-1 font-semibold text-[#173c40] underline">Məhsullarım bölməsinə keç</Link>}{jobUrl && resultCounts.created > 0 && <p><Link href={`/vendor/${encodeURIComponent(storeId)}/photos`} data-import-photos-link="" className="inline-block pt-1 font-semibold text-[#173c40] underline">{PHOTO_BATCH_TEXT.afterImport}</Link></p>}{!jobUrl && resultCounts.created > 0 && <Link href={adminStoreDraftsHref(storeId)} className="inline-block pt-1 font-semibold text-[#173c40] underline">{PRODUCT_ENTRY_P2_TEXT.adminDraftsLink}</Link>}</div> : <p className="mt-2 text-sm text-slate-600">{message}</p>}{resultRows.length > 0 && <p data-import-failed-heading="" className="mt-4 text-sm font-semibold text-red-800">{SMALL_FIXES_2_TEXT.failedRowsHeading}</p>}<div className="mt-2 max-h-64 space-y-2 overflow-auto">{resultRows.map((row, at) => <p key={`${row.row}-${at}`} className="rounded-lg bg-red-50 p-3 text-sm text-red-800">Sətir {row.row}: {row.errors.join(" · ")}</p>)}</div><button type="button" onClick={reset} className="mt-4 min-h-11 rounded-xl border px-4 py-2.5 text-sm">Yeni fayl yüklə</button></div>}
    {progress && <p role="status" aria-live="polite" className="mt-4 rounded-xl bg-[#f8f7f4] p-3 text-sm text-slate-700">{progress}</p>}
    {step === 3 && completedJobId && jobUrl && <button type="button" onClick={() => void downloadErrorReport(completedJobId)} className="mt-3 min-h-11 rounded-xl border px-4 py-2.5 text-sm">Xətalı sətirlərin hesabatını yüklə</button>}
    {jobUrl && jobs.length > 0 && <div className="mt-6 border-t border-[#eeeae2] pt-5"><h3 className="font-semibold">Son idxal işləri</h3>{undoNotice && <p role="status" className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{undoNotice}</p>}<div className="mt-3 space-y-2">{jobs.map(job => <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f8f7f4] p-3 text-sm"><div className="min-w-0"><p className="truncate font-medium">{job.sourceName}</p><p className="text-xs text-slate-500">{importStatusLabels[job.status] || "Vəziyyət məlum deyil"} · {job.processedRows}/{job.totalRows} · {job.failedRows} xəta</p>{job.lastError && <p className="text-xs text-red-700">{job.lastError}</p>}</div><div className="flex flex-wrap gap-2">{["UPLOADING", "QUEUED", "PROCESSING"].includes(job.status) && <button type="button" disabled={busy && activeJobRef.current !== job.id} onClick={() => requestJobAction(job.id, job.status === "UPLOADING" ? "cancel" : "pause")} className="rounded-lg border px-3 py-2 text-xs">{job.status === "UPLOADING" ? "Ləğv et" : "Dayandır"}</button>}{["PAUSED", "FAILED"].includes(job.status) && <button type="button" disabled={busy} onClick={() => void updateJob(job.id, "resume")} className="rounded-lg border px-3 py-2 text-xs">Davam et</button>}{["FAILED", "COMPLETED_WITH_ERRORS"].includes(job.status) && <button type="button" disabled={busy} onClick={() => void updateJob(job.id, "retry_failed")} className="rounded-lg border px-3 py-2 text-xs">Xətaları yenidən yoxla</button>}{["COMPLETED", "COMPLETED_WITH_ERRORS"].includes(job.status) && <button type="button" disabled={busy} onClick={() => void downloadErrorReport(job.id)} className="rounded-lg border px-3 py-2 text-xs">Xəta hesabatı</button>}{!["UPLOADING", "QUEUED", "PROCESSING"].includes(job.status) && (job.undoableDrafts ?? 0) > 0 && <button type="button" disabled={busy} onClick={() => void undoImport(job)} className="rounded-lg border border-red-200 px-3 py-2 text-xs text-red-800">{PRODUCT_ENTRY_P2_TEXT.undoButton}</button>}</div></div>)}</div></div>}
    {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {dialog}
  </section>;
}
