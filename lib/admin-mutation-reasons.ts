/**
 * ADMIN-TODAY-1 (B): the `reasons` an admin error answer carries (today only PATCH /api/admin/products when a publish
 * is refused: the exact getProductPublicationBlockers texts, e.g. the size rule or the photo rule). Strings only,
 * trimmed, empty ones and repeats left out, order kept. Anything else (no field, not an array) = no reasons.
 */
export function answerReasons(answer: unknown): string[] {
  if (!answer || typeof answer !== "object" || !("reasons" in answer)) return [];
  const raw = (answer as { reasons?: unknown }).reasons;
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const text = item.trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}
