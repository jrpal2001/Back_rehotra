// src/controllers/feedback.controller.js
// 📝 Controller for handling Complaints and Suggestions

import { asyncHandler } from "../utils/asyncHandler.js";
import ApiResponse from "../utils/ApiResponse.js";
import ApiError from "../utils/ApiError.js";
import Feedback from "../models/feedback.model.js";
import { sendFeedbackEmail } from "../utils/email/emailService.js";

/**
 * POST /api/feedback
 * Submit a complaint or suggestion
 */
const submitFeedback = asyncHandler(async (req, res) => {
    try {
        const user = req.user;
        const userType = req.userType;

        if (!user) {
            throw new ApiError(401, "Unauthorized. Please login to submit feedback.");
        }

        const {
            // ✅ REQUIRED fields from Flutter
            type,        // "Complaint" or "Suggestion"
            subject,     // Short subject line
            message,     // Detailed message
            senderEmail, // User's email (required)

            // ✅ OPTIONAL fields (for future use)
            category,    // Category dropdown
            senderName,  // User's name
            senderPhone, // User's phone
            building,    // Building reference
            flat,        // Flat reference
        } = req.body;

        // Validate required fields
        if (!type || !["Complaint", "Suggestion"].includes(type)) {
            return res.status(400).json(ApiResponse.error("Type must be 'Complaint' or 'Suggestion'"));
        }

        if (!senderEmail || senderEmail.trim().length === 0) {
            return res.status(400).json(ApiResponse.error("Sender email is required"));
        }

        if (!subject || subject.trim().length === 0) {
            return res.status(400).json(ApiResponse.error("Subject is required"));
        }

        if (!message || message.trim().length === 0) {
            return res.status(400).json(ApiResponse.error("Message is required"));
        }

        // Get attachments from S3 upload (if any)
        const attachments = req.s3Uploads?.attachments?.map(a => a.url) || [];

        // Determine user model name
        let userModelName = "Owner";
        if (userType === "manager" || user.role === "Manager") {
            userModelName = "Manager";
        } else if (userType === "tenant" || user.role === "Tenant") {
            userModelName = "Tenant";
        }

        // ✅ Use sender details from body OR fallback to logged-in user
        const finalSenderName = senderName || user.fullName || user.name || "Unknown";
        const finalSenderEmail = senderEmail || user.email || "";
        const finalSenderPhone = senderPhone || user.phone || "";

        // Create feedback record
        const feedback = await Feedback.create({
            user: user._id,
            userModel: userModelName,
            userName: finalSenderName,
            userEmail: finalSenderEmail,
            userPhone: finalSenderPhone,
            type,
            category: category || "Other",
            subject: subject.trim(),
            message: message.trim(),
            attachments,
            building: building || null,
            flat: flat || null,
            status: "Pending",
            emailSent: false,
        });

        // Send email notification
        let emailSent = false;
        try {
            await sendFeedbackEmail({
                type,
                subject: subject.trim(),
                message: message.trim(),
                senderName: finalSenderName,
                senderEmail: finalSenderEmail || "no-email@rehotra.in",
                senderPhone: finalSenderPhone,
                userRole: userModelName,
                category: category || "Other",
            });

            emailSent = true;
            feedback.emailSent = true;
            await feedback.save();

            console.log(`📧 ${type} email sent successfully for feedback ID: ${feedback._id}`);
        } catch (emailError) {
            console.error(`❌ Failed to send ${type} email:`, emailError.message);
            // Don't fail the request if email fails - feedback is still saved
        }

        return res.status(201).json(
            ApiResponse.success(
                {
                    feedbackId: feedback._id,
                    type: feedback.type,
                    category: feedback.category,
                    subject: feedback.subject,
                    status: feedback.status,
                    emailSent,
                    createdAt: feedback.createdAt,
                },
                `${type} submitted successfully${emailSent ? " and email sent" : ""}`
            )
        );

    } catch (error) {
        console.error("❌ Error submitting feedback:", error);
        return res.status(error.statusCode || 500).json(
            ApiResponse.error(error.message || "Failed to submit feedback")
        );
    }
});

/**
 * GET /api/feedback
 * Get user's own feedback history
 */
const getMyFeedback = asyncHandler(async (req, res) => {
    try {
        const user = req.user;
        const { type, status, page = 1, limit = 10 } = req.query;

        if (!user) {
            throw new ApiError(401, "Unauthorized");
        }

        const query = { user: user._id };
        if (type) query.type = type;
        if (status) query.status = status;

        const skip = (Number(page) - 1) * Number(limit);
        const total = await Feedback.countDocuments(query);

        const feedbacks = await Feedback.find(query)
            .select("type category subject status emailSent createdAt adminResponse respondedAt")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(Number(limit))
            .lean();

        return res.status(200).json(
            ApiResponse.success(
                { feedbacks },
                "Feedback history fetched successfully",
                {
                    currentPage: Number(page),
                    totalPages: Math.ceil(total / Number(limit)),
                    total,
                    limit: Number(limit),
                }
            )
        );

    } catch (error) {
        console.error("❌ Error fetching feedback:", error);
        return res.status(500).json(ApiResponse.error("Failed to fetch feedback"));
    }
});

/**
 * GET /api/feedback/:id
 * Get single feedback details
 */
const getFeedbackById = asyncHandler(async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;

        const feedback = await Feedback.findById(id)
            .populate("building", "buildingName")
            .populate("flat", "flatNumber")
            .lean();

        if (!feedback) {
            return res.status(404).json(ApiResponse.error("Feedback not found"));
        }

        // Only allow user to view their own feedback (unless admin)
        if (feedback.user.toString() !== user._id.toString() && user.role !== "Admin") {
            return res.status(403).json(ApiResponse.error("Not authorized to view this feedback"));
        }

        return res.status(200).json(
            ApiResponse.success({ feedback }, "Feedback details fetched")
        );

    } catch (error) {
        console.error("❌ Error fetching feedback:", error);
        return res.status(500).json(ApiResponse.error("Failed to fetch feedback"));
    }
});

export {
    submitFeedback,
    getMyFeedback,
    getFeedbackById,
};
