import { Heart, ShoppingBag, UserRound } from "lucide-react";

/**
 * HOME-POLISH-1: heart, bag and user are the lucide drawings, like every other icon of the public site (they replace the
 * hand-drawn two-colour set of DESIGN-POLISH-2). They take the text colour of their control, so a disabled or hovered
 * button colours its icon too. The stroke width comes from one rule in app/globals.css (`.bagati-public .lucide`);
 * sizes follow the public scale: 16 px in a text line, 20 px in a button, 24 px in a header circle or a tab.
 * Always aria-hidden: the visible label (or the button's own label) names the control.
 *
 * `filled`: the heart's active state (favourites list not empty / product saved) = solid brand gold inside the outline.
 */
type IconProps = { size?: 16 | 20 | 24; className?: string };

export function HeartIcon({ size = 24, className = "", filled = false }: IconProps & { filled?: boolean }) {
  return <Heart aria-hidden="true" focusable="false" size={size} className={`${filled ? "fill-gold-400" : "fill-none"} ${className}`.trim()} data-icon="heart" data-filled={filled ? "" : undefined} />;
}

export function BagIcon({ size = 24, className }: IconProps) {
  return <ShoppingBag aria-hidden="true" focusable="false" size={size} className={className} data-icon="bag" />;
}

/** Guest "Giriş". */
export function UserIcon({ size = 24, className }: IconProps) {
  return <UserRound aria-hidden="true" focusable="false" size={size} className={className} data-icon="user" />;
}
