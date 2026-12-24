/**
 * STORE-BANNER-FIT-1: the math of the banner crop tool (pure, no DOM; unit-tested in scripts/store-banner-fit-1.test.ts
 * and scripts/store-cover-1.test.ts).
 *
 * STORE-COVER-1 (2026-12-25): the public store cover is taller. Laptop frame 2.4:1, at most 520 px high
 * (components/storefront-branding.tsx), phone frame 16:10, always filled. The tool turns any chosen picture into one
 * 2400 x 1000 (2.4:1) JPEG:
 * - crop mode: the seller picks a 2.4:1 part of the picture (drag + zoom). The part is always fully inside the picture,
 *   so the frame never shows empty space; zoom 1 = the largest 2.4:1 part that fits.
 * - letterbox mode ("Şəkli bütöv göstər"): the whole picture, centred on a blurred copy of itself (no white bands).
 * Phones show the middle 2/3 of the width (a 16:10 frame on a 2.4:1 picture). On the widest laptop (1440 px) the 520 px
 * limit trims 1/15 of the height at the top and at the bottom. The safe zone (dashed box) is what every screen shows.
 */

export const BANNER_OUTPUT = { width: 2400, height: 1000 } as const;
export const BANNER_RATIO = BANNER_OUTPUT.width / BANNER_OUTPUT.height; // 2.4
export const PHONE_COVER_RATIO = 1.6;
/** The laptop cover is never higher than this (CSS px); the widest page column is 1440 px (.container). */
export const LAPTOP_COVER_MAX_HEIGHT = 520;
export const LAPTOP_COVER_MAX_WIDTH = 1440;
/** Plain background behind transparent PNG areas (a JPEG has no transparency). */
export const BANNER_BACKGROUND = "#FFFFFF";
export const BANNER_JPEG_QUALITY = 0.9;
/** Narrower pictures are refused (T4). */
export const MIN_SOURCE_WIDTH = 1200;
/** A chosen part narrower than this (in picture pixels) is stretched more than 1.5x and may look blurry (B9). */
export const SHARP_SOURCE_WIDTH = 1600;
/** Letterbox background: the picture drawn this small and stretched back reads as a soft blur in every browser. */
export const BLUR_SAMPLE = { width: 24, height: 10 } as const;
export const MAX_ZOOM = 4;
/** Keyboard steps: arrows move by 5 % of the visible part, +/- change the zoom by 0.1. */
export const KEY_PAN_FRACTION = 0.05;
export const KEY_ZOOM_STEP = 0.1;

export type ImageSize = { width: number; height: number };
export type CropState = { zoom: number; centerX: number; centerY: number };
export type Rect = { x: number; y: number; width: number; height: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const finite = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);

export function isPictureTooSmall(image: ImageSize): boolean {
  return !(image.width >= MIN_SOURCE_WIDTH) || !(image.height >= 1);
}

/** The largest 2.4:1 part that fits in the picture (zoom 1). */
export function coverSize(image: ImageSize): { width: number; height: number } {
  const width = Math.min(image.width, image.height * BANNER_RATIO);
  return { width, height: width / BANNER_RATIO };
}

/** Start: zoom 1, centred. */
export function initialCrop(image: ImageSize): CropState {
  return { zoom: 1, centerX: image.width / 2, centerY: image.height / 2 };
}

/** Zoom kept in [1, MAX_ZOOM]; the centre kept so that the part stays inside the picture. */
export function clampCrop(image: ImageSize, state: CropState): CropState {
  const zoom = clamp(finite(state.zoom, 1), 1, MAX_ZOOM);
  const cover = coverSize(image);
  const halfW = cover.width / zoom / 2, halfH = cover.height / zoom / 2;
  return {
    zoom,
    centerX: clamp(finite(state.centerX, image.width / 2), halfW, image.width - halfW),
    centerY: clamp(finite(state.centerY, image.height / 2), halfH, image.height - halfH),
  };
}

/** The chosen part in picture pixels (always inside the picture, always 2.4:1). */
export function cropRect(image: ImageSize, state: CropState): Rect {
  const safe = clampCrop(image, state);
  const cover = coverSize(image);
  const width = cover.width / safe.zoom, height = cover.height / safe.zoom;
  return { x: safe.centerX - width / 2, y: safe.centerY - height / 2, width, height };
}

/** Drag: the picture follows the finger / mouse. `frameWidth` is the frame's width on screen in CSS pixels. */
export function panCrop(image: ImageSize, state: CropState, dx: number, dy: number, frameWidth: number): CropState {
  const rect = cropRect(image, state);
  const scale = rect.width / Math.max(1, frameWidth);
  return clampCrop(image, { ...state, centerX: state.centerX - dx * scale, centerY: state.centerY - dy * scale });
}

/** Zoom around the current centre. */
export function zoomCrop(image: ImageSize, state: CropState, zoom: number): CropState {
  return clampCrop(image, { ...clampCrop(image, state), zoom });
}

