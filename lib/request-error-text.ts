/** Existing site text for a lost connection. */
export const CONNECTION_ERROR_TEXT = "Bağlantı xətası. Yenidən cəhd edin.";

/**
 * SMALL-FIXES-3 (3): what a form shows when its request failed. A message the form threw itself (the server's own text)
 * stays. fetch() throws TypeError without internet and json() throws SyntaxError for a broken answer; both carry the
 * browser's English ("Failed to fetch"), so they get the connection text instead.
 */
export function requestErrorText(reason: unknown, fallback: string): string {
  if (reason instanceof TypeError || reason instanceof SyntaxError) return CONNECTION_ERROR_TEXT;
  return reason instanceof Error ? reason.message : fallback;
}
