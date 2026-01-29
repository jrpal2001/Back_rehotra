// src/routes/feedback.routes.js
// 📝 Routes for Complaints and Suggestions

import express from "express";
import { verifyJWT } from "../Middlewares/AdminauthMiddlewares.js";
import {
    submitFeedback,
    getMyFeedback,
    getFeedbackById,
} from "../controllers/feedback.controller.js";

const router = express.Router();

// All routes require authentication
router.use(verifyJWT);

/**
 * @route   POST /api/feedback
 * @desc    Submit a complaint or suggestion
 * @access  Private (Owner/Manager/Tenant)
 * @body    { type, category, subject, message, building?, flat? }
 */
router.post("/", submitFeedback);

/**
 * @route   GET /api/feedback
 * @desc    Get user's own feedback history
 * @access  Private
 * @query   type, status, page, limit
 */
router.get("/", getMyFeedback);

/**
 * @route   GET /api/feedback/:id
 * @desc    Get single feedback details
 * @access  Private (own feedback only)
 */
router.get("/:id", getFeedbackById);

export default router;
