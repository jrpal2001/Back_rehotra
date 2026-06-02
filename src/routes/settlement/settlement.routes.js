import express from "express";
import { verifyJWT } from "../../Middlewares/AdminauthMiddlewares.js";
import {
  initiateSettlement,
  updateDeductions,
  getSettlement,
  confirmSettlement,
  rejectSettlement,
  getActiveSettlementByFlat,
  getSettlementsByFlat,
  getSettlementsByAssignment,
  getMyActiveSettlements,
  getMyCompletedSettlements,
  getMyAllCompletedSettlements,
  respondSettlement,
  sendSettlementToAdmin,
  sendSettlementToTenantByAdmin,
  resendSettlementToTenant,
  resolveSettlementByAdmin,
  getEscalatedSettlementsForAdmin,
  requestAdminPermission,
  grantCompletionPermission,
  ownerCompleteSettlement,
} from "../../controllers/settlement/settlement.controller.js";

const router = express.Router();

router.use(verifyJWT);

// Owner/Manager initiate settlement
router.post("/initiate", initiateSettlement);

// Admin: Get all escalated settlements (must be BEFORE /:id routes)
router.get("/admin/escalated", getEscalatedSettlementsForAdmin);

// Owner/Manager update deductions before closure
router.patch("/:id/deductions", updateDeductions);

// Tenant respond accept/reject
router.post("/:id/respond", respondSettlement);

// Owner/Manager escalate to admin
router.post("/:id/send-to-admin", sendSettlementToAdmin);

// Admin sends settlement to tenant with deadline
router.post("/:id/send-to-tenant", sendSettlementToTenantByAdmin);

// Admin manually resolves a rejected settlement after offline negotiation
router.post("/:id/admin-resolve", resolveSettlementByAdmin);

// Owner/Manager resend updated settlement after tenant rejection
router.post("/:id/resend-to-tenant", resendSettlementToTenant);

// Owner/Manager request admin permission to complete settlement
router.post("/:id/request-permission", requestAdminPermission);

// Admin grant completion permission to owner
router.post("/:id/grant-permission", grantCompletionPermission);

// Owner complete settlement with admin permission
router.post("/:id/owner-complete", ownerCompleteSettlement);

// Get active/open settlements by flat ID (owner/manager/admin)
router.get("/flat/:flatId/active", getActiveSettlementByFlat);

// Get all settlements by flat ID (owner/manager/admin)
router.get("/flat/:flatId", getSettlementsByFlat);

// Get all settlements by assignment ID (owner/manager/admin/tenant)
router.get("/assignment/:assignmentId", getSettlementsByAssignment);

// Tenant view all completed settlements across all flats
router.get("/my/completed", getMyAllCompletedSettlements);

// Tenant view settlements by flat
router.get("/my/:flatId/active", getMyActiveSettlements);
router.get("/my/:flatId/complete", getMyCompletedSettlements);

// Legacy compatibility endpoint (tenant accept)
router.post("/:id/confirm", confirmSettlement);
router.post("/:id/reject", rejectSettlement);

// Settlement detail
router.get("/:id", getSettlement);

export default router;
