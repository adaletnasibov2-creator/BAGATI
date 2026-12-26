"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { HERO_BOX, HERO_PANEL } from "@/components/home/hero-box";

type HeroBanner = {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  buttonLabel: string;
  href: string;
};

type Slide = {
  id: string;
  eyebrow: string;
  title: string;
  highlight: string;
  description: string;
  button: string;
  href: string;
  secondary: string;
  secondaryHref: string;
  image: string | null;
  imageAlt: string;
  // Built-in photos only: below 1024 px they fill the 4:1 strip around this point (an uploaded photo is never cropped).
  stripFocus?: string;
  visualLabel: string;
};

// All default slide photographs are local files in public/images/home (see the README there for
// sources and licences), so the hero never depends on a third-party image host.
const defaultSlides: Slide[] = [
  {
    id: "technology",
    eyebrow: "Elektronika",
    title: "Texnologiya ilə",
    highlight: "gününün rahatlığını seç.",
    description: "Smartfonlar, qulaqlıq və ev texnikası üçün BAGATI seçimləri bir məkanda.",
    button: "Məhsullara bax",
    href: "/products?category=elektronika",
    secondary: "Kateqoriyalar",
    secondaryHref: "/categories",
    image: "/images/home/hero-electronics-devices-tablet.webp",
    stripFocus: "50% 48%",
    imageAlt: "Noutbuk, baş qulaqlığı, ağıllı saat, planşet, smartfon və qutusu ilə simsiz qulaqcıqlardan ibarət elektronika kompozisiyası",
    visualLabel: "Texnologiya",
  },
  {
    id: "fashion",
    eyebrow: "Aksesuarlar",
    title: "Üslubuna",
    highlight: "öz toxunuşunu qat.",
    description: "Dəri çantalar, saatlar və aksesuarlar ilə gündəlik və xüsusi anlara uyğun seçimlər.",
    button: "Aksesuarları gör",
    href: "/products?category=aksesuarlar",
    secondary: "Mağazalar",
    secondaryHref: "/stores",
    image: "/images/home/hero-fashion-collection.webp",
    imageAlt: "Ağ fonda müxtəlif rəngli dəri əl çantaları kolleksiyası",
    stripFocus: "50% 64%",
    visualLabel: "Aksesuarlar",
  },
  {
    id: "home",
    eyebrow: "Ev və məişət",
    title: "Evin üçün",
    highlight: "rahat detal seç.",
    description: "Mebel, dekor və ev texnikası ilə daha keyfiyyətli, rahat bir yaşam sahəsi yarat.",
    button: "Ev məhsullarını kəşf et",
    href: "/products?category=ev-ve-mesiet",
    // Same label as slide 1, so both buttons fit on one line on a 390 px phone (the longer one wrapped below the fold).
    secondary: "Kateqoriyalar",
    secondaryHref: "/categories",
    // A wide crop of hero-home.webp, centred on the room (78 KB instead of 348 KB).
    image: "/images/home/hero-home-tablet.webp",
    stripFocus: "50% 62%",
    imageAlt: "Divan, jurnal masası və puflar olan işıqlı qonaq otağı",
    visualLabel: "Ev üçün",
  },
  {
    id: "beauty",
    eyebrow: "Gözəllik",
    title: "Özünə ayırdığın",
    highlight: "vaxtı gözəlləşdir.",
    description: "Parfüm, dəri qayğı və gündəlik güzəllik məhsullarını BAGATI-də tap.",
    button: "Gözəllik seçimi",
    href: "/products?category=gozellik",
    secondary: "Yeni məhsullar",
    secondaryHref: "/new-products",
    image: "/images/home/hero-beauty-skincare.webp",
    imageAlt: "Damcılı serum şüşələri, krem qabları və sabundan ibarət dəriyə qulluq dəsti",
    stripFocus: "50% 74%",
    visualLabel: "Gözəllik",
  },
];

const controlButton =
  "inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-primary shadow-subtle transition-colors hover:bg-white active:bg-brand-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none";

/** Time each slide stays before autoplay moves on (owner decision 2026-11-16). */
export const HERO_AUTOPLAY_MS = 6000;
/** Crossfade length; matches the opacity transition class on the images. */
const CROSSFADE_MS = 500;

/** At most this many slides in the hero (the home page also reads at most 8 active banners). */
export const HERO_MAX_SLIDES = 8;

export type HeroSlide = Slide;

