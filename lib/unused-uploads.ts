/**
 * CLEANUP-2 (December): after a photo import the wizard asks the server to delete every photo it uploaded; the server deletes
 * only the ones no product or store uses. "In use" is the normal case there, so the wizard says `unusedOnly` and gets
 * 200 {deleted: false} instead of a 409 that the browser shows as an error. What is deleted is decided as before, and a
 * DELETE without `unusedOnly` still gets the 409 and its text.
 * Used by the wizard (components/vendor-import.tsx) and both assets routes (seller, admin).
 */
export async function removeUnusedUploads(assetsUrl: string, urls: readonly string[], send: typeof fetch = fetch): Promise<void> {
  for (const url of urls) await send(assetsUrl, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, unusedOnly: true }) }).catch(() => undefined);
}

/** Server side: does this DELETE body ask to keep a photo in use without calling it an error? Only a real `true` counts. */
export function asksUnusedOnly(body: unknown): boolean {
  return Boolean(body && typeof body === "object" && "unusedOnly" in body && body.unusedOnly === true);
}
