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
  updateLeaseAgreementDocument,
  recalculateLeaseMaintenance
} from "./lease.controller.js";
import {
  addLeaseExpense,
  getLeaseExpenses,
  payStandaloneExpenses,
  deleteLeaseExpense,
  getExpensePaymentHistory,
  getLeaseExpensesAndPayments,
} from "./leaseExpense.controller.js";
import { leaseDashboardController } from "./leaseDashboard.controller.js";
import { leaseReportController } from "./leaseReport.controller.js";
import {
  initiateLeaseSettlement,
  getEscalatedLeaseSettlementsForAdmin,
  updateLeaseSettlementDeductions,
  respondLeaseSettlement,
  sendLeaseSettlementToAdmin,
  sendLeaseSettlementToTenantByAdmin,
  resolveLeaseSettlementByAdmin,
  resendLeaseSettlementToTenant,
  getActiveLeaseSettlementByFlat,
  getLeaseSettlementsByFlat,
  getLeaseSettlementsByBuilding,
  getSettlementsByLeaseAgreement,
  getMyActiveLeaseSettlements,
  getMyCompletedLeaseSettlements,
  getMyAllCompletedLeaseSettlements,
  confirmLeaseSettlement,
  rejectLeaseSettlement,
  getLeaseSettlement,
  requestLeaseAdminPermission,
  grantLeaseCompletionPermission,
  ownerCompleteLeaseSettlement,
} from "./leaseSettlement.controller.js";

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

// Recalculate all maintenance payments/balances for a lease
router.post("/:id/maintenance/recalculate", recalculateLeaseMaintenance);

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

// Get both expenses and payments with filters
router.get("/:id/expenses-with-payments", getLeaseExpensesAndPayments);

// =============================================
//  LEASE DASHBOARD ROUTES
// =============================================

router.get("/dashboard/flats/received", leaseDashboardController.getOwnerReceivedFlatLeases);
router.get("/dashboard/flats/pending", leaseDashboardController.getOwnerNotPaidFlatLeases);
router.get("/dashboard/discount-leases", leaseDashboardController.getDiscountLeases);
router.get("/dashboard/last-month-pending-leases", leaseDashboardController.getLastMonthBalanceLeases);
router.get("/dashboard/on-time-leases", leaseDashboardController.getOnTimeLeases);
router.get("/dashboard/late-leases", leaseDashboardController.getLateLeases);

// =============================================
//  LEASE SETTLEMENT ROUTES
// =============================================

// Owner/Manager initiate lease settlement
router.post("/settlement/initiate", initiateLeaseSettlement);

// Admin: Get all escalated lease settlements (must be BEFORE /:id routes)
router.get("/settlement/admin/escalated", getEscalatedLeaseSettlementsForAdmin);

// Owner/Manager update deductions before closure
router.patch("/settlement/:id/deductions", updateLeaseSettlementDeductions);

// Tenant respond accept/reject
router.post("/settlement/:id/respond", respondLeaseSettlement);

// Owner/Manager escalate to admin
router.post("/settlement/:id/send-to-admin", sendLeaseSettlementToAdmin);

// Admin sends settlement to tenant with deadline
router.post("/settlement/:id/send-to-tenant", sendLeaseSettlementToTenantByAdmin);

// Admin manually resolves a rejected settlement after offline negotiation
router.post("/settlement/:id/admin-resolve", resolveLeaseSettlementByAdmin);

// Owner/Manager resend updated settlement after tenant rejection
router.post("/settlement/:id/resend-to-tenant", resendLeaseSettlementToTenant);

// Owner/Manager request admin permission to complete settlement
router.post("/settlement/:id/request-permission", requestLeaseAdminPermission);

// Admin grant completion permission to owner
router.post("/settlement/:id/grant-permission", grantLeaseCompletionPermission);

// Owner complete settlement with admin permission
router.post("/settlement/:id/owner-complete", ownerCompleteLeaseSettlement);

// Get active/open settlements by flat ID (owner/manager/admin)
router.get("/settlement/flat/:flatId/active", getActiveLeaseSettlementByFlat);

// Get all settlements by flat ID (owner/manager/admin)
router.get("/settlement/flat/:flatId", getLeaseSettlementsByFlat);

// Get all settlements by building ID (owner/manager/admin)
router.get("/settlement/building/:buildingId", getLeaseSettlementsByBuilding);

// Get all settlements by lease agreement ID (owner/manager/admin/tenant)
router.get("/settlement/agreement/:leaseAgreementId", getSettlementsByLeaseAgreement);

// Tenant view all completed settlements across all flats
router.get("/settlement/my/completed", getMyAllCompletedLeaseSettlements);

// Tenant view settlements by flat
router.get("/settlement/my/:flatId/active", getMyActiveLeaseSettlements);
router.get("/settlement/my/:flatId/complete", getMyCompletedLeaseSettlements);

// Legacy compatibility endpoints
router.post("/settlement/:id/confirm", confirmLeaseSettlement);
router.post("/settlement/:id/reject", rejectLeaseSettlement);

// Settlement detail
router.get("/settlement/:id", getLeaseSettlement);

// Owner lease reports
router.get("/report/lease/buildings", leaseReportController.getLeaseBuildings);
router.get("/report/lease/tenants/:buildingId", leaseReportController.getAllLeaseTenants);
router.get("/report/lease/all-buildings-tenants", leaseReportController.getAllBuildingsLeaseTenants);
router.get("/report/lease/amount-details/:buildingId", leaseReportController.getLeaseAmountDetails);
router.get("/report/lease/all-buildings-amount-details", leaseReportController.getAllBuildingsLeaseAmountDetails);
router.get("/report/lease/building-dashboard", leaseReportController.buildingLeaseDashboard);
router.get("/report/lease/details/:buildingId", leaseReportController.leaseDetails);
router.get("/report/lease/all-buildings-details", leaseReportController.allBuildingsLeaseDetails);

// Manager lease reports
router.get("/report/lease/manager/buildings", leaseReportController.managerLeaseBuildings);
router.get("/report/lease/manager/tenants/:buildingId", leaseReportController.managerLeaseTenants);
router.get("/report/lease/manager/all-buildings-tenants", leaseReportController.getManagerAllBuildingsLeaseTenants);
router.get("/report/lease/manager/dashboard", leaseReportController.managerLeaseDashboard);
router.get("/report/lease/manager/details/:buildingId", leaseReportController.managerLeaseDetails);
router.get("/report/lease/manager/all-buildings-details", leaseReportController.managerAllBuildingsLeaseDetails);

// Tenant lease report
router.get("/report/lease/tenant/details", leaseReportController.tenantLeaseDetails);
router.get("/report/lease/tenant/maintenance", leaseReportController.tenantMaintenanceDetails);
router.get("/report/lease/tenant/:leaseAgreementId", leaseReportController.tenantLeaseAgreement);

// Get lease details (must be LAST among /:id routes)
router.get("/:id", getLeaseDetails);

export default router;
