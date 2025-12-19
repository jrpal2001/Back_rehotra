/**
 * 📢 Admin Broadcast Notification Controller
 * APIs for admin to send announcements/notifications to all users
 */

import { asyncHandler } from "../../utils/asyncHandler.js";
import ApiResponse from "../../utils/ApiResponse.js";
import AdminMessage from "../../models/adminMessage.model.js";
import { User } from "../../models/users/User.model.js";
import Service from "../../models/Services.js";
import admin from "../../firebase/firebase.js";
import moment from "moment-timezone";
import Notification from "../../firebase/notification.model.js";

const IST_TIMEZONE = "Asia/Kolkata";

/**
 * 🔔 Send FCM notification to multiple tokens
 */
async function sendFCMToTokens(tokens, title, body) {
    const results = { sent: 0, failed: 0 };

    for (const token of tokens) {
        try {
            const message = {
                notification: { title, body },
                token,
                android: { priority: "high" },
                apns: {
                    payload: {
                        aps: { sound: "default", "content-available": 1 },
                    },
                },
            };

            await admin.messaging().send(message);
            results.sent++;
        } catch (error) {
            results.failed++;
            console.error(`❌ Failed to send to token: ${error.message}`);
        }
    }

    return results;
}

/**
 * 🎯 Get FCM tokens and user IDs for target audience
 */
async function getTokensForAudience(targetAudience) {
    let users = [];

    switch (targetAudience) {
        case "All Users":
            users = await User.find({ FcmTokens: { $exists: true, $ne: [] } })
                .select("_id FcmTokens")
                .lean();
            break;
        case "All Owners":
            users = await User.find({ role: "Owner", FcmTokens: { $exists: true, $ne: [] } })
                .select("_id FcmTokens")
                .lean();
            break;
        case "All Managers":
            users = await User.find({ role: "Manager", FcmTokens: { $exists: true, $ne: [] } })
                .select("_id FcmTokens")
                .lean();
            break;
        case "All Tenants":
            users = await User.find({ role: "Tenant", FcmTokens: { $exists: true, $ne: [] } })
                .select("_id FcmTokens")
                .lean();
            break;
        case "All Service Providers":
            const services = await Service.find({ fcmToken: { $exists: true, $ne: "" } })
                .select("_id fcmToken")
                .lean();
            return {
                tokens: services.map((s) => s.fcmToken).filter(Boolean),
                userIds: services.map((s) => s._id),
                count: services.length,
            };
        default:
            return { tokens: [], userIds: [], count: 0 };
    }

    const allTokens = users.flatMap((u) => u.FcmTokens || []);
    const userIds = users.map((u) => u._id);
    return { tokens: allTokens, userIds, count: users.length };
}

/**
 * 📤 Send broadcast message immediately
 */
async function sendBroadcastNow(adminMessage) {
    try {
        const { tokens, userIds, count } = await getTokensForAudience(adminMessage.targetAudience);

        if (tokens.length === 0) {
            adminMessage.status = "Failed";
            adminMessage.recipientCount = 0;
            await adminMessage.save();
            return { success: false, message: "No recipients found" };
        }

        const results = await sendFCMToTokens(tokens, adminMessage.subject, adminMessage.message);

        // 📱 Save notification to Notification collection for mobile app retrieval
        // This allows users to fetch their notifications via GET /notifications/my
        if (userIds && userIds.length > 0) {
            try {
                await Notification.create({
                    title: adminMessage.subject,
                    body: adminMessage.message,
                    user: userIds,
                    groupName: adminMessage.targetAudience,
                    NotificationTime: new Date(),
                });
                console.log(`📱 Notification saved for ${userIds.length} users`);
            } catch (notifError) {
                console.error("⚠️ Failed to save notification to DB:", notifError.message);
                // Don't fail the whole operation if notification save fails
            }
        }

        adminMessage.status = "Sent";
        adminMessage.sentAt = new Date();
        adminMessage.recipientCount = count;
        adminMessage.deliveryStats = results;
        await adminMessage.save();

        return { success: true, recipientCount: count, deliveryStats: results };
    } catch (error) {
        console.error("❌ sendBroadcastNow error:", error);
        adminMessage.status = "Failed";
        await adminMessage.save();
        return { success: false, message: error.message };
    }
}

// ============================================
//              API CONTROLLERS
// ============================================