/**
 * The hero's slides (owner decision 2026-11-19): the active admin banners first, in the order the page passes them
 * (Sıra, then newest), then the built-in slides in their own order, until HERO_MAX_SLIDES. With no banners the hero
 * is the 4 built-in slides as before; with 8 or more banners only banners are shown.
 * Uploaded banners keep the T5 rules: fixed eyebrow and secondary button, no default label pill, decorative alt.
 * Built-in slides keep their labels and art-directed images. Pure, so it is unit-tested directly.
 */
export function buildHeroSlides(banners: HeroBanner[], max = HERO_MAX_SLIDES): Slide[] {
  const uploaded: Slide[] = banners.slice(0, max).map((banner, index) => {
    const visual = defaultSlides[index % defaultSlides.length];
    return {
      ...visual,
      id: banner.id,
      eyebrow: "BAGATI seçimi",
      title: banner.title,
      highlight: "",
      description: banner.description,
      button: banner.buttonLabel,
      href: banner.href,
      secondary: "Kateqoriyalar",
      secondaryHref: "/categories",
      image: banner.imageUrl || visual.image,
      // Uploaded art sits next to the live title, so it is decorative (alt=""); a default photo keeps its alt.
      imageAlt: banner.imageUrl ? "" : visual.imageAlt,
      // An uploaded photo is shown whole: no focal point.
      stripFocus: banner.imageUrl ? undefined : visual.stripFocus,
      // The default slide's label ("Texnologiya", ...) belongs to its photo, not to an uploaded banner.
      visualLabel: banner.imageUrl ? "" : visual.visualLabel,
    };
  });
  return [...uploaded, ...defaultSlides.slice(0, Math.max(0, max - uploaded.length))];
}

