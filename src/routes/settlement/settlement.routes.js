import express from "express";
import { verifyJWT } from "../../Middlewares/AdminauthMiddlewares.js";
import {
  initiateSettlement,
  updateDeductions,
  getSettlement,
  confirmSettlement,
  getActiveSettlementByFlat,
  getSettlementsByFlat,
  getMyActiveSettlements,
  getMyCompletedSettlements,
} from "../../controllers/settlement/settlement.controller.js";

const router = express.Router();

router.use(verifyJWT);

// Initiate settlement (creates a new pending settlement)
router.post("/initiate", initiateSettlement);

// Update deductions for a pending settlement
router.patch("/:id/deductions", updateDeductions);

// Get active (pending) settlement by flat ID — for owner/manager
router.get("/flat/:flatId/active", getActiveSettlementByFlat);

// Get all settlements list by flat ID — for owner/manager
router.get("/flat/:flatId", getSettlementsByFlat);

// Get settlement details by settlement ID
router.get("/:id", getSettlement);

// Tenant sees their active settlements for a flat
router.get("/my/:flatId/active", getMyActiveSettlements);

// Tenant sees their completed settlements for a flat
router.get("/my/:flatId/complete", getMyCompletedSettlements);

// Confirm settlement (tenant confirms)
router.post("/:id/confirm", confirmSettlement);

export default router;
