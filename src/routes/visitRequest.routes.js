import express from "express";
import { verifyJWT } from "../Middlewares/AdminauthMiddlewares.js";
import {
  initiateVisitRequest,
  tenantAcceptVisitRequest,
  tenantRejectVisitRequest,
  tenantCompleteVisitRequest,
  getVisitRequests,
  getVisitDetails,
  ownerDecisionVisitRequest,
} from "../controllers/visitRequest.controller.js";

const router = express.Router();

// All visit request routes require authentication
router.use(verifyJWT);

// Owner/Manager routes
router.post("/initiate", initiateVisitRequest);
router.patch("/:requestId/owner-decision", ownerDecisionVisitRequest);

// Tenant routes
router.patch("/:requestId/accept", tenantAcceptVisitRequest);
router.patch("/:requestId/reject", tenantRejectVisitRequest);
router.patch("/:requestId/complete", tenantCompleteVisitRequest);

// List and Details (accessible by both parties involved)
router.get("/list/:assignmentId", getVisitRequests);
router.get("/:visitId", getVisitDetails);

export default router;