/**
 * 📤 POST /admin/messages/send
 * Send or schedule a broadcast message
 */
const sendBroadcastMessage = asyncHandler(async (req, res) => {
    try {
        // Defensive check for undefined body
        if (!req.body || typeof req.body !== 'object') {
            return res.status(400).json(
                ApiResponse.error("Request body is required. Make sure Content-Type is application/json")
            );
        }

        const { subject, message, targetAudience, isScheduled, scheduledAt } = req.body;

        if (!subject || !message || !targetAudience) {
            return res.status(400).json(
                ApiResponse.error("subject, message, and targetAudience are required")
            );
        }

        const validAudiences = ["All Users", "All Owners", "All Managers", "All Tenants", "All Service Providers"];
        if (!validAudiences.includes(targetAudience)) {
            return res.status(400).json(
                ApiResponse.error(`targetAudience must be one of: ${validAudiences.join(", ")}`)
            );
        }

        // Create message record
        const adminMessage = await AdminMessage.create({
            subject,
            message,
            targetAudience,
            isScheduled: isScheduled || false,
            scheduledAt: isScheduled && scheduledAt ? moment.tz(scheduledAt, IST_TIMEZONE).toDate() : null,
            status: isScheduled ? "Scheduled" : "Pending",
            createdBy: req.user?._id || null,
        });

        // If not scheduled, send immediately
        if (!isScheduled) {
            const result = await sendBroadcastNow(adminMessage);

            return res.status(201).json(
                ApiResponse.success(
                    {
                        messageId: adminMessage._id,
                        status: adminMessage.status,
                        recipientCount: adminMessage.recipientCount,
                        deliveryStats: adminMessage.deliveryStats,
                    },
                    result.success ? "Message sent successfully" : "Failed to send message"
                )
            );
        }

        // Schedule message dynamically using setTimeout
        const { scheduleMessage } = await import("../../services/adminMessage.service.js");
        scheduleMessage(adminMessage._id.toString(), adminMessage.scheduledAt);

        // Scheduled message created
        return res.status(201).json(
            ApiResponse.success(
                {
                    messageId: adminMessage._id,
                    status: "Scheduled",
                    scheduledAt: adminMessage.scheduledAt,
                    targetAudience: adminMessage.targetAudience,
                },
                "Message scheduled successfully"
            )
        );
    } catch (error) {
        console.error("❌ sendBroadcastMessage error:", error);
        return res.status(500).json(
            ApiResponse.error("Failed to send message", error.message)
        );
    }
});

/**
 * 📋 GET /admin/messages/sent
 * Get all sent messages
 */
const getSentMessages = asyncHandler(async (req, res) => {
    try {
        const { page = 1, limit = 10, search = "" } = req.query;
        const skip = (Number(page) - 1) * Number(limit);

        const query = { status: "Sent" };
        if (search) {
            query.$or = [
                { subject: { $regex: search, $options: "i" } },
                { message: { $regex: search, $options: "i" } },
            ];
        }

        const [messages, total] = await Promise.all([
            AdminMessage.find(query)
                .sort({ sentAt: -1 })
                .skip(skip)
                .limit(Number(limit))
                .lean(),
            AdminMessage.countDocuments(query),
        ]);

        return res.status(200).json(
            ApiResponse.success(
                messages,
                "Sent messages fetched successfully",
                {
                    page: Number(page),
                    limit: Number(limit),
                    total,
                    totalPages: Math.ceil(total / Number(limit)),
                }
            )
        );
    } catch (error) {
        console.error("❌ getSentMessages error:", error);
        return res.status(500).json(
            ApiResponse.error("Failed to fetch sent messages", error.message)
        );
    }
});

/**
 * 📅 GET /admin/messages/scheduled
 * Get all scheduled messages
 */
