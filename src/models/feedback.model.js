// src/models/feedback.model.js
// 📝 Model for storing Complaints and Suggestions

import mongoose from "mongoose";
const { Schema } = mongoose;

const feedbackSchema = new Schema(
    {
        // 🔗 User who submitted
        user: {
            type: Schema.Types.ObjectId,
            refPath: "userModel",
            required: true,
        },
        userModel: {
            type: String,
            enum: ["Owner", "Manager", "Tenant"],
            required: true,
        },
        userName: { type: String, required: true },
        userEmail: { type: String, required: true },
        userPhone: { type: String },

        // 📋 Feedback type
        type: {
            type: String,
            enum: ["Complaint", "Suggestion"],
            required: true,
        },

        // 📂 Category
        category: {
            type: String,
            enum: [
                "App Bug",
                "Payment Issue",
                "Account Issue",
                "Feature Request",
                "Tenant Issue",
                "Flat/Building Issue",
                "Manager Issue",
                "Owner Issue",
                "Other",
            ],
            default: "Other",
        },

        // 📝 Content
        subject: { type: String, required: true, trim: true, maxlength: 200 },
        message: { type: String, required: true, trim: true, maxlength: 2000 },

        // 📎 Attachments (optional screenshots)
        attachments: [{ type: String }],

        // 📊 Status
        status: {
            type: String,
            enum: ["Pending", "In Progress", "Resolved", "Closed"],
            default: "Pending",
        },

        // 📧 Email notification sent
        emailSent: { type: Boolean, default: false },

        // 💬 Admin response
        adminResponse: { type: String, trim: true },
        respondedAt: { type: Date },

        // 🏢 Related entities (optional)
        building: { type: Schema.Types.ObjectId, ref: "Building" },
        flat: { type: Schema.Types.ObjectId, ref: "Flat" },
    },
    { timestamps: true }
);

// Indexes
feedbackSchema.index({ user: 1, createdAt: -1 });
feedbackSchema.index({ type: 1, status: 1 });
feedbackSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model("Feedback", feedbackSchema);
