/**
 * 🎮 Lease Controller
 * API handler layer for Lease Agreement, Lease Amount Payments, and Maintenance Payments.
 */

import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { leaseService } from "./lease.service.js";

/**
 * 🏘️ POST /lease/flat/create
 * Create a new flat specifically for leasing.
 */
export const createLeaseFlat = asyncHandler(async (req, res) => {
  const result = await leaseService.createLeaseFlat({
    user: req.user,
    body: req.body,
  });

  return res.status(201).json(
    ApiResponse.success(result, "Lease flat created successfully")
  );
});

// =============================================
//  LEASE AGREEMENT CONTROLLERS
// =============================================

// Helper to convert flat bracket-notation form keys into deep nested objects (e.g. terms[parking][car] -> terms: { parking: { car: 1 } })
const parseNestedKeys = (obj) => {
  if (!obj || typeof obj !== "object") return obj;
  const result = {};
  for (const key in obj) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
    const val = obj[key];

    let coercedVal = val;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed === "true") coercedVal = true;
      else if (trimmed === "false") coercedVal = false;
      else if (trimmed === "null") coercedVal = null;
      else if (trimmed === "undefined") coercedVal = undefined;
      else if (trimmed !== "" && !isNaN(Number(trimmed))) coercedVal = Number(trimmed);
    } else if (val && typeof val === "object") {
      coercedVal = parseNestedKeys(val);
    }

    if (key.includes("[") && key.includes("]")) {
      const normalizedPath = key.replace(/\[([^\]]+)\]/g, ".$1").replace(/\.+/g, ".");
      const parts = normalizedPath.split(".");
      let current = result;
      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!current[part] || typeof current[part] !== "object") {
          current[part] = {};
        }
        current = current[part];
      }
      const last = parts[parts.length - 1];
      current[last] = coercedVal;
    } else {
      result[key] = coercedVal;
    }
  }
  return result;
};

/**
 * 📤 POST /lease/create
 * Create a new lease agreement (+ sends approval request to tenant).
 */
export const createLease = asyncHandler(async (req, res) => {
  // 🧹 Parse nested form keys (e.g., terms[parking][car] or terms[lateFee][enabled])
  req.body = parseNestedKeys(req.body);

  // 📁 If files were uploaded to S3, assign the document URL
  if (req.s3Uploads && req.s3Uploads.agreementDocument) {
    req.body.agreementDocument = req.s3Uploads.agreementDocument.url;
  }

  // 🧠 Parse stringified JSON fields (like terms) if request is form-data (as fallback)
  if (typeof req.body.terms === "string") {
    try {
      req.body.terms = JSON.parse(req.body.terms);
    } catch (err) {
      throw new ApiError(400, "Invalid JSON format for 'terms'.");
    }
  }

  const result = await leaseService.createLease({
    user: req.user,
    userType: req.userType,
    body: req.body,
  });

  return res.status(201).json(
    ApiResponse.success(result, "Lease agreement created and activated successfully.")
  );
});

/**
 * 🔄 PATCH /lease/:id/agreement-document
 * Upload or update the agreement document for a lease agreement.
 */
export const updateLeaseAgreementDocument = asyncHandler(async (req, res) => {
  const { deleteDocument, removeDocument } = req.body || {};
  let agreementUrl = "";

  if (req.s3Uploads && req.s3Uploads.agreementDocument) {
    if (Array.isArray(req.s3Uploads.agreementDocument)) {
      agreementUrl = req.s3Uploads.agreementDocument[0].url;
    } else {
      agreementUrl = req.s3Uploads.agreementDocument.url;
    }
  }

  const isDelete =
    deleteDocument === "true" ||
    deleteDocument === true ||
    removeDocument === "true" ||
    removeDocument === true ||
    req.body?.agreementDocument === "";

  if (!agreementUrl && !isDelete) {
    throw new ApiError(400, "Agreement file (agreementDocument) or delete parameter is required.");
  }

  const result = await leaseService.updateLeaseAgreementDocument({
    leaseId: req.params.id,
    user: req.user,
    userType: req.userType,
    agreementUrl,
    isDelete,
  });

  return res.status(200).json(
    ApiResponse.success(
      result,
      isDelete
        ? "Lease agreement document deleted successfully."
        : "Lease agreement document updated successfully."
    )
  );
});

