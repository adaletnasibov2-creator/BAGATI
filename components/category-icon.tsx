import Image from "next/image";
import { categoryIconComponent, effectiveIconKey } from "@/lib/category-icons";
import { colourIconHref, hasColourIcon } from "@/lib/category-colour-icons";
import { subcategoryPhotoSrc } from "@/lib/subcategory-photos";

export type CategoryKind =
  | "accessories"
  | "electronics"
  | "home"
  | "entertainment"
  | "clothing"
  | "beauty"
  | "sports"
  | "market"
  | "children"
  | "automotive"
  | "books"
  | "pets"
  | "other";

export type CategoryInfo = {
  name: string;
  slug?: string | null;
  /** Undefined/null = top-level (older callers pass only name and slug). */
  parentId?: string | null;
  iconKey?: string | null;
  imageUrl?: string | null;
  /** A subcategory without its own icon uses its parent's. */
  parentIconKey?: string | null;
};

// Tint shown only while the photograph is decoding.
const categoryStyles: Record<CategoryKind, string> = {
  accessories: "from-[#f3e9d8] to-[#f9f5ee]",
  electronics: "from-[#e6efe9] to-[#f5f7f3]",
  home: "from-[#ece3d6] to-[#f8f2e8]",
  entertainment: "from-[#e9e6f3] to-[#f8f5fb]",
  clothing: "from-[#f0e5dd] to-[#faf3ef]",
  beauty: "from-[#f3e7ea] to-[#faf3f0]",
  sports: "from-[#e6f0ed] to-[#f2f7f1]",
  market: "from-[#efe8d8] to-[#faf6ed]",
  children: "from-[#e8edf4] to-[#f3f7f4]",
  automotive: "from-[#e5ecec] to-[#f4f6f3]",
  books: "from-[#efe7db] to-[#f9f3ea]",
  pets: "from-[#e6efe1] to-[#f4f7ef]",
  other: "from-[#edf1ee] to-[#f6f3ec]",
};

// Every kind has its own local photograph in public/images/categories (sources and licences are
// listed in public/images/categories/README.md). The files are served by this app, so a category
// tile never depends on a third-party image host being reachable. `content` describes what the
// photograph actually shows.
export const categoryPhotoMap: Record<CategoryKind, { src: string; content: string }> = {
  accessories: {
    src: "/images/categories/accessories.webp",
    content: "Dəri pul kisəsi, qol saatı, muncuq bilərzik və gün eynəyi",
  },
  electronics: {
    src: "/images/categories/electronics.webp",
    content: "Noutbuk, qulaqlıq, planşet, smartfon, ağıllı saat və simsiz qulaqcıqlar",
  },
  home: {
    src: "/images/categories/home.webp",
    content: "Divan, jurnal masası və puflar olan qonaq otağı",
  },
  entertainment: {
    src: "/images/categories/entertainment.webp",
    content: "Rəngli fiqurları olan stolüstü oyun",
  },
  clothing: {
    src: "/images/categories/clothing.webp",
    content: "Taxta asılqanlarda geyimlər",
  },
  beauty: {
    src: "/images/categories/beauty.webp",
    content: "Göz kölgəsi palitrası, kompakt pudra, makiyaj fırçası və ətir şüşəsi",
  },
  sports: {
    src: "/images/categories/sports.webp",
    content: "Qantellər, məşq lentləri və masaj topu",
  },
  market: {
    src: "/images/categories/market.webp",
    content: "Konservlər, su, düyü, yerkökü və portağal olan ərzaq qutusu",
  },
  children: {
    src: "/images/categories/children.webp",
    content: "Yumşaq meymun və ayı oyuncaqları, taxta maşın",
  },
  automotive: {
    src: "/images/categories/automotive.webp",
    content: "Boz idman avtomobili",
  },
  books: {
    src: "/images/categories/books.webp",
    content: "Üst-üstə yığılmış kitablar",
  },
  pets: {
    src: "/images/categories/pets.webp",
    content: "Fransız buldoqu balası",
  },
  other: {
    src: "/images/categories/other.webp",
    content: "Ayaqqabı, qulaqlıq, telefon, kosmetika, eynək və zərgərlik — müxtəlif məhsullar",
  },
};

