/**
 * 📢 Admin Message Service
 * Handles processing of scheduled admin broadcast messages
 */

import AdminMessage from "../models/adminMessage.model.js";
import { User } from "../models/users/User.model.js";
import Service from "../models/Services.js";
import admin from "../firebase/firebase.js";
import moment from "moment-timezone";
import Notification from "../firebase/notification.model.js";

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
 * 🕐 Process scheduled messages that are due
 * Called by cron job every 5 minutes
 */
export async function processScheduledMessages() {
    const now = moment().tz("Asia/Kolkata");
    console.log(`⏰ [Cron] Checking scheduled messages at ${now.format("YYYY-MM-DD HH:mm:ss")}`);

    // Find messages that are scheduled and due
    const dueMessages = await AdminMessage.find({
        status: "Scheduled",
        scheduledAt: { $lte: now.toDate() },
    });

    if (dueMessages.length === 0) {
        console.log("ℹ️  [Cron] No scheduled messages to process");
        return;
    }

    console.log(`📋 [Cron] Found ${dueMessages.length} scheduled message(s) to send`);

    for (const adminMessage of dueMessages) {
        try {
            const { tokens, userIds, count } = await getTokensForAudience(adminMessage.targetAudience);

            if (tokens.length === 0) {
                adminMessage.status = "Failed";
                adminMessage.recipientCount = 0;
                await adminMessage.save();
                console.log(`⚠️  [Cron] No recipients for message ${adminMessage._id}`);
                continue;
            }

            const results = await sendFCMToTokens(tokens, adminMessage.subject, adminMessage.message);

            // 📱 Save notification to Notification collection for mobile app retrieval
            if (userIds && userIds.length > 0) {
                try {
                    await Notification.create({
                        title: adminMessage.subject,
                        body: adminMessage.message,
                        user: userIds,
                        groupName: adminMessage.targetAudience,
                        NotificationTime: new Date(),
                    });
                    console.log(`📱 [Cron] Notification saved for ${userIds.length} users`);
                } catch (notifError) {
                    console.error("⚠️ [Cron] Failed to save notification to DB:", notifError.message);
                }
            }

            adminMessage.status = "Sent";
            adminMessage.sentAt = new Date();
            adminMessage.recipientCount = count;
            adminMessage.deliveryStats = results;
            await adminMessage.save();

            console.log(`✅ [Cron] Sent message "${adminMessage.subject}" to ${count} recipient(s)`);
        } catch (error) {
            console.error(`❌ [Cron] Failed to send message ${adminMessage._id}:`, error.message);
            adminMessage.status = "Failed";
            await adminMessage.save();
        }
    }
}

// ============================================
// 🕐 DYNAMIC SCHEDULING (setTimeout-based)
// ============================================

// Store active scheduled timers (messageId -> timerId)
const scheduledTimers = new Map();

/**
 * 📤 Send a single admin message (called by setTimeout)
 */
async function sendSingleMessage(messageId) {
    try {
        const adminMessage = await AdminMessage.findById(messageId);

        if (!adminMessage || adminMessage.status !== "Scheduled") {
            scheduledTimers.delete(messageId.toString());
            return;
        }

        console.log(`📤 [Scheduler] Sending message "${adminMessage.subject}"...`);

        const { tokens, userIds, count } = await getTokensForAudience(adminMessage.targetAudience);

        if (tokens.length === 0) {
            adminMessage.status = "Failed";
            adminMessage.recipientCount = 0;
            await adminMessage.save();
            scheduledTimers.delete(messageId.toString());
            return;
        }

        const results = await sendFCMToTokens(tokens, adminMessage.subject, adminMessage.message);

        if (userIds && userIds.length > 0) {
            try {
                await Notification.create({
                    title: adminMessage.subject,
                    body: adminMessage.message,
                    user: userIds,
                    groupName: adminMessage.targetAudience,
                    NotificationTime: new Date(),
                });
            } catch (e) { }
        }

        adminMessage.status = "Sent";
        adminMessage.sentAt = new Date();
        adminMessage.recipientCount = count;
        adminMessage.deliveryStats = results;
        await adminMessage.save();

        console.log(`✅ [Scheduler] Sent "${adminMessage.subject}" to ${count} recipient(s)`);
        scheduledTimers.delete(messageId.toString());
    } catch (error) {
        console.error(`❌ [Scheduler] Failed to send message ${messageId}:`, error.message);
        await AdminMessage.findByIdAndUpdate(messageId, { status: "Failed" });
        scheduledTimers.delete(messageId.toString());
    }
}

/**
 * ⏰ Schedule a message dynamically using setTimeout
 */
export function scheduleMessage(messageId, scheduledAt) {
    const now = moment().tz("Asia/Kolkata");
    const sendTime = moment(scheduledAt).tz("Asia/Kolkata");
    const delay = sendTime.diff(now);

    // If time passed, send immediately
    if (delay <= 0) {
        sendSingleMessage(messageId);
        return;
    }

    // Cancel existing timer if any
    cancelScheduledMessage(messageId);

    // Schedule
    const timerId = setTimeout(() => sendSingleMessage(messageId), delay);
    scheduledTimers.set(messageId.toString(), timerId);

    console.log(`⏰ [Scheduler] Message scheduled for ${sendTime.format("YYYY-MM-DD HH:mm:ss")} (in ${Math.round(delay / 1000 / 60)} min)`);
}

/**
 * ❌ Cancel a scheduled message timer
 */
export function cancelScheduledMessage(messageId) {
    const id = messageId.toString();
    if (scheduledTimers.has(id)) {
        clearTimeout(scheduledTimers.get(id));
        scheduledTimers.delete(id);
    }
}

export default { processScheduledMessages, scheduleMessage, cancelScheduledMessage };
