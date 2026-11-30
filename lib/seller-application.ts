/**
 * Seller application rules (Variant B): pure, no database, unit-tested.
 * A customer applies, the role stays CUSTOMER, and only an admin approval turns the account into a seller.
 */
import { z } from "zod";
import { AZ_PHONE_ERROR, normalizeAzPhone } from "@/lib/az-phone";
import { parseVoen } from "@/lib/voen";

/** Same values as the SellerType enum; kept here so this module stays free of Prisma imports (used by client forms). */
const sellerTypes = ["INDIVIDUAL_ENTREPRENEUR", "REGISTERED_COMPANY"] as const;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const SELLER_APPLICATION_RULES = {
  /** Wait after a REJECTED or WITHDRAWN application before the next one. Code default; the settings engine may override. */
  reapplyWaitMs: 24 * HOUR_MS,
  /** At most `maxPerWindow` customer applications in any rolling `windowMs` (fixed 30 days). maxPerWindow is the code default. */
  windowMs: 30 * DAY_MS,
  maxPerWindow: 3,
  applicantNoteMax: 1000,
  adminNoteMax: 1000,
  rejectionReasonMin: 10,
  rejectionReasonMax: 500,
  /** SELLER-APPLY-1: "İşiniz haqqında qısa yazın" (required on new applications; trimmed length). */
  businessDescriptionMin: 20,
  businessDescriptionMax: 500,
  bodyBytes: 8 * 1024,
} as const;

/**
 * SELLER-APPLY-1 (owner-approved texts, 2026-11-30): what the applicant sells. The category must be an ACTIVE
 * TOP-LEVEL category; the schema checks only the id's shape, the service checks the category in the database.
 */
export const SELLER_APPLICATION_BUSINESS_TEXT = {
  categoryLabel: "Nə satırsınız?",
  categoryPlaceholder: "Kateqoriya seçin",
  descriptionLabel: "İşiniz haqqında qısa yazın",
  descriptionHint: "Hansı məhsulları satırsınız və necə işləyirsiniz? (ən azı 20 simvol)",
  categoryError: "Kateqoriya seçin.",
  descriptionError: "İşiniz haqqında ən azı 20 simvol yazın.",
  adminCategory: "Satış kateqoriyası",
  adminDescription: "İş haqqında",
} as const;

/** Per-user request limit on the application endpoints (in addition to the reapply rules). */
export const SELLER_APPLICATION_RATE_LIMIT = { limit: 20, windowMs: HOUR_MS } as const;
export const SELLER_APPLICATION_PROCESS_RATE_LIMIT = { limit: 300, windowMs: 15 * 60 * 1000 } as const;
/** Per client IP, only when a trusted Cloudflare client IP exists. Higher than per user: several customers can share one IP. */
export const SELLER_APPLICATION_IP_RATE_LIMIT = { limit: 60, windowMs: HOUR_MS } as const;

/**
 * Limits an admin can change in the settings engine (limits.sellerApplication.*). The 30-day window and the
 * process-wide limit stay fixed in code. The defaults below are today's values and the registry defaults.
 */
export type SellerApplicationLimits = { reapplyWaitHours: number; maxPer30Days: number; perUserPerHour: number; perIpPerHour: number };
export const DEFAULT_SELLER_APPLICATION_LIMITS: SellerApplicationLimits = {
  reapplyWaitHours: SELLER_APPLICATION_RULES.reapplyWaitMs / HOUR_MS,
  maxPer30Days: SELLER_APPLICATION_RULES.maxPerWindow,
  perUserPerHour: SELLER_APPLICATION_RATE_LIMIT.limit,
  perIpPerHour: SELLER_APPLICATION_IP_RATE_LIMIT.limit,
};

/** Rules used by reapplyDecision. */
export type ReapplyRules = { reapplyWaitMs: number; maxPerWindow: number; windowMs: number };
export function reapplyRulesFrom(limits: SellerApplicationLimits): ReapplyRules {
  return { reapplyWaitMs: limits.reapplyWaitHours * HOUR_MS, maxPerWindow: limits.maxPer30Days, windowMs: SELLER_APPLICATION_RULES.windowMs };
}