const getScheduledMessages = asyncHandler(async (req, res) => {
    try {
        const { page = 1, limit = 10, search = "" } = req.query;
        const skip = (Number(page) - 1) * Number(limit);

        const query = { status: "Scheduled" };
        if (search) {
            query.$or = [
                { subject: { $regex: search, $options: "i" } },
                { message: { $regex: search, $options: "i" } },
            ];
        }

        const [messages, total] = await Promise.all([
            AdminMessage.find(query)
                .sort({ scheduledAt: 1 })
                .skip(skip)
                .limit(Number(limit))
                .lean(),
            AdminMessage.countDocuments(query),
        ]);

        return res.status(200).json(
            ApiResponse.success(
                messages,
                "Scheduled messages fetched successfully",
                {
                    page: Number(page),
                    limit: Number(limit),
                    total,
                    totalPages: Math.ceil(total / Number(limit)),
                }
            )
        );
    } catch (error) {
        console.error("❌ getScheduledMessages error:", error);
        return res.status(500).json(
            ApiResponse.error("Failed to fetch scheduled messages", error.message)
        );
    }
});

/**
 * ❌ PATCH /admin/messages/:id/cancel
 * Cancel a scheduled message
 */
const cancelScheduledMessage = asyncHandler(async (req, res) => {
    try {
        const { id } = req.params;

        const message = await AdminMessage.findById(id);
        if (!message) {
            return res.status(404).json(ApiResponse.error("Message not found"));
        }

        if (message.status !== "Scheduled") {
            return res.status(400).json(
                ApiResponse.error("Only scheduled messages can be cancelled")
            );
        }

        // Cancel the timer
        const { cancelScheduledMessage: cancelTimer } = await import("../../services/adminMessage.service.js");
        cancelTimer(message._id.toString());

        message.status = "Cancelled";
        await message.save();

        return res.status(200).json(
            ApiResponse.success(
                { messageId: message._id, status: "Cancelled" },
                "Scheduled message cancelled successfully"
            )
        );
    } catch (error) {
        console.error("❌ cancelScheduledMessage error:", error);
        return res.status(500).json(
            ApiResponse.error("Failed to cancel message", error.message)
        );
    }
});

/**
 * ✏️ PUT /admin/messages/:id
 * Update a scheduled message
 */
const updateScheduledMessage = asyncHandler(async (req, res) => {
    try {
        const { id } = req.params;
        const { subject, message, targetAudience, scheduledAt } = req.body;

        const adminMessage = await AdminMessage.findById(id);
        if (!adminMessage) {
            return res.status(404).json(ApiResponse.error("Message not found"));
        }

        if (adminMessage.status !== "Scheduled") {
            return res.status(400).json(
                ApiResponse.error("Only scheduled messages can be edited")
            );
        }

        if (subject) adminMessage.subject = subject;
        if (message) adminMessage.message = message;
        if (targetAudience) adminMessage.targetAudience = targetAudience;
        if (scheduledAt) {
            adminMessage.scheduledAt = moment.tz(scheduledAt, IST_TIMEZONE).toDate();
        }

        await adminMessage.save();

        return res.status(200).json(
            ApiResponse.success(adminMessage, "Scheduled message updated successfully")
        );
    } catch (error) {
        console.error("❌ updateScheduledMessage error:", error);
        return res.status(500).json(
            ApiResponse.error("Failed to update message", error.message)
        );
    }
});

/**
 * 🎯 GET /admin/messages/audience-count
 * Get estimated recipient count for each audience
 */
const getAudienceCount = asyncHandler(async (req, res) => {
    try {
        const [allUsers, owners, managers, tenants, serviceProviders] = await Promise.all([
            User.countDocuments({ FcmTokens: { $exists: true, $ne: [] } }),
            User.countDocuments({ role: "Owner", FcmTokens: { $exists: true, $ne: [] } }),
            User.countDocuments({ role: "Manager", FcmTokens: { $exists: true, $ne: [] } }),
            User.countDocuments({ role: "Tenant", FcmTokens: { $exists: true, $ne: [] } }),
            Service.countDocuments({ fcmToken: { $exists: true, $ne: "" } }),
        ]);

        return res.status(200).json(
            ApiResponse.success(
                {
                    "All Users": allUsers,
                    "All Owners": owners,
                    "All Managers": managers,
                    "All Tenants": tenants,
                    "All Service Providers": serviceProviders,
                },
                "Audience counts fetched successfully"
            )
        );
    } catch (error) {
        console.error("❌ getAudienceCount error:", error);
        return res.status(500).json(
            ApiResponse.error("Failed to fetch audience counts", error.message)
        );
    }
});

export const adminMessageController = {
    sendBroadcastMessage,
    getSentMessages,
    getScheduledMessages,
    cancelScheduledMessage,
    updateScheduledMessage,
    getAudienceCount,
};
