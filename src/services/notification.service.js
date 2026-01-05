/**
 * 📱 Notification Service
 * Centralized service for sending push notifications via Firebase Cloud Messaging
 * Integrates with NotificationSetting to respect owner's preferences
 */

import admin from "../firebase/firebase.js";
import { User } from "../models/users/User.model.js";
import Notification from "../firebase/notification.model.js";
import { NotificationSetting } from "../models/notification.model.js";

/**
 * 🔧 Map notification types to setting keys
 */
const NOTIFICATION_TYPE_TO_SETTING = {
    "RENT_PAYMENT_RECEIVED": "rentBalance",
    "PENDING_RENT_REMINDER": "rentPendingReminder",
    "UPCOMING_MONTH_RENT": "upcomingMonthRent",
    "YEARLY_RENT_INCREASE": "yearlyRentIncrease",
    "AGREEMENT_RENEWAL": "agreementRenewal",
    // These types don't have settings, always send
    "MAINTENANCE_REQUEST": null,
    "NEW_TENANT_ADDED": null,
    "ADMIN_BROADCAST": null,
};

/**
 * 🔍 Check if owner has enabled push notification for this type
 * @param {string} ownerId - Owner's MongoDB ObjectId
 * @param {string} notificationType - Type of notification (e.g., "RENT_PAYMENT_RECEIVED")
 * @returns {Promise<boolean>} - True if push notification should be sent
 */
async function shouldSendPushToOwner(ownerId, notificationType) {
    try {
        const settingKey = NOTIFICATION_TYPE_TO_SETTING[notificationType];

        console.log(`🔍 Checking settings for owner ${ownerId}, type: ${notificationType}, settingKey: ${settingKey}`);

        // If no setting key mapped, always send (e.g., maintenance requests)
        if (!settingKey) {
            console.log(`✅ No setting key for ${notificationType}, always send`);
            return true;
        }

        // Get owner's notification settings
        const settings = await NotificationSetting.findOne({ owner: ownerId }).lean();

        // If no settings found, default to true (send notifications)
        if (!settings) {
            console.log(`✅ No settings found for owner ${ownerId}, defaulting to send`);
            return true;
        }

        const settingValue = settings[settingKey];
        console.log(`🔍 Settings found: ${settingKey} = ${settingValue}`);

        // Return the setting value (true = send, false = don't send)
        return settingValue !== false;
    } catch (error) {
        console.error("⚠️ Error checking notification settings:", error.message);
        // Default to sending on error
        return true;
    }
}

/**
 * 🔔 Send notification to a single user by their ID
 * @param {string} userId - MongoDB ObjectId of the user
 * @param {string} title - Notification title
 * @param {string} body - Notification body
 * @param {object} data - Optional data payload
 * @returns {Promise<{success: boolean, results: Array, errors: Array}>}
 */
export async function sendNotificationToUser(userId, title, body, data = {}) {
    try {
        const user = await User.findById(userId).select("FcmTokens fullName role").lean();

        if (!user) {
            console.log(`⚠️ User ${userId} not found for notification`);
            return { success: false, results: [], errors: [{ message: "User not found" }] };
        }

        if (!user.FcmTokens || user.FcmTokens.length === 0) {
            console.log(`⚠️ User ${user.fullName} (${userId}) has no FCM tokens`);
            return { success: false, results: [], errors: [{ message: "No FCM tokens" }] };
        }

        // 🔍 Check if owner has enabled this notification type
        if (user.role === "Owner" && data.type) {
            const shouldSend = await shouldSendPushToOwner(userId, data.type);
            if (!shouldSend) {
                console.log(`🔕 Push notification disabled for ${user.fullName}: ${data.type}`);
                return { success: true, results: [], errors: [], skipped: true };
            }
        }

        const results = [];
        const errors = [];

        for (const token of user.FcmTokens) {
            try {
                const message = {
                    notification: { title, body },
                    data: { ...data, click_action: "FLUTTER_NOTIFICATION_CLICK" },
                    token,
                    android: { priority: "high" },
                    apns: {
                        payload: {
                            aps: {
                                sound: "default",
                                "content-available": 1,
                            },
                        },
                    },
                };

                const response = await admin.messaging().send(message);
                results.push({ token, success: true, response });
                console.log(`✅ Notification sent to ${user.fullName}: ${title}`);
            } catch (error) {
                errors.push({ token, error: error.message });
                console.error(`❌ Failed to send to token: ${error.message}`);
            }
        }

        return { success: results.length > 0, results, errors };
    } catch (error) {
        console.error("❌ sendNotificationToUser error:", error);
        return { success: false, results: [], errors: [{ message: error.message }] };
    }
}

