/**
 * STORE-BANNER-FIT-1: the math of the banner crop tool (pure, no DOM; unit-tested in scripts/store-banner-fit-1.test.ts).
 *
 * The public store cover is 4:1 from 640 px up and 3:1 on phones (components/storefront-branding.tsx), always
 * object-cover. The tool turns any chosen picture into one 2000 x 500 (4:1) JPEG:
 * - crop mode: the seller picks a 4:1 part of the picture (drag + zoom). The part is always fully inside the picture,
 *   so the frame never shows empty space; zoom 1 = the largest 4:1 part that fits.
 * - letterbox mode ("Şəkli bütöv göstər"): the whole picture, centred on a plain background.
 * Phones show the middle 75 % of the width of a 4:1 banner (a 3:1 frame, object-cover).
 */

export const BANNER_OUTPUT = { width: 2000, height: 500 } as const;
export const BANNER_RATIO = BANNER_OUTPUT.width / BANNER_OUTPUT.height; // 4
export const PHONE_COVER_RATIO = 3;
/** Plain background behind letterbox bars and behind transparent PNG areas (a JPEG has no transparency). */
export const BANNER_BACKGROUND = "#FFFFFF";
export const BANNER_JPEG_QUALITY = 0.9;
/** Narrower pictures are refused (B8). */
export const MIN_SOURCE_WIDTH = 800;
/** A chosen part narrower than this (in picture pixels) is stretched more than 5/3 and may look blurry (B9). */
export const SHARP_SOURCE_WIDTH = 1200;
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

/** The largest 4:1 part that fits in the picture (zoom 1). */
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

/** The chosen part in picture pixels (always inside the picture, always 4:1). */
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

/** Where the whole picture goes in the 2000 x 500 output in letterbox mode (centred, never cut). */
export function letterboxRect(image: ImageSize): Rect {
  const scale = Math.min(BANNER_OUTPUT.width / image.width, BANNER_OUTPUT.height / image.height);
  const width = image.width * scale, height = image.height * scale;
  return { x: (BANNER_OUTPUT.width - width) / 2, y: (BANNER_OUTPUT.height - height) / 2, width, height };
}

/** Output pixels per picture pixel; above 2000/1200 the result may look blurry (B9). */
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

/** The part phones show (a 3:1 object-cover frame on a 4:1 banner), in % of the frame: the middle 75 %. */
export function phoneVisibleArea(): { left: number; width: number } {
  const width = (PHONE_COVER_RATIO / BANNER_RATIO) * 100;
  return { left: (100 - width) / 2, width };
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
