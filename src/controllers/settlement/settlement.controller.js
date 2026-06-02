import { asyncHandler } from "../../utils/asyncHandler.js";
import ApiResponse from "../../utils/ApiResponse.js";
import { settlementService } from "../../services/settlement.service.js";
import {
  initiateSettlementSchema,
  updateDeductionsSchema,
  settlementRespondSchema,
  sendSettlementToTenantSchema,
  requestAdminPermissionSchema,
} from "../../validation/settlement.validation.js";

import { CLOSED_SETTLEMENT_STATUSES } from "../../models/Settlement.model.js";

const isClosedStatus = (status) => CLOSED_SETTLEMENT_STATUSES.includes(status);

// ─── POST /api/settlement/initiate ───────────────────────────────────
export const initiateSettlement = asyncHandler(async (req, res) => {
  const { error } = initiateSettlementSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const deductions = req.body.deductions?.map(d => ({
    remark: d.remark || d.reason || "",
    amount: d.amount
  }));

  const settlement = await settlementService.initiateSettlement({
    assignmentId: req.body.assignmentId,
    deductions,
    user: req.user,
    userType: req.userType,
  });

  return res.status(201).json(ApiResponse.success(settlement, "Settlement initiated successfully."));
});

// ─── PATCH /api/settlement/:id/deductions ────────────────────────────
export const updateDeductions = asyncHandler(async (req, res) => {
  const { error } = updateDeductionsSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const deductions = req.body.deductions?.map(d => ({
    remark: d.remark || d.reason || "",
    amount: d.amount
  }));

  const settlement = await settlementService.updateDeductions({
    settlementId: req.params.id,
    deductions,
    user: req.user,
    userType: req.userType,
  });

  return res.status(200).json(ApiResponse.success(settlement, "Deductions updated successfully."));
});