/** Customer-facing texts that mention the configured numbers. Built here so no page hardcodes them. */
export function sellerApplicationLimitTexts(limits: SellerApplicationLimits) {
  return {
    waitRule: `Rədd edilmiş və ya geri götürülmüş müraciətdən sonra ${limits.reapplyWaitHours} saat gözləmək lazımdır.`,
    limitReached: `Son 30 gündə ${limits.maxPer30Days} müraciət göndərmisiniz.`,
    withdrawConfirm: `Müraciəti geri götürsəniz, yeni müraciəti ən tezi ${limits.reapplyWaitHours} saat sonra göndərə bilərsiniz. Davam edilsin?`,
  };
}

/**
 * Rate-limit buckets for one applicant request: always the user; the client IP only when a trusted one exists.
 * `keyFor` must be a keyed hash (authRateLimitKey: HMAC-SHA256 with SESSION_SECRET), so the raw IP is never stored.
 */
export function applicantRateLimitBuckets(userId: string, clientIp: string | null, keyFor: (identity: string) => string, limits: SellerApplicationLimits = DEFAULT_SELLER_APPLICATION_LIMITS) {
  return [
    { kind: "user" as const, key: keyFor(`user:${userId}`), limit: limits.perUserPerHour, windowMs: SELLER_APPLICATION_RATE_LIMIT.windowMs },
    ...(clientIp ? [{ kind: "ip" as const, key: keyFor(`ip:${clientIp}`), limit: limits.perIpPerHour, windowMs: SELLER_APPLICATION_IP_RATE_LIMIT.windowMs }] : []),
  ];
}

export const SELLER_APPLICATION_STATUS_LABELS = {
  PENDING: "Yoxlanılır",
  APPROVED: "Təsdiqlənib",
  REJECTED: "Rədd edilib",
  WITHDRAWN: "Geri götürülüb",
} as const;
export type SellerApplicationStatus = keyof typeof SELLER_APPLICATION_STATUS_LABELS;
export const SELLER_APPLICATION_STATUSES = Object.keys(SELLER_APPLICATION_STATUS_LABELS) as SellerApplicationStatus[];

export const SELLER_APPLICATION_SOURCE_LABELS = { SELF: "Müştəri müraciəti", ADMIN: "Admin yaradıb", LEGACY: "Köhnə satıcı" } as const;
export const SELLER_TYPE_LABELS = { INDIVIDUAL_ENTREPRENEUR: "Fərdi sahibkar", REGISTERED_COMPANY: "Qeydiyyatdan keçmiş şirkət" } as const;

export const SELLER_APPLICATION_MESSAGES = {
  signIn: "Satıcı müraciəti üçün təsdiqlənmiş müştəri hesabı ilə daxil olun.",
  invalid: "Məlumatları yoxlayın.",
  open: "Sizin artıq yoxlamada olan müraciətiniz var.",
  wait: "Yeni müraciəti bir az sonra göndərə bilərsiniz.",
  limit: "Son 30 gündə müraciət limitinə çatmısınız.",
  rateLimited: "Çox sayda sorğu göndərildi. Bir az sonra yenidən cəhd edin.",
  accountChanged: "Hesabın statusu dəyişib. Səhifəni yeniləyin.",
  notPending: "Bu müraciət artıq yoxlamada deyil.",
  notFound: "Müraciət tapılmadı.",
  unavailable: "Əməliyyatı indi tamamlamaq mümkün olmadı. Bir az sonra yenidən cəhd edin.",
  submitted: "Müraciətiniz qəbul edildi. Admin yoxlamasından sonra hesabınız satıcı hesabına çevriləcək.",
  withdrawn: "Müraciətiniz geri götürüldü.",
  voen: "VÖEN 10 rəqəmdən ibarət olmalıdır.",
  legalAddress: "Qeydiyyatdan keçmiş şirkət üçün hüquqi ünvan tələb olunur.",
  sellerTerms: "Müraciəti göndərmək üçün Satıcı şərtləri ilə razılığınızı təsdiqləyin.",
} as const;

