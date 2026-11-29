/**
 * PILOT-READY-1 (item 1): the web app manifest and the icon links. Pure data, unit-tested (scripts/pilot-ready-1-pwa.test.ts).
 *
 * - Texts: only the brand name "BAGATI" (no description: the site has no fixed tagline; the SEO description is an
 *   admin setting and is not copied here).
 * - Colours from the design system (app/globals.css): theme = --bagati-primary (browser toolbar on Android), background
 *   = --bagati-page (splash screen; also the maskable / Apple icon background in scripts/generate-pwa-icons.mjs).
 * - Icons: generated once from public/bagati-mark.svg by scripts/generate-pwa-icons.mjs, served from /images/pwa/
 *   (already a static path: no middleware, the existing 1-day public cache of next.config.ts).
 * - No service worker, no offline mode, no push: installing only adds the home-screen icon and the standalone window.
 */
import type { MetadataRoute } from "next";

export const PWA_NAME = "BAGATI";
/** --bagati-primary */
export const PWA_THEME_COLOR = "#174746";
/** --bagati-page */
export const PWA_BACKGROUND_COLOR = "#f7f8f6";

export const PWA_ICON_DIR = "/images/pwa";
export const APPLE_TOUCH_ICON = `${PWA_ICON_DIR}/apple-touch-icon.png`;

export const PWA_MANIFEST_ICONS = [
  { src: `${PWA_ICON_DIR}/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
  { src: `${PWA_ICON_DIR}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
  { src: `${PWA_ICON_DIR}/icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
] as const;

export function webAppManifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: PWA_NAME,
    short_name: PWA_NAME,
    start_url: "/",
    scope: "/",
    display: "standalone",
    lang: "az",
    dir: "ltr",
    theme_color: PWA_THEME_COLOR,
    background_color: PWA_BACKGROUND_COLOR,
    icons: PWA_MANIFEST_ICONS.map((icon) => ({ ...icon })),
  };
}

/**
 * Browser-tab icons when the admin has not set a logo: the existing SVG first (sharp at any size), then the PNG
 * fallbacks for browsers without SVG favicons. /favicon.ico is served from public/ for browsers that ask for it.
 */
export const DEFAULT_TAB_ICONS = [
  { url: "/icon.svg", type: "image/svg+xml" },
  { url: `${PWA_ICON_DIR}/favicon-32.png`, sizes: "32x32", type: "image/png" },
  { url: `${PWA_ICON_DIR}/favicon-16.png`, sizes: "16x16", type: "image/png" },
] as const;
