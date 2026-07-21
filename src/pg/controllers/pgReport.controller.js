import pgReportService from "../services/pgReport.service.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { asyncHandler } from "../../utils/asyncHandler.js";

/**
 * 🏢 PG Building Financial & Occupancy Report
 * GET /pg/report/building/:buildingId
 */
export const getBuildingReport = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const { month, year } = req.query;

  try {
    const report = await pgReportService.getBuildingReport(
      buildingId,
      req.user,
      req.userType,
      { month, year }
    );
    return res.status(200).json(
      ApiResponse.success(report, "Building report retrieved successfully.")
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json(
      ApiResponse.error(error.message || "Failed to retrieve building report.")
    );
  }
});

/**
 * 🚪 PG Room Financial & Occupancy Report
 * GET /pg/report/room/:roomId
 */
export const getRoomReport = asyncHandler(async (req, res) => {
  const { roomId } = req.params;
  const { month, year } = req.query;

  try {
    const report = await pgReportService.getRoomReport(
      roomId,
      req.user,
      req.userType,
      { month, year }
    );
    return res.status(200).json(
      ApiResponse.success(report, "Room report retrieved successfully.")
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json(
      ApiResponse.error(error.message || "Failed to retrieve room report.")
    );
  }
});

/**
 * 👤 PG Tenant List by Building (Assigned and/or Unassigned)
 * GET /pg/report/building/:buildingId/tenants
 */
export const getBuildingTenantsReport = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const { filter, search } = req.query;

  try {
    const list = await pgReportService.getBuildingTenants(
      buildingId,
      req.user,
      req.userType,
      { filter, search }
    );
    return res.status(200).json(
      ApiResponse.success(list, "Tenants list retrieved successfully.")
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json(
      ApiResponse.error(error.message || "Failed to retrieve tenants report.")
    );
  }
});

/**
 * 💳 PG Checkout Settlement Report
 * GET /pg/report/settlements
 */
export const getSettlementReport = asyncHandler(async (req, res) => {
  const { buildingId, roomId, month, year } = req.query;

  try {
    const settlements = await pgReportService.getSettlementReport(
      req.user,
      req.userType,
      { buildingId, roomId, month, year }
    );
    return res.status(200).json(
      ApiResponse.success(settlements, "Settlements report retrieved successfully.")
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json(
      ApiResponse.error(error.message || "Failed to retrieve settlements report.")
    );
  }
});

/**
 * 👤 Tenant Self Financial Report
 * GET /pg/report/tenant/me
 */
export const getTenantSelfReport = asyncHandler(async (req, res) => {
  try {
    const report = await pgReportService.getTenantSelfReport(req.user._id, req.query);
    return res.status(200).json(
      ApiResponse.success(report, "Personal stay and financial report retrieved successfully.")
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json(
      ApiResponse.error(error.message || "Failed to retrieve tenant self report.")
    );
  }
});

/**
 * 👤 Tenant Self Settlement/Checkout Report
 * GET /pg/report/tenant/me/settlements
 */
export const getTenantSelfSettlementReport = asyncHandler(async (req, res) => {
  try {
    const settlements = await pgReportService.getTenantSelfSettlement(req.user._id);
    return res.status(200).json(
      ApiResponse.success(settlements, "Personal checkout records retrieved successfully.")
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json(
      ApiResponse.error(error.message || "Failed to retrieve personal settlement report.")
    );
  }
});

/**
 * 🛏️ PG Bed Payments Report
 * GET /pg/report/bed/:bedId/payments
 */
export const getBedPaymentsReport = asyncHandler(async (req, res) => {
  const { bedId } = req.params;
  const { month, year, page, limit } = req.query;

  try {
    const report = await pgReportService.getBedPaymentsReport(
      bedId,
      req.user,
      req.userType,
      { month, year, page, limit }
    );
    return res.status(200).json(
      ApiResponse.success(report, "Bed payments report retrieved successfully.")
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json(
      ApiResponse.error(error.message || "Failed to retrieve bed payments report.")
    );
  }
});
