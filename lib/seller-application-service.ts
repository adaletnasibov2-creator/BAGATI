/**
 * Database side of seller applications. Every function takes the Prisma client (or a transaction) so it can be
 * exercised against the isolated verify database. Routes stay thin: CSRF, auth, body, then one call here.
 */
import type { Prisma, SellerType } from "@prisma/client";
import { claimVoenForUser, findDuplicateVoen } from "@/lib/voen-uniqueness";
import { normalizeVoen, reapplyDecision, type ReapplyRules, type SellerApplicationInput } from "@/lib/seller-application";
import { recordAcceptance } from "@/lib/legal-acceptance";
import { adminSearchContains } from "@/lib/admin-list-where";
import { absoluteSiteUrl } from "@/lib/category-seo";
import { SELLER_PANEL_PATH } from "@/lib/email-templates";

/**
 * Records a seller created directly by an admin as an APPROVED application with source ADMIN.
 * Runs inside the caller's transaction so the user, the profile and this row commit together.
 * ADMIN rows are exempt from the 10-digit VÖEN rule (database CHECK applies to SELF rows only).
 */
export async function recordAdminCreatedSeller(tx: Prisma.TransactionClient, input: {
  userId: string;
  vendorProfileId: string;
  adminId: string;
  displayName: string;
  phone: string | null;
  sellerType: SellerType;
  legalName: string;
  voen: string;
  legalAddress: string | null;
  storeName: string;
  now: Date;
}) {
  return tx.vendorApplication.create({
    data: {
      userId: input.userId,
      status: "APPROVED",
      source: "ADMIN",
      displayName: input.displayName,
      phone: input.phone,
      sellerType: input.sellerType,
      legalName: input.legalName,
      voen: input.voen,
      voenNormalized: normalizeVoen(input.voen),
      legalAddress: input.legalAddress,
      plannedStoreName: input.storeName,
      vendorProfileId: input.vendorProfileId,
      reviewedById: input.adminId,
      reviewedAt: input.now,
    },
    select: { id: true },
  });
}

export type SellerApplicationErrorCode =
  | "NOT_FOUND"
  | "NOT_PENDING"
  | "ACCOUNT_CHANGED"
  | "DUPLICATE_VOEN"
  | "OPEN"
  | "APPROVED"
  | "WAIT"
  | "LIMIT"
  | "CATEGORY";

export class SellerApplicationError extends Error {
  constructor(public readonly code: SellerApplicationErrorCode, public readonly detail: Record<string, unknown> = {}) {
    super(code);
    this.name = "SellerApplicationError";
  }
}

// The VÖEN duplicate lookup lives in lib/voen-uniqueness.ts (one VÖEN per seller account); re-exported for callers.
export { findDuplicateVoen, hasDuplicateVoen, type DuplicateVoenMatches } from "@/lib/voen-uniqueness";

export type TransactionRunner = { $transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> };
export type OutboxEnqueue = (tx: Prisma.TransactionClient, email: { eventKey: string; recipient: string; template: "SELLER_APPLICATION_SUBMITTED" | "SELLER_APPLICATION_APPROVED" | "SELLER_APPLICATION_REJECTED"; payload: Record<string, string> }) => Promise<void>;