/** Digits only; null when nothing is left. "12 345-678 90" → "1234567890". */
export function normalizeVoen(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits ? digits : null;
}

/** New or changed VÖEN: the shared format rule (lib/voen.ts). */
export function isValidNewVoen(value: string | null | undefined): boolean {
  return parseVoen(value).ok;
}

/** For lists: only the last three digits. Full VÖEN is shown on the admin detail page only. */
export function maskVoen(value: string | null | undefined): string {
  const digits = normalizeVoen(value);
  if (!digits) return "—";
  return `${"•".repeat(Math.max(0, digits.length - 3))}${digits.slice(-3)}`;
}

/**
 * VÖEN for every NEW seller (customer application and admin-created seller): lib/voen.ts rules (spaces removed,
 * exactly 10 digits, last digit 1 or 2), stored as digits. Older stored values are not re-validated.
 */
export const newVoenSchema = z.string().max(40).transform((value, context) => {
  const parsed = parseVoen(value);
  if (!parsed.ok) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error });
    return z.NEVER;
  }
  return parsed.voen;
});

const optionalText = (max: number) => z.union([z.string(), z.null(), z.undefined()])
  .transform((value) => (typeof value === "string" && value.trim() ? value.trim() : null))
  .refine((value) => value === null || value.length <= max, { message: `Ən çox ${max} simvol.` });

export const sellerApplicationInputSchema = z.object({
  displayName: z.string().trim().min(2, "Satıcı adı ən azı 2 simvol olmalıdır.").max(120),
  phone: z.string().transform((value, context) => {
    const normalized = normalizeAzPhone(value);
    if (!normalized) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: AZ_PHONE_ERROR });
      return z.NEVER;
    }
    return normalized.e164;
  }),
  sellerType: z.enum(sellerTypes),
  legalName: z.string().trim().min(2, "Hüquqi adı yazın.").max(200),
  voen: newVoenSchema,
  legalAddress: optionalText(300),
  plannedStoreName: optionalText(120),
  applicantNote: optionalText(SELLER_APPLICATION_RULES.applicantNoteMax),
  /** SELLER-APPLY-1: id of an active top-level category (checked against the database in submitSellerApplication). */
  businessCategoryId: z.unknown().transform((value, context) => {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value.trim())) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: SELLER_APPLICATION_BUSINESS_TEXT.categoryError });
      return z.NEVER;
    }
    return value.trim();
  }),
  /** SELLER-APPLY-1: what the applicant does and sells, trimmed, 20 to 500 characters. */
  businessDescription: z.unknown().transform((value, context) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (text.length < SELLER_APPLICATION_RULES.businessDescriptionMin) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: SELLER_APPLICATION_BUSINESS_TEXT.descriptionError });
      return z.NEVER;
    }
    if (text.length > SELLER_APPLICATION_RULES.businessDescriptionMax) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: `Ən çox ${SELLER_APPLICATION_RULES.businessDescriptionMax} simvol.` });
      return z.NEVER;
    }
    return text;
  }),
  /** The /vendor/apply checkbox; recorded as SELLER_APPLICATION with the application id (lib/seller-application-service.ts). */
  acceptSellerTerms: z.literal(true),
}).strict().superRefine((data, context) => {
  if (data.sellerType === "REGISTERED_COMPANY" && !data.legalAddress) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["legalAddress"], message: SELLER_APPLICATION_MESSAGES.legalAddress });
  }
});
export type SellerApplicationInput = z.infer<typeof sellerApplicationInputSchema>;

/** First human-readable message of a failed parse, for the form. */
export function sellerApplicationIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return SELLER_APPLICATION_MESSAGES.invalid;
  if (issue.code === "unrecognized_keys") return SELLER_APPLICATION_MESSAGES.invalid;
  if (issue.path[0] === "acceptSellerTerms") return SELLER_APPLICATION_MESSAGES.sellerTerms;
  return issue.code === "custom" || issue.code === "too_small" ? issue.message : SELLER_APPLICATION_MESSAGES.invalid;
}

