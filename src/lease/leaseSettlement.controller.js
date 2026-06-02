import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { leaseSettlementService } from "./leaseSettlement.service.js";
import {
  initiateLeaseSettlementSchema,
  updateLeaseDeductionsSchema,
  leaseSettlementRespondSchema,
  sendLeaseSettlementToTenantSchema,
  requestLeaseAdminPermissionSchema,
} from "./leaseSettlement.validation.js";

import { LEASE_CLOSED_SETTLEMENT_STATUSES } from "./LeaseSettlement.model.js";

const isClosedStatus = (status) => LEASE_CLOSED_SETTLEMENT_STATUSES.includes(status);

// ─── POST /api/lease/settlement/initiate ─────────────────────────────
export const initiateLeaseSettlement = asyncHandler(async (req, res) => {
  const { error } = initiateLeaseSettlementSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const deductions = req.body.deductions?.map((d) => ({
    remark: d.remark || d.reason || "",
    amount: d.amount,
  }));

  const settlement = await leaseSettlementService.initiateSettlement({
    leaseAgreementId: req.body.leaseAgreementId,
    deductions,
    user: req.user,
    userType: req.userType,
  });

  return res.status(201).json(ApiResponse.success(settlement, "Lease settlement initiated successfully."));
});

// ─── PATCH /api/lease/settlement/:id/deductions ──────────────────────
export const updateLeaseSettlementDeductions = asyncHandler(async (req, res) => {
  const { error } = updateLeaseDeductionsSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const deductions = req.body.deductions?.map((d) => ({
    remark: d.remark || d.reason || "",
    amount: d.amount,
  }));

  const settlement = await leaseSettlementService.updateDeductions({
    settlementId: req.params.id,
    deductions,
    user: req.user,
    userType: req.userType,
  });

  return res.status(200).json(ApiResponse.success(settlement, "Deductions updated successfully."));
});

