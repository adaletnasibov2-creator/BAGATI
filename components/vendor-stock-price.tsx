"use client";

/**
 * STOCK-PRICE-EXCEL-1: the seller's "Stok və qiymət yenilə" page: download the list, choose the edited file, check the
 * columns (only for a file of another program), preview old -> new, confirm, result, undo. Only owner-approved texts
 * (lib/stock-price-text.ts). The file is read here in the browser; the server gets the cells of the chosen columns, keeps
 * the preview and decides everything. Closing the page never loses anything: the unfinished update is offered again.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Select } from "@/components/ui/field";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { useUnsavedGuard } from "@/components/use-unsaved-guard";
import { duplicateColumnMessage } from "@/lib/catalog-import-mapping";
import { formatPrice } from "@/lib/price";
import { duplicateColumn, mappingProblem, readStockPriceFile, STOCK_PRICE_ROWS_PER_REQUEST, stockPriceRows, type StockPriceMapping, type StockPriceTable } from "@/lib/stock-price-file";
import { STOCK_PRICE_EXISTING_TEXT as EXISTING, STOCK_PRICE_TEXT as T, stockPriceReasonText } from "@/lib/stock-price-text";
import { formatOrderDateTime } from "@/lib/vendor-order-view";
import type { StepResult, StockPriceBatchView, StockPriceFilter, StockPriceOverview, StockPriceRowsPage } from "@/lib/stock-price-batch";

class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Our own refusals are plain Errors with the seller's text; anything else (a damaged file, no network) is not shown. */
const messageOf = (error: unknown) => (error instanceof ApiError || (error instanceof Error && ["Error", "XlsxReadError"].includes(error.name)) ? error.message : "") || EXISTING.failed;

const card = "grid gap-4 rounded-card border border-line bg-white p-4 sm:p-6";
const heading = "text-lg font-semibold text-fg";
type View =
  | { kind: "start" }
  | { kind: "columns"; table: StockPriceTable; fileName: string }
  | { kind: "progress"; text: string }
  | { kind: "preview"; batch: StockPriceBatchView }
  | { kind: "unfinished"; batch: StockPriceBatchView }
  | { kind: "result"; batch: StockPriceBatchView };

const viewOf = (open: StockPriceBatchView | null): View => (!open ? { kind: "start" } : open.state === "READY" ? { kind: "preview", batch: open } : { kind: "unfinished", batch: open });

