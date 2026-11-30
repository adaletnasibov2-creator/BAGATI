#!/usr/bin/env node
/**
 * PUSH-1: prints a fresh VAPID key pair for seller push notifications. Prints to this terminal ONLY: nothing is
 * written to a file, nothing is sent anywhere.
 *
 *   node scripts/generate-vapid-keys.mjs
 *
 * Paste the three lines into the Cloudways application's environment variables yourself (never into a chat, a
 * ticket or a file in the repository), then restart the app. Keep the same keys afterwards: new keys make every
 * phone that switched notifications on stop receiving them until the seller presses the button again.
 */
import { generateKeyPairSync } from "node:crypto";

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pub = publicKey.export({ format: "jwk" });
const priv = privateKey.export({ format: "jwk" });
// Uncompressed P-256 point: 0x04 || x || y (65 bytes), base64url; private key d (32 bytes), base64url.
const point = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]);

process.stdout.write([
  `VAPID_PUBLIC_KEY=${point.toString("base64url")}`,
  `VAPID_PRIVATE_KEY=${priv.d}`,
  "VAPID_SUBJECT=mailto:<the BAGATI contact e-mail address>",
  "",
].join("\n"));
