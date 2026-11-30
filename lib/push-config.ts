/**
 * PUSH-1: Web Push (VAPID) settings, from environment variables only.
 *
 * VAPID_PUBLIC_KEY   base64url, an uncompressed P-256 public key (65 bytes, starts with 0x04)
 * VAPID_PRIVATE_KEY  base64url, the matching P-256 private key (32 bytes)
 * VAPID_SUBJECT      mailto:<address> (the push services' contact for this site)
 *
 * If any of the three is missing or malformed the whole feature is OFF: the seller panel shows no control, the
 * subscribe API answers 404 and nothing is ever sent. No error is thrown and no value is ever logged.
 * scripts/generate-vapid-keys.mjs prints a fresh pair to the terminal.
 */
export type PushConfig = { publicKey: string; privateKey: string; subject: string };

type PushEnv = Record<string, string | undefined>;

/** True when `value` is canonical base64url (no padding) that decodes to exactly `bytes` bytes. */
export function isBase64UrlOfLength(value: unknown, bytes: number): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const decoded = Buffer.from(value, "base64url");
  return decoded.length === bytes && decoded.toString("base64url") === value;
}

/** An uncompressed P-256 public key in base64url: 65 bytes, first byte 0x04. */
export function isP256PublicKey(value: unknown): value is string {
  return isBase64UrlOfLength(value, 65) && Buffer.from(value, "base64url")[0] === 0x04;
}

const MAILTO = /^mailto:[^\s@<>"]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/** The settings, or null (feature OFF) when any variable is missing or malformed. */
export function sellerPushConfig(env: PushEnv = process.env): PushConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const subject = env.VAPID_SUBJECT?.trim() ?? "";
  if (!isP256PublicKey(publicKey) || !isBase64UrlOfLength(privateKey, 32) || subject.length > 254 || !MAILTO.test(subject)) return null;
  return { publicKey, privateKey, subject };
}
