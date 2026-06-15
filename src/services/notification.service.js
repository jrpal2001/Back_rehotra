/**
 * 📱 Notification Service
 * Centralized service for sending push notifications via Firebase Cloud Messaging
 * Integrates with NotificationSetting to respect owner's preferences
 */

import admin from "../firebase/firebase.js";
import { User } from "../models/users/User.model.js";
import Admin from "../models/admin/Admin.js";
import Notification from "../firebase/notification.model.js";
import { NotificationSetting } from "../models/notification.model.js";
import moment from "moment-timezone";

/**
 * 🔧 Map notification types to setting keys
 */
const NOTIFICATION_TYPE_TO_SETTING = {
    "RENT_PAYMENT_RECEIVED": "rentBalance",
    "PENDING_RENT_REMINDER": "rentPendingReminder",
    "UPCOMING_MONTH_RENT": "upcomingMonthRent",
    "YEARLY_RENT_INCREASE": "yearlyRentIncrease",
    "AGREEMENT_RENEWAL": "agreementRenewal",
    "RENT_DISCOUNT_APPLIED": null,
    "LEASE_MAINTENANCE_REMINDER": null,
    // These types don't have settings, always send
    "MAINTENANCE_REQUEST": null,
    "NEW_TENANT_ADDED": null,
    "ADMIN_BROADCAST": null,
    "SETTLEMENT_OWNER_REQUESTED": null,
    "SETTLEMENT_ESCALATED_TO_ADMIN": null,
    "SETTLEMENT_ADMIN_PROCEEDING": null,
    "SETTLEMENT_SENT_TO_TENANT": null,
    "SETTLEMENT_TENANT_ACCEPTED": null,
    "SETTLEMENT_TENANT_REJECTED": null,
    "SETTLEMENT_SUPPORT_CONTACT": null,
    "SETTLEMENT_AUTO_ACCEPTED": null,
    "SETTLEMENT_UNASSIGN_REMINDER": null,
    "SETTLEMENT_PERMISSION_REQUESTED": null,
    "SETTLEMENT_PERMISSION_GRANTED": null,
    "PG_BED_ASSIGNED": null,
    "PG_TENANCY_CONDITIONS_UPDATED": null,
    "PG_LEAVE_REQUEST_CREATED": null,
    "PG_TENANT_CHECKOUT": null,
    "FLAT_ASSIGNED": null,
    "VISIT_REQUEST_TIME_CHANGED": null,
    "VISIT_REQUEST_OWNER_ACCEPTED": null,
    "VISIT_REQUEST_OWNER_REJECTED": null,
    "PG_COMPLAINT_CREATED": null,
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
        let user = await User.findById(userId).select("FcmTokens fullName role").lean();
        let tokens = [];
        let name = "User";

        if (user) {
            tokens = user.FcmTokens || [];
            name = user.fullName || "User";
        } else {
            // Check Admin collection if not found in User
            const adminDoc = await Admin.findById(userId).select("fcmToken name").lean();
            if (adminDoc) {
                user = { ...adminDoc, role: "Admin", fullName: adminDoc.name };
                tokens = adminDoc.fcmToken ? [adminDoc.fcmToken] : [];
                name = adminDoc.name || "Admin";
            }
        }

        if (!user) {
            console.log(`⚠️ User/Admin ${userId} not found for notification`);
            return { success: false, results: [], errors: [{ message: "Recipient not found" }] };
        }

        if (tokens.length === 0) {
            console.log(`⚠️ ${name} (${userId}) has no FCM tokens`);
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

        for (const token of tokens) {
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
                console.log(`✅ Notification sent to ${name}: ${title}`);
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

    const title = `💰 Rent Received - ₹${amount}`;
    let body = `🏢 ${buildingName || 'Building'}`;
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
 * 🎯 Notify tenant when rent discount is applied
 * No setting key - always sends
 */
export async function notifyRentDiscountApplied(tenantId, details) {
    const {
        tenantName,
        buildingName,
        floorLabel,
        flatNumber,
        month,
        year,
        discountAmount,
        finalPayable
    } = details;

    const title = `🎯 Rent Discount Applied`;
    let body = `🏢 ${buildingName || 'Building'}`;
    if (floorLabel) body += ` | ${floorLabel}`;
    body += ` | Flat ${flatNumber}`;
    if (month && year) body += `\n📅 ${month} ${year}`;
    body += `\n💸 Discount: ₹${discountAmount || 0}`;
    body += `\n✅ Final Payable: ₹${finalPayable || 0}`;

    const data = {
        type: "RENT_DISCOUNT_APPLIED",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        floorLabel: floorLabel || "",
        flatNumber: flatNumber || "",
        month: month || "",
        year: year ? String(year) : "",
        discountAmount: String(discountAmount || 0),
        finalPayable: String(finalPayable || 0),
    };

    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * ⏰ Notify about pending rent reminder
 * Setting key: rentPendingReminder
 */
export async function notifyPendingRentReminder(ownerId, managerId, tenantId, details) {
    const { tenantName, buildingName, floorLabel, flatNumber, daysUntilDue, dueDate } = details;

    const title = `⏰ Rent Due in ${daysUntilDue} days`;
    let body = `🏢 ${buildingName || 'Building'}`;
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
    let body = `🏢 ${buildingName || 'Building'}`;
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
    let body = `🏢 ${buildingName || 'Building'}`;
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
 * 📝 Notify about agreement renewal / lease end
 * Triggered 60, 30, and 15 days before leaseEnd
 * Setting key: agreementRenewal
 */
export async function notifyAgreementRenewal(ownerId, managerId, tenantId, details) {
    const { tenantName, buildingName, flatNumber, renewalDate, daysRemaining } = details;

    const title = `⏰ Lease End Date Approaching`;
    let body = `🏢 ${buildingName || 'Building'} | Flat ${flatNumber}`;
    body += `\n👤 ${tenantName || 'Tenant'}`;
    body += `\n📅 Lease End Date: ${renewalDate}`;
    body += `\n\n📢 Notice: The lease end date is approaching. [Tenant: Your lease end date is coming. Contact owner to extend the lease or if you want to leave tell the owner].`;

    const data = {
        type: "AGREEMENT_RENEWAL",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        flatNumber: flatNumber || "",
        renewalDate: renewalDate || "",
        daysRemaining: String(daysRemaining || "")
    };

    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * ⏰ Notify about lease maintenance payment due/upcoming
 */
export async function notifyLeaseMaintenanceReminder(ownerId, managerId, tenantId, details) {
    const { tenantName, buildingName, flatNumber, periodLabel, amount, dueDate, type } = details;

    let title = "";
    let body = "";

    if (type === "upcoming_2_days") {
        title = `⏰ Maintenance Payment Upcoming - Flat ${flatNumber}`;
        body = `🏢 ${buildingName || 'Building'} | Flat ${flatNumber}\n👤 Tenant: ${tenantName}\n📅 Maintenance for ${periodLabel} is starting soon. Payable: ₹${amount}.\n💳 Payment period starts in 2 days. Due Date: ${dueDate}.`;
    } else if (type === "start_day") {
        title = `📅 Maintenance Period Started - Flat ${flatNumber}`;
        body = `🏢 ${buildingName || 'Building'} | Flat ${flatNumber}\n👤 Tenant: ${tenantName}\n📅 Maintenance payment for ${periodLabel} is now open. Payable: ₹${amount}.\n💳 Due Date: ${dueDate}.`;
    } else if (type === "due_day") {
        title = `⚠️ Maintenance Payment Due Today - Flat ${flatNumber}`;
        body = `🏢 ${buildingName || 'Building'} | Flat ${flatNumber}\n👤 Tenant: ${tenantName}\n📅 Maintenance payment for ${periodLabel} is due TODAY.\n💳 Total Payable: ₹${amount}. Please pay immediately.`;
    }

    const data = {
        type: "LEASE_MAINTENANCE_REMINDER",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        flatNumber: flatNumber || "",
        periodLabel: periodLabel || "",
        amount: String(amount || 0),
        dueDate: dueDate || "",
        reminderType: type,
    };

    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🧾 Notify owner/manager to create settlement and unassign
 * Triggered 7, 3, and 1 days before leaseEnd
 */
export async function notifySettlementUnassignReminder(ownerId, managerId, details) {
    const { tenantName, buildingName, flatNumber, daysRemaining } = details;

    const title = `🧾 Settlement & Unassign Reminder`;
    const body = `Lease for ${tenantName || "Tenant"} at Flat ${flatNumber} (${buildingName || "building"}) is ending in ${daysRemaining} day(s). Please create a settlement and unassign the tenant.`;

    const data = {
        type: "SETTLEMENT_UNASSIGN_REMINDER",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
        daysRemaining: String(daysRemaining || "")
    };

    const userIds = [ownerId, managerId].filter(Boolean);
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
    let body = `🏢 ${buildingName || 'Building'}`;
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
 * 🔧 Notify owner/manager about a PG complaint logged by a tenant
 */
export async function notifyPgComplaintCreated(ownerId, managerId, details) {
    const { tenantName, buildingName, roomNumber, bedCode, title: complaintTitle, description } = details;

    const title = `🚨 PG Complaint: ${tenantName} - ${complaintTitle}`;

    let body = `🏢 ${buildingName || 'PG'}`;
    if (roomNumber) body += ` | Room ${roomNumber}`;
    if (bedCode) body += ` | Bed ${bedCode}`;
    body += `\n📝 ${description || complaintTitle}`;

    const data = {
        type: "PG_COMPLAINT_CREATED",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        roomNumber: roomNumber || "",
        bedCode: bedCode || "",
        title: complaintTitle || "",
        description: description || ""
    };

    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}


/**
 * 🌴 Notify owner/manager when a tenant submits a leave request
 */
export async function notifyPgLeaveRequestCreated(ownerId, managerId, details) {
    const { tenantName, buildingName, roomNumber, bedCode, startDate, endDate, reason } = details;

    const title = `🌴 PG Leave Request: ${tenantName}`;

    let body = `🏢 ${buildingName || 'PG'}`;
    if (roomNumber) body += ` | Room ${roomNumber}`;
    if (bedCode) body += ` | Bed ${bedCode}`;
    
    const formattedStart = moment(startDate).tz("Asia/Kolkata").format("DD MMM YYYY");
    const formattedEnd = moment(endDate).tz("Asia/Kolkata").format("DD MMM YYYY");
    body += `\n📅 Leave: ${formattedStart} to ${formattedEnd}`;
    if (reason) body += `\n📝 Reason: ${reason}`;

    const data = {
        type: "PG_LEAVE_REQUEST_CREATED",
        tenantName: tenantName || "",
        buildingName: buildingName || "",
        roomNumber: roomNumber || "",
        bedCode: bedCode || "",
        startDate: startDate ? new Date(startDate).toISOString() : "",
        endDate: endDate ? new Date(endDate).toISOString() : "",
        reason: reason || ""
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

// ============================================
//    🆕 ASSIGNMENT APPROVAL NOTIFICATIONS
// ============================================

/**
 * 📩 Notify tenant about pending assignment (needs acceptance)
 */
export async function notifyAssignmentPending(tenantId, details) {
    const { flatNumber, buildingName, ownerName } = details;
    const title = `🏠 New Flat Assignment Request`;
    const body = `${ownerName || "Owner"} wants to assign you to Flat ${flatNumber} in ${buildingName || "building"}. Please accept or reject.`;
    const data = { type: "ASSIGNMENT_PENDING", flatNumber: flatNumber || "", buildingName: buildingName || "" };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * ✅ Notify owner/manager when tenant accepts assignment
 */
export async function notifyAssignmentAccepted(ownerId, managerId, details) {
    const { tenantName, flatNumber } = details;
    const title = `✅ Tenant Accepted Assignment`;
    const body = `${tenantName || "Tenant"} has accepted the assignment for Flat ${flatNumber}`;
    const data = { type: "ASSIGNMENT_ACCEPTED", flatNumber: flatNumber || "", tenantName: tenantName || "" };
    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * ❌ Notify owner/manager when tenant rejects assignment
 */
export async function notifyAssignmentRejected(ownerId, managerId, details) {
    const { tenantName, flatNumber } = details;
    const title = `❌ Tenant Rejected Assignment`;
    const body = `${tenantName || "Tenant"} has rejected the assignment for Flat ${flatNumber}. The flat is now available again.`;
    const data = { type: "ASSIGNMENT_REJECTED", flatNumber: flatNumber || "", tenantName: tenantName || "" };
    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🔄 Notify tenant about reassignment (lease renewal) proposal
 */
export async function notifyReassignmentProposed(tenantId, details) {
    const { flatNumber, buildingName, newLeaseEnd } = details;
    const title = `🔄 Lease Renewed`;
    const body = `Your lease for Flat ${flatNumber} in ${buildingName || "building"} has been renewed until ${newLeaseEnd || "new date"}. New conditions (if any) will apply automatically.`;
    const data = { type: "REASSIGNMENT_APPLIED", flatNumber: flatNumber || "", buildingName: buildingName || "" };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 📝 Notify tenant about condition update proposal
 */
export async function notifyConditionUpdateProposed(tenantId, details) {
    const { flatNumber, buildingName, changeDescription } = details;
    const title = `📝 Condition Update Request`;
    const body = `New conditions proposed for Flat ${flatNumber}: ${changeDescription || "Details updated"}. Please accept or reject.`;
    const data = { type: "CONDITION_UPDATE_PROPOSED", flatNumber: flatNumber || "", buildingName: buildingName || "" };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 📢 Notify owner/manager about tenant's response to reassignment/condition update
 */
export async function notifyUpdateResponse(ownerId, managerId, details) {
    const { tenantName, flatNumber, updateType, accepted } = details;
    const status = accepted ? "Accepted ✅" : "Rejected ❌";
    const typeLabel = updateType === "Reassignment" ? "Lease Renewal" : "Condition Update";
    const title = `${typeLabel} ${status}`;
    const body = `${tenantName || "Tenant"} has ${accepted ? "accepted" : "rejected"} the ${typeLabel.toLowerCase()} for Flat ${flatNumber}`;
    const data = { type: "UPDATE_RESPONSE", flatNumber: flatNumber || "", tenantName: tenantName || "", updateType: updateType || "", accepted: String(accepted) };
    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 📨 Notify tenant that owner/manager wants to update conditions (Step 1: Permission)
 */
export async function notifyUpdatePermissionRequested(tenantId, details) {
    const { flatNumber, buildingName, ownerName } = details;
    const title = `📝 Update Permission Request`;
    const body = `${ownerName || "Owner/Manager"} wants to update the conditions for Flat ${flatNumber} in ${buildingName}. Please grant or deny permission.`;
    const data = { type: "UPDATE_PERMISSION_REQUEST", flatNumber: flatNumber || "", buildingName: buildingName || "" };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 📩 Notify owner/manager about tenant's response to update permission
 */
export async function notifyUpdatePermissionResponse(ownerId, managerId, details) {
    const { tenantName, flatNumber, accepted } = details;
    const status = accepted ? "Granted ✅" : "Denied ❌";
    const title = `Update Permission ${status}`;
    const body = `${tenantName || "Tenant"} has ${accepted ? "granted" : "denied"} permission to update conditions for Flat ${flatNumber}.`;
    const data = { type: "UPDATE_PERMISSION_RESPONSE", flatNumber: flatNumber || "", tenantName: tenantName || "", accepted: String(accepted) };
    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * ⏰ Notify both parties about auto-unassignment at lease end
 */
export async function notifyAutoUnassign(ownerId, managerId, tenantId, details) {
    const { tenantName, flatNumber, buildingName } = details;
    const title = `⏰ Lease Ended - Tenant Unassigned`;
    const body = `The lease for ${tenantName || "Tenant"} at Flat ${flatNumber} in ${buildingName || "building"} has ended. Settlement has been created and the tenant has been unassigned.`;
    const data = { type: "AUTO_UNASSIGN", flatNumber: flatNumber || "", tenantName: tenantName || "" };
    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🧾 Notify tenant when owner/manager initiates settlement
 */
export async function notifySettlementOwnerRequested(tenantId, details) {
    const { flatNumber, initiatedByName } = details;
    const title = `🧾 Settlement Request`;
    // const body = `${initiatedByName || "Owner/Manager"} initiated settlement for Flat ${flatNumber || ""}. Please accept or reject.`;
    const body = `Your settlement request has been initiated for Flat ${flatNumber || ""}.Please review and accept or reject the request.`;
    const data = {
        type: "SETTLEMENT_OWNER_REQUESTED",
        flatNumber: flatNumber || "",
        initiatedByName: initiatedByName || "",
    };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 🚨 Notify all admins when owner/manager escalates settlement
 */
export async function notifySettlementEscalatedToAdmin(adminIds, details) {
    const { tenantName, flatNumber, escalatedByName } = details;
    const title = `🚨 Settlement Escalated`;
    const body = `${escalatedByName || "Owner/Manager"} escalated settlement for ${tenantName || "Tenant"} (Flat ${flatNumber || ""}).`;
    const data = {
        type: "SETTLEMENT_ESCALATED_TO_ADMIN",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
        escalatedByName: escalatedByName || "",
    };
    return sendNotificationToUsers((adminIds || []).filter(Boolean), title, body, data);
}

/**
 * 🔄 Notify owner/manager that admin is proceeding settlement
 */
export async function notifySettlementAdminProceeding(ownerId, managerId, details) {
    const { tenantName, flatNumber, dueAtText } = details;
    const title = `🔄 Admin Proceeding Settlement`;
    const body = `Admin sent settlement for ${tenantName || "Tenant"} (Flat ${flatNumber || ""}) to tenant for response${dueAtText ? ` by ${dueAtText}` : ""}.`;
    const data = {
        type: "SETTLEMENT_ADMIN_PROCEEDING",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
        dueAtText: dueAtText || "",
    };
    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 📩 Notify tenant that admin has sent settlement with deadline
 */
export async function notifySettlementSentToTenant(tenantId, details) {
    const { flatNumber, dueAtText } = details;
    const title = `📩 Admin Settlement Request`;
    const body = `Admin reviewed settlement for Flat ${flatNumber || ""}. Please accept or reject${dueAtText ? ` before ${dueAtText}` : ""}.Otherwise, the settlement will be auto-accepted.`;
    const data = {
        type: "SETTLEMENT_SENT_TO_TENANT",
        flatNumber: flatNumber || "",
        dueAtText: dueAtText || "",
    };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * ✅ Notify owner/manager and admins when tenant accepts settlement
 */
export async function notifySettlementTenantAccepted(ownerId, managerId, adminIds, details) {
    const { tenantName, flatNumber } = details;
    const title = `✅ Settlement Accepted`;
    const body = `${tenantName || "Tenant"} accepted settlement for Flat ${flatNumber || ""}. No further admin action is required.`;
    const data = {
        type: "SETTLEMENT_TENANT_ACCEPTED",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
    };
    const userIds = [ownerId, managerId, ...(adminIds || [])].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * ❌ Notify owner, manager, and admins when tenant rejects settlement with reason
 */
export async function notifySettlementTenantRejected(ownerId, managerId, adminIds, details) {
    const { tenantName, flatNumber, reason } = details;
    const title = `❌ Settlement Rejected`;
    const body = `${tenantName || "Tenant"} rejected settlement for Flat ${flatNumber || ""}. Reason: ${reason || "Not provided"}.`;
    const data = {
        type: "SETTLEMENT_TENANT_REJECTED",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
        reason: reason || "",
    };
    const userIds = [ownerId, managerId, ...(adminIds || [])].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 📞 Notify tenant to contact support after rejection
 */
export async function notifySettlementSupportContact(tenantId, details) {
    const { supportPhone } = details;
    const title = `📞 Settlement Support`;
    const body = `You rejected the settlement. Please contact support at ${supportPhone || "support number"}.`;
    const data = {
        type: "SETTLEMENT_SUPPORT_CONTACT",
        supportPhone: supportPhone || "",
    };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * ⏰ Notify parties when admin deadline expires and settlement auto-accepts
 */
export async function notifySettlementAutoAccepted(ownerId, managerId, tenantId, details) {
    const { tenantName, flatNumber } = details;
    const title = `⏰ Settlement Auto-Accepted`;
    const body = `Tenant ${tenantName || ""} did not respond in time for Flat ${flatNumber || ""}. Admin timeout auto-accepted the settlement.`;
    const data = {
        type: "SETTLEMENT_AUTO_ACCEPTED",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
    };
    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * ✅ Notify parties when admin manually resolves a settlement after offline negotiation
 */
export async function notifySettlementAdminResolved(ownerId, managerId, tenantId, details) {
    const { tenantName, flatNumber } = details;
    const title = `✅ Settlement Resolved by Admin`;
    const body = `Admin has manually resolved the settlement for Flat ${flatNumber || ""} after reviewing the dispute with ${tenantName || "Tenant"}.`;
    const data = {
        type: "SETTLEMENT_ADMIN_RESOLVED",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
    };
    const userIds = [ownerId, managerId, tenantId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🏠 Notify tenant when owner/manager requests a visit
 */
export async function notifyVisitRequestPending(tenantId, details) {
    const { requestedByRole, requestId } = details;
    const title = `🏠 New Visit Request`;
    const body = `${requestedByRole} wants to visit your flat. Please check and respond.`;
    const data = { type: "VISIT_REQUEST_PENDING", requestId: String(requestId) };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * ✅ Notify owner/manager when tenant accepts a visit
 */
export async function notifyVisitRequestAccepted(userId, details) {
    const { tenantName, flatNumber, buildingName, visitDate, visitTime, requestId } = details;
    const title = `✅ Visit Request Accepted`;
    const body = `Tenant ${tenantName} accepted your visit for Flat ${flatNumber} in ${buildingName} on ${visitDate} at ${visitTime}.`;
    const data = { 
        type: "VISIT_REQUEST_ACCEPTED", 
        requestId: String(requestId),
        tenantName,
        flatNumber,
        buildingName,
        visitTime
    };
    return sendNotificationToUsers([userId].filter(Boolean), title, body, data);
}

/**
 * ❌ Notify owner/manager when tenant rejects a visit
 */
export async function notifyVisitRequestRejected(userId, details) {
    const { tenantName, flatNumber, reason, requestId } = details;
    const title = `❌ Visit Request Rejected`;
    const body = `Tenant ${tenantName} rejected the visit request for Flat ${flatNumber}. Reason: ${reason}`;
    const data = { type: "VISIT_REQUEST_REJECTED", requestId: String(requestId) };
    return sendNotificationToUsers([userId].filter(Boolean), title, body, data);
}

/**
 * 🔄 Notify owner/manager when tenant proposes a new time for a visit
 */
export async function notifyVisitRequestTimeChanged(userId, details) {
    const { tenantName, flatNumber, buildingName, visitDate, visitTime, requestId } = details;
    const title = `🔄 Visit Time Changed by Tenant`;
    const body = `Tenant ${tenantName} proposed a new time for Flat ${flatNumber} in ${buildingName} on ${visitDate} at ${visitTime}. Please approve or reject.`;
    const data = { 
        type: "VISIT_REQUEST_TIME_CHANGED", 
        requestId: String(requestId),
        tenantName,
        flatNumber,
        buildingName,
        visitTime
    };
    return sendNotificationToUsers([userId].filter(Boolean), title, body, data);
}

/**
 * ✅ Notify tenant when owner accepts the counter-proposed visit time
 */
export async function notifyVisitRequestOwnerAccepted(tenantId, details) {
    const { ownerName, flatNumber, buildingName, visitDate, visitTime, requestId } = details;
    const title = `✅ Visit Request Confirmed`;
    const body = `${ownerName || "Owner"} accepted the proposed visit time for Flat ${flatNumber} on ${visitDate} at ${visitTime}.`;
    const data = { 
        type: "VISIT_REQUEST_OWNER_ACCEPTED", 
        requestId: String(requestId),
        ownerName,
        flatNumber,
        buildingName,
        visitTime
    };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * ❌ Notify tenant when owner rejects the counter-proposed visit time
 */
export async function notifyVisitRequestOwnerRejected(tenantId, details) {
    const { ownerName, flatNumber, buildingName, requestId } = details;
    const title = `❌ Visit Request Rejected`;
    const body = `${ownerName || "Owner"} rejected the proposed visit time for Flat ${flatNumber}.`;
    const data = { 
        type: "VISIT_REQUEST_OWNER_REJECTED", 
        requestId: String(requestId),
        ownerName,
        flatNumber,
        buildingName
    };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 🚨 Notify all admins when owner/manager requests settlement completion permission
 */
export async function notifySettlementPermissionRequestedToAdmin(adminIds, details) {
    const { tenantName, flatNumber, ownerName, reason } = details;
    const title = `🚨 Completion Permission Requested`;
    const reasonText = reason ? ` Reason: "${reason}"` : "";
    const body = `${ownerName || "Owner/Manager"} requested permission to complete settlement for Flat ${flatNumber || ""} (Tenant: ${tenantName || "Tenant"}).${reasonText}`;
    const data = {
        type: "SETTLEMENT_PERMISSION_REQUESTED",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
        ownerName: ownerName || "",
        reason: reason || "",
    };
    return sendNotificationToUsers((adminIds || []).filter(Boolean), title, body, data);
}

/**
 * ✅ Notify owner/manager when admin grants completion permission
 */
export async function notifySettlementPermissionGranted(ownerId, managerId, details) {
    const { tenantName, flatNumber } = details;
    const title = `✅ Completion Permission Granted`;
    const body = `Admin granted permission to complete the settlement for Flat ${flatNumber || ""} (Tenant: ${tenantName || "Tenant"}). You can now complete the settlement.`;
    const data = {
        type: "SETTLEMENT_PERMISSION_GRANTED",
        tenantName: tenantName || "",
        flatNumber: flatNumber || "",
    };
    const userIds = [ownerId, managerId].filter(Boolean);
    return sendNotificationToUsers(userIds, title, body, data);
}

/**
 * 🛏️ Notify tenant when directly assigned to a bed
 */
export async function notifyPgBedAssigned(tenantId, details) {
    const { buildingName, roomNumber, bedCode, rentAmount, securityDepositPaid } = details;

    const title = `🛏️ Bed Assigned - Welcome to ${buildingName}`;
    const body = `You have been checked in to Room ${roomNumber}, Bed ${bedCode}.\nRent: ₹${rentAmount} | Deposit: ₹${securityDepositPaid}`;

    const data = {
        type: "PG_BED_ASSIGNED",
        buildingName: buildingName || "",
        roomNumber: roomNumber || "",
        bedCode: bedCode || "",
        rentAmount: String(rentAmount || 0),
        securityDepositPaid: String(securityDepositPaid || 0)
    };

    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 📢 Notify tenant when tenancy conditions (rent/amenities) are updated for the next cycle
 */
export async function notifyPgTenancyConditionsUpdated(tenantId, details) {
    const { buildingName, roomNumber, bedCode, rentAmount, effectiveDate } = details;

    const formattedDate = moment(effectiveDate).format("DD-MM-YYYY");
    const title = `📢 Tenancy Conditions Updated`;
    const body = `Your PG tenancy conditions have been updated. The changes will apply starting from ${formattedDate}.\nNew Monthly Rent: ₹${rentAmount}`;

    const data = {
        type: "PG_TENANCY_CONDITIONS_UPDATED",
        buildingName: buildingName || "",
        roomNumber: roomNumber || "",
        bedCode: bedCode || "",
        rentAmount: String(rentAmount || 0),
        effectiveDate: String(effectiveDate || "")
    };

    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 🚪 Notify tenant when they check out / settlement is finalized
 */
export async function notifyPgTenantCheckedOut(tenantId, details) {
    const { buildingName, roomNumber, bedCode, refundAmount, checkOutDate } = details;

    const formattedDate = moment(checkOutDate).format("DD-MM-YYYY");
    const title = `🚪 PG Checked Out - ${buildingName}`;
    let body = `You have been checked out from Room ${roomNumber}, Bed ${bedCode} on ${formattedDate}.`;
    if (refundAmount !== undefined && refundAmount !== null && refundAmount > 0) {
        body += ` Refund Amount: ₹${refundAmount}`;
    }

    const data = {
        type: "PG_TENANT_CHECKOUT",
        buildingName: buildingName || "",
        roomNumber: roomNumber || "",
        bedCode: bedCode || "",
        checkOutDate: String(checkOutDate || ""),
        refundAmount: String(refundAmount || 0)
    };

    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 🏠 Notify tenant when owner/manager assigns them to a flat directly
 */
export async function notifyTenantAssignedDirectly(tenantId, details) {
    const { flatNumber, buildingName, ownerName } = details;
    const title = `🏠 Flat Assigned - Welcome to ${buildingName}`;
    const body = `You have been assigned to Flat ${flatNumber} by ${ownerName || "Owner"}.`;
    const data = { type: "FLAT_ASSIGNED", flatNumber: flatNumber || "", buildingName: buildingName || "" };
    return sendNotificationToUsers([tenantId].filter(Boolean), title, body, data);
}

/**
 * 📋 Export all notification functions
 */
export const notificationService = {
    sendNotificationToUser,
    sendNotificationToUsers,
    notifyRentPaymentReceived,
    notifyRentDiscountApplied,
    notifyPendingRentReminder,
    notifyUpcomingMonthRent,
    notifyYearlyRentIncrease,
    notifyAgreementRenewal,
    notifyLeaseMaintenanceReminder,
    notifyMaintenanceRequest,
    notifyNewTenantAdded,
    notifyAssignmentPending,
    notifyAssignmentAccepted,
    notifyAssignmentRejected,
    notifyReassignmentProposed,
    notifyConditionUpdateProposed,
    notifyUpdateResponse,
    notifyAutoUnassign,
    notifyUpdatePermissionRequested,
    notifyUpdatePermissionResponse,
    notifySettlementOwnerRequested,
    notifySettlementEscalatedToAdmin,
    notifySettlementAdminProceeding,
    notifySettlementSentToTenant,
    notifySettlementTenantAccepted,
    notifySettlementTenantRejected,
    notifySettlementSupportContact,
    notifySettlementAutoAccepted,
    notifySettlementAdminResolved,
    notifySettlementUnassignReminder,
    notifySettlementPermissionRequestedToAdmin,
    notifySettlementPermissionGranted,
    notifyVisitRequestPending,
    notifyVisitRequestAccepted,
    notifyVisitRequestRejected,
    notifyVisitRequestTimeChanged,
    notifyVisitRequestOwnerAccepted,
    notifyVisitRequestOwnerRejected,
    notifyPgComplaintCreated,
    notifyPgBedAssigned,
    notifyPgTenancyConditionsUpdated,
    notifyPgLeaveRequestCreated,
    notifyPgTenantCheckedOut,
    notifyTenantAssignedDirectly
};

export default notificationService;
