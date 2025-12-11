/**
 * 📢 Admin Broadcast Message Model
 * Stores admin-sent announcements/notifications with scheduling support
 */

import mongoose from "mongoose";

const adminMessageSchema = new mongoose.Schema(
    {
        // 📝 Message Content
        subject: {
            type: String,
            required: true,
            trim: true,
        },
        message: {
            type: String,
            required: true,
            trim: true,
        },

        // 🎯 Target Audience
        targetAudience: {
            type: String,
            enum: ["All Users", "All Owners", "All Managers", "All Tenants", "All Service Providers"],
            required: true,
        },

        // 📊 Recipient Count (calculated when sent)
        recipientCount: {
            type: Number,
            default: 0,
        },

        // 📅 Scheduling
        isScheduled: {
            type: Boolean,
            default: false,
        },
        scheduledAt: {
            type: Date,
            default: null,
        },

        // ✅ Status
        status: {
            type: String,
            enum: ["Pending", "Scheduled", "Sent", "Cancelled", "Failed"],
            default: "Pending",
        },
        sentAt: {
            type: Date,
            default: null,
        },

        // 👤 Created By (Admin)
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Admin",
            default: null,
        },

        // 📊 Delivery Stats
        deliveryStats: {
            sent: { type: Number, default: 0 },
            failed: { type: Number, default: 0 },
        },
    },
    { timestamps: true }
);

// Index for efficiently querying scheduled messages
adminMessageSchema.index({ status: 1, scheduledAt: 1 });

const AdminMessage =
    mongoose.models.AdminMessage ||
    mongoose.model("AdminMessage", adminMessageSchema);

export default AdminMessage;
