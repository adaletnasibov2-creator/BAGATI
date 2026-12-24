/**
 * SUBCATEGORY-ICONS-1: writes a static preview of one family (before / after, at the sizes the site uses) for the
 * owner's review. Usage: npx tsx scripts/subcategory-icons-preview.tsx <family> <out.html>. No database, no network.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CATEGORY_SEED } from "../lib/category-seed";
import { CATEGORY_ICONS, categoryIconComponent, effectiveIconKey } from "../lib/category-icons";
import { COLOUR_ICON_FAMILIES } from "../lib/category-colour-icons";

const [family, out] = process.argv.slice(2);
const top = CATEGORY_SEED.find((t) => t.name === family);
if (!top || !out) throw new Error("usage: <family name> <out.html>");
const sprite = readFileSync(join(__dirname, "..", "public", "images", "category-icons", "colour.svg"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
const symbols = sprite.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
const use = (key: string, px: number) => `<svg width="${px}" height="${px}" viewBox="0 0 48 48"><use href="#${key}"/></svg>`;
const line = (key: string | null, px: number) => {
  const Icon = categoryIconComponent(key);
  return Icon ? renderToStaticMarkup(React.createElement(Icon, { size: px, strokeWidth: 1.8, color: "#1f5a4f" })) : "";
};
const rows = top.children.map((child) => {
  const before = effectiveIconKey({ iconKey: null }, { iconKey: top.iconKey });
  const after = effectiveIconKey({ iconKey: null, slug: child.slug }, { iconKey: top.iconKey }) as string;
  return `<tr><td class="name">${child.name}<small>${after} · „${CATEGORY_ICONS[after as keyof typeof CATEGORY_ICONS]?.label ?? ""}“</small></td>
  <td class="before">${line(before, 20)}</td>
  <td>${use(after, 14)}</td><td>${use(after, 20)}</td><td><span class="tile">${use(after, 24)}</span></td><td>${use(after, 64)}</td>
  <td><span class="chip">${use(after, 14)}${child.name}</span> <span class="chip on">${use(after, 14)}${child.name}</span></td>
  <td><span class="menu">${use(after, 20)}${child.name}</span></td></tr>`;
}).join("\n");
const drawn = (COLOUR_ICON_FAMILIES as Record<string, readonly string[]>)[family] ?? [];
writeFileSync(out, `<!doctype html><meta charset="utf-8"><style>
body{font:14px system-ui,Segoe UI,sans-serif;color:#24343f;background:#fff;margin:24px}
h1{font-size:20px;margin:0 0 4px}p{margin:0 0 16px;color:#5b6b75}
table{border-collapse:collapse}td,th{padding:8px 12px;border-bottom:1px solid #e6ebe8;vertical-align:middle;text-align:center}
th{font-size:12px;color:#5b6b75;font-weight:600}td.name{text-align:left;font-weight:600}small{display:block;font-weight:400;color:#7a8a93;font-size:11px}
.before{background:#f6f7f5}.tile{display:inline-grid;place-items:center;width:36px;height:36px;border-radius:8px;background:#e6f2ee}
.chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:6px 12px;background:#f3f5f2;font-size:12px;font-weight:500}
.chip.on{background:#0f6b5f;color:#fff}.menu{display:inline-flex;align-items:center;gap:10px;font-size:14px}
svg{display:block}.chip svg,.menu svg{display:inline-block}
</style><svg width="0" height="0" style="position:absolute">${symbols}</svg>
<h1>${family}: ${top.children.length} alt kateqoriya</h1><p>Before = today (every subcategory shows the parent's grey line icon). After = new colour icons, at the real sizes: 14 px (/categories chips), 20 px (menus), admin row tile, 64 px.</p>
<table><tr><th style="text-align:left">Subcategory · key · search word</th><th>Before</th><th>14 px</th><th>20 px</th><th>Admin tile</th><th>64 px</th><th>/categories chip (normal, selected)</th><th>Header menu row</th></tr>
${rows}</table><p style="margin-top:16px">Drawn in this family: ${drawn.join(", ")}</p>`);
console.log("wrote", out);
