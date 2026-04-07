import { asyncHandler } from "../../utils/asyncHandler.js";
import ApiResponse from "../../utils/ApiResponse.js";
import { settlementService } from "../../services/settlement.service.js";
import {
  initiateSettlementSchema,
  updateDeductionsSchema,
} from "../../validation/settlement.validation.js";

// ─── POST /api/settlement/initiate ──────────────────────────────────
export const initiateSettlement = asyncHandler(async (req, res) => {
  const { error } = initiateSettlementSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const { tenantId, flatId, deductions } = req.body;
  const settlement = await settlementService.initiateSettlement({
    tenantId,
    flatId,
    deductions,
    user: req.user,
  });

  return res.status(201).json(
    ApiResponse.success(settlement, "Settlement initiated successfully.")
  );
});

// ─── PUT /api/settlement/:id/deductions ─────────────────────────────
export const updateDeductions = asyncHandler(async (req, res) => {
  const { error } = updateDeductionsSchema.validate(req.body);
  if (error) {
    return res.status(400).json(ApiResponse.error(error.details[0].message));
  }

  const settlement = await settlementService.updateDeductions({
    settlementId: req.params.id,
    deductions: req.body.deductions,
    user: req.user,
  });

  return res.status(200).json(
    ApiResponse.success(settlement, "Deductions updated successfully.")
  );
});

// ─── GET /api/settlement/:id ────────────────────────────────────────
export const getSettlement = asyncHandler(async (req, res) => {
  const settlement = await settlementService.getSettlementDetails(req.params.id);

  const data = {
    ...settlement.toObject(),
    isComplete: settlement.status === "completed"
  };

  return res.status(200).json(
    ApiResponse.success(data, "Settlement details retrieved successfully.")
  );
});

// ─── POST /api/settlement/:id/confirm (Tenant confirms) ────────────
export const confirmSettlement = asyncHandler(async (req, res) => {
  const settlement = await settlementService.confirmSettlement({
    settlementId: req.params.id,
    user: req.user,
  });

  return res.status(200).json(
    ApiResponse.success(
      {
        settlementId: settlement._id,
        tenantId: settlement.tenantId,
        flatId: settlement.flatId,
        advanceAmount: settlement.advanceAmount,
        totalDeductions: settlement.totalDeductions,
        finalAmount: settlement.finalAmount,
        status: settlement.status,
      },
      "Settlement confirmed successfully."
    )
  );
});

// ─── GET /api/settlement/flat/:flatId/active ────────────────────────
export const getActiveSettlementByFlat = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;

  const result = await settlementService.getActiveSettlementByFlat({
    flatId: req.params.flatId,
    user: req.user,
    page,
    limit,
  });

  return res.status(200).json(
    ApiResponse.success(result.data, "Active settlement retrieved successfully.", result.meta)
  );
});

// ─── GET /api/settlement/flat/:flatId ───────────────────────────────
export const getSettlementsByFlat = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;

  const result = await settlementService.getSettlementsByFlat({
    flatId: req.params.flatId,
    user: req.user,
    page,
    limit,
  });

  const data = result.data.map(item => ({
    ...item.toObject(),
    isComplete: item.status === "completed"
  }));

  return res.status(200).json(
    ApiResponse.success(data, "Settlements list retrieved successfully.", result.meta)
  );
});

// ─── GET /api/settlement/my/:flatId/active — Tenant's active settlements ─
export const getMyActiveSettlements = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;

  const result = await settlementService.getMyActiveSettlements({
    flatId: req.params.flatId,
    user: req.user,
    page,
    limit,
  });

  return res.status(200).json(
    ApiResponse.success(result.data, "Your active settlements retrieved successfully.", result.meta)
  );
});

// ─── GET /api/settlement/my/:flatId/complete — Tenant's completed settlements
export const getMyCompletedSettlements = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;

  const result = await settlementService.getMyCompletedSettlements({
    flatId: req.params.flatId,
    user: req.user,
    page,
    limit,
  });

  return res.status(200).json(
    ApiResponse.success(result.data, "Your completed settlements retrieved successfully.", result.meta)
  );
});