/** Arrow keys move the picture like a drag by 5 % of the visible part; + / - zoom. Unknown keys: null. */
export function keyCrop(image: ImageSize, state: CropState, key: string): CropState | null {
  const rect = cropRect(image, state);
  const step = rect.width * KEY_PAN_FRACTION;
  switch (key) {
    case "ArrowLeft": return clampCrop(image, { ...state, centerX: state.centerX + step });
    case "ArrowRight": return clampCrop(image, { ...state, centerX: state.centerX - step });
    case "ArrowUp": return clampCrop(image, { ...state, centerY: state.centerY + step });
    case "ArrowDown": return clampCrop(image, { ...state, centerY: state.centerY - step });
    case "+": case "=": return zoomCrop(image, state, clampCrop(image, state).zoom + KEY_ZOOM_STEP);
    case "-": case "_": return zoomCrop(image, state, clampCrop(image, state).zoom - KEY_ZOOM_STEP);
    default: return null;
  }
}

/** Where the whole picture goes in the 2400 x 1000 output in letterbox mode (centred, never cut). */
export function letterboxRect(image: ImageSize): Rect {
  const scale = Math.min(BANNER_OUTPUT.width / image.width, BANNER_OUTPUT.height / image.height);
  const width = image.width * scale, height = image.height * scale;
  return { x: (BANNER_OUTPUT.width - width) / 2, y: (BANNER_OUTPUT.height - height) / 2, width, height };
}

/** Output pixels per picture pixel; above 2400/1600 = 1.5 the result may look blurry (B9). */
export function upscale(image: ImageSize, state: CropState, letterbox: boolean): number {
  if (letterbox) return letterboxRect(image).width / image.width;
  return BANNER_OUTPUT.width / cropRect(image, state).width;
}
export function mayLookBlurry(image: ImageSize, state: CropState, letterbox: boolean): boolean {
  return upscale(image, state, letterbox) > BANNER_OUTPUT.width / SHARP_SOURCE_WIDTH + 1e-9;
}

/**
 * How to place the picture inside the on-screen frame, in % of the frame (the same numbers the canvas uses), so the
 * preview is exactly the result. Crop mode: the picture is larger than the frame and covers it.
 */
export function previewPlacement(image: ImageSize, state: CropState, letterbox: boolean): { left: number; top: number; width: number; height: number } {
  const rect = letterbox ? null : cropRect(image, state);
  if (!rect) {
    const box = letterboxRect(image);
    return { left: (box.x / BANNER_OUTPUT.width) * 100, top: (box.y / BANNER_OUTPUT.height) * 100, width: (box.width / BANNER_OUTPUT.width) * 100, height: (box.height / BANNER_OUTPUT.height) * 100 };
  }
  return {
    left: (-rect.x / rect.width) * 100,
    top: (-rect.y / rect.height) * 100,
    width: (image.width / rect.width) * 100,
    height: (image.height / rect.height) * 100,
  };
}

/** The part phones show (a 16:10 object-cover frame on a 2.4:1 picture), in % of the frame: the middle 2/3. */
export function phoneVisibleArea(): { left: number; width: number } {
  const width = (PHONE_COVER_RATIO / BANNER_RATIO) * 100;
  return { left: (100 - width) / 2, width };
}

/** What every screen shows, in % of the frame: the phone's middle 2/3 of the width, minus the top and bottom strips the
 *  520 px limit trims on the widest laptop (1/15 each). The dashed box of the tool. */
export function safeZone(): { left: number; width: number; top: number; height: number } {
  const phone = phoneVisibleArea();
  const height = Math.min(1, (BANNER_RATIO * LAPTOP_COVER_MAX_HEIGHT) / LAPTOP_COVER_MAX_WIDTH) * 100;
  return { left: phone.left, width: phone.width, top: (100 - height) / 2, height };
}

/** The phone preview: the same placement as the big frame, seen through the middle 2/3 (a 16:10 frame). */
export function phonePlacement(image: ImageSize, state: CropState, letterbox: boolean): { left: number; top: number; width: number; height: number } {
  const p = previewPlacement(image, state, letterbox), phone = phoneVisibleArea();
  return { left: ((p.left - phone.left) / phone.width) * 100, top: p.top, width: (p.width / phone.width) * 100, height: p.height };
}

/** Letterbox background: the largest 2.4:1 middle part of the picture, for the blurred copy behind it. */
export function backdropSource(image: ImageSize): Rect {
  const cover = coverSize(image);
  return { x: (image.width - cover.width) / 2, y: (image.height - cover.height) / 2, width: cover.width, height: cover.height };
}

/** The drawImage arguments for the output canvas: [sx, sy, sw, sh, dx, dy, dw, dh]. */
export function drawArguments(image: ImageSize, state: CropState, letterbox: boolean): [number, number, number, number, number, number, number, number] {
  if (letterbox) {
    const box = letterboxRect(image);
    return [0, 0, image.width, image.height, box.x, box.y, box.width, box.height];
  }
  const rect = cropRect(image, state);
  return [rect.x, rect.y, rect.width, rect.height, 0, 0, BANNER_OUTPUT.width, BANNER_OUTPUT.height];
}
