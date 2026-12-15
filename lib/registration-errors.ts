export function isDuplicateEmailError(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error) || error.code !== "P2002") return false;
  const meta = "meta" in error && error.meta && typeof error.meta === "object" ? error.meta : null;
  const target = meta && "target" in meta ? meta.target : null;
  const fields = Array.isArray(target) ? target : typeof target === "string" ? [target] : [];
  return fields.some((field) => typeof field === "string" && (field === "email" || field.includes("User_email_key") || field.includes("User_email_normalized_key")));
}