/**
 * 🔔 Send notification to multiple users and save to database
 * Always saves to database, but only sends push based on user's settings
 * @param {Array<string>} userIds - Array of MongoDB ObjectIds
 * @param {string} title - Notification title
 * @param {string} body - Notification body
 * @param {object} data - Optional data payload (includes type, groupName, etc.)
 * @returns {Promise<{success: boolean, results: Array, errors: Array}>}
 */
export async function sendNotificationToUsers(userIds, title, body, data = {}) {
    const allResults = [];
    const allErrors = [];

    // Filter valid user IDs
    const validUserIds = userIds.filter(Boolean);

    // 📱 Create SEPARATE notification for each user (ensures user-specific deletion)
    // Previously: one notification with all users in array (caused deletion to affect all users)
    if (validUserIds.length > 0) {
        try {
            const notificationDocs = validUserIds.map(userId => ({
                title,
                body,
                user: [userId],  // Single user per notification
                groupName: data.type || "General",
                NotificationTime: new Date(),
            }));
            await Notification.insertMany(notificationDocs);
            console.log(`📱 Created ${notificationDocs.length} separate notification(s) for users: ${title}`);
        } catch (dbError) {
            console.error("⚠️ Failed to save notification to DB:", dbError.message);
        }
    }

    // Send FCM push notifications (respects user's notification settings)
    for (const userId of validUserIds) {
        const { results, errors } = await sendNotificationToUser(userId, title, body, data);
        allResults.push(...results);
        allErrors.push(...errors);
    }

    return { success: allResults.length > 0, results: allResults, errors: allErrors };
}

// ============================================
//          NOTIFICATION TYPE FUNCTIONS
// ============================================

/**
 * 💰 Notify owner/manager when rent payment is received
 * Setting key: rentBalance
 */
