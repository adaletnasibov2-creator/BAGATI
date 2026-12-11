/**
 * STORE-FRONT-1: local brand marks (inline SVG, no external file, font or script). Decorative: the button or link
 * around them carries the text or aria-label. WhatsApp green is the brand colour #25D366.
 */
type IconProps = { size?: number; className?: string };

export const WHATSAPP_GREEN = "#25D366";

/** STORE-FRONT-1 commit 7: simplified Instagram mark (rounded square, lens, dot), in the current text colour. */
export function InstagramMark({ size = 18, className }: IconProps) {
  return <svg data-brand-icon="instagram" aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}>
    <rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/>
  </svg>;
}

/** Simplified Facebook "f", in the current text colour. */
export function FacebookMark({ size = 18, className }: IconProps) {
  return <svg data-brand-icon="facebook" aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" className={className}>
    <path fill="currentColor" d="M14 8h3V4.5h-3c-2.5 0-4 1.6-4 4.1V11H7.5v3.5H10V21h3.6v-6.5h3l.5-3.5h-3.5V9c0-.6.4-1 1-1Z"/>
  </svg>;
}

/** Simplified TikTok note, in the current text colour. */
export function TikTokMark({ size = 18, className }: IconProps) {
  return <svg data-brand-icon="tiktok" aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" className={className}>
    <path fill="currentColor" d="M16.5 3c.3 2.2 1.7 3.7 4 3.9v3.2c-1.5 0-2.9-.4-4-1.2v6.3c0 3.2-2.6 5.8-5.8 5.8s-5.8-2.6-5.8-5.8 2.6-5.8 5.8-5.8c.3 0 .6 0 .9.1v3.3a2.6 2.6 0 1 0 1.7 2.4V3h3.2Z"/>
  </svg>;
}

/** A green chat bubble with a white handset. */
export function WhatsAppMark({ size = 20, className }: IconProps) {
  return <svg data-brand-icon="whatsapp" aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" className={className}>
    <path fill={WHATSAPP_GREEN} d="M12 2.5a9.5 9.5 0 0 0-8.2 14.3L2.5 21.5l4.8-1.3A9.5 9.5 0 1 0 12 2.5Z"/>
    <path fill="#FFFFFF" d="M9.1 7.3c-.2-.5-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.2 5 4.4 2.5 1 3 .8 3.5.7.5 0 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.6-.4l-1.9-.9c-.3-.1-.5-.1-.7.1l-.9 1.1c-.2.2-.3.2-.6.1-.3-.1-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.5-.6c.1-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.1Z"/>
  </svg>;
}
