import type { MetadataRoute } from "next";
import { webAppManifest } from "@/lib/pwa";

/** PILOT-READY-1: /manifest.webmanifest (static, built once; data and rules in lib/pwa.ts). */
export default function manifest(): MetadataRoute.Manifest {
  return webAppManifest();
}
