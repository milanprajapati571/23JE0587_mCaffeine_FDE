import { describe, expect, it } from "vitest";
import {
  canDecidePO,
  canDeletePO,
  canEditPO,
  canSubmitPO,
  canViewPO,
} from "@/lib/rbac";
import type { SessionUser } from "@/types/po";

const creator1: SessionUser = {
  id: "u-creator-1",
  username: "creator1",
  email: "creator1@pepbrands.in",
  full_name: "Aarav Mehta",
  roles: ["CREATOR"],
};

const creator2: SessionUser = {
  id: "u-creator-2",
  username: "creator2",
  email: "creator2@pepbrands.in",
  full_name: "Priya Sharma",
  roles: ["CREATOR"],
};

const approver1: SessionUser = {
  id: "u-approver-1",
  username: "approver1",
  email: "approver1@pepbrands.in",
  full_name: "Rohan Kapoor",
  roles: ["APPROVER"],
};

const lead1: SessionUser = {
  id: "u-lead-1",
  username: "lead1",
  email: "lead1@pepbrands.in",
  full_name: "Milan Prajapati",
  roles: ["CREATOR", "APPROVER"],
};

describe("Core A Server-Side RBAC & Approval Workflow Rules", () => {
  it("Rule 4: creator2 cannot view or edit creator1's PO (returns 404)", () => {
    const po = { created_by: creator1.id, status: "DRAFT" as const };
    expect(canViewPO(creator2, po)).toMatchObject({ allowed: false, statusCode: 404 });
    expect(canEditPO(creator2, po)).toMatchObject({ allowed: false, statusCode: 404 });
    expect(canSubmitPO(creator2, po)).toMatchObject({ allowed: false, statusCode: 404 });
  });

  it("Rule 4: creator can edit/submit own PO in DRAFT or REJECTED, locked in SUBMITTED or APPROVED", () => {
    expect(canEditPO(creator1, { created_by: creator1.id, status: "DRAFT" }).allowed).toBe(true);
    expect(canEditPO(creator1, { created_by: creator1.id, status: "REJECTED" }).allowed).toBe(true);
    expect(canEditPO(creator1, { created_by: creator1.id, status: "SUBMITTED" })).toMatchObject({
      allowed: false,
      statusCode: 409,
    });
    expect(canEditPO(creator1, { created_by: creator1.id, status: "APPROVED" })).toMatchObject({
      allowed: false,
      statusCode: 409,
    });
  });

  it("Rule 2: non-approvers cannot approve or reject (403)", () => {
    const po = { created_by: creator2.id, status: "SUBMITTED" as const };
    expect(canDecidePO(creator1, po)).toMatchObject({ allowed: false, statusCode: 403 });
  });

  it("Rule 3: lead1 (Creator + Approver) CANNOT approve or reject their own PO (403)", () => {
    const ownPo = { created_by: lead1.id, status: "SUBMITTED" as const };
    expect(canDecidePO(lead1, ownPo)).toMatchObject({ allowed: false, statusCode: 403 });

    // But lead1 CAN approve someone else's SUBMITTED PO
    const otherPo = { created_by: creator1.id, status: "SUBMITTED" as const };
    expect(canDecidePO(lead1, otherPo).allowed).toBe(true);
  });

  it("Rule 5: only SUBMITTED POs can be decided; double-approve returns 409", () => {
    expect(canDecidePO(approver1, { created_by: creator1.id, status: "DRAFT" })).toMatchObject({
      allowed: false,
      statusCode: 409,
    });
    expect(canDecidePO(approver1, { created_by: creator1.id, status: "APPROVED" })).toMatchObject({
      allowed: false,
      statusCode: 409,
    });
    expect(canDecidePO(approver1, { created_by: creator1.id, status: "REJECTED" })).toMatchObject({
      allowed: false,
      statusCode: 409,
    });
    expect(canDecidePO(approver1, { created_by: creator1.id, status: "SUBMITTED" }).allowed).toBe(
      true
    );
  });

  it("Rule 7: approver sees SUBMITTED/APPROVED/REJECTED POs from all creators, never other DRAFTs, and cannot edit", () => {
    expect(canViewPO(approver1, { created_by: creator1.id, status: "SUBMITTED" }).allowed).toBe(
      true
    );
    expect(canViewPO(approver1, { created_by: creator1.id, status: "DRAFT" })).toMatchObject({
      allowed: false,
      statusCode: 404,
    });
    expect(canEditPO(approver1, { created_by: creator1.id, status: "SUBMITTED" })).toMatchObject({
      allowed: false,
      statusCode: 403,
    });
  });

  it("Draft delete: only creator can delete own unsubmitted DRAFT PO", () => {
    expect(canDeletePO(creator1, { created_by: creator1.id, status: "DRAFT" }).allowed).toBe(true);
    expect(canDeletePO(creator2, { created_by: creator1.id, status: "DRAFT" })).toMatchObject({
      allowed: false,
      statusCode: 404,
    });
    expect(canDeletePO(creator1, { created_by: creator1.id, status: "SUBMITTED" })).toMatchObject({
      allowed: false,
      statusCode: 409,
    });
    expect(canDeletePO(creator1, { created_by: creator1.id, status: "REJECTED" })).toMatchObject({
      allowed: false,
      statusCode: 409,
    });
    expect(canDeletePO(creator1, { created_by: creator1.id, status: "APPROVED" })).toMatchObject({
      allowed: false,
      statusCode: 409,
    });
    expect(canDeletePO(approver1, { created_by: creator1.id, status: "SUBMITTED" })).toMatchObject({
      allowed: false,
      statusCode: 403,
    });
  });
});