export const sellerApplicationReviewSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    confirmDuplicateVoen: z.boolean().optional().default(false),
    adminNote: optionalText(SELLER_APPLICATION_RULES.adminNoteMax),
  }).strict(),
  z.object({
    action: z.literal("reject"),
    reason: z.string().trim()
      .min(SELLER_APPLICATION_RULES.rejectionReasonMin, `Səbəb ən azı ${SELLER_APPLICATION_RULES.rejectionReasonMin} simvol olmalıdır.`)
      .max(SELLER_APPLICATION_RULES.rejectionReasonMax, `Səbəb ən çox ${SELLER_APPLICATION_RULES.rejectionReasonMax} simvol ola bilər.`),
    adminNote: optionalText(SELLER_APPLICATION_RULES.adminNoteMax),
  }).strict(),
]);
export type SellerApplicationReview = z.infer<typeof sellerApplicationReviewSchema>;

export type ApplicationHistoryItem = {
  status: SellerApplicationStatus;
  source: "SELF" | "ADMIN" | "LEGACY";
  createdAt: Date;
  reviewedAt: Date | null;
  withdrawnAt: Date | null;
};

export type ReapplyDecision =
  | { allowed: true }
  | { allowed: false; reason: "OPEN" | "APPROVED" }
  | { allowed: false; reason: "WAIT" | "LIMIT"; nextAllowedAt: Date };

/**
 * May this customer submit a new application now? Pure; the rules are injected (settings engine), defaulting
 * to today's values:
 *  - never while one is PENDING (the database enforces this too) or after an approval;
 *  - `reapplyWaitMs` after the last REJECTED or WITHDRAWN application (default 24 hours);
 *  - at most `maxPerWindow` customer applications in any rolling `windowMs` (default 3 in 30 days).
 * When both waits apply, the later time is returned.
 */
export function reapplyDecision(history: ApplicationHistoryItem[], now: Date, rules: ReapplyRules = reapplyRulesFrom(DEFAULT_SELLER_APPLICATION_LIMITS)): ReapplyDecision {
  if (history.some((item) => item.status === "PENDING")) return { allowed: false, reason: "OPEN" };
  if (history.some((item) => item.status === "APPROVED")) return { allowed: false, reason: "APPROVED" };
  const blocks: { reason: "WAIT" | "LIMIT"; at: number }[] = [];

  const closedAt = history
    .map((item) => item.status === "REJECTED" ? item.reviewedAt : item.status === "WITHDRAWN" ? item.withdrawnAt : null)
    .filter((value): value is Date => value instanceof Date)
    .map((value) => value.getTime());
  if (closedAt.length) {
    const waitUntil = Math.max(...closedAt) + rules.reapplyWaitMs;
    if (waitUntil > now.getTime()) blocks.push({ reason: "WAIT", at: waitUntil });
  }

  const windowStart = now.getTime() - rules.windowMs;
  const recent = history
    .filter((item) => item.source === "SELF" && item.createdAt.getTime() > windowStart)
    .map((item) => item.createdAt.getTime())
    .sort((a, b) => a - b);
  if (recent.length >= rules.maxPerWindow) {
    // Allowed again once only maxPerWindow - 1 applications remain inside the window.
    const oldestThatMustExpire = recent[recent.length - rules.maxPerWindow];
    blocks.push({ reason: "LIMIT", at: oldestThatMustExpire + rules.windowMs });
  }

  if (!blocks.length) return { allowed: true };
  const latest = blocks.reduce((a, b) => (b.at > a.at ? b : a));
  return { allowed: false, reason: latest.reason, nextAllowedAt: new Date(latest.at) };
}

export function reapplyMessage(decision: ReapplyDecision): string {
  if (decision.allowed) return "";
  if (decision.reason === "OPEN") return SELLER_APPLICATION_MESSAGES.open;
  if (decision.reason === "APPROVED") return SELLER_APPLICATION_MESSAGES.accountChanged;
  return decision.reason === "WAIT" ? SELLER_APPLICATION_MESSAGES.wait : SELLER_APPLICATION_MESSAGES.limit;
}

/** Only a PENDING application can be withdrawn, approved or rejected. */
export function isOpenApplication(status: SellerApplicationStatus): boolean {
  return status === "PENDING";
}
