/**
 * DEVICES-1: recognising a browser. At login every browser gets a long random cookie `bagati_device` (32 random bytes,
 * base64url). The server stores only its SHA-256 hash (AuthSession.deviceHash, DeviceBlock.deviceHash), never the
 * cookie value. The cookie names no person, only "this browser".
 * Honest limit: clearing cookies, a private window, another browser or another phone looks like a new device.
 * The cookie name, format check and cookie flags live in lib/device-cookie-edge.ts (shared with the middleware).
 */
import { createHash, randomBytes } from "node:crypto";
export { DEVICE_COOKIE, DEVICE_COOKIE_MAX_AGE_SECONDS, deviceCookie, readDeviceToken } from "@/lib/device-cookie-edge";

export function newDeviceToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 (hex, 64 characters) of the device token: the only form ever stored. */
export function deviceHashOf(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
