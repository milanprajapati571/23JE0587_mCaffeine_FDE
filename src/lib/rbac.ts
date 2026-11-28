import type { POStatus, SessionUser, UserRole } from "@/types/po";

export interface AuthzCheckResult {
  allowed: boolean;
  statusCode: 200 | 403 | 404 | 409;
  reason?: string;
}

export interface POAccessTarget {
  created_by: string;
  status: POStatus;
}

export function hasRole(user: SessionUser, role: UserRole): boolean {
  return user.roles.includes(role);
}

/**
 * Rule 4 & Rule 7:
 * - A Creator can open only their own POs. Opening someone else's PO returns 404
 *   (chosen over 403 to avoid confirming whether another creator's PO ID exists).
 * - An Approver can view SUBMITTED (and decided APPROVED/REJECTED) POs from all creators,
 *   plus their own POs in any status. Another creator's DRAFT remains hidden (404).
 */
export function canViewPO(user: SessionUser, po: POAccessTarget): AuthzCheckResult {
  if (po.created_by === user.id) {
    return { allowed: true, statusCode: 200 };
  }

  if (hasRole(user, "APPROVER") && po.status !== "DRAFT") {
    return { allowed: true, statusCode: 200 };
  }

  return {
    allowed: false,
    statusCode: 404,
    reason: "Purchase order not found.",
  };
}

/**
 * Rule 4 & Rule 7:
 * - Only the PO's creator can edit it (Approvers never edit PO contents -> 403).
 * - Editable only while DRAFT or REJECTED. SUBMITTED and APPROVED are locked (409).
 */
export function canEditPO(user: SessionUser, po: POAccessTarget): AuthzCheckResult {
  // First verify visibility so a creator probing another creator's ID gets 404
  const viewCheck = canViewPO(user, po);
  if (!viewCheck.allowed) {
    return viewCheck;
  }

  if (po.created_by !== user.id) {
    return {
      allowed: false,
      statusCode: 403,
      reason: "Only the PO creator can edit purchase order contents.",
    };
  }

  if (!hasRole(user, "CREATOR")) {
    return {
      allowed: false,
      statusCode: 403,
      reason: "Creator role is required to edit purchase orders.",
    };
  }

  if (po.status !== "DRAFT" && po.status !== "REJECTED") {
    return {
      allowed: false,
      statusCode: 409,
      reason: `PO is locked in ${po.status} status and cannot be edited.`,
    };
  }

  return { allowed: true, statusCode: 200 };
}

/**
 * Rule 4:
 * - Only the PO's creator can submit or resubmit it.
 * - Allowed only from DRAFT or REJECTED -> SUBMITTED.
 */
export function canSubmitPO(user: SessionUser, po: POAccessTarget): AuthzCheckResult {
  return canEditPO(user, po);
}

/**
 * Only the PO's creator can delete an unsubmitted DRAFT PO.
 * SUBMITTED, APPROVED, and REJECTED POs (which have action history) cannot be deleted.
 */
export function canDeletePO(user: SessionUser, po: POAccessTarget): AuthzCheckResult {
  const viewCheck = canViewPO(user, po);
  if (!viewCheck.allowed) {
    return viewCheck;
  }

  if (po.created_by !== user.id || !hasRole(user, "CREATOR")) {
    return {
      allowed: false,
      statusCode: 403,
      reason: "Only the PO creator can delete a draft purchase order.",
    };
  }

  if (po.status !== "DRAFT") {
    return {
      allowed: false,
      statusCode: 409,
      reason: `Only unsubmitted DRAFT POs can be deleted (current status: ${po.status}).`,
    };
  }

  return { allowed: true, statusCode: 200 };
}

/**
 * Rules 2, 3, and 5:
 * - Rule 2: Only Approvers can approve or reject (403 for anyone else).
 * - Rule 3: Nobody can approve or reject a PO they created, whatever their roles (403).
 * - Rule 5: Only a SUBMITTED PO can be approved or rejected; second approve is refused (409).
 */
export function canDecidePO(user: SessionUser, po: POAccessTarget): AuthzCheckResult {
  if (!hasRole(user, "APPROVER")) {
    return {
      allowed: false,
      statusCode: 403,
      reason: "Only users with the Approver role can approve or reject POs.",
    };
  }

  if (po.created_by === user.id) {
    return {
      allowed: false,
      statusCode: 403,
      reason: "You cannot approve or reject a Purchase Order that you created.",
    };
  }

  if (po.status !== "SUBMITTED") {
    return {
      allowed: false,
      statusCode: 409,
      reason: `Cannot decide a PO in ${po.status} status. Only SUBMITTED POs can be approved or rejected.`,
    };
  }

  return { allowed: true, statusCode: 200 };
}