/**
 * ✅ POST /lease/:id/accept
 * Tenant accepts a pending lease agreement.
 */
export const acceptLease = asyncHandler(async (req, res) => {
  const result = await leaseService.acceptLease({
    leaseId: req.params.id,
    user: req.user,
  });

  return res.status(200).json(
    ApiResponse.success(result, "Lease agreement accepted successfully.")
  );
});

/**
 * ❌ POST /lease/:id/reject
 * Tenant rejects a pending lease agreement.
 */
export const rejectLease = asyncHandler(async (req, res) => {
  const result = await leaseService.rejectLease({
    leaseId: req.params.id,
    user: req.user,
  });

  return res.status(200).json(
    ApiResponse.success(result, "Lease agreement rejected successfully.")
  );
});

/**
 * 📋 GET /lease/:id
 * Get lease agreement details by ID.
 */
export const getLeaseDetails = asyncHandler(async (req, res) => {
  const lease = await leaseService.getLeaseDetails({
    leaseId: req.params.id,
  });

  return res.status(200).json(
    ApiResponse.success(lease, "Lease details fetched successfully.")
  );
});

/**
 * ✏️ PATCH /lease/:id/update
 * Update lease terms (with history snapshot).
 */
export const updateLeaseTerms = asyncHandler(async (req, res) => {
  const lease = await leaseService.updateLeaseTerms({
    leaseId: req.params.id,
    user: req.user,
    userType: req.userType,
    body: req.body,
  });

  return res.status(200).json(
    ApiResponse.success(lease, "Lease terms updated successfully.")
  );
});

/**
 * ❌ POST /lease/:id/terminate
 * Terminate a lease agreement.
 */
export const terminateLease = asyncHandler(async (req, res) => {
  const result = await leaseService.terminateLease({
    leaseId: req.params.id,
    user: req.user,
    userType: req.userType,
    body: req.body,
  });

  return res.status(200).json(
    ApiResponse.success(result, "Lease terminated successfully.")
  );
});

/**
 * 📋 GET /lease/flat/:flatId
 * Get all lease agreements for a flat.
 */
export const getLeasesByFlat = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10 } = req.query;
  const result = await leaseService.getLeasesByFlat({
    flatId: req.params.flatId,
    page: Number(page),
    limit: Number(limit),
  });

  return res.status(200).json(
    ApiResponse.success(result.docs, "Leases fetched successfully.", {
      page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages,
    })
  );
});

/**
 * 📋 GET /lease/tenant/:tenantId
 * Get all lease agreements for a tenant.
 */
export const getLeasesByTenant = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, status } = req.query;
  const result = await leaseService.getLeasesByTenant({
    tenantId: req.params.tenantId,
    status: status || null,
    page: Number(page),
    limit: Number(limit),
  });

  return res.status(200).json(
    ApiResponse.success(result.docs, "Tenant leases fetched successfully.", {
      page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages,
    })
  );
});

/**
 * 📋 GET /lease/my
 * Get all leases for the logged-in owner.
 */
export const getMyLeases = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, status } = req.query;
  const result = await leaseService.getLeasesByOwner({
    ownerId: req.user._id,
    status: status || null,
    page: Number(page),
    limit: Number(limit),
  });

  return res.status(200).json(
    ApiResponse.success(result.docs, "Leases fetched successfully.", {
      page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages,
    })
  );
});

// =============================================
//  LEASE AMOUNT PAYMENT CONTROLLERS (Flexible)
// =============================================

/**
 * 💵 POST /lease/amount-payment
 * Record a flexible payment toward lease amount (any time, any amount).
 */
