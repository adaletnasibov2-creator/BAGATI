/**
 * Homepage hero carousel (owner decisions 2026-11-16): stacked slide images with a crossfade and the next image
 * fetched ahead of its turn, slide 3 as art-directed crops of at most 80 KB, high priority for slide 1, lazy category
 * tiles off screen, autoplay of 6 s driven by a progress fill in the active dot, and no autoplay under reduced motion.
 * Source-level checks; the timing itself is measured in release-output/carousel-and-order-cancel-report.md.
 */
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { buildHeroSlides, HERO_MAX_SLIDES } from "../components/home/hero-carousel";

const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const carousel = read("components/home/hero-carousel.tsx");

test("autoplay: 6 s, driven by the active dot's progress fill, no interval timer", () => {
  assert.match(carousel, /export const HERO_AUTOPLAY_MS = 6000;/);
  assert.doesNotMatch(carousel, /setInterval\(/);
  assert.match(carousel, /animation: `bagati-hero-progress \$\{HERO_AUTOPLAY_MS\}ms linear forwards`/);
  assert.match(carousel, /onAnimationEnd=\{\(event\) => \{\s*if \(event\.target !== event\.currentTarget\) return;\s*setActive\(\(value\) => \(value \+ 1\) % slides\.length\);/);
  assert.match(read("app/globals.css"), /@keyframes bagati-hero-progress \{\s*from \{ transform: scaleX\(0\); \}\s*to \{ transform: scaleX\(1\); \}/);
});

test("autoplay never runs under reduced motion, before hydration, or while paused, hovered, focused or hidden", () => {
  // The global reduced-motion rule shortens every animation to 0.01 ms, so the fill must not be rendered at all.
  assert.match(carousel, /const autoplay = hydrated && !reducedMotion && slides\.length > 1;/);
  assert.match(carousel, /\{isActive && autoplay && \(/);
  assert.match(carousel, /const autoplayRunning = autoplay && !paused && !interacting && !tabHidden;/);
  assert.match(carousel, /animationPlayState: autoplayRunning \? "running" : "paused"/);
  assert.match(carousel, /document\.addEventListener\("visibilitychange", updateVisibility\)/);
  assert.match(carousel, /aria-label=\{paused \? "Karuseli davam et" : "Karuseli dayandır"\}/);
});

test("images: stacked with a crossfade, the next slide rendered ahead, slide 1 at high priority", () => {
  assert.match(carousel, /const next = \(active \+ 1\) % slides\.length;/);
  assert.match(carousel, /return new Set\(\[\.\.\.current, active, next\]\);/);
  assert.match(carousel, /const visible = index === shown \|\| \(isActive && \(loaded\.has\(index\) \|\| !item\.image\)\);/);
  assert.match(carousel, /transition-opacity duration-500 ease-out motion-reduce:transition-none/);
  assert.match(carousel, /fetchPriority=\{index === 0 \? "high" : "low"\}/);
  assert.match(carousel, /if \(element\?\.complete && element\.naturalWidth > 0\) markLoaded\(index\);/);
  assert.doesNotMatch(carousel, /<picture key=\{slide\.id\}>/, "the old single remounted <picture> is gone");
});

test("built-in photos: one wide file of at most 80 KB for slides 1 and 3, for every width", () => {
  for (const file of ["hero-electronics-devices-tablet", "hero-home-tablet"]) {
    assert.ok(carousel.includes(`"/images/home/${file}.webp"`), file);
    assert.ok(statSync(resolve(root, `public/images/home/${file}.webp`)).size <= 80 * 1024, `${file} is at most 80 KB`);
  }
  assert.doesNotMatch(carousel, /"\/images\/home\/hero-home\.webp"/);
});

test("category tiles off screen load lazily; the default stays eager", () => {
  const icon = read("components/category-icon.tsx");
  assert.match(icon, /loading = "eager",/);
  assert.match(icon, /loading=\{loading\}/);
  // HOME-POLISH-1: both menus also pass `flat` (no own shadow or lift). DESIGN-PRO-1: the home circles are on the first screen: eager.
  assert.match(read("components/category-mega-menu.tsx"), /<CategoryIcon category=\{category\} size="small" loading="lazy" flat \/>/);
  assert.match(read("components/mobile-menu.tsx"), /<CategoryIcon category=\{category\} size="small" loading="lazy" flat \/>/);
  assert.match(read("app/(customer)/(home)/page.tsx"), /<CategoryIcon category=\{category\} size="large" round \/>/);
});

test("hero (DESIGN-PRO-1-FIX-1): an uploaded photo is shown whole at every width, in a box whose size comes from CSS alone", () => {
  assert.match(read("components/home/hero-box.ts"), /h-\[max\(168px,calc\(\(100vw-28px\)\/4\+76px\)\)\] [^"]*sm:h-\[calc\(\(100vw-56px\)\/4\+176px\)\] lg:aspect-\[4\/1\] lg:h-auto"/);
  // Phones and tablets: a full-width 4:1 strip; laptops: whole in the fixed panel (DESIGN-PRO-1-FIX-2). Only built-in photos are fitted.
  assert.match(carousel, /absolute inset-x-0 top-0 aspect-\[4\/1\] w-full \$\{item\.stripFocus \? "bg-brand-100 object-cover object-\[var\(--strip-focus\)\]" : "object-contain"\} \$\{HERO_PANEL\} [^`]*lg:object-contain lg:object-center`/);
  assert.match(carousel, /<div aria-hidden="true" className=\{`[^`]*\$\{HERO_PANEL\} \$\{item\.stripFocus \? "max-lg:hidden" : ""\}`\}>[\s\S]*?src=\{item\.image\} alt=""[\s\S]*?blur-xl/, "another shape stands on a blurred copy of itself: no bars, no stretching");
  assert.match(carousel, /slide\.description && <p className="sr-only sm:not-sr-only/, "phones: for screen readers only");
  assert.match(carousel, /<Link href=\{slide\.secondaryHref\} className="hidden [^"]*md:inline-flex[^"]*">/, "owner decision: no second button on phones");
});

test("the text and the controls stay above the stacked images (z-10 / z-20 over z-[2] / z-[1])", () => {
  assert.match(carousel, /className="relative z-10 grid h-full/);
  assert.equal(carousel.match(/ z-20 /g)?.length, 2, "dots and buttons");
});

// ---------------------------------------------------------------------------------------------------------------
// Slide list (owner decision 2026-11-19): admin banners first, then the 4 built-in slides, at most 8 slides.

const DEFAULT_IDS = ["technology", "fashion", "home", "beauty"];
const banner = (n: number) => ({ id: `b${n}`, title: `Banner ${n}`, description: `Mətn ${n}`, imageUrl: `https://cdn.example.com/b${n}.webp`, buttonLabel: "Bax", href: "/products" });
const banners = (count: number) => Array.from({ length: count }, (_, index) => banner(index + 1));
const ids = (count: number) => buildHeroSlides(banners(count)).map((slide) => slide.id);

test("0 banners: the 4 built-in slides, exactly as before", () => {
  assert.deepEqual(ids(0), DEFAULT_IDS);
  assert.equal(HERO_MAX_SLIDES, 8);
});

test("2 banners: the 2 banners first, then all 4 built-in slides (6)", () => {
  assert.deepEqual(ids(2), ["b1", "b2", ...DEFAULT_IDS]);
});

test("6 banners: 6 banners, then the first 2 built-in slides (cap 8)", () => {
  assert.deepEqual(ids(6), ["b1", "b2", "b3", "b4", "b5", "b6", "technology", "fashion"]);
});

test("9 banners: capped at 8, banners only", () => {
  assert.deepEqual(ids(9), ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"]);
});

test("banner order is kept as passed (Sıra order from the page query)", () => {
  const slides = buildHeroSlides([banner(3), banner(1), banner(2)]);
  assert.deepEqual(slides.slice(0, 3).map((slide) => slide.id), ["b3", "b1", "b2"]);
});

test("uploaded banners keep the T5 rules; built-in slides keep their labels and art-directed images", () => {
  const slides = buildHeroSlides(banners(2));
  for (const uploaded of slides.slice(0, 2)) {
    assert.equal(uploaded.eyebrow, "BAGATI seçimi");
    assert.equal(uploaded.secondary, "Kateqoriyalar");
    assert.equal(uploaded.visualLabel, "", "no default label pill on an uploaded banner");
    assert.equal(uploaded.imageAlt, "", "uploaded art is decorative next to the live title");
    assert.equal(uploaded.stripFocus, undefined, "an uploaded image is never cropped");
  }
  const builtIn = slides.slice(2);
  assert.deepEqual(builtIn.map((slide) => slide.visualLabel), ["Texnologiya", "Aksesuarlar", "Ev üçün", "Gözəllik"]);
  assert.ok(builtIn.every((slide) => slide.stripFocus), "built-in photos fill the strip around their subject");
  assert.ok(builtIn.every((slide) => slide.imageAlt.length > 0), "built-in photos keep their alt text");
});

test("the first slide's image is eager and high priority whichever slide comes first; dots count the real slides", () => {
  assert.match(carousel, /loading=\{index === 0 \? "eager" : "lazy"\}/);
  assert.match(carousel, /fetchPriority=\{index === 0 \? "high" : "low"\}/);
  assert.match(carousel, /\{slides\.map\(\(item, index\) => \{\s*const isActive = index === active;/, "one dot per slide in the list");
  assert.match(carousel, /aria-label=\{`\$\{index \+ 1\}\. slayd`\}/);
});
