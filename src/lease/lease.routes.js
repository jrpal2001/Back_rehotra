/**
 * 🛣️ Lease Routes
 * API endpoint definitions for the Lease System.
 * All routes are JWT-protected.
 */

import express from "express";
import { verifyJWT } from "../Middlewares/AdminauthMiddlewares.js";
import { upload } from "../Middlewares/multerMiddleware.js";
import {
  createLease,
  acceptLease,
  rejectLease,
  getLeaseDetails,
  updateLeaseTerms,
  terminateLease,
  getLeasesByFlat,
  getLeasesByTenant,
  getMyLeases,
  recordLeaseAmountPayment,
  getLeaseAmountPayments,
  getMaintenancePayments,
  processMaintenancePayment,
  applyMaintenanceDiscount,
  getCurrentMaintenance,
  getLeasePaymentSummary,
  createLeaseFlat,
  updateLeaseAgreementDocument
} from "./lease.controller.js";
import {
  addLeaseExpense,
  getLeaseExpenses,
  payStandaloneExpenses,
  deleteLeaseExpense,
  getExpensePaymentHistory,
} from "./leaseExpense.controller.js";
import { leaseDashboardController } from "./leaseDashboard.controller.js";

import { uploadManagerDocsToS3 } from "../Middlewares/s3UploadMiddleware.js";

const router = express.Router();

// 🔒 Protect all lease routes
router.use(verifyJWT);

// Create a new lease flat (supports form-data)
router.post("/flat/create", upload.any(), createLeaseFlat);

// =============================================
//  LEASE AGREEMENT ROUTES
// =============================================

// Create a new lease agreement (Owner/Manager initiates) (supports form-data & file upload)
router.post("/create", upload.any(), uploadManagerDocsToS3, createLease);

// Accept a lease agreement (Tenant response)
router.post("/:id/accept", acceptLease);

// Reject a lease agreement (Tenant response)
router.post("/:id/reject", rejectLease);

// Get owner's own leases (must be BEFORE /:id routes)
router.get("/my", getMyLeases);

// Get all leases for a flat
router.get("/flat/:flatId", getLeasesByFlat);

// Get all leases for a tenant
router.get("/tenant/:tenantId", getLeasesByTenant);

// Update lease terms
router.patch("/:id/update", updateLeaseTerms);

// Update or upload lease agreement document
router.patch("/:id/agreement-document", upload.any(), uploadManagerDocsToS3, updateLeaseAgreementDocument);

// Terminate a lease
router.post("/:id/terminate", terminateLease);

// =============================================
//  LEASE AMOUNT PAYMENT ROUTES (Flexible)
// =============================================

// Record a flexible payment toward lease amount
router.post("/amount-payment", recordLeaseAmountPayment);

// Get all flexible lease amount payments
router.get("/:id/amount-payments", getLeaseAmountPayments);

// =============================================
//  MAINTENANCE PAYMENT ROUTES (Scheduled)
// =============================================

// Get all maintenance installments for a lease
router.get("/:id/maintenance-payments", getMaintenancePayments);

// Process a maintenance payment
router.post("/maintenance/:paymentId/process", processMaintenancePayment);

// Apply or remove discount on a maintenance installment
router.post("/maintenance/:paymentId/apply-discount", applyMaintenanceDiscount);

// Get current month's maintenance (mirrors getCurrentRent response)
router.get("/:id/current-maintenance", getCurrentMaintenance);

// =============================================
//  SUMMARY
// =============================================

// Get full financial summary
router.get("/:id/payment-summary", getLeasePaymentSummary);

// =============================================
//  LEASE EXPENSE ROUTES
// =============================================

// Add a new expense to a lease
router.post("/expense/add", addLeaseExpense);

// Pay standalone expenses in bulk (FIFO distribution)
router.post("/:id/expenses/pay", payStandaloneExpenses);

// Delete an expense
router.delete("/expense/:expenseId", deleteLeaseExpense);

// Get all expenses for a lease
router.get("/:id/expenses", getLeaseExpenses);

// Get expense payment history (for reports)
router.get("/:id/expense-payments", getExpensePaymentHistory);

// Get lease details (must be LAST among /:id routes)
router.get("/:id", getLeaseDetails);

// =============================================
//  LEASE DASHBOARD ROUTES
// =============================================

// Owner Dashboard Routes
router.get('/owner/dashboard/flats/leases/received', leaseDashboardController.getOwnerReceivedFlatLeases);
router.get('/owner/dashboard/flats/leases/pending', leaseDashboardController.getOwnerNotPaidFlatLeases);
router.get('/owner/dashboard/discount-leases', leaseDashboardController.getDiscountLeases);
router.get('/owner/dashboard/last-month-pending-leases', leaseDashboardController.getLastMonthBalanceLeases);
router.get('/owner/dashboard/on-time-leases', leaseDashboardController.getOnTimeLeases);
router.get('/owner/dashboard/late-leases', leaseDashboardController.getLateLeases);

// Manager Dashboard Routes
router.get('/manager/dashboard/flats/leases/received', leaseDashboardController.getOwnerReceivedFlatLeases);
router.get('/manager/dashboard/flats/leases/pending', leaseDashboardController.getOwnerNotPaidFlatLeases);
router.get('/manager/dashboard/discount-leases', leaseDashboardController.getDiscountLeases);
router.get('/manager/dashboard/last-month-pending-leases', leaseDashboardController.getLastMonthBalanceLeases);
router.get('/manager/dashboard/on-time-leases', leaseDashboardController.getOnTimeLeases);
router.get('/manager/dashboard/late-leases', leaseDashboardController.getLateLeases);

export default router;
