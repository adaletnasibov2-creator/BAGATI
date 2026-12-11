/**
 * STORE-FRONT-1: local brand marks (inline SVG, no external file, font or script). Decorative: the button or link
 * around them carries the text or aria-label. WhatsApp green is the brand colour #25D366.
 */
type IconProps = { size?: number; className?: string };

export const WHATSAPP_GREEN = "#25D366";

/** A green chat bubble with a white handset. */
export function WhatsAppMark({ size = 20, className }: IconProps) {
  return <svg data-brand-icon="whatsapp" aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" className={className}>
    <path fill={WHATSAPP_GREEN} d="M12 2.5a9.5 9.5 0 0 0-8.2 14.3L2.5 21.5l4.8-1.3A9.5 9.5 0 1 0 12 2.5Z"/>
    <path fill="#FFFFFF" d="M9.1 7.3c-.2-.5-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.2 5 4.4 2.5 1 3 .8 3.5.7.5 0 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.6-.4l-1.9-.9c-.3-.1-.5-.1-.7.1l-.9 1.1c-.2.2-.3.2-.6.1-.3-.1-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.5-.6c.1-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.1Z"/>
  </svg>;
}