export async function notifyRentPaymentReceived(ownerId, managerId, details) {
    const { tenantName, buildingName, floorLabel, flatNumber, amount } = details;

    const title = `💰 Rent Payment Received - ₹${amount}`;
    let body = `📍 ${buildingName || 'Building'}`;
    if (floorLabel) body += ` | ${floorLabel}`;
    body += ` | Flat ${flatNumber}`;
    body += `\n👤 ${tenantName || 'Tenant'} paid ₹${amount}`;

    const data = {
        type: "RENT_PAYMENT_RECEIVED",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        floorLabel: floorLabel || "",
        flatNumber: flatNumber || "",
        amount: String(amount)
    };

    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * ⏰ Notify about pending rent reminder
 * Setting key: rentPendingReminder
 */
export async function notifyPendingRentReminder(ownerId, managerId, tenantId, details) {
    const { tenantName, buildingName, floorLabel, flatNumber, daysUntilDue, dueDate } = details;

    const title = `⏰ Rent Due in ${daysUntilDue} days`;
    let body = `📍 ${buildingName || 'Building'}`;
    if (floorLabel) body += ` | ${floorLabel}`;
    body += ` | Flat ${flatNumber}`;
    body += `\n👤 ${tenantName || 'Tenant'}`;
    if (dueDate) body += `\n📅 Due: ${dueDate}`;

    const data = {
        type: "PENDING_RENT_REMINDER",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        floorLabel: floorLabel || "",
        flatNumber: flatNumber || "",
        daysUntilDue: String(daysUntilDue)
    };

    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 📅 Notify about upcoming rent due in 5 days
 * Setting key: upcomingMonthRent
 */
export async function notifyUpcomingMonthRent(ownerId, managerId, tenantId, details) {
    const { tenantName, buildingName, floorLabel, flatNumber, dueMonth, rentAmount } = details;

    const title = `📅 Rent Due Soon - ${dueMonth}`;
    let body = `📍 ${buildingName || 'Building'}`;
    if (floorLabel) body += ` | ${floorLabel}`;
    body += ` | Flat ${flatNumber}`;
    body += `\n👤 ${tenantName || 'Tenant'}`;
    if (rentAmount) body += ` | ₹${rentAmount}`;

    const data = {
        type: "UPCOMING_MONTH_RENT",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        floorLabel: floorLabel || "",
        flatNumber: flatNumber || "",
        dueMonth: dueMonth || ""
    };

    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 📈 Notify about yearly rent increase
 * Setting key: yearlyRentIncrease
 */
export async function notifyYearlyRentIncrease(ownerId, managerId, tenantId, details) {
    const { tenantName, buildingName, floorLabel, flatNumber, oldRent, newRent } = details;

    const title = `📈 Rent Increased - Flat ${flatNumber}`;
    let body = `📍 ${buildingName || 'Building'}`;
    if (floorLabel) body += ` | ${floorLabel}`;
    body += ` | Flat ${flatNumber}`;
    body += `\n👤 ${tenantName || 'Tenant'}`;
    if (oldRent) body += `\n💰 ₹${oldRent} → ₹${newRent}`;
    else body += `\n💰 New Rent: ₹${newRent}`;

    const data = {
        type: "YEARLY_RENT_INCREASE",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        floorLabel: floorLabel || "",
        flatNumber: flatNumber || "",
        newRent: String(newRent)
    };

    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 📝 Notify about agreement renewal
 * Setting key: agreementRenewal
 */
export async function notifyAgreementRenewal(ownerId, managerId, tenantId, details) {
    const { tenantName, buildingName, floorLabel, flatNumber, renewalDate } = details;

    const title = `📝 Agreement Renewal Due`;
    let body = `📍 ${buildingName || 'Building'}`;
    if (floorLabel) body += ` | ${floorLabel}`;
    body += ` | Flat ${flatNumber}`;
    body += `\n👤 ${tenantName || 'Tenant'}`;
    body += `\n📅 Renewal Date: ${renewalDate}`;

    const data = {
        type: "AGREEMENT_RENEWAL",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        floorLabel: floorLabel || "",
        flatNumber: flatNumber || "",
        renewalDate: renewalDate || ""
    };

    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🔧 Notify owner/manager about maintenance/complaint request from tenant
 * Includes full details: tenant, building, floor, flat, subject, message
 * No setting key - always sends
 */
export async function notifyMaintenanceRequest(ownerId, managerId, details) {
    const { tenantName, buildingName, floorLabel, flatNumber, subject, message } = details;

    // Title with tenant name and subject
    const title = `Complaint: ${tenantName} - ${subject}`;

    // Full body with all details
    let body = `📍 ${buildingName || 'Building'}`;
    if (floorLabel) body += ` | ${floorLabel}`;
    body += ` | Flat ${flatNumber}`;
    body += `\n📝 ${message || subject}`;

    // Data for app navigation
    const data = {
        type: "MAINTENANCE_REQUEST",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        floorLabel: floorLabel || "",
        flatNumber: flatNumber || "",
        subject: subject || "",
        message: message || ""
    };

    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🏠 Notify owner/manager when new tenant is added to a flat
 * No setting key - always sends
 */
export async function notifyNewTenantAdded(ownerId, managerId, tenantName, flatNumber) {
    const title = `New Tenant Added to Flat ${flatNumber}`;
    const body = `${tenantName} has been assigned to Flat ${flatNumber}`;
    const data = { type: "NEW_TENANT_ADDED", flatNumber, tenantName };

    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 📋 Export all notification functions
 */
export const notificationService = {
    sendNotificationToUser,
    sendNotificationToUsers,
    notifyRentPaymentReceived,
    notifyPendingRentReminder,
    notifyUpcomingMonthRent,
    notifyYearlyRentIncrease,
    notifyAgreementRenewal,
    notifyMaintenanceRequest,
    notifyNewTenantAdded,
};

export default notificationService;

