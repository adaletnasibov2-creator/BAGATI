/**
 * The home banner's box (DESIGN-PRO-1): one fixed height per breakpoint, so nothing moves while photos load; 164 px on phones,
 * so two whole product cards still fit the first screen of a 375 x 812 phone. In its own plain file because both the client
 * carousel and the server-rendered loading skeleton use it.
 */
export const HERO_BOX = "relative isolate h-[164px] overflow-hidden rounded-feature bg-brand-50 outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 sm:h-[320px] lg:h-[300px]";
