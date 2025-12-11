/**
 * 📱 Notification Service
 * Centralized service for sending push notifications via Firebase Cloud Messaging
 */

import admin from "../firebase/firebase.js";
import { User } from "../models/users/User.model.js";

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
        const user = await User.findById(userId).select("FcmTokens fullName").lean();

        if (!user) {
            console.log(`⚠️ User ${userId} not found for notification`);
            return { success: false, results: [], errors: [{ message: "User not found" }] };
        }

        if (!user.FcmTokens || user.FcmTokens.length === 0) {
            console.log(`⚠️ User ${user.fullName} (${userId}) has no FCM tokens`);
            return { success: false, results: [], errors: [{ message: "No FCM tokens" }] };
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
 * 🔔 Send notification to multiple users
 * @param {Array<string>} userIds - Array of MongoDB ObjectIds
 * @param {string} title - Notification title
 * @param {string} body - Notification body
 * @param {object} data - Optional data payload
 * @returns {Promise<{success: boolean, results: Array, errors: Array}>}
 */
export async function sendNotificationToUsers(userIds, title, body, data = {}) {
    const allResults = [];
    const allErrors = [];

    for (const userId of userIds) {
        if (!userId) continue;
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
 * @param {string} ownerId - Owner's MongoDB ObjectId
 * @param {string} managerId - Manager's MongoDB ObjectId (optional)
 * @param {string} flatNumber - Flat number
 * @param {number} amount - Payment amount
 */
export async function notifyRentPaymentReceived(ownerId, managerId, flatNumber, amount) {
    const title = `Rent Payment Received for Flat ${flatNumber}`;
    const body = `₹${amount} received`;
    const data = { type: "RENT_PAYMENT_RECEIVED", flatNumber, amount: String(amount) };

    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * ⏰ Notify about pending rent reminder
 * @param {string} ownerId - Owner's MongoDB ObjectId
 * @param {string} managerId - Manager's MongoDB ObjectId (optional)
 * @param {string} tenantId - Tenant's MongoDB ObjectId
 * @param {string} flatNumber - Flat number
 * @param {number} daysUntilDue - Days until rent is due
 */
export async function notifyPendingRentReminder(ownerId, managerId, tenantId, flatNumber, daysUntilDue) {
    const title = `Pending Rent: Flat ${flatNumber} due in ${daysUntilDue} days`;
    const body = `Rent payment reminder for Flat ${flatNumber}`;
    const data = { type: "PENDING_RENT_REMINDER", flatNumber, daysUntilDue: String(daysUntilDue) };

    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🔧 Notify owner/manager about maintenance request from tenant
 * @param {string} ownerId - Owner's MongoDB ObjectId
 * @param {string} managerId - Manager's MongoDB ObjectId (optional)
 * @param {string} tenantName - Name of the tenant
 * @param {string} flatNumber - Flat number
 * @param {string} subject - Message subject/issue description
 */
export async function notifyMaintenanceRequest(ownerId, managerId, tenantName, flatNumber, subject) {
    const title = `Maintenance Request: ${subject}`;
    const body = `${tenantName} from Flat ${flatNumber} has submitted a maintenance request`;
    const data = { type: "MAINTENANCE_REQUEST", flatNumber, subject };

    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🏠 Notify owner/manager when new tenant is added to a flat
 * @param {string} ownerId - Owner's MongoDB ObjectId
 * @param {string} managerId - Manager's MongoDB ObjectId (optional)
 * @param {string} tenantName - Name of the tenant
 * @param {string} flatNumber - Flat number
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
    notifyMaintenanceRequest,
    notifyNewTenantAdded,
};

export default notificationService;
