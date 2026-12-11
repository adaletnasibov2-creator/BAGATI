/**
 * Copies text in the browser; falls back to a hidden textarea where the async clipboard is missing (plain-HTTP LAN
 * pages). true when the copy worked. Browser only (used by the share buttons).
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  try {
    const area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    const done = document.execCommand("copy");
    area.remove();
    return done;
  } catch { return false; }
}