// ─── GET /api/settlement/:id ──────────────────────────────────────────
export const getSettlement = asyncHandler(async (req, res) => {
  const settlement = await settlementService.getSettlementDetails({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  const data = {
    ...settlement.toObject(),
    isComplete: isClosedStatus(settlement.status),
  };

  return res.status(200).json(ApiResponse.success(data, "Settlement details retrieved successfully."));
});

// ─── POST /api/settlement/:id/respond (Tenant) ───────────────────────
export const respondSettlement = asyncHandler(async (req, res) => {
  const { error } = settlementRespondSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const { action, reason } = req.body;
  const { settlement, supportPhone } = await settlementService.respondSettlement({
    settlementId: req.params.id,
    action,
    reason,
    user: req.user,
    userType: req.userType,
  });

  return res.status(200).json(
    ApiResponse.success(
      {
        settlementId: settlement._id,
        tenantId: settlement.tenantId,
        flatId: settlement.flatId,
        assignmentId: settlement.assignmentId,
        advanceAmount: settlement.advanceAmount,
        totalDeductions: settlement.totalDeductions,
        finalAmount: settlement.finalAmount,
        status: settlement.status,
        tenantRejectionReason: settlement.tenantRejectionReason,
        supportPhone: action === "reject" ? supportPhone : null,
      },
      action === "accept" ? "Settlement accepted successfully." : "Settlement rejected successfully."
    )
  );
});

// ─── Legacy: POST /api/settlement/:id/confirm ────────────────────────
export const confirmSettlement = asyncHandler(async (req, res) => {
  const settlement = await settlementService.confirmSettlement({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res.status(200).json(
    ApiResponse.success(
      {
        settlementId: settlement._id,
        tenantId: settlement.tenantId,
        flatId: settlement.flatId,
        assignmentId: settlement.assignmentId,
        advanceAmount: settlement.advanceAmount,
        totalDeductions: settlement.totalDeductions,
        finalAmount: settlement.finalAmount,
        status: settlement.status,
      },
      "Settlement confirmed successfully."
    )
  );
});

// ─── Legacy: POST /api/settlement/:id/reject ─────────────────────────
export const rejectSettlement = asyncHandler(async (req, res) => {
  const { reason } = req.body;
  if (!reason?.trim()) {
    return res.status(400).json(ApiResponse.error("Reason is required for rejection."));
  }

  const { settlement, supportPhone } = await settlementService.rejectSettlement({
    settlementId: req.params.id,
    reason,
    user: req.user,
    userType: req.userType,
  });

  return res.status(200).json(
    ApiResponse.success(
      {
        settlementId: settlement._id,
        tenantId: settlement.tenantId,
        flatId: settlement.flatId,
        assignmentId: settlement.assignmentId,
        advanceAmount: settlement.advanceAmount,
        totalDeductions: settlement.totalDeductions,
        finalAmount: settlement.finalAmount,
        status: settlement.status,
        tenantRejectionReason: settlement.tenantRejectionReason,
        supportPhone,
      },
      "Settlement rejected successfully."
    )
  );
});

// ─── POST /api/settlement/:id/send-to-admin ──────────────────────────
export const sendSettlementToAdmin = asyncHandler(async (req, res) => {
  const settlement = await settlementService.sendSettlementToAdmin({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Settlement escalated to admin successfully."));
});

// ─── POST /api/settlement/:id/send-to-tenant (Admin) ─────────────────
export const sendSettlementToTenantByAdmin = asyncHandler(async (req, res) => {
  const { error } = sendSettlementToTenantSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const settlement = await settlementService.sendSettlementToTenantByAdmin({
    settlementId: req.params.id,
    tenantResponseDueAt: req.body.tenantResponseDueAt,
    hours: req.body.hours,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Settlement sent to tenant by admin successfully."));
});

// ─── POST /api/settlement/:id/admin-resolve (Admin) ──────────────────
export const resolveSettlementByAdmin = asyncHandler(async (req, res) => {
  const settlement = await settlementService.resolveSettlementByAdmin({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Settlement manually resolved by admin successfully."));
});

// ─── POST /api/settlement/:id/resend-to-tenant ──────────────────────
export const resendSettlementToTenant = asyncHandler(async (req, res) => {
  const settlement = await settlementService.resendSettlementToTenant({
    settlementId: req.params.id,
    deductions: req.body?.deductions,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Updated settlement resent to tenant successfully."));
});

// ─── GET /api/settlement/flat/:flatId/active ─────────────────────────
export const getActiveSettlementByFlat = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await settlementService.getActiveSettlementByFlat({
    flatId: req.params.flatId,
    user: req.user,
    userType: req.userType,
    page,
    limit,
  });

  return res
    .status(200)
    .json(ApiResponse.success(result.data, "Active settlement retrieved successfully.", result.meta));
});

// ─── GET /api/settlement/flat/:flatId ────────────────────────────────
export const getSettlementsByFlat = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await settlementService.getSettlementsByFlat({
    flatId: req.params.flatId,
    user: req.user,
    userType: req.userType,
    page,
    limit,
  });

  const data = result.data.map((item) => ({
    ...item.toObject(),
    isComplete: isClosedStatus(item.status),
  }));

  return res
    .status(200)
    .json(ApiResponse.success(data, "Settlements list retrieved successfully.", result.meta));
});

// ─── GET /api/settlement/assignment/:assignmentId ──────────────────────
export const getSettlementsByAssignment = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;
  const filter = req.query.filter || "all"; // "all" | "complete" | "active" | "reject"

  const result = await settlementService.getSettlementsByAssignment({
    assignmentId: req.params.assignmentId,
    filter,
    user: req.user,
    userType: req.userType,
    page,
    limit,
  });

  const data = result.data.map((item) => ({
    ...item.toObject(),
    isComplete: isClosedStatus(item.status),
  }));

  return res
    .status(200)
    .json(ApiResponse.success(data, "Settlements list retrieved successfully.", result.meta));
});

// ─── GET /api/settlement/my/:flatId/active ───────────────────────────
export const getMyActiveSettlements = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await settlementService.getMyActiveSettlements({
    flatId: req.params.flatId,
    user: req.user,
    page,
    limit,
  });

  return res
    .status(200)
    .json(ApiResponse.success(result.data, "Your active settlements retrieved successfully.", result.meta));
});

// ─── GET /api/settlement/my/:flatId/complete ─────────────────────────
export const getMyCompletedSettlements = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await settlementService.getMyCompletedSettlements({
    flatId: req.params.flatId,
    user: req.user,
    page,
    limit,
  });

  return res
    .status(200)
    .json(ApiResponse.success(result.data, "Your completed settlements retrieved successfully.", result.meta));
});

// ─── GET /api/settlement/my/completed ─────────────────────────────────
export const getMyAllCompletedSettlements = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await settlementService.getMyAllCompletedSettlements({
    user: req.user,
    page,
    limit,
  });

  return res
    .status(200)
    .json(ApiResponse.success(result.data, "Your completed settlements retrieved successfully.", result.meta));
});

// ─── GET /api/settlement/admin/escalated ──────────────────────────────
export const getEscalatedSettlementsForAdmin = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;
  const filter = req.query.filter || "active"; // "new" | "active" | "completed" | "all"

  const result = await settlementService.getEscalatedSettlementsForAdmin({
    user: req.user,
    userType: req.userType,
    filter,
    page,
    limit,
  });

  return res
    .status(200)
    .json(ApiResponse.success(result.data, "Escalated settlements retrieved successfully.", result.meta));
});

// ─── POST /api/settlement/:id/request-permission ─────────────────────
export const requestAdminPermission = asyncHandler(async (req, res) => {
  const { error } = requestAdminPermissionSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const { reason } = req.body;

  const settlement = await settlementService.requestAdminPermission({
    settlementId: req.params.id,
    reason,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Admin permission to complete settlement requested successfully."));
});

// ─── POST /api/settlement/:id/grant-permission ───────────────────────
export const grantCompletionPermission = asyncHandler(async (req, res) => {
  const settlement = await settlementService.grantCompletionPermission({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Completion permission granted to owner successfully."));
});

// ─── POST /api/settlement/:id/owner-complete ─────────────────────────
export const ownerCompleteSettlement = asyncHandler(async (req, res) => {
  const settlement = await settlementService.ownerCompleteSettlement({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Settlement completed by owner successfully."));
});