// ─── GET /api/lease/settlement/:id ────────────────────────────────────
export const getLeaseSettlement = asyncHandler(async (req, res) => {
  const settlement = await leaseSettlementService.getSettlementDetails({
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

// ─── POST /api/lease/settlement/:id/respond (Tenant) ─────────────────
export const respondLeaseSettlement = asyncHandler(async (req, res) => {
  const { error } = leaseSettlementRespondSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const { action, reason } = req.body;
  const { settlement, supportPhone } = await leaseSettlementService.respondSettlement({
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
        leaseAgreementId: settlement.leaseAgreementId,
        leaseAmountPaid: settlement.leaseAmountPaid,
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

// ─── Legacy: POST /api/lease/settlement/:id/confirm ──────────────────
export const confirmLeaseSettlement = asyncHandler(async (req, res) => {
  const settlement = await leaseSettlementService.confirmSettlement({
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
        leaseAgreementId: settlement.leaseAgreementId,
        leaseAmountPaid: settlement.leaseAmountPaid,
        totalDeductions: settlement.totalDeductions,
        finalAmount: settlement.finalAmount,
        status: settlement.status,
      },
      "Settlement confirmed successfully."
    )
  );
});

// ─── Legacy: POST /api/lease/settlement/:id/reject ───────────────────
export const rejectLeaseSettlement = asyncHandler(async (req, res) => {
  const { reason } = req.body;
  if (!reason?.trim()) {
    return res.status(400).json(ApiResponse.error("Reason is required for rejection."));
  }

  const { settlement, supportPhone } = await leaseSettlementService.rejectSettlement({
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
        leaseAgreementId: settlement.leaseAgreementId,
        leaseAmountPaid: settlement.leaseAmountPaid,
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

// ─── POST /api/lease/settlement/:id/send-to-admin ────────────────────
export const sendLeaseSettlementToAdmin = asyncHandler(async (req, res) => {
  const settlement = await leaseSettlementService.sendSettlementToAdmin({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Settlement escalated to admin successfully."));
});

// ─── POST /api/lease/settlement/:id/send-to-tenant (Admin) ───────────
export const sendLeaseSettlementToTenantByAdmin = asyncHandler(async (req, res) => {
  const { error } = sendLeaseSettlementToTenantSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const settlement = await leaseSettlementService.sendSettlementToTenantByAdmin({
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

// ─── POST /api/lease/settlement/:id/admin-resolve (Admin) ────────────
export const resolveLeaseSettlementByAdmin = asyncHandler(async (req, res) => {
  const settlement = await leaseSettlementService.resolveSettlementByAdmin({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Settlement manually resolved by admin successfully."));
});

// ─── POST /api/lease/settlement/:id/resend-to-tenant ────────────────
export const resendLeaseSettlementToTenant = asyncHandler(async (req, res) => {
  const settlement = await leaseSettlementService.resendSettlementToTenant({
    settlementId: req.params.id,
    deductions: req.body?.deductions,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Updated settlement resent to tenant successfully."));
});

// ─── GET /api/lease/settlement/flat/:flatId/active ───────────────────
export const getActiveLeaseSettlementByFlat = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await leaseSettlementService.getActiveSettlementByFlat({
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

// ─── GET /api/lease/settlement/flat/:flatId ──────────────────────────
export const getLeaseSettlementsByFlat = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await leaseSettlementService.getSettlementsByFlat({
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

// ─── GET /api/lease/settlement/building/:buildingId ──────────────────
export const getLeaseSettlementsByBuilding = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;
  const { year, month } = req.query;

  const result = await leaseSettlementService.getSettlementsByBuilding({
    buildingId: req.params.buildingId,
    year,
    month,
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

// ─── GET /api/lease/settlement/agreement/:leaseAgreementId ──────────
export const getSettlementsByLeaseAgreement = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;
  const filter = req.query.filter || "all";

  const result = await leaseSettlementService.getSettlementsByLeaseAgreement({
    leaseAgreementId: req.params.leaseAgreementId,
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

// ─── GET /api/lease/settlement/my/:flatId/active ─────────────────────
export const getMyActiveLeaseSettlements = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await leaseSettlementService.getMyActiveSettlements({
    flatId: req.params.flatId,
    user: req.user,
    page,
    limit,
  });

  return res
    .status(200)
    .json(ApiResponse.success(result.data, "Your active settlements retrieved successfully.", result.meta));
});

// ─── GET /api/lease/settlement/my/:flatId/complete ───────────────────
export const getMyCompletedLeaseSettlements = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await leaseSettlementService.getMyCompletedSettlements({
    flatId: req.params.flatId,
    user: req.user,
    page,
    limit,
  });

  return res
    .status(200)
    .json(ApiResponse.success(result.data, "Your completed settlements retrieved successfully.", result.meta));
});

// ─── GET /api/lease/settlement/my/completed ──────────────────────────
export const getMyAllCompletedLeaseSettlements = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await leaseSettlementService.getMyAllCompletedSettlements({
    user: req.user,
    page,
    limit,
  });

  return res
    .status(200)
    .json(ApiResponse.success(result.data, "Your completed settlements retrieved successfully.", result.meta));
});

// ─── GET /api/lease/settlement/admin/escalated ────────────────────────
export const getEscalatedLeaseSettlementsForAdmin = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;
  const filter = req.query.filter || "active";

  const result = await leaseSettlementService.getEscalatedSettlementsForAdmin({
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

// ─── POST /api/lease/settlement/:id/request-permission ───────────────
export const requestLeaseAdminPermission = asyncHandler(async (req, res) => {
  const { error } = requestLeaseAdminPermissionSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const { reason } = req.body;

  const settlement = await leaseSettlementService.requestAdminPermission({
    settlementId: req.params.id,
    reason,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Admin permission to complete settlement requested successfully."));
});

// ─── POST /api/lease/settlement/:id/grant-permission ─────────────────
export const grantLeaseCompletionPermission = asyncHandler(async (req, res) => {
  const settlement = await leaseSettlementService.grantCompletionPermission({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Completion permission granted to owner successfully."));
});

// ─── POST /api/lease/settlement/:id/owner-complete ───────────────────
export const ownerCompleteLeaseSettlement = asyncHandler(async (req, res) => {
  const settlement = await leaseSettlementService.ownerCompleteSettlement({
    settlementId: req.params.id,
    user: req.user,
    userType: req.userType,
  });

  return res
    .status(200)
    .json(ApiResponse.success(settlement, "Settlement completed by owner successfully."));
});
