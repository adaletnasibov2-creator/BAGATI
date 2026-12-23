/**
 * ADMIN-BANNER-CROP-1: the math of the home-banner crop tool (pure, no DOM; unit-tested in scripts/admin-banner-crop-1.test.ts).
 *
 * The home hero (components/home/hero-box.ts, hero-carousel.tsx) shows an uploaded banner photo whole (object-contain) in a
 * photo panel that is 2.4:1 from 1024 px (the right 60 % of a 4:1 box) and in a full-width 4:1 strip below 1024 px; free
 * space shows a blurred copy of the photo. A 1920 x 800 photo fills the laptop panel exactly. The tool turns any chosen
 * picture into one 1920 x 800 (2.4:1) JPEG: the admin picks a 2.4:1 part of the picture (drag + zoom). The part is always
 * fully inside the picture, so the frame never shows empty space; zoom 1 = the largest 2.4:1 part that fits.
 * The same method as the store-banner tool (lib/banner-crop.ts, 2000 x 500), which stays unchanged.
 */

export const HOME_BANNER_OUTPUT = { width: 1920, height: 800 } as const;
export const HOME_BANNER_RATIO = HOME_BANNER_OUTPUT.width / HOME_BANNER_OUTPUT.height; // 2.4
/** Below 1024 px the photo stands in a 4:1 strip (components/home/hero-box.ts). */
export const HOME_PHONE_STRIP_RATIO = 4;
/** Behind transparent PNG areas (a JPEG has no transparency). */
export const HOME_BANNER_BACKGROUND = "#FFFFFF";
export const HOME_BANNER_JPEG_QUALITY = 0.9;
/** Narrower pictures are refused (the store tool's rule and text B8). */
export const HOME_MIN_SOURCE_WIDTH = 800;
/** A chosen part narrower than this is stretched more than 5/3 (the store tool's limit) and may look blurry (text B9). */
export const HOME_SHARP_SOURCE_WIDTH = 1152;
export const HOME_MAX_ZOOM = 4;
/** Keyboard steps: arrows move by 5 % of the visible part, +/- change the zoom by 0.1. */
export const HOME_KEY_PAN_FRACTION = 0.05;
export const HOME_KEY_ZOOM_STEP = 0.1;

export type ImageSize = { width: number; height: number };
export type CropState = { zoom: number; centerX: number; centerY: number };
export type Rect = { x: number; y: number; width: number; height: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const finite = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);

export function isHomePictureTooSmall(image: ImageSize): boolean {
  return !(image.width >= HOME_MIN_SOURCE_WIDTH) || !(image.height >= 1);
}

/** The largest 2.4:1 part that fits in the picture (zoom 1). */
export function homeCoverSize(image: ImageSize): { width: number; height: number } {
  const width = Math.min(image.width, image.height * HOME_BANNER_RATIO);
  return { width, height: width / HOME_BANNER_RATIO };
}

/** Start: zoom 1, centred. */
export function homeInitialCrop(image: ImageSize): CropState {
  return { zoom: 1, centerX: image.width / 2, centerY: image.height / 2 };
}

/** Zoom kept in [1, HOME_MAX_ZOOM]; the centre kept so that the part stays inside the picture. */
export function homeClampCrop(image: ImageSize, state: CropState): CropState {
  const zoom = clamp(finite(state.zoom, 1), 1, HOME_MAX_ZOOM);
  const cover = homeCoverSize(image);
  const halfW = cover.width / zoom / 2, halfH = cover.height / zoom / 2;
  return {
    zoom,
    centerX: clamp(finite(state.centerX, image.width / 2), halfW, image.width - halfW),
    centerY: clamp(finite(state.centerY, image.height / 2), halfH, image.height - halfH),
  };
}

/** The chosen part in picture pixels (always inside the picture, always 2.4:1). */
export function homeCropRect(image: ImageSize, state: CropState): Rect {
  const safe = homeClampCrop(image, state);
  const cover = homeCoverSize(image);
  const width = cover.width / safe.zoom, height = cover.height / safe.zoom;
  return { x: safe.centerX - width / 2, y: safe.centerY - height / 2, width, height };
}

/** Drag: the picture follows the finger / mouse. `frameWidth` is the frame's width on screen in CSS pixels. */
export function homePanCrop(image: ImageSize, state: CropState, dx: number, dy: number, frameWidth: number): CropState {
  const rect = homeCropRect(image, state);
  const scale = rect.width / Math.max(1, frameWidth);
  return homeClampCrop(image, { ...state, centerX: state.centerX - dx * scale, centerY: state.centerY - dy * scale });
}

/** Zoom around the current centre. */
export function homeZoomCrop(image: ImageSize, state: CropState, zoom: number): CropState {
  return homeClampCrop(image, { ...homeClampCrop(image, state), zoom });
}

/** Arrow keys move the picture like a drag by 5 % of the visible part; + / - zoom. Unknown keys: null. */
export function homeKeyCrop(image: ImageSize, state: CropState, key: string): CropState | null {
  const rect = homeCropRect(image, state);
  const step = rect.width * HOME_KEY_PAN_FRACTION;
  switch (key) {
    case "ArrowLeft": return homeClampCrop(image, { ...state, centerX: state.centerX + step });
    case "ArrowRight": return homeClampCrop(image, { ...state, centerX: state.centerX - step });
    case "ArrowUp": return homeClampCrop(image, { ...state, centerY: state.centerY + step });
    case "ArrowDown": return homeClampCrop(image, { ...state, centerY: state.centerY - step });
    case "+": case "=": return homeZoomCrop(image, state, homeClampCrop(image, state).zoom + HOME_KEY_ZOOM_STEP);
    case "-": case "_": return homeZoomCrop(image, state, homeClampCrop(image, state).zoom - HOME_KEY_ZOOM_STEP);
    default: return null;
  }
}

/** Output pixels per picture pixel; above 1920/1152 the result may look blurry. */
export function homeUpscale(image: ImageSize, state: CropState): number {
  return HOME_BANNER_OUTPUT.width / homeCropRect(image, state).width;
}
export function homeMayLookBlurry(image: ImageSize, state: CropState): boolean {
  return homeUpscale(image, state) > HOME_BANNER_OUTPUT.width / HOME_SHARP_SOURCE_WIDTH + 1e-9;
}

/**
 * How to place the picture inside a 2.4:1 frame on screen, in % of the frame (the same numbers the canvas uses), so the
 * preview is exactly the result. The picture is larger than the frame and covers it.
 */
export function homePreviewPlacement(image: ImageSize, state: CropState): { left: number; top: number; width: number; height: number } {
  const rect = homeCropRect(image, state);
  return {
    left: (-rect.x / rect.width) * 100,
    top: (-rect.y / rect.height) * 100,
    width: (image.width / rect.width) * 100,
    height: (image.height / rect.height) * 100,
  };
}

/** On phones and tablets the 2.4:1 result stands whole in the middle of the 4:1 strip: this % of its width (60). */
export function homePhonePhotoWidth(): number {
  return (HOME_BANNER_RATIO / HOME_PHONE_STRIP_RATIO) * 100;
}

/** The drawImage arguments for the output canvas: [sx, sy, sw, sh, dx, dy, dw, dh]. */
export function homeDrawArguments(image: ImageSize, state: CropState): [number, number, number, number, number, number, number, number] {
  const rect = homeCropRect(image, state);
  return [rect.x, rect.y, rect.width, rect.height, 0, 0, HOME_BANNER_OUTPUT.width, HOME_BANNER_OUTPUT.height];
}