export function HeroCarousel({ banners = [] }: { banners?: HeroBanner[] }) {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  // False until hydration: autoplay and preloading only start once the carousel can react.
  const [hydrated, setHydrated] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  // Slides whose image is in the DOM (the first one from the server; the next one is added ahead of time).
  const [rendered, setRendered] = useState<ReadonlySet<number>>(() => new Set([0]));
  const [loaded, setLoaded] = useState<ReadonlySet<number>>(() => new Set());
  // The slide whose image is fully visible underneath; the active one fades in on top of it once loaded.
  const [shown, setShown] = useState(0);
  const touchStartX = useRef<number | null>(null);

  const slides = buildHeroSlides(banners);

  useEffect(() => {
    setActive((value) => value % slides.length);
  }, [slides.length]);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setReducedMotion(preference.matches);
    const updateVisibility = () => setTabHidden(document.visibilityState !== "visible");
    updatePreference();
    updateVisibility();
    setHydrated(true);
    preference.addEventListener("change", updatePreference);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      preference.removeEventListener("change", updatePreference);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);

  // Keep the active slide and the one after it in the DOM, so the next photo is already downloaded when it is due.
  useEffect(() => {
    if (!hydrated) return;
    setRendered((current) => {
      const next = (active + 1) % slides.length;
      if (current.has(active) && current.has(next)) return current;
      return new Set([...current, active, next]);
    });
  }, [hydrated, active, slides.length]);

  // Once the active image has loaded and faded in, it becomes the image underneath for the next change.
  const activeReady = loaded.has(active) || !slides[active]?.image;
  useEffect(() => {
    if (!activeReady || shown === active) return;
    const timer = window.setTimeout(() => setShown(active), reducedMotion ? 0 : CROSSFADE_MS);
    return () => window.clearTimeout(timer);
  }, [activeReady, active, shown, reducedMotion]);

  const markLoaded = (index: number) => setLoaded((current) => (current.has(index) ? current : new Set([...current, index])));

  // Autoplay is driven by the progress fill in the active dot: its animationend moves to the next slide, so a hover or
  // focus pause freezes the fill and the timer together. Never runs under reduced motion.
  const autoplay = hydrated && !reducedMotion && slides.length > 1;
  const autoplayRunning = autoplay && !paused && !interacting && !tabHidden;

  const slide = slides[active] ?? slides[0];
  const step = (delta: number) => setActive((value) => (value + delta + slides.length) % slides.length);
  const pauseButton = (
    <button
      type="button"
      aria-label={paused ? "Karuseli davam et" : "Karuseli dayandır"}
      onClick={() => setPaused((value) => !value)}
      className={controlButton}
    >
      {paused ? <Play aria-hidden="true" size={20} /> : <Pause aria-hidden="true" size={20} />}
    </button>
  );

  return (
    <section
      role="region"
      tabIndex={0}
      aria-roledescription="karusel"
      aria-label="BAGATI alış-veriş təqdimatı"
      data-active-slide={slide.id}
      onMouseEnter={() => setInteracting(true)}
      onMouseLeave={() => setInteracting(false)}
      onFocusCapture={() => setInteracting(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setInteracting(false);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          step(-1);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          step(1);
        }
      }}
      onTouchStart={(event) => {
        touchStartX.current = event.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(event) => {
        const startX = touchStartX.current;
        const endX = event.changedTouches[0]?.clientX;
        touchStartX.current = null;
        if (startX === null || endX === undefined || Math.abs(endX - startX) < 48) return;
        step(endX < startX ? 1 : -1);
      }}
      className={HERO_BOX}
      style={{ touchAction: "pan-y" }}
    >
      {/* DESIGN-PRO-1-FIX-1/2: an uploaded photo is never cut. Below 1024 px it stands in a full-width 4:1 strip above the text;
          from 1024 px in a panel that is the right 60% of the box on every slide, whatever the photo's shape (the text has the
          other 40%). What the photo leaves free shows a blurred copy of it (no bars, no stretching). */}
      <div className="absolute inset-0">
        {/* Every slide image that is in the DOM is stacked here. The one underneath ("shown") stays visible until the
            active one has loaded and faded in on top, so a change never shows an empty grey box. */}
        {slides.map((item, index) => {
          if (!rendered.has(index)) return null;
          const isActive = index === active;
          const visible = index === shown || (isActive && (loaded.has(index) || !item.image));
          // Each layer covers the whole box, so a photo of another shape never shows next to the active one.
          const layer = `absolute inset-0 bg-brand-50 transition-opacity duration-500 ease-out motion-reduce:transition-none ${visible ? "opacity-100" : "opacity-0"} ${isActive ? "z-[2]" : index === shown ? "z-[1]" : "z-0"}`;
          if (!item.image) {
            return <div key={item.id} aria-hidden={!isActive} className={`${layer} bg-gradient-to-br from-brand-100 to-brand-200`} />;
          }
          return (
            <div key={item.id} className={layer}>
              {/* The same file as the photo, so it is downloaded once. A built-in photo fills the strip, so it needs this only
                  from 1024 px. */}
              <div aria-hidden="true" className={`absolute inset-x-0 top-0 aspect-[4/1] overflow-hidden bg-brand-100 ${HERO_PANEL} ${item.stripFocus ? "max-lg:hidden" : ""}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.image} alt="" decoding="async" loading={index === 0 ? "eager" : "lazy"} draggable={false} className="h-full w-full scale-125 object-cover blur-xl lg:blur-3xl" />
              </div>
              {/* The first slide is the page's main image (high priority); the others are fetched ahead of their turn at low
                  priority. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={(element) => {
                  // An image that finished before hydration fires no onLoad that React can see.
                  if (element?.complete && element.naturalWidth > 0) markLoaded(index);
                }}
                src={item.image}
                alt={isActive ? item.imageAlt : ""}
                aria-hidden={!isActive}
                decoding="async"
                loading={index === 0 ? "eager" : "lazy"}
                fetchPriority={index === 0 ? "high" : "low"}
                draggable={false}
                onLoad={() => markLoaded(index)}
                className={`absolute inset-x-0 top-0 aspect-[4/1] w-full ${item.stripFocus ? "bg-brand-100 object-cover object-[var(--strip-focus)]" : "object-contain"} ${HERO_PANEL} lg:bg-transparent lg:object-contain lg:object-center`}
                style={item.stripFocus ? { "--strip-focus": item.stripFocus } as CSSProperties : undefined}
              />
            </div>
          );
        })}
      </div>

      {/* Below 1024 px: the title under the photo, the button on its right. From 1024 px: the left 40%; text and buttons
          are one group, in the middle of the room above the dots (DESIGN-POLISH-2B). The text always has room for a title of
          two lines and stands right above the buttons, so the buttons keep their place from slide to slide. */}
      <div className="relative z-10 grid h-full grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-3 px-4 pb-5 pt-[25%] sm:gap-x-6 sm:px-6 sm:pb-10 lg:flex lg:w-[40%] lg:flex-col lg:items-start lg:justify-center lg:pb-12 lg:pl-8 lg:pr-2 lg:pt-4 xl:pl-12 xl:pr-8 min-[1360px]:pt-8">
        <div key={slide.id} className="contents lg:flex lg:min-h-20 lg:max-w-full lg:shrink-0 lg:flex-col lg:items-start lg:justify-end xl:min-h-[152px]">
          <p className="hidden max-w-full shrink-0 truncate text-kicker uppercase text-gold-700 lg:block">{slide.eyebrow}</p>
          <h1 className="line-clamp-3 max-w-full shrink-0 text-[0.9375rem] font-bold leading-[1.25] tracking-tight text-fg [text-wrap:balance] sm:text-xl sm:leading-[1.2] lg:mt-1.5 lg:text-2xl lg:leading-[1.2] xl:text-[1.875rem]">
            {slide.title}
            {slide.highlight && <> <span className="text-primary">{slide.highlight}</span></>}
          </h1>
          {/* Phones and 1024-1279 px: no room for this text; it stays in the page for screen readers. */}
          {slide.description && <p className="sr-only sm:not-sr-only sm:!mt-2.5 sm:!line-clamp-2 sm:shrink-0 sm:text-body sm:leading-6 sm:text-fg-body lg:max-xl:!sr-only">{slide.description}</p>}
        </div>
        <div className="col-start-2 row-start-1 flex max-w-[9.5rem] shrink-0 items-center gap-2 sm:row-end-3 sm:max-w-none lg:mt-4 min-[1360px]:mt-5">
          <Link href={slide.href} className="inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-4 text-center text-sm font-semibold leading-tight text-white [text-wrap:balance] transition-colors hover:bg-primary-hover active:bg-primary-active focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none max-[359px]:px-3 max-[359px]:text-xs sm:min-h-12 sm:px-6 sm:text-body lg:max-xl:px-4 lg:max-xl:text-sm">
            {slide.button}
          </Link>
          {/* Owner decision 2026-12-19: the second button starts at 768 px, where the phone layout ends. */}
          <Link href={slide.secondaryHref} className="hidden min-h-12 items-center justify-center rounded-full border border-primary bg-white px-5 text-body font-semibold text-primary transition-colors hover:bg-primary-subtle active:bg-primary-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none md:inline-flex lg:max-xl:px-4 lg:max-xl:text-sm">
            {slide.secondary}
          </Link>
        </div>
      </div>

      {/* Dots: centred at the bottom on phones (small there; swiping and the 44 px "next" button do the same), under the text
          from 640 px with 44 px targets. The active one holds the autoplay progress fill. */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex justify-center sm:inset-x-auto sm:bottom-0.5 sm:left-4 lg:left-6 xl:left-10">
        {slides.map((item, index) => {
          const isActive = index === active;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={`${index + 1}. slayd`}
              aria-pressed={isActive}
              onClick={() => setActive(index)}
              className="group/dot grid h-6 min-w-4 place-items-center rounded-full px-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus active:scale-95 motion-reduce:active:scale-100 sm:h-11 sm:min-w-11 sm:px-1.5"
            >
              <span className={`relative block h-2 overflow-hidden rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none sm:h-2.5 ${isActive ? (autoplay ? "w-5 bg-brand-300 sm:w-8" : "w-5 bg-primary sm:w-8") : "w-2 bg-brand-300 group-hover/dot:bg-primary-hover sm:w-2.5"}`}>
              {isActive && autoplay && (
                // Progress fill = the autoplay timer. Keyed by slide so a manual change restarts it; paused with the
                // carousel (hover, focus, pause button, hidden tab).
                <span
                  key={item.id}
                  aria-hidden="true"
                  data-hero-progress=""
                  className="absolute inset-0 origin-left rounded-full bg-primary"
                  style={{
                    animation: `bagati-hero-progress ${HERO_AUTOPLAY_MS}ms linear forwards`,
                    animationPlayState: autoplayRunning ? "running" : "paused",
                  }}
                  onAnimationEnd={(event) => {
                    if (event.target !== event.currentTarget) return;
                    setActive((value) => (value + 1) % slides.length);
                  }}
                />
              )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Controls on the photo: pause at every width, "previous" from 640 px, "next" always. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex aspect-[4/1] items-end justify-end gap-2 p-1.5 max-sm:[&>button]:h-9 max-sm:[&>button]:w-9 sm:p-3 lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-auto lg:aspect-auto lg:items-center lg:p-0 [&>*]:pointer-events-auto">
        {slide.visualLabel && <span className="mr-1 hidden rounded-full bg-white/90 px-3 py-1.5 text-sm font-medium text-fg lg:inline-flex">
          {slide.visualLabel}
        </span>}
        {pauseButton}
        <button type="button" aria-label="Əvvəlki slayd" onClick={() => step(-1)} className={`${controlButton} max-sm:hidden`}>
          <ChevronLeft aria-hidden="true" size={20} />
        </button>
        <button type="button" aria-label="Növbəti slayd" onClick={() => step(1)} className={controlButton}>
          <ChevronRight aria-hidden="true" size={20} />
        </button>
      </div>
    </section>
  );
}