export const recordLeaseAmountPayment = asyncHandler(async (req, res) => {
  const result = await leaseService.recordLeaseAmountPayment({
    user: req.user,
    userType: req.userType,
    body: req.body,
  });

  return res.status(201).json(
    ApiResponse.success(result, "Lease amount payment recorded successfully.")
  );
});

/**
 * 📋 GET /lease/:id/amount-payments
 * Get all flexible payments toward lease amount.
 */
export const getLeaseAmountPayments = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const result = await leaseService.getLeaseAmountPayments({
    leaseId: req.params.id,
    page: Number(page),
    limit: Number(limit),
  });

  return res.status(200).json(
    ApiResponse.success(result.docs, "Lease amount payments fetched successfully.", {
      page: result.page,
      limit: result.limit,
      total: result.total,
      totalPages: result.totalPages,
      leaseAmount: result.leaseAmount,
      leaseAmountPaid: result.leaseAmountPaid,
      leaseAmountRemaining: result.leaseAmountRemaining,
    })
  );
});

// =============================================
//  MAINTENANCE PAYMENT CONTROLLERS (Scheduled)
// =============================================

/**
 * 📋 GET /lease/:id/maintenance-payments
 * Get all scheduled maintenance installments for a lease.
 */
export const getMaintenancePayments = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const result = await leaseService.getMaintenancePayments({
    leaseId: req.params.id,
    page: Number(page),
    limit: Number(limit),
  });

  return res.status(200).json(
    ApiResponse.success(result.docs, "Maintenance payments fetched successfully.", {
      page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages,
    })
  );
});

/**
 * 💳 POST /lease/maintenance/:paymentId/process
 * Process a scheduled maintenance payment (with late fee calculation).
 */
export const processMaintenancePayment = asyncHandler(async (req, res) => {
  const payment = await leaseService.processMaintenancePayment({
    paymentId: req.params.paymentId,
    user: req.user,
    userType: req.userType,
    body: req.body,
  });

  return res.status(200).json(
    ApiResponse.success(payment, "Maintenance payment processed successfully.")
  );
});

/**
 * 🎯 POST /lease/maintenance/:paymentId/apply-discount
 * Apply or remove a discount on a specific maintenance installment.
 */
export const applyMaintenanceDiscount = asyncHandler(async (req, res) => {
  const payment = await leaseService.applyMaintenanceDiscount({
    paymentId: req.params.paymentId,
    user: req.user,
    userType: req.userType,
    body: req.body,
  });

  const message = (Number(req.body.discountAmount) || 0) === 0
    ? "Discount removed successfully."
    : "Discount applied successfully.";

  return res.status(200).json(
    ApiResponse.success(payment, message)
  );
});

/**
 * 📅 GET /lease/:id/current-maintenance
 * Get current month's maintenance payment (mirrors getCurrentRent response shape).
 */
export const getCurrentMaintenance = asyncHandler(async (req, res) => {
  const { month, year } = req.query;
  const data = await leaseService.getCurrentMaintenance({
    leaseId: req.params.id,
    month,
    year,
  });

  return res.status(200).json(
    ApiResponse.success(data, "Current maintenance fetched successfully.")
  );
});

// =============================================
//  SUMMARY
// =============================================

/**
 * 📊 GET /lease/:id/payment-summary
 * Get full financial summary (lease amount + maintenance).
 */
export const getLeasePaymentSummary = asyncHandler(async (req, res) => {
  const summary = await leaseService.getPaymentSummary({
    leaseId: req.params.id,
  });

  return res.status(200).json(
    ApiResponse.success(summary, "Payment summary fetched successfully.")
  );
});

/**
 * 🔄 POST /lease/:id/maintenance/recalculate
 * Recalculate all maintenance payments for a lease agreement.
 */
export const recalculateLeaseMaintenance = asyncHandler(async (req, res) => {
  const result = await leaseService.recalculateLeaseMaintenance({
    leaseId: req.params.id,
  });
  return res.status(200).json(
    ApiResponse.success({}, result.message)
  );
});
