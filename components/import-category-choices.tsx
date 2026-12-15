"use client";

/**
 * IMPORT-EASY-1: the categories of the seller's file that are not in our list. For each one the closest categories as
 * buttons and the whole list; nothing is chosen until the seller presses. The choice only changes the category text that
 * the wizard sends; the server checks it like any other category.
 */
import { useEffect, useMemo, useState } from "react";
import { CATEGORY_TEXTS_PER_REQUEST, categoryTexts } from "@/lib/import-category-choice";
import { IMPORT_FIELD_HEADERS } from "@/lib/catalog-import-mapping";
import { IMPORT_EASY_TEXT as T, IMPORT_FILE_CATEGORY_TEXT } from "@/lib/import-easy-text";
import type { UnknownCategory } from "@/lib/import-category-match";

const select = "min-h-11 w-full rounded-xl border border-[#ded9cf] bg-white px-3 py-2.5 text-sm";
const button = "min-h-11 rounded-xl border border-[#173c40] px-3 py-2 text-left text-sm font-semibold text-[#173c40]";

export function ImportCategoryChoices({ rows, column, paths, choices, onChoices }: { rows: readonly Record<string, string>[]; column: string; paths: readonly string[]; choices: Readonly<Record<string, string>>; onChoices: (choices: Record<string, string>) => void }) {
  const counts = useMemo(() => categoryTexts(rows, column), [rows, column]);
  const [unknown, setUnknown] = useState<UnknownCategory[]>([]);
  useEffect(() => {
    let active = true;
    setUnknown([]);
    void (async () => {
      const texts = [...counts.keys()], found: UnknownCategory[] = [];
      // Without an answer the panel stays away and the import refuses those rows with its reason, as before.
      try {
        for (let at = 0; at < texts.length; at += CATEGORY_TEXTS_PER_REQUEST) {
          const response = await fetch("/api/catalog-import/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texts: texts.slice(at, at + CATEGORY_TEXTS_PER_REQUEST) }) });
          if (!response.ok || !active) return;
          found.push(...((await response.json()) as { unknown: UnknownCategory[] }).unknown);
        }
        if (active) setUnknown(found);
      } catch { /* see above */ }
    })();
    return () => { active = false; };
  }, [counts]);
  if (!unknown.length) return null;
  const choose = (text: string, path: string) => { const next = { ...choices }; if (path) next[text] = path; else delete next[text]; onChoices(next); };
  const sure = unknown.filter((item) => item.suggestions.length === 1 && !choices[item.text]);
  const open = unknown.some((item) => !choices[item.text]);
  return <section className="mt-5 grid gap-3 rounded-xl border border-[#ded9cf] bg-[#f8f7f4] p-4" aria-labelledby="import-categories" data-import-categories="">
    <div><h3 id="import-categories" className="font-semibold">{T.categoriesTitle}</h3><p className="mt-1 text-sm text-slate-600">{T.categoriesHelp}</p></div>
    {sure.length > 1 && <button type="button" data-import-accept-all="" className={`${button} w-fit bg-white`} onClick={() => onChoices({ ...choices, ...Object.fromEntries(sure.map((item) => [item.text, item.suggestions[0]])) })}>{T.acceptAll}</button>}
    <ul className="grid gap-3">{unknown.map((item, index) => <li key={item.text} className="grid gap-2 rounded-xl border border-[#e9e4da] bg-white p-3 text-sm" data-import-category={item.text}>
      <p className="break-words font-medium">{T.categoryRows(item.text, counts.get(item.text) ?? 0)}</p>
      {choices[item.text]
        ? <div className="flex flex-wrap items-center gap-3"><span role="status" className="text-[#173c40]">{T.chosen(choices[item.text])}</span><button type="button" className="min-h-11 text-sm font-semibold text-[#173c40] underline" onClick={() => choose(item.text, "")}>{T.change}</button></div>
        : <>
          {item.suggestions.length > 0 && <div className="flex flex-wrap items-center gap-2"><span>{T.maybe}</span>{item.suggestions.map((path) => <button key={path} type="button" className={button} onClick={() => choose(item.text, path)}>{path}</button>)}</div>}
          <label className="grid max-w-md gap-1" htmlFor={`import-category-${index}`}>{T.otherCategory}<select id={`import-category-${index}`} value="" onChange={(event) => choose(item.text, event.target.value)} className={select}><option value="">{T.choose}</option>{paths.map((path) => <option key={path} value={path}>{path}</option>)}</select></label>
        </>}
    </li>)}</ul>
    {open && <p className="text-sm text-slate-600">{T.notChosen}</p>}
  </section>;
}

/** SMALL-FOLLOWUPS-1: no category column: one category for every product of the file. Nothing is chosen until the seller does it. */
export function ImportFileCategory({ paths, value, onValue }: { paths: readonly string[]; value: string; onValue: (path: string) => void }) {
  return <section className="mt-5 grid gap-3 rounded-xl border border-[#ded9cf] bg-[#f8f7f4] p-4 text-sm" aria-labelledby="import-file-category-title" data-import-file-category="">
    <div><h3 id="import-file-category-title" className="text-base font-semibold">{IMPORT_FILE_CATEGORY_TEXT.title}</h3><p className="mt-1 text-slate-600">{IMPORT_FILE_CATEGORY_TEXT.help}</p></div>
    {value
      ? <div className="flex flex-wrap items-center gap-3"><span role="status" className="break-words text-[#173c40]">{T.chosen(value)}</span><button type="button" className="min-h-11 font-semibold text-[#173c40] underline" onClick={() => onValue("")}>{T.change}</button></div>
      : <label className="grid max-w-md gap-1" htmlFor="import-file-category">{IMPORT_FIELD_HEADERS.category}<select id="import-file-category" value="" onChange={(event) => onValue(event.target.value)} className={select}><option value="">{T.choose}</option>{paths.map((path) => <option key={path} value={path}>{path}</option>)}</select></label>}
  </section>;
}