export function categoryKind({ name, slug }: CategoryInfo): CategoryKind {
  const key = `${slug ?? ""} ${name}`.toLocaleLowerCase("az-AZ");
  if (/aksesuar|accessor/.test(key)) return "accessories";
  if (/elektron|electronic|telefon|texnika|kompüter|komputer|gadget|audio/.test(key)) return "electronics";
  if (/heyvan|pet/.test(key)) return "pets";
  if (/uşaq|usaq|child|baby|körpə|korpe|oyuncaq|toy/.test(key)) return "children";
  if (/(^|\s)ev(\s|$)|məişət|mesiet|home|bağ|bag|mebel|mətbəx|metbex/.test(key)) return "home";
  if (/əyləncə|eylence|entertain|oyun|game|media/.test(key)) return "entertainment";
  if (/geyim|clothing|fashion|moda|ayaqqabı|ayaqqabi/.test(key)) return "clothing";
  if (/gözəllik|gozellik|beauty|kosmetik|sağlamlıq|saglamliq|parfüm|parfum/.test(key)) return "beauty";
  if (/idman|sport|fitness|hobbi|velosiped/.test(key)) return "sports";
  if (/supermarket|market|ərzaq|erzaq/.test(key)) return "market";
  if (/avtomobil|avto|auto|car/.test(key)) return "automotive";
  if (/kitab|book|ofis|office/.test(key)) return "books";
  return "other";
}

/**
 * Top-levels with a seeded iconKey get a shipped photograph only through this explicit slug list (the 10 launch
 * categories plus Avtomobil and Ev heyvanları, owner decision 2026-11-15); every other top-level shows its icon
 * until an admin uploads a photo. A top-level without an iconKey (before the seed runs) keeps the name-based photo
 * exactly as before.
 */
export const SEEDED_PHOTO_SLUGS: Readonly<Record<string, CategoryKind>> = {
  aksesuarlar: "accessories",
  diger: "other",
  elektronika: "electronics",
  "ev-ve-mesiet": "home",
  eylence: "entertainment",
  geyim: "clothing",
  gozellik: "beauty",
  idman: "sports",
  supermarket: "market",
  usaq: "children",
  avtomobil: "automotive",
  "ev-heyvanlari": "pets",
};

export type CategoryVisual =
  | { kind: "upload"; src: string }
  | { kind: "photo"; photo: CategoryKind }
  | { kind: "icon"; iconKey: string | null };

export function categoryVisual(category: CategoryInfo): CategoryVisual {
  if (category.imageUrl) return { kind: "upload", src: category.imageUrl };
  // SUBCATEGORY-ICONS-1 (option C): a seeded subcategory's shipped picture, by slug (subcategory slugs only).
  const shipped = subcategoryPhotoSrc(category.slug);
  if (shipped) return { kind: "upload", src: shipped };
  const isTopLevel = !category.parentId;
  if (isTopLevel && !category.iconKey) return { kind: "photo", photo: categoryKind(category) };
  if (isTopLevel && category.slug && Object.prototype.hasOwnProperty.call(SEEDED_PHOTO_SLUGS, category.slug)) {
    return { kind: "photo", photo: SEEDED_PHOTO_SLUGS[category.slug] };
  }
  return { kind: "icon", iconKey: effectiveIconKey({ iconKey: category.iconKey ?? null, slug: category.slug ?? null }, { iconKey: category.parentIconKey ?? null }) };
}

/**
 * SUBCATEGORY-ICONS-1: a colour drawing from the cached sprite (lib/category-colour-icons.ts). Its colours are its
 * own, so a caller's text colour does not change it. Decorative.
 */
export function ColourCategoryIcon({ iconKey, size, className = "" }: { iconKey: string; size: number; className?: string }) {
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 48 48" data-colour-icon={iconKey} className={`shrink-0 ${className}`}><use href={colourIconHref(iconKey)} /></svg>;
}

/**
 * Inline icon for lists (subcategory rows, pickers). Decorative; renders nothing for an unknown key.
 * SUBCATEGORY-ICONS-1: a subcategory with a picture (the admin's upload, else its shipped one) shows it as a small
 * round photo, a little larger than the icon (at least 20 px) so it stays recognisable; else its colour icon.
 */