/** Locks the application row for the rest of the transaction; concurrent reviews and withdrawals wait here. */
async function lockApplication(tx: Prisma.TransactionClient, applicationId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "VendorApplication" WHERE "id" = ${applicationId} FOR UPDATE`;
  if (!rows.length) throw new SellerApplicationError("NOT_FOUND");
}

/**
 * Admin approval, all in ONE transaction: role CUSTOMER -> VENDOR, VendorProfile from the application,
 * APPROVED with reviewer, audit entry and the queued e-mail. Any failure rolls everything back.
 * The applicant's existing sessions keep working: the role is read from the database on every request.
 */
export async function approveSellerApplication(db: TransactionRunner, input: {
  applicationId: string;
  adminId: string;
  adminNote: string | null;
  enqueue: OutboxEnqueue;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    await lockApplication(tx, input.applicationId);
    const application = await tx.vendorApplication.findUniqueOrThrow({
      where: { id: input.applicationId },
      include: { user: { select: { id: true, email: true, role: true, isActive: true, emailVerifiedAt: true } } },
    });
    if (application.status !== "PENDING") throw new SellerApplicationError("NOT_PENDING", { status: application.status });
    const { user } = application;
    if (user.role !== "CUSTOMER" || !user.isActive || !user.emailVerifiedAt) throw new SellerApplicationError("ACCOUNT_CHANGED");

    // One VÖEN per seller account: a VÖEN already used by another seller or another open application blocks approval.
    if (application.voenNormalized && !await claimVoenForUser(tx, { voenDigits: application.voenNormalized, userId: user.id, applicationId: application.id })) {
      const duplicates = await findDuplicateVoen(tx, { applicationId: application.id, userId: user.id, voenNormalized: application.voenNormalized });
      throw new SellerApplicationError("DUPLICATE_VOEN", { profiles: duplicates.profiles.length, applications: duplicates.applications.length });
    }

    // The only self-service path to the VENDOR role. Guarded by the current role so a stale request cannot re-promote.
    const promoted = await tx.user.updateMany({ where: { id: user.id, role: "CUSTOMER", isActive: true }, data: { role: "VENDOR" } });
    if (promoted.count !== 1) throw new SellerApplicationError("ACCOUNT_CHANGED");

    const profileData = {
      displayName: application.displayName,
      phone: application.phone,
      sellerType: application.sellerType,
      legalName: application.legalName,
      voen: application.voen,
      legalAddress: application.legalAddress,
    };
    const existing = await tx.vendorProfile.findUnique({ where: { userId: user.id }, select: { id: true } });
    const profile = existing
      ? await tx.vendorProfile.update({ where: { id: existing.id }, data: profileData, select: { id: true } })
      : await tx.vendorProfile.create({ data: { userId: user.id, ...profileData }, select: { id: true } });
    // Same rule as a seller editing legal details: stores of an older profile need a new legal review.
    if (existing) await tx.store.updateMany({ where: { vendorId: existing.id }, data: { legalInfoApproved: false } });

    await tx.vendorApplication.update({
      where: { id: application.id },
      data: {
        status: "APPROVED",
        openUserId: null,
        reviewedById: input.adminId,
        reviewedAt: now,
        vendorProfileId: profile.id,
        adminNote: input.adminNote,
        duplicateVoenConfirmed: false,
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.adminId,
        action: "SELLER_APPLICATION_APPROVED",
        entityType: "VendorApplication",
        entityId: application.id,
        // Ids and flags only: no VÖEN, phone, address or notes in audit metadata.
        metadata: {
          applicantUserId: user.id,
          vendorProfileId: profile.id,
          profileExisted: Boolean(existing),
          sellerType: application.sellerType,
          hasDuplicateVoen: false,
          duplicateVoenConfirmed: false,
        },
      },
    });
    await input.enqueue(tx, {
      eventKey: `seller-application-approved:${application.id}`,
      recipient: user.email,
      template: "SELLER_APPLICATION_APPROVED",
      // RETURNS-CLEANUP-1: the same panel link as the store approval e-mail (fixed path, server base URL only).
      payload: { displayName: application.displayName, panelUrl: absoluteSiteUrl(SELLER_PANEL_PATH) ?? "" },
    });
    return { applicationId: application.id, userId: user.id, vendorProfileId: profile.id, duplicateVoenConfirmed: false };
  });
}

/** Admin rejection: REJECTED with a reason the applicant sees, audit entry, queued e-mail. The role stays CUSTOMER. */
export async function rejectSellerApplication(db: TransactionRunner, input: {
  applicationId: string;
  adminId: string;
  reason: string;
  adminNote: string | null;
  enqueue: OutboxEnqueue;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    await lockApplication(tx, input.applicationId);
    const application = await tx.vendorApplication.findUniqueOrThrow({
      where: { id: input.applicationId },
      select: { id: true, status: true, userId: true, displayName: true, user: { select: { email: true } } },
    });
    if (application.status !== "PENDING") throw new SellerApplicationError("NOT_PENDING", { status: application.status });
    await tx.vendorApplication.update({
      where: { id: application.id },
      data: { status: "REJECTED", openUserId: null, rejectionReason: input.reason, adminNote: input.adminNote, reviewedById: input.adminId, reviewedAt: now },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.adminId,
        action: "SELLER_APPLICATION_REJECTED",
        entityType: "VendorApplication",
        entityId: application.id,
        metadata: { applicantUserId: application.userId, reasonLength: input.reason.length },
      },
    });
    await input.enqueue(tx, {
      eventKey: `seller-application-rejected:${application.id}`,
      recipient: application.user.email,
      template: "SELLER_APPLICATION_REJECTED",
      payload: { displayName: application.displayName, reason: input.reason },
    });
    return { applicationId: application.id, userId: application.userId };
  });
}

export const SELLER_APPLICATION_PAGE_SIZE = 25;

export type SellerApplicationListFilters = { status: "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN" | "ALL"; q: string };

/** The list filter (ADMIN-POWER-1: shared with the list's CSV export, unchanged). */
export function sellerApplicationListWhere(filters: SellerApplicationListFilters): Prisma.VendorApplicationWhereInput {
  const q = filters.q.trim().slice(0, 100);
  const digits = normalizeVoen(q);
  return {
    ...(filters.status === "ALL" ? {} : { status: filters.status }),
    ...(q ? {
      OR: [
        { displayName: adminSearchContains(q) },
        { legalName: adminSearchContains(q) },
        { user: { email: adminSearchContains(q) } },
        ...(digits && digits.length >= 3 ? [{ voenNormalized: { contains: digits } }] : []),
      ],
    } : {}),
  };
}

/** Oldest first while pending (the queue), otherwise newest first. */
export function sellerApplicationListOrder(filters: SellerApplicationListFilters): Prisma.VendorApplicationOrderByWithRelationInput {
  return filters.status === "PENDING" ? { createdAt: "asc" } : { createdAt: "desc" };
}

/** Admin queue: newest first within the chosen status; search by name, legal name, VÖEN digits or e-mail. */
export async function listSellerApplications(db: Prisma.TransactionClient, filters: SellerApplicationListFilters, page: number) {
  const where = sellerApplicationListWhere(filters);
  const [rows, total] = await Promise.all([
    db.vendorApplication.findMany({
      where,
      orderBy: sellerApplicationListOrder(filters),
      skip: (page - 1) * SELLER_APPLICATION_PAGE_SIZE,
      take: SELLER_APPLICATION_PAGE_SIZE,
      select: {
        id: true, status: true, source: true, displayName: true, sellerType: true, voenNormalized: true, createdAt: true, reviewedAt: true, userId: true, businessCategoryName: true,
        user: { select: { email: true } },
      },
    }),
    db.vendorApplication.count({ where }),
  ]);
  const duplicates = await duplicateVoenFlags(db, rows);
  return { rows: rows.map((row) => ({ ...row, duplicateVoen: duplicates.has(row.id) })), total };
}

/** Ids of the given applications whose VÖEN also appears on another seller profile or another open application. */
export async function duplicateVoenFlags(db: Prisma.TransactionClient, rows: { id: string; userId: string; voenNormalized: string | null }[]) {
  const voens = [...new Set(rows.map((row) => row.voenNormalized).filter((value): value is string => Boolean(value)))];
  const flagged = new Set<string>();
  if (!voens.length) return flagged;
  const profiles = await db.$queryRaw<{ voen: string; userId: string }[]>`
    SELECT regexp_replace(p."voen", '[^0-9]', '', 'g') AS "voen", p."userId"
    FROM "VendorProfile" p
    WHERE p."voen" IS NOT NULL AND regexp_replace(p."voen", '[^0-9]', '', 'g') = ANY(${voens}::text[])`;
  const open = await db.vendorApplication.findMany({ where: { status: "PENDING", voenNormalized: { in: voens } }, select: { id: true, userId: true, voenNormalized: true } });
  for (const row of rows) {
    if (!row.voenNormalized) continue;
    const other = profiles.some((p) => p.voen === row.voenNormalized && p.userId !== row.userId)
      || open.some((a) => a.voenNormalized === row.voenNormalized && a.id !== row.id && a.userId !== row.userId);
    if (other) flagged.add(row.id);
  }
  return flagged;
}

const historySelect = { status: true, source: true, createdAt: true, reviewedAt: true, withdrawnAt: true } as const;

/** What the applicant sees on /vendor/apply: latest application, its history and whether a new one is allowed now. */
export async function applicantState(db: Prisma.TransactionClient, userId: string, now = new Date(), rules?: ReapplyRules) {
  const applications = await db.vendorApplication.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      ...historySelect, id: true, displayName: true, phone: true, sellerType: true, legalName: true, voen: true,
      legalAddress: true, plannedStoreName: true, rejectionReason: true, businessCategoryId: true, businessDescription: true,
    },
  });
  return { latest: applications[0] ?? null, decision: reapplyDecision(applications, now, rules) };
}

/**
 * Customer submits an application. The role stays CUSTOMER. One transaction: the user row is locked so two
 * submissions of the same user run one after the other; the reapply rules are checked against the history;
 * openUserId (unique) makes a second open application impossible even outside this code.
 */
export async function submitSellerApplication(db: TransactionRunner, input: { userId: string; data: SellerApplicationInput; enqueue: OutboxEnqueue; now?: Date; rules?: ReapplyRules }) {
  const now = input.now ?? new Date();
  try {
    return await db.$transaction(async (tx) => {
      const users = await tx.$queryRaw<{ role: string; isActive: boolean; verified: boolean; email: string }[]>`
        SELECT "role"::text AS "role", "isActive", "emailVerifiedAt" IS NOT NULL AS "verified", "email"
        FROM "User" WHERE "id" = ${input.userId} FOR UPDATE`;
      const user = users[0];
      if (!user || user.role !== "CUSTOMER" || !user.isActive || !user.verified) throw new SellerApplicationError("ACCOUNT_CHANGED");
      const history = await tx.vendorApplication.findMany({ where: { userId: input.userId }, select: historySelect });
      const decision = reapplyDecision(history, now, input.rules);
      if (!decision.allowed) {
        throw new SellerApplicationError(decision.reason, "nextAllowedAt" in decision ? { nextAllowedAt: decision.nextAllowedAt.toISOString() } : {});
      }
      // SELLER-APPLY-1: the chosen category must exist, be active and be top-level (read inside the transaction).
      const category = await tx.category.findFirst({ where: { id: input.data.businessCategoryId, parentId: null, isActive: true }, select: { id: true, name: true } });
      if (!category) throw new SellerApplicationError("CATEGORY");
      const voenDigits = normalizeVoen(input.data.voen);
      if (voenDigits && !await claimVoenForUser(tx, { voenDigits, userId: input.userId })) throw new SellerApplicationError("DUPLICATE_VOEN");
      const application = await tx.vendorApplication.create({
        data: {
          userId: input.userId,
          openUserId: input.userId,
          status: "PENDING",
          source: "SELF",
          displayName: input.data.displayName,
          phone: input.data.phone,
          sellerType: input.data.sellerType,
          legalName: input.data.legalName,
          voen: input.data.voen,
          voenNormalized: normalizeVoen(input.data.voen),
          legalAddress: input.data.legalAddress,
          plannedStoreName: input.data.plannedStoreName,
          applicantNote: input.data.applicantNote,
          // Reference plus a name snapshot: the category may be renamed or removed later.
          businessCategoryId: category.id,
          businessCategoryName: category.name,
          businessDescription: input.data.businessDescription,
          createdAt: now,
        },
        select: { id: true, status: true, createdAt: true },
      });
      // The seller terms are accepted with the application (same transaction); a repeat acceptance of the same
      // version (for example a re-application) inserts nothing and keeps the first row.
      await recordAcceptance(tx, { userId: input.userId, document: "SELLER_TERMS", source: "SELLER_APPLICATION", vendorApplicationId: application.id });
      await tx.auditLog.create({
        data: {
          actorId: input.userId,
          action: "SELLER_APPLICATION_SUBMITTED",
          entityType: "VendorApplication",
          entityId: application.id,
          metadata: { sellerType: input.data.sellerType, hasPlannedStoreName: Boolean(input.data.plannedStoreName), hasApplicantNote: Boolean(input.data.applicantNote) },
        },
      });
      await input.enqueue(tx, {
        eventKey: `seller-application:${application.id}`,
        recipient: user.email,
        template: "SELLER_APPLICATION_SUBMITTED",
        payload: { displayName: input.data.displayName },
      });
      return application;
    });
  } catch (error) {
    // The unique openUserId index: another open application was committed first.
    if (isUniqueViolation(error)) throw new SellerApplicationError("OPEN");
    throw error;
  }
}

/** The applicant withdraws their own PENDING application. Audited; no e-mail. */
export async function withdrawSellerApplication(db: TransactionRunner, input: { userId: string; applicationId: string; now?: Date }) {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    await lockApplication(tx, input.applicationId);
    const application = await tx.vendorApplication.findUniqueOrThrow({ where: { id: input.applicationId }, select: { id: true, userId: true, status: true } });
    // Another user's application is reported as missing, not as forbidden.
    if (application.userId !== input.userId) throw new SellerApplicationError("NOT_FOUND");
    if (application.status !== "PENDING") throw new SellerApplicationError("NOT_PENDING", { status: application.status });
    await tx.vendorApplication.update({ where: { id: application.id }, data: { status: "WITHDRAWN", openUserId: null, withdrawnAt: now } });
    await tx.auditLog.create({
      data: { actorId: input.userId, action: "SELLER_APPLICATION_WITHDRAWN", entityType: "VendorApplication", entityId: application.id, metadata: {} },
    });
    return { applicationId: application.id };
  });
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "P2002";
}
