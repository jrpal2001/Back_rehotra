/**
 * 📢 Admin Message Service
 * Handles processing of scheduled admin broadcast messages
 */

import AdminMessage from "../models/adminMessage.model.js";
import { User } from "../models/users/User.model.js";
import Service from "../models/Services.js";
import admin from "../firebase/firebase.js";
import moment from "moment-timezone";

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
 * 🎯 Get FCM tokens for target audience
 */
async function getTokensForAudience(targetAudience) {
    let users = [];

    switch (targetAudience) {
        case "All Users":
            users = await User.find({ FcmTokens: { $exists: true, $ne: [] } })
                .select("FcmTokens")
                .lean();
            break;
        case "All Owners":
            users = await User.find({ role: "Owner", FcmTokens: { $exists: true, $ne: [] } })
                .select("FcmTokens")
                .lean();
            break;
        case "All Managers":
            users = await User.find({ role: "Manager", FcmTokens: { $exists: true, $ne: [] } })
                .select("FcmTokens")
                .lean();
            break;
        case "All Tenants":
            users = await User.find({ role: "Tenant", FcmTokens: { $exists: true, $ne: [] } })
                .select("FcmTokens")
                .lean();
            break;
        case "All Service Providers":
            const services = await Service.find({ fcmToken: { $exists: true, $ne: "" } })
                .select("fcmToken")
                .lean();
            return {
                tokens: services.map((s) => s.fcmToken).filter(Boolean),
                count: services.length,
            };
        default:
            return { tokens: [], count: 0 };
    }

    const allTokens = users.flatMap((u) => u.FcmTokens || []);
    return { tokens: allTokens, count: users.length };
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
            const { tokens, count } = await getTokensForAudience(adminMessage.targetAudience);

            if (tokens.length === 0) {
                adminMessage.status = "Failed";
                adminMessage.recipientCount = 0;
                await adminMessage.save();
                console.log(`⚠️  [Cron] No recipients for message ${adminMessage._id}`);
                continue;
            }

            const results = await sendFCMToTokens(tokens, adminMessage.subject, adminMessage.message);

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

export default { processScheduledMessages };