export function CategoryGlyph({ category, size = 18, className = "" }: { category: CategoryInfo; size?: number; className?: string }) {
  const photo = category.imageUrl || subcategoryPhotoSrc(category.slug);
  if (photo) {
    const pixels = Math.max(20, Math.round(size * 1.4));
    return <Image src={photo} alt="" aria-hidden="true" width={pixels} height={pixels} unoptimized loading="lazy" decoding="async" draggable={false} data-category-photo="" className={`shrink-0 rounded-full object-cover ring-1 ring-black/5 ${className}`} style={{ width: pixels, height: pixels }} />;
  }
  const key = effectiveIconKey({ iconKey: category.iconKey ?? null, slug: category.slug ?? null }, { iconKey: category.parentIconKey ?? null });
  if (hasColourIcon(key)) return <ColourCategoryIcon iconKey={key} size={size} className={className} />;
  const Icon = categoryIconComponent(key);
  if (!Icon) return <span aria-hidden="true" className={`inline-block shrink-0 ${className}`} style={{ width: size, height: size }} />;
  return <Icon aria-hidden="true" size={size} strokeWidth={1.8} className={`shrink-0 ${className}`} />;
}

export function CategoryIcon({
  category,
  size = "medium",
  className = "",
  loading = "eager",
  flat = false,
  round = false,
}: {
  category: CategoryInfo;
  size?: "small" | "medium" | "large";
  className?: string;
  /** "lazy" for tiles that are not on screen at first: the hidden mega menu, the mobile menu, below-the-fold strips. */
  loading?: "eager" | "lazy";
  /**
   * HOME-POLISH-1: hairline tile in the token radii, without its own shadow and lift, for the home page and the two
   * header menus, where the card around the tile already reacts to hover. Admin, the seller panel and the category
   * pickers do not pass it and keep their look.
   */
  flat?: boolean;
  /** DESIGN-PRO-1: fills a round parent (the home page's category circles). Nobody else passes it. */
  round?: boolean;
}) {
  const visual = categoryVisual(category);
  const kind = visual.kind === "photo" ? visual.photo : categoryKind(category);
  const dimensions = round ? "h-full w-full rounded-full" : flat
    ? size === "small" ? "h-11 w-11 rounded-control" : size === "large" ? "h-[76px] w-[76px] rounded-card" : "h-16 w-16 rounded-card"
    : size === "small" ? "h-11 w-11 rounded-[15px]" : size === "large" ? "h-[76px] w-[76px] rounded-[22px]" : "h-16 w-16 rounded-[19px]";
  const surface = round ? "border-white/70" : flat
    ? "border-line"
    : "border-white/80 shadow-[0_5px_13px_rgba(23,58,58,.09)] transition duration-200 group-hover:-translate-y-0.5 group-hover:shadow-[0_9px_20px_rgba(23,58,58,.14)] motion-reduce:transition-none";

  // Decorative: the category name is always rendered next to the tile, so the tile is hidden
  // from assistive technology and the image carries an empty alt.
  return (
    <span
      aria-hidden="true"
      data-category-kind={visual.kind === "icon" ? "icon" : kind}
      className={`group relative block shrink-0 overflow-hidden border bg-gradient-to-br ${categoryStyles[kind]} ${dimensions} ${surface} ${className}`}
    >
      {visual.kind === "icon" ? (
        <CategoryTileIcon iconKey={visual.iconKey} size={size} />
      ) : (
      <Image
        src={visual.kind === "upload" ? visual.src : categoryPhotoMap[kind].src}
        alt=""
        width={320}
        height={320}
        unoptimized
        loading={loading}
        decoding="async"
        draggable={false}
        className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
      />
      )}
      <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#173A3A]/10 via-transparent to-transparent" />
    </span>
  );
}

function CategoryTileIcon({ iconKey, size }: { iconKey: string | null; size: "small" | "medium" | "large" }) {
  const Icon = categoryIconComponent(iconKey);
  const pixels = size === "small" ? 20 : size === "large" ? 32 : 26;
  // SUBCATEGORY-ICONS-1: a drawn key fills more of the tile (the drawing has its own colours and margins).
  if (hasColourIcon(iconKey)) return (
    <span className="absolute inset-0 grid place-items-center bg-gradient-to-br from-[#f3f7f4] to-[#fbf8f1]">
      <ColourCategoryIcon iconKey={iconKey} size={Math.round(pixels * 1.4)} />
    </span>
  );
  return (
    <span className="absolute inset-0 grid place-items-center bg-gradient-to-br from-[#e6efe9] to-[#f6f3ec] text-[#1f5a4f]">
      {Icon ? <Icon aria-hidden="true" size={pixels} strokeWidth={1.7} /> : null}
    </span>
  );
}