export function VendorStockPrice({ storeId, initial, hasProducts }: { storeId: string; initial: StockPriceOverview; hasProducts: boolean }) {
  const base = `/api/vendor/${encodeURIComponent(storeId)}/stock-price`;
  const { confirm, dialog } = useConfirmDialog();
  const [overview, setOverview] = useState(initial);
  const [view, setView] = useState<View>(() => viewOf(initial.open));
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState<"" | "xlsx" | "csv">("");
  const input = useRef<HTMLInputElement>(null);
  const busy = view.kind === "progress";
  useUnsavedGuard(busy);

  const request = useCallback(async <Result,>(path: string, body?: object): Promise<Result> => {
    const response = await fetch(`${base}${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
    const data = await response.json().catch(() => ({})) as { error?: unknown; code?: unknown };
    if (!response.ok) throw new ApiError(typeof data.error === "string" && data.error ? data.error : EXISTING.failed, response.status, typeof data.code === "string" ? data.code : "");
    return data as Result;
  }, [base]);
  /** The same request again while the rows are busy (a customer is buying right now): nothing was written then. */
  const send = useCallback(async <Result,>(path: string, body: object): Promise<Result> => {
    for (let attempt = 0; ; attempt++) {
      try { return await request<Result>(path, body); } catch (cause) {
        if (!(cause instanceof ApiError) || cause.code !== "BUSY" || attempt >= 4) throw cause;
        await pause(1000 * (attempt + 1));
      }
    }
  }, [request]);
  const refresh = useCallback(async () => {
    const next = await request<StockPriceOverview>("/batches");
    setOverview(next);
    return next;
  }, [request]);
  /** After a failure: the message, and the page as the server has it (for example the half finished update). */
  const recover = async (cause: unknown) => {
    setError(messageOf(cause));
    try { setView(viewOf((await refresh()).open)); } catch { setView({ kind: "start" }); }
  };

  async function download(format: "xlsx" | "csv") {
    if (downloading) return;
    setDownloading(format); setError("");
    try {
      const response = await fetch(`${base}/export?format=${format}`, { cache: "no-store" });
      if (!response.ok) throw new ApiError(String((await response.json().catch(() => ({}))).error || EXISTING.failed), response.status, "");
      const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? `bagati-stok-qiymet.${format}`;
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url; link.download = name;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (cause) { setError(messageOf(cause)); } finally { setDownloading(""); }
  }

  async function choose(file: File | undefined) {
    if (!file) return;
    setError("");
    try {
      const table = await readStockPriceFile(file);
      if (table.exact) await upload(table, table.mapping, file.name);
      else setView({ kind: "columns", table, fileName: file.name });
    } catch (cause) { setError(messageOf(cause)); }
  }

  async function upload(table: StockPriceTable, mapping: StockPriceMapping, fileName: string) {
    const rows = stockPriceRows(table, mapping);
    if (!rows.length) { setError(T.noRows); return; }
    setError(""); setView({ kind: "progress", text: T.checking(0, rows.length) });
    try {
      const { id } = await send<{ id: string }>("/batches", { sourceName: fileName, totalRows: rows.length });
      for (let start = 0; start < rows.length; start += STOCK_PRICE_ROWS_PER_REQUEST) {
        await send(`/batches/${id}/rows`, { rows: rows.slice(start, start + STOCK_PRICE_ROWS_PER_REQUEST) });
        setView({ kind: "progress", text: T.checking(Math.min(rows.length, start + STOCK_PRICE_ROWS_PER_REQUEST), rows.length) });
      }
      await send(`/batches/${id}`, { action: "ready" });
      setView(viewOf((await refresh()).open));
    } catch (cause) { await recover(cause); }
  }

  async function run(action: "apply" | "undo", id: string, progress: (batch: StockPriceBatchView | null) => string) {
    setError(""); setView({ kind: "progress", text: progress(null) });
    try {
      for (;;) {
        const { done, batch } = await send<StepResult>(`/batches/${id}`, { action });
        if (done) { await refresh().catch(() => undefined); setView({ kind: "result", batch }); return; }
        setView({ kind: "progress", text: progress(batch) });
      }
    } catch (cause) { await recover(cause); }
  }
  const applyProgress = (total: number, done = 0) => (batch: StockPriceBatchView | null) => T.applying(batch ? batch.appliedRows + batch.skippedRows : done, total);
  const undoProgress = (total: number, done = 0) => (batch: StockPriceBatchView | null) => T.undoing(batch ? batch.undoneRows + batch.undoSkippedRows : done, total);

  async function apply(batch: StockPriceBatchView) {
    if (await confirm({ message: T.applyConfirm(batch.changeRows), confirmLabel: T.applyYes, cancelLabel: T.back })) await run("apply", batch.id, applyProgress(batch.changeRows));
  }
  async function undo(id: string, rows: number) {
    if (await confirm({ message: T.undoConfirm, confirmLabel: T.undoYes, cancelLabel: T.back })) await run("undo", id, undoProgress(rows));
  }
  function resume(batch: StockPriceBatchView) {
    return batch.state === "UNDOING"
      ? run("undo", batch.id, undoProgress(batch.appliedRows, batch.undoneRows + batch.undoSkippedRows))
      : run("apply", batch.id, applyProgress(batch.changeRows, batch.appliedRows + batch.skippedRows));
  }
  async function stop(batch: StockPriceBatchView) {
    setError("");
    try {
      const result = await send<StepResult>(`/batches/${batch.id}`, { action: "stop" });
      await refresh();
      setView(result.batch.state === "CANCELLED" ? { kind: "start" } : { kind: "result", batch: result.batch });
    } catch (cause) { await recover(cause); }
  }

  const picker = <input ref={input} type="file" accept=".xlsx,.csv,.tsv,.txt" className="sr-only" tabIndex={-1} aria-hidden="true" data-stock-price-file="" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void choose(file); }}/>;
  const chooseButton = (label: string, variant: "primary" | "secondary" = "primary") => <Button variant={variant} pill={false} className="w-full sm:w-fit" onClick={() => input.current?.click()}>{label}</Button>;
  const showStart = view.kind === "start" || view.kind === "result";

  return <div className="relative grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6" data-stock-price={view.kind}>
    {picker}
    {error && <p role="alert" className="rounded-control bg-danger-subtle px-4 py-3 text-sm font-medium text-danger">{error}</p>}
    {busy && <p role="status" aria-live="polite" className={`${card} text-sm font-medium text-fg`}>{view.text}</p>}

    {view.kind === "result" && <section className={card} data-stock-price-result={view.batch.state}>
      <p role="status" className="text-sm font-semibold text-primary">{view.batch.state === "UNDONE" ? T.undone(view.batch.undoneRows, view.batch.undoSkippedRows) : T.applied(view.batch.appliedRows, view.batch.skippedRows)}</p>
      {(view.batch.state === "UNDONE" ? view.batch.undoSkippedRows : view.batch.skippedRows) > 0 && <div className="grid gap-3">
        <h2 className={heading}>{T.untouchedRows}</h2>
        <Rows key={`${view.batch.id}:${view.batch.state}`} label={T.untouchedRows} valuesShown={false} load={(page) => request(`/batches/${view.batch.id}?filter=untouched&page=${page}`)}/>
      </div>}
    </section>}

    {view.kind === "unfinished" && <section className={card} data-stock-price-unfinished={view.batch.state}>
      <p className="text-sm font-semibold text-fg">{T.unfinished}</p>
      <div className="flex flex-wrap gap-3"><Button pill={false} onClick={() => void resume(view.batch)}>{T.continue}</Button><Button variant="secondary" pill={false} onClick={() => void stop(view.batch)}>{T.stop}</Button></div>
    </section>}

    {view.kind === "preview" && <Preview key={view.batch.id} batch={view.batch} load={(filter, page) => request(`/batches/${view.batch.id}?filter=${filter}&page=${page}`)} actions={<>
      {view.batch.changeRows > 0 && <Button pill={false} onClick={() => void apply(view.batch)} data-stock-price-apply="">{T.apply(view.batch.changeRows)}</Button>}
      <Button variant="secondary" pill={false} onClick={() => void stop(view.batch)} data-stock-price-cancel="">{T.cancel}</Button>
    </>}/>}

    {view.kind === "columns" && <Columns key={`${view.fileName}:${view.table.columns.join()}`} table={view.table} onContinue={(mapping) => void upload(view.table, mapping, view.fileName)} otherFile={chooseButton(T.otherFile, "secondary")}/>}

    {showStart && overview.undo && <section className={card} data-stock-price-undo="">
      <Button variant="secondary" pill={false} className="w-full sm:w-fit" onClick={() => void undo(overview.undo!.id, overview.undo!.rows)}>{T.undo}</Button>
      <p className="text-sm text-fg-secondary">{T.undoUntil(formatOrderDateTime(overview.undo.until))}</p>
    </section>}

    {showStart && (!hasProducts ? <p className={`${card} text-sm text-fg-secondary`}>{T.noProducts}</p> : <>
      <section className={card}>
        <h2 className={heading}>{T.step1}</h2>
        <p className="text-sm text-fg-secondary">{T.step1Help}</p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button pill={false} loading={downloading === "xlsx"} onClick={() => void download("xlsx")} data-stock-price-download="xlsx">{T.downloadExcel}</Button>
          <Button variant="secondary" pill={false} loading={downloading === "csv"} onClick={() => void download("csv")} data-stock-price-download="csv">{T.downloadCsv}</Button>
        </div>
      </section>
      <section className={card}>
        <h2 className={heading}>{T.step2}</h2>
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-fg-secondary">{[T.emptyCell, T.stockMeaning, T.removeDiscount, T.keepId].map((text) => <li key={text}>{text}</li>)}</ul>
      </section>
      <section className={card}>
        <h2 className={heading}>{T.step3}</h2>
        <p className="text-sm text-fg-secondary">{T.ownFile}</p>
        {chooseButton(T.chooseFile)}
      </section>
    </>)}

    {showStart && overview.recent.length > 0 && <History batches={overview.recent}/>}
    {dialog}
  </div>;
}

const FIELDS = ["code", "price", "discount", "stock"] as const;

function Columns({ table, onContinue, otherFile }: { table: StockPriceTable; onContinue: (mapping: StockPriceMapping) => void; otherFile: ReactNode }) {
  const [mapping, setMapping] = useState(table.mapping);
  const [error, setError] = useState("");
  function next() {
    const twice = duplicateColumn(mapping);
    const problem = twice !== null ? duplicateColumnMessage(table.columns[twice]) : mappingProblem(mapping);
    setError(problem ?? "");
    if (!problem) onContinue(mapping);
  }
  return <section className={card} data-stock-price-columns="">
    <h2 className={heading}>{T.columnsTitle}</h2>
    <div className="grid gap-4 sm:grid-cols-2">{FIELDS.map((field) => <Select key={field} id={`stock-price-${field}`} label={T.fields[field]} value={mapping[field] ?? ""} onChange={(event) => setMapping((current) => ({ ...current, [field]: event.target.value === "" ? null : Number(event.target.value) }))}>
      <option value="">{T.noColumn}</option>
      {table.columns.map((column, index) => <option key={index} value={index}>{column}</option>)}
    </Select>)}</div>
    {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
    <div className="flex flex-col gap-3 sm:flex-row"><Button pill={false} onClick={next} data-stock-price-continue="">{T.continue}</Button>{otherFile}</div>
  </section>;
}

function Preview({ batch, load, actions }: { batch: StockPriceBatchView; load: (filter: StockPriceFilter, page: number) => Promise<StockPriceRowsPage>; actions: ReactNode }) {
  const problems = batch.notFoundRows + batch.refusedRows;
  const [filter, setFilter] = useState<"changes" | "problems">(batch.changeRows || !problems ? "changes" : "problems");
  const counts = [["change", batch.changeRows], ["unchanged", batch.unchangedRows], ["notFound", batch.notFoundRows], ["refused", batch.refusedRows]] as const;
  return <section className={card} data-stock-price-preview="">
    <div><h2 className={heading}>{T.previewTitle}</h2><p className="mt-1 text-sm text-fg-secondary">{batch.changeRows ? T.nothingYet : T.noChanges}</p></div>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{counts.map(([key, value]) => <div key={key} className="rounded-control border border-line px-3 py-2.5" data-stock-price-count={key}>
      <dt className="text-xs text-fg-secondary">{T.counts[key]}</dt><dd className="mt-0.5 text-xl font-semibold tabular-nums text-fg">{value}</dd>
    </div>)}</dl>
    <div className="flex flex-wrap gap-2">{([["changes", batch.changeRows], ["problems", problems]] as const).map(([key, value]) => <Button key={key} size="sm" variant={filter === key ? "primary" : "secondary"} aria-pressed={filter === key} disabled={value === 0} onClick={() => setFilter(key)} data-stock-price-filter={key}>{T.filters[key]}</Button>)}</div>
    {(filter === "changes" ? batch.changeRows : problems) > 0 && <Rows key={filter} label={T.filters[filter]} load={(page) => load(filter, page)}/>}
    <div className="flex flex-col gap-3 sm:flex-row">{actions}</div>
  </section>;
}

function Change({ from, to, format }: { from: string | number | null; to: string | number | null; format: (value: string | number | null) => string }) {
  return String(from) === String(to)
    ? <span className="text-fg-secondary">{format(from)}</span>
    : <span className="whitespace-nowrap"><span className="text-fg-muted">{format(from)}</span> <span aria-hidden="true">→</span> <b className="font-semibold text-fg">{format(to)}</b></span>;
}
const count = (value: string | number | null) => (value === null ? "—" : String(value));

/**
 * Tables that become labelled cards below lg: on a phone every value, and above all the reason, is visible without
 * scrolling sideways. One markup for both, with the column name in front of each value on the cards.
 */
const table = {
  box: "min-w-0 rounded-control border border-line lg:overflow-x-auto",
  table: "block w-full text-left text-sm lg:table",
  head: "hidden border-b border-line bg-surface-sunken text-xs font-semibold text-fg-secondary lg:table-header-group",
  body: "block divide-y divide-line lg:table-row-group",
  row: "grid gap-1.5 px-3 py-3 lg:table-row lg:p-0",
};
function Cell({ name, className, children }: { name: string; className?: string; children: ReactNode }) {
  return <td className={cx("flex gap-3 lg:table-cell lg:px-3 lg:py-2.5", className)}><span className="w-20 shrink-0 pt-0.5 text-xs text-fg-secondary lg:hidden">{name}</span><div className="min-w-0 flex-1">{children}</div></td>;
}

/** One page of rows (50), with old -> new and the reason. `valuesShown` false: rows that were left as they are. */
function Rows({ label, load, valuesShown = true }: { label: string; load: (page: number) => Promise<StockPriceRowsPage>; valuesShown?: boolean }) {
  const loader = useRef(load);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<StockPriceRowsPage | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    loader.current(page).then((next) => { if (current) { setData(next); setError(""); } }, (cause) => { if (current) setError(messageOf(cause)); });
    return () => { current = false; };
  }, [page]);
  if (error) return <p role="alert" className="text-sm font-medium text-danger">{error}</p>;
  if (!data) return <div aria-hidden="true" className="h-24 animate-pulse rounded-control bg-surface-sunken motion-reduce:animate-none"/>;
  const names = T.columns;
  const withReason = data.rows.some((row) => row.reason);
  const columns = [names.row, names.code, names.product, ...(valuesShown ? [names.price, names.discount, names.stock] : []), ...(withReason ? [names.reason] : [])];
  return <div className="grid min-w-0 gap-3">
    <div className={table.box} tabIndex={0} role="region" aria-label={label}>
      <table className={table.table}>
        <thead className={table.head}><tr>{columns.map((name) => <th key={name} scope="col" className="px-3 py-2.5">{name}</th>)}</tr></thead>
        <tbody className={table.body}>{data.rows.map((row) => <tr key={row.n} className={table.row} data-stock-price-row={row.n}>
          <Cell name={names.row} className="tabular-nums text-fg-secondary">{row.n}</Cell>
          <Cell name={names.code} className="text-fg-secondary"><span className="[overflow-wrap:anywhere]">{row.code || "—"}</span></Cell>
          <Cell name={names.product} className="text-fg">{row.label || "—"}</Cell>
          {valuesShown && <>
            <Cell name={names.price} className="whitespace-nowrap tabular-nums"><Change from={row.price.old} to={row.price.new} format={(value) => formatPrice(value)}/></Cell>
            <Cell name={names.discount} className="whitespace-nowrap tabular-nums"><Change from={row.discount.old} to={row.discount.new} format={(value) => formatPrice(value)}/></Cell>
            <Cell name={names.stock} className="whitespace-nowrap tabular-nums"><Change from={row.stock.old} to={row.stock.new} format={count}/>{row.openUnits ? <span className="mt-0.5 block text-xs text-fg-secondary">{T.openOrders(row.openUnits)}</span> : null}</Cell>
          </>}
          {withReason && <Cell name={names.reason} className="font-medium text-fg-body lg:min-w-56">{stockPriceReasonText(row.reason)}</Cell>}
        </tr>)}</tbody>
      </table>
    </div>
    {data.pages > 1 && <div className="flex flex-wrap items-center gap-3 text-sm text-fg-secondary">
      <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>{EXISTING.previous}</Button>
      <span className="tabular-nums">{data.page} / {data.pages}</span>
      <Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>{EXISTING.next}</Button>
    </div>}
  </div>;
}

function History({ batches }: { batches: StockPriceBatchView[] }) {
  const state = (batch: StockPriceBatchView) => (batch.state === "APPLIED" ? T.states.applied : batch.state === "UNDONE" ? T.states.undone : T.states.unfinished);
  const names = T.historyColumns;
  return <section className={card} data-stock-price-history="">
    <h2 className={heading}>{T.historyTitle}</h2>
    <div className={table.box}>
      <table className={table.table}>
        <thead className={table.head}><tr>{Object.values(names).map((name) => <th key={name} scope="col" className="px-3 py-2.5">{name}</th>)}</tr></thead>
        <tbody className={table.body}>{batches.map((batch) => <tr key={batch.id} className={table.row}>
          <Cell name={names.date} className="whitespace-nowrap text-fg-secondary">{formatOrderDateTime(batch.appliedAt ?? batch.createdAt)}</Cell>
          <Cell name={names.file} className="text-fg"><span className="[overflow-wrap:anywhere]">{batch.sourceName}</span></Cell>
          <Cell name={names.changed} className="tabular-nums">{batch.appliedRows}</Cell>
          <Cell name={names.untouched} className="tabular-nums">{batch.skippedRows}</Cell>
          <Cell name={names.state}>{state(batch)}</Cell>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
