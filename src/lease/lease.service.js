/**
 * 🧠 Lease Service
 * Business logic layer for Lease Agreements, Lease Amount Payments, and Maintenance Payments.
 *
 * Architecture:
 * - leaseAmount    → Flexible payments (any time, any amount) via LeaseAmountPayment
 * - maintenance    → Optional scheduled installments via MaintenancePayment (with late fees)
 */

import ApiError from "../utils/ApiError.js";
import { leaseRepository } from "./lease.repository.js";
import { CLOSED_LEASE_STATUSES } from "./LeaseAgreement.model.js";
import MaintenancePayment from "./LeasePayment.model.js";
import LeaseExpense from "./LeaseExpense.model.js";
import LeaseExpensePayment from "./LeaseExpensePayment.model.js";
import LeaseMaintenancePaymentRecord from "./LeaseMaintenancePaymentRecord.model.js";
import { deleteObjectByUrl } from "../utils/Aws/deletObject.js";
import moment from "moment-timezone";
import { flatRepository } from "./lease.repository.js";
import { generateReceiptNumber } from "../utils/receiptGenerator.js";
import {
  notifyAssignmentPending,
  notifyAssignmentAccepted,
  notifyAssignmentRejected,
  notifyNewTenantAdded,
  notifyTenantAssignedDirectly,
} from "../services/notification.service.js";

const IST = "Asia/Kolkata";

// =============================================
//  HELPERS
// =============================================

const toStrId = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (value._id) return String(value._id);
  return String(value);
};

const isSameId = (left, right) => toStrId(left) && toStrId(left) === toStrId(right);

const cleanFlatDetails = (flat) => {
  if (!flat) return null;
  const f = typeof flat.toObject === "function" ? flat.toObject() : flat;
  return {
    _id: f._id,
    building: f.building,
    owner: f.owner,
    manager: f.manager,
    tenant: f.tenant,
    floorNumber: f.floorNumber,
    flatNumber: f.flatNumber,
    flatType: f.flatType,
    layoutDetails: f.layoutDetails,
    areaInSqFt: f.areaInSqFt,
    isAvailable: f.isAvailable,
    usageType: f.usageType,
    rent: f.rent,
    securityDeposit: f.securityDeposit,
    maintenanceCharges: f.maintenanceCharges,
    leaseAmount: f.leaseAmount,
    leaseMaintenanceAmount: f.leaseMaintenanceAmount,
    petsAllowed: f.petsAllowed,
    membersAllowed: f.membersAllowed,
    floorLabel: f.floorLabel,
  };
};

const ensureOwnerOrManagerAccess = async ({ flat, user, roleKey }) => {
  if (!flat) throw new ApiError(404, "Flat not found.");

  if (roleKey === "owner") {
    if (!isSameId(flat.owner, user._id)) {
      throw new ApiError(403, "Access denied. You do not own this flat.");
    }
    return;
  }

  if (roleKey === "manager") {
    const manager = await leaseRepository.findManagerById(user._id);
    if (!manager) throw new ApiError(403, "Manager profile not found.");
    if (!isSameId(manager.owner, flat.owner)) {
      throw new ApiError(403, "Access denied. You do not manage this flat.");
    }
    return;
  }

  throw new ApiError(403, "Only owner or manager can perform this action.");
};

/**
 * Generate maintenance installments for the entire lease period.
 * This is the Hybrid approach: it pre-generates the schedule so the Cron job only handles Late Fees.
 */
const generateMaintenanceSchedule = (lease) => {
  const chargePerPeriod = lease.terms?.maintenanceCharges || 0;
  if (chargePerPeriod <= 0) return [];

  const start = moment.tz(lease.leaseStartDate, IST);
  const end = moment.tz(lease.leaseEndDate, IST);
  const dueDay = lease.terms?.maintenanceDueDay || 5;
  const paymentMode = lease.terms?.maintenancePaymentMode || "Postpaid";

  const addMonths = 1; // Always monthly
  const installments = [];

  let currentPeriodStart = start.clone();
  let num = 1;

  // Generate until we reach the lease end date
  while (currentPeriodStart.isBefore(end)) {
    let cycleDueDate = currentPeriodStart.clone();

    // Adjust due date for Postpaid (paid at the start of the NEXT cycle)
    if (paymentMode === "Postpaid") {
      cycleDueDate.add(addMonths, "months");
    }

    const dueDateDay = Math.min(dueDay, cycleDueDate.daysInMonth());
    let dueDate = cycleDueDate.clone().date(dueDateDay);
    if (dueDate.isBefore(currentPeriodStart)) {
      dueDate.add(1, "month");
      const adjustedDay = Math.min(dueDay, dueDate.daysInMonth());
      dueDate.date(adjustedDay);
    }

    let periodEnd = currentPeriodStart.clone().add(addMonths, "months").subtract(1, "days");
    if (periodEnd.isAfter(end)) periodEnd = end.clone();

    const periodLabel = currentPeriodStart.format("MMM YYYY");

    installments.push({
      leaseAgreement: lease._id,
      tenant: lease.tenant,
      flat: lease.flat,
      installmentNumber: num,
      dueDate: dueDate.toDate(),
      maintenanceAmount: chargePerPeriod,
      totalPayable: chargePerPeriod,
      remainingBalance: chargePerPeriod,
      periodLabel,
      month: currentPeriodStart.format("MMM"),
      year: currentPeriodStart.year(),
      startDate: currentPeriodStart.toDate(),
      endDate: periodEnd.toDate(),
      status: "Pending",
    });

    num++;
    currentPeriodStart.add(addMonths, "months");

    // Safety cap just in case of unbounded dates (e.g., 20 years = 240 months max)
    if (num > 240) break;
  }

  return installments;
};

// =============================================
//  LEASE AGREEMENT SERVICES
// =============================================

/**
 * 📄 Create a new Lease Agreement
 */
const createLease = async ({ user, userType, body }) => {
  const roleKey = String(userType || user?.role || "").toLowerCase();
  const {
    tenantId, flatId, leaseStartDate, leaseEndDate, leaseAmount,
    terms, agreementDocument,
  } = body;

  // 1. Validate flat
  const flat = await leaseRepository.findFlatById(flatId);
  if (!flat) throw new ApiError(404, "Flat not found.");

  // 2. Check ownership/management
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  // 3. Ensure flat usage type is Lease
  if (flat.usageType && flat.usageType !== "Lease") {
    throw new ApiError(400, "This flat is configured for Rent, not Lease. Change flat usageType to 'Lease' first.");
  }

  // 4. Ensure no active lease exists
  if (!flat.isAvailable) {
    const existingLease = await leaseRepository.findActiveLeaseByFlat(flatId);
    if (existingLease) {
      throw new ApiError(409, "An active lease already exists for this flat.");
    }
  }

  // 5. Validate tenant
  const tenant = await leaseRepository.findTenantById(tenantId);
  if (!tenant) throw new ApiError(404, "Tenant not found.");

  // 6. Capacity Check
  const incomingMembers = Number(terms?.totalMembers) || 1;
  if (incomingMembers > flat.membersAllowed) {
    throw new ApiError(400, `Capacity exceeded. Flat allows ${flat.membersAllowed} members, but ${incomingMembers} requested.`);
  }

  // 7. Calculate duration and parse dates safely (supports DD-MM-YYYY and YYYY-MM-DD)
  const parseInputDate = (dateStr) => {
    if (!dateStr) return null;
    return moment.tz(dateStr, ["DD-MM-YYYY", "YYYY-MM-DD", "YYYY-MM-DDTHH:mm:ss.SSSZ"], IST);
  };
  const start = parseInputDate(leaseStartDate);
  const end = parseInputDate(leaseEndDate);

  if (!start || !start.isValid() || !end || !end.isValid()) {
    throw new ApiError(400, "Invalid date format. Please use DD-MM-YYYY or YYYY-MM-DD.");
  }
  if (end.isSameOrBefore(start)) {
    throw new ApiError(400, "Lease end date must be after start date.");
  }
  const durationMonths = end.diff(start, "months") || 1;

  // 8. Create lease (status is set directly to "Active")
  const leaseData = {
    tenant: tenantId,
    flat: flatId,
    building: flat.building?._id || flat.building,
    owner: flat.owner?._id || flat.owner,
    manager: flat.manager?._id || flat.manager || null,
    createdBy: user._id,
    createdByRole: roleKey === "owner" ? "Owner" : "Manager",
    leaseStartDate: start.toDate(),
    leaseEndDate: end.toDate(),
    leaseDurationMonths: durationMonths,
    leaseAmount,
    leaseAmountPaid: 0,
    leaseAmountRemaining: leaseAmount,
    leasePaymentStatus: "Pending",
    agreementDocument: agreementDocument || null,
    terms: terms || {},
    status: "Active", // Directly active
  };

  const lease = await leaseRepository.createLeaseAgreement(leaseData);

  // 9. Generate upfront maintenance payments if included
  let maintenanceInstallments = 0;
  if (lease.terms?.maintenanceIncluded && lease.terms?.maintenanceCharges > 0) {
    const schedule = generateMaintenanceSchedule(lease);
    if (schedule.length > 0) {
      await leaseRepository.createMaintenancePayments(schedule);
      maintenanceInstallments = schedule.length;
    }
  }

  // 10. Link tenant to owner's collection
  // await leaseRepository.updateOwnerTenants(lease.owner, tenantId, "add");

  // 11. Update Tenant Profile to active immediately
  await leaseRepository.updateTenantProfile(tenantId, {
    building: lease.building,
    flat: lease.flat,
    // owner: lease.owner, // Keep original creator/owner as-is (do not switch)
    manager: lease.manager,
    isActiveTenant: true, // Directly active
  });

  // 12. Update flat confirmed occupant and sync lease details immediately
  flat.isAvailable = false;
  flat.tolet = false;
  flat.tenant = tenantId; // Confirmed occupant immediately
  flat.leaseAmount = leaseAmount || 0;
  flat.leaseMaintenanceAmount = terms?.maintenanceCharges || 0;
  if (terms?.parking) {
    flat.parking = {
      car: String(terms.parking.car ?? flat.parking?.car ?? "0"),
      bike: String(terms.parking.bike ?? flat.parking?.bike ?? "0"),
      auto: String(terms.parking.auto ?? flat.parking?.auto ?? "0"),
    };
  }
  if (terms?.petsAllowed !== undefined) {
    flat.petsAllowed = terms.petsAllowed;
  }
  if (terms?.totalMembers !== undefined) {
    const numMembers = Number(terms.totalMembers);
    flat.membersAllowed = (isNaN(numMembers) || numMembers < 1) ? 1 : numMembers;
  }
  await flat.save();

  // 13. Send direct check-in notifications
  try {
    const ownerNameStr = (flat.owner?.fullName) || "Owner";
    await notifyTenantAssignedDirectly(tenantId, {
      flatNumber: flat.flatNumber,
      buildingName: flat.building?.buildingName || "Building",
      ownerName: ownerNameStr,
    });
    // Legacy notification to owner/manager
    await notifyNewTenantAdded(lease.owner, lease.manager, tenant.fullName || "Tenant", flat.flatNumber);
  } catch (err) {
    console.error("⚠️ Failed to send lease notification:", err.message);
  }

  return { lease, maintenanceInstallments };
};

/**
 * ✅ Accept a lease agreement
 */
const acceptLease = async ({ leaseId, user }) => {
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  if (lease.tenant.toString() !== user._id.toString()) {
    throw new ApiError(403, "Access denied. This lease is not yours to accept.");
  }

  if (lease.status !== "Pending Acceptance") {
    throw new ApiError(400, `Cannot accept lease with status: ${lease.status}`);
  }

  // 1. Activate lease
  lease.status = "Active";
  await lease.save();

  // 2. Generate ALL maintenance payments for the lease duration upfront
  let maintenanceInstallments = 0;
  if (lease.terms?.maintenanceIncluded && lease.terms?.maintenanceCharges > 0) {
    const schedule = generateMaintenanceSchedule(lease);
    if (schedule.length > 0) {
      await leaseRepository.createMaintenancePayments(schedule);
      maintenanceInstallments = schedule.length;
    }
  }

  // 3. Activate tenant
  await leaseRepository.updateTenantProfile(lease.tenant, {
    building: lease.building,
    flat: lease.flat,
    manager: lease.manager,
    isActiveTenant: true,
  });

  // 4. Update flat confirmed occupant and sync lease details
  const flat = await leaseRepository.findFlatById(lease.flat);
  if (flat) {
    flat.tenant = lease.tenant;
    flat.leaseAmount = lease.leaseAmount || 0;
    flat.leaseMaintenanceAmount = lease.terms?.maintenanceCharges || 0;
    if (lease.terms?.parking) {
      flat.parking = {
        car: String(lease.terms.parking.car ?? flat.parking?.car ?? "0"),
        bike: String(lease.terms.parking.bike ?? flat.parking?.bike ?? "0"),
        auto: String(lease.terms.parking.auto ?? flat.parking?.auto ?? "0"),
      };
    }
    if (lease.terms?.petsAllowed !== undefined) {
      flat.petsAllowed = lease.terms.petsAllowed;
    }
    if (lease.terms?.totalMembers !== undefined) {
      const numMembers = Number(lease.terms.totalMembers);
      flat.membersAllowed = (isNaN(numMembers) || numMembers < 1) ? 1 : numMembers;
    }
    await flat.save();
  }

  // 5. Notify Owner/Manager
  try {
    await notifyAssignmentAccepted(lease.owner, lease.manager, {
      tenantName: user.fullName || "Tenant",
      flatNumber: flat?.flatNumber || "",
    });
    // Legacy support
    await notifyNewTenantAdded(lease.owner, lease.manager, user.fullName || "Tenant", flat?.flatNumber || "");
  } catch (err) {
    console.error("⚠️ Notification failed:", err.message);
  }

  return { lease, maintenanceInstallments };
};

/**
 * ❌ Reject a lease agreement
 */
const rejectLease = async ({ leaseId, user }) => {
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  if (lease.tenant.toString() !== user._id.toString()) {
    throw new ApiError(403, "Access denied. This lease is not yours to reject.");
  }

  if (lease.status !== "Pending Acceptance") {
    throw new ApiError(400, `Cannot reject lease with status: ${lease.status}`);
  }

  // 1. Cancel lease
  lease.status = "Cancelled";
  await lease.save();

  // 2. Make flat available again
  const flat = await leaseRepository.findFlatById(lease.flat);
  if (flat) {
    flat.isAvailable = true;
    flat.tenant = null;
    flat.tolet = true;
    await flat.save();
  }

  // 3. Reset tenant profile
  await leaseRepository.updateTenantProfile(lease.tenant, {
    building: null,
    flat: null,
    manager: null,
    isActiveTenant: false,
  });

  // 4. Notify Owner/Manager
  try {
    await notifyAssignmentRejected(lease.owner, lease.manager, {
      tenantName: user.fullName || "Tenant",
      flatNumber: flat?.flatNumber || "",
    });
  } catch (err) {
    console.error("⚠️ Notification failed:", err.message);
  }

  return { lease };
};

/**
 * 🔄 Update or upload agreement document for a lease
 */
const updateLeaseAgreementDocument = async ({ leaseId, user, userType, agreementUrl, isDelete }) => {
  const roleKey = String(userType || user?.role || "").toLowerCase();
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  const flat = await leaseRepository.findFlatById(lease.flat);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  if (isDelete) {
    if (lease.agreementDocument) {
      await deleteObjectByUrl(lease.agreementDocument);
      lease.agreementDocument = "";
      await lease.save();
    }
    return lease;
  }

  // 🗑️ Delete old S3 document if it exists
  if (lease.agreementDocument) {
    await deleteObjectByUrl(lease.agreementDocument);
  }

  // Save new document
  lease.agreementDocument = agreementUrl;
  await lease.save();

  return lease;
};

/**
 * 📋 Get lease agreement details by ID
 */
const getLeaseDetails = async ({ leaseId }) => {
  const lease = await leaseRepository.findLeaseByIdPopulated(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");
  return lease;
};

/**
 * ✏️ Update lease terms (with snapshot history)
 */
const updateLeaseTerms = async ({ leaseId, user, userType, body }) => {
  const roleKey = String(userType || user?.role || "").toLowerCase();
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  if (CLOSED_LEASE_STATUSES.includes(lease.status)) {
    throw new ApiError(400, "Cannot update a completed or terminated lease.");
  }

  const flat = await leaseRepository.findFlatById(lease.flat);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  // Snapshot before update
  const previousSnapshot = {
    leaseAmount: lease.leaseAmount,
    leaseEndDate: lease.leaseEndDate,
    terms: lease.terms?.toObject ? lease.terms.toObject() : { ...lease.terms },
  };

  // Apply updates
  const allowedFields = ["leaseAmount", "leaseEndDate", "terms", "agreementDocument"];
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      if (field === "terms") {
        lease.terms = { ...(lease.terms?.toObject ? lease.terms.toObject() : lease.terms), ...body.terms };
      } else {
        lease[field] = body[field];
      }
    }
  }

  if (body.leaseEndDate) {
    const start = moment.tz(lease.leaseStartDate, IST);
    const end = moment.tz(body.leaseEndDate, ["DD-MM-YYYY", "YYYY-MM-DD", "YYYY-MM-DDTHH:mm:ss.SSSZ"], IST);
    if (!end.isValid()) {
      throw new ApiError(400, "Invalid leaseEndDate format. Please use DD-MM-YYYY or YYYY-MM-DD.");
    }
    lease.leaseEndDate = end.toDate();
    lease.leaseDurationMonths = end.diff(start, "months") || 1;
  }

  // Recalculate remaining if leaseAmount changed
  if (body.leaseAmount !== undefined) {
    lease.leaseAmountRemaining = Math.max(0, lease.leaseAmount - (lease.leaseAmountPaid || 0));
  }

  const newSnapshot = {
    leaseAmount: lease.leaseAmount,
    leaseEndDate: lease.leaseEndDate,
    terms: lease.terms?.toObject ? lease.terms.toObject() : { ...lease.terms },
  };

  lease.history.push({
    previousSnapshot,
    newSnapshot,
    changedBy: user._id,
    changedByRole: roleKey === "owner" ? "Owner" : "Manager",
    reason: body.reason || "Terms updated",
    changedAt: new Date(),
  });

  await leaseRepository.saveLease(lease);

  // Sync updated lease terms to flat
  if (flat) {
    flat.leaseAmount = lease.leaseAmount || 0;
    flat.leaseMaintenanceAmount = lease.terms?.maintenanceCharges || 0;
    if (lease.terms?.parking) {
      flat.parking = {
        car: String(lease.terms.parking.car ?? flat.parking?.car ?? "0"),
        bike: String(lease.terms.parking.bike ?? flat.parking?.bike ?? "0"),
        auto: String(lease.terms.parking.auto ?? flat.parking?.auto ?? "0"),
      };
    }
    if (lease.terms?.petsAllowed !== undefined) {
      flat.petsAllowed = lease.terms.petsAllowed;
    }
    if (lease.terms?.totalMembers !== undefined) {
      const numMembers = Number(lease.terms.totalMembers);
      flat.membersAllowed = (isNaN(numMembers) || numMembers < 1) ? 1 : numMembers;
    }
    await flat.save();
  }

  return lease;
};

/**
 * ❌ Terminate a lease agreement
 */
const terminateLease = async ({ leaseId, user, userType, body = {} }) => {
  const roleKey = String(userType || user?.role || "").toLowerCase();
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  if (CLOSED_LEASE_STATUSES.includes(lease.status)) {
    throw new ApiError(400, "Lease is already completed or terminated.");
  }

  const flat = await leaseRepository.findFlatById(lease.flat);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  const now = moment.tz(IST);
  const leaseEnd = moment.tz(lease.leaseEndDate, IST);
  const isEarly = now.isBefore(leaseEnd);
  const penaltyApplied = isEarly ? (lease.terms?.penaltyAmount || 0) : 0;

  lease.status = "Terminated";
  lease.termination = {
    terminatedBy: user._id,
    terminatedByRole: roleKey === "owner" ? "Owner" : "Manager",
    terminatedAt: new Date(),
    reason: body?.reason || "Terminated by owner/manager",
    penaltyApplied,
  };

  await leaseRepository.saveLease(lease);

  // Mark flat as available
  flat.isAvailable = true;
  flat.tenant = null;
  flat.tolet = true;

  // Add lease tenant to flat's previousTenants history
  if (flat) {
    if (!flat.previousTenants) {
      flat.previousTenants = [];
    }
    const alreadyLoggedForLease = flat.previousTenants.some(
      (record) =>
        record.leaseAgreement &&
        record.leaseAgreement.toString() === lease._id.toString()
    );
    if (!alreadyLoggedForLease) {
      flat.previousTenants.push({
        leaseAgreement: lease._id,
        tenant: lease.tenant,
        leaseStartDate: lease.leaseStartDate || lease.createdAt,
        leaseEndDate: lease.termination?.terminatedAt || new Date(),
        leaseAmount: lease.leaseAmount || 0,
        addedAt: new Date(),
      });
    }
  }

  await flat.save();

  // Reset tenant profile to unassign the tenant from this flat/building
  await leaseRepository.updateTenantProfile(lease.tenant, {
    building: null,
    flat: null,
    manager: null,
    isActiveTenant: false,
  });

  return {
    lease,
    penaltyApplied,
    isEarlyTermination: isEarly,
    leaseAmountPaid: lease.leaseAmountPaid,
    leaseAmountRemaining: lease.leaseAmountRemaining,
  };
};

const getLeasesByFlat = async ({ flatId, page, limit }) => {
  return leaseRepository.findLeasesByFlat(flatId, page, limit);
};

const getLeasesByTenant = async ({ tenantId, status, page, limit }) => {
  return leaseRepository.findLeasesByTenant(tenantId, status, page, limit);
};

const getLeasesByOwner = async ({ ownerId, status, page, limit }) => {
  return leaseRepository.findLeasesByOwner(ownerId, status, page, limit);
};

// =============================================
//  LEASE AMOUNT PAYMENT SERVICES (Flexible)
// =============================================

/**
 * 💵 Record a lease amount payment (any time, any amount)
 */
const recordLeaseAmountPayment = async ({ user, userType, body }) => {
  const roleKey = String(userType || user?.role || "").toLowerCase();
  const { leaseId, amount, paymentMethod, transactionId, remarks, paymentDate } = body;

  if (!amount || amount <= 0) throw new ApiError(400, "Payment amount must be greater than 0.");
  if (!paymentMethod) throw new ApiError(400, "Payment method is required.");

  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  if (CLOSED_LEASE_STATUSES.includes(lease.status)) {
    throw new ApiError(400, "Cannot make payments on a completed or terminated lease.");
  }

  if (lease.leasePaymentStatus === "Paid") {
    throw new ApiError(400, "Lease amount is already fully paid.");
  }

  // Validate caller is owner/manager
  const flat = await leaseRepository.findFlatById(lease.flat);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  // Determine final payment date
  const finalPaymentDate = paymentDate ? new Date(paymentDate) : new Date();

  // Generate receipt number
  const receiptNumber = await generateReceiptNumber(lease.owner, "LAP", finalPaymentDate);

  // Create payment (pre-save hook auto-updates lease totals)
  const payment = await leaseRepository.createLeaseAmountPayment({
    tenant: lease.tenant,
    flat: lease.flat,
    building: lease.building,
    owner: lease.owner,
    manager: lease.manager,
    leaseAgreement: lease._id,
    amount,
    paymentMethod,
    transactionId: transactionId || null,
    remarks: remarks || null,
    receivedBy: roleKey === "owner" ? "Owner" : "Manager",
    paymentDate: finalPaymentDate,
    receiptNumber,
  });

  // Re-fetch updated lease
  const updatedLease = await leaseRepository.findLeaseById(leaseId);

  return {
    payment,
    leaseAmountPaid: updatedLease.leaseAmountPaid,
    leaseAmountRemaining: updatedLease.leaseAmountRemaining,
    leasePaymentStatus: updatedLease.leasePaymentStatus,
  };
};

const getLeaseAmountPayments = async ({ leaseId, page, limit }) => {
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  const paymentsResult = await leaseRepository.findLeaseAmountPaymentsByLease(leaseId, page, limit);

  return {
    ...paymentsResult,
    leaseAmount: lease.leaseAmount || 0,
    leaseAmountPaid: lease.leaseAmountPaid || 0,
    leaseAmountRemaining: lease.leaseAmountRemaining || 0,
  };
};

// =============================================
//  MAINTENANCE PAYMENT SERVICES (Scheduled)
// =============================================

/**
 * 📋 Get all maintenance payments for a lease
 */
const getMaintenancePayments = async ({ leaseId, page, limit }) => {
  await cascadeMaintenancePayments(leaseId, 1);
  return leaseRepository.findMaintenancePaymentsByLease(leaseId, page, limit);
};

/**
 * 🔄 Unified cascade helper to recalculate previousBalance and status for subsequent installments.
 * This correctly handles both unpaid balance carry-forwards (positive values) and overpayment credits (negative values).
 */
const cascadeMaintenancePayments = async (leaseAgreementId, startInstallmentNumber) => {
  const subsequentPayments = await MaintenancePayment.find({
    leaseAgreement: leaseAgreementId,
    installmentNumber: { $gte: startInstallmentNumber },
  }).sort({ installmentNumber: 1 });

  if (subsequentPayments.length === 0) return;

  // We need to calculate what the starting previousBalance should be.
  // It is based on the installment just BEFORE the first one in subsequentPayments.
  let currentCarryOver = 0;
  const firstPayment = subsequentPayments[0];
  if (firstPayment.installmentNumber > 1) {
    const prevPayment = await MaintenancePayment.findOne({
      leaseAgreement: leaseAgreementId,
      installmentNumber: firstPayment.installmentNumber - 1,
    });
    if (prevPayment) {
      const grossCharge =
        (prevPayment.maintenanceAmount || 0) +
        (prevPayment.lateFeeAmount || 0) +
        (prevPayment.expensesTotal || 0) -
        (prevPayment.discountAmount || 0);

      currentCarryOver = (prevPayment.previousBalance || 0) + grossCharge - (prevPayment.totalPaid || 0);
    }
  }

  for (const payment of subsequentPayments) {
    const oldPrev = payment.previousBalance || 0;
    payment.previousBalance = currentCarryOver;

    // Trigger pre-save hook to recalculate totalPayable, remainingBalance, status
    await payment.save();

    const grossCharge =
      (payment.maintenanceAmount || 0) +
      (payment.lateFeeAmount || 0) +
      (payment.expensesTotal || 0) -
      (payment.discountAmount || 0);

    // Calculate the carryOver to the next installment
    currentCarryOver = (payment.previousBalance || 0) + grossCharge - (payment.totalPaid || 0);
    console.log(`🔄 [Cascade] Installment #${payment.installmentNumber}: previousBalance ${oldPrev} → ${payment.previousBalance}, next carryOver → ${currentCarryOver}`);
  }
};

/**
 * 💳 Process a maintenance payment (with late fee calculation)
 */
const processMaintenancePayment = async ({ paymentId, user, userType, body }) => {
  const payment = await leaseRepository.findMaintenancePaymentById(paymentId);
  if (!payment) throw new ApiError(404, "Maintenance payment not found.");

  if (payment.status === "Paid" || payment.status === "Late Paid") {
    throw new ApiError(400, "This installment has already been fully paid.");
  }

  const { amount, paymentMode, transactionId, paymentNote, paymentDate } = body;
  if (!amount || amount <= 0) throw new ApiError(400, "Payment amount must be greater than 0.");

  // Determine final payment date
  const finalPaymentDate = paymentDate ? new Date(paymentDate) : new Date();

  // Apply late fee if applicable and not already applied
  const lease = await leaseRepository.findLeaseById(payment.leaseAgreement);
  if (lease && lease.terms?.lateFee?.enabled && !payment.lateFeeApplied) {
    const paymentMoment = moment.tz(finalPaymentDate, IST);
    const dueDate = moment.tz(payment.dueDate, IST);

    // Only apply if overdue (payment date is past due date) AND nothing has been paid yet
    if (paymentMoment.isAfter(dueDate) && (payment.totalPaid || 0) === 0) {
      const delayDays = paymentMoment.diff(dueDate, "days");
      let lateFeeAmount = 0;
      const frequency = lease.terms.lateFee.frequency;

      if (frequency === "Monthly") {
        if (lease.terms.lateFee.type === "Flat") {
          lateFeeAmount = lease.terms.lateFee.value;
        } else if (lease.terms.lateFee.type === "Percent") {
          lateFeeAmount = Math.round((payment.maintenanceAmount * lease.terms.lateFee.value) / 100);
        }
      } else if (frequency === "Daily") {
        if (lease.terms.lateFee.type === "Flat") {
          lateFeeAmount = lease.terms.lateFee.value * delayDays;
        } else if (lease.terms.lateFee.type === "Percent") {
          lateFeeAmount = Math.round((payment.maintenanceAmount * lease.terms.lateFee.value) / 100);
        }
      } else if (frequency === "Weekly") {
        if (lease.terms.lateFee.type === "Flat") {
          const fullWeeks = Math.floor(delayDays / 7);
          const remainderDays = delayDays % 7;
          const fullWeekFee = fullWeeks * lease.terms.lateFee.value;
          const partialFee = remainderDays > 0
            ? Number(((lease.terms.lateFee.value / 7) * remainderDays).toFixed(2))
            : 0;
          lateFeeAmount = fullWeekFee + partialFee;
        } else if (lease.terms.lateFee.type === "Percent") {
          lateFeeAmount = Math.round((payment.maintenanceAmount * lease.terms.lateFee.value) / 100);
        }
      }

      if (lateFeeAmount > 0) {
        payment.lateFeeAmount = lateFeeAmount;
        payment.delayDays = delayDays;
        payment.lateFeeApplied = true;
      }
    }
  }

  // Apply the payment
  payment.totalPaid = (payment.totalPaid || 0) + amount;
  payment.paymentDate = finalPaymentDate;
  payment.paymentMode = paymentMode || payment.paymentMode;
  payment.transactionId = transactionId || payment.transactionId;
  payment.paymentNote = paymentNote || payment.paymentNote;

  if (!payment.receiptNumber && lease) {
    payment.receiptNumber = await generateReceiptNumber(lease.owner, "LMP", finalPaymentDate);
  }

  // Generate a unique receipt number for this specific payment transaction
  if (lease) {
    const recordReceiptNumber = await generateReceiptNumber(lease.owner, "LMP", finalPaymentDate);
    const roleKey = String(userType || user?.role || "").toLowerCase();
    const receivedBy = roleKey === "owner" ? "Owner" : "Manager";

    await LeaseMaintenancePaymentRecord.create({
      tenant: payment.tenant,
      flat: payment.flat,
      building: lease.building,
      owner: lease.owner,
      manager: lease.manager,
      leaseAgreement: payment.leaseAgreement,
      maintenancePayment: payment._id,
      paymentDate: finalPaymentDate,
      amount,
      paymentMethod: paymentMode || "Other",
      transactionId: transactionId || null,
      remarks: paymentNote || null,
      receivedBy,
      receiptNumber: recordReceiptNumber,
    });
  }

  // Status is auto-updated by the pre-save hook
  await leaseRepository.saveMaintenancePayment(payment);

  // 🔄 Recalculate and cascade all balances/credits starting from installment #1 to ensure full ledger consistency
  await cascadeMaintenancePayments(payment.leaseAgreement, 1);

  return payment;
};

/**
 * 🎯 Apply Discount on a Maintenance Payment
 * Mirrors the rent applyDiscount logic, including cascade to subsequent installments.
 */
const applyMaintenanceDiscount = async ({ paymentId, user, userType, body }) => {
  const roleKey = String(userType || user?.role || "").toLowerCase();
  const { discountAmount, remarks } = body;

  const parsedDiscount = Number(discountAmount);
  if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0) {
    throw new ApiError(400, "discountAmount must be a valid non-negative number.");
  }

  const payment = await leaseRepository.findMaintenancePaymentById(paymentId);
  if (!payment) throw new ApiError(404, "Maintenance payment not found.");

  const lease = await leaseRepository.findLeaseById(payment.leaseAgreement);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  if (CLOSED_LEASE_STATUSES.includes(lease.status)) {
    throw new ApiError(400, "Cannot apply discount on a completed or terminated lease.");
  }

  // Auth check
  const flat = await leaseRepository.findFlatById(lease.flat);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  // Validate discount does not exceed gross charge (before discount)
  const grossPayable =
    (payment.maintenanceAmount || 0) +
    (payment.lateFeeAmount || 0) +
    (payment.expensesTotal || 0) +
    (payment.previousBalance || 0);

  if (parsedDiscount > grossPayable) {
    throw new ApiError(400, "discountAmount cannot exceed total charge before discount.");
  }

  // Apply discount
  payment.discountAmount = parsedDiscount;
  if (typeof remarks === "string" && remarks.trim()) {
    payment.paymentNote = remarks.trim();
  }

  // pre-save hook auto-recalculates totalPayable, remainingBalance, status
  await leaseRepository.saveMaintenancePayment(payment);

  // 🔄 Recalculate and cascade all balances/credits starting from installment #1 to ensure full ledger consistency
  await cascadeMaintenancePayments(payment.leaseAgreement, 1);

  return payment;
};

/**
 * 📅 Get Current Maintenance — mirrors getCurrentRent response shape
 * If maintenanceIncluded: true  → returns current month's MaintenancePayment installment
 * If maintenanceIncluded: false → returns only expenses for the current month (amounts zeroed)
 */
const getCurrentMaintenance = async ({ leaseId, month, year }) => {
  const lease = await leaseRepository.findLeaseByIdPopulated(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  if (CLOSED_LEASE_STATUSES.includes(lease.status)) {
    throw new ApiError(400, "Lease is completed or terminated.");
  }

  const now = moment.tz(IST);
  const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const FULL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  let monthNum = now.month() + 1; // 1-12
  let yearNum = now.year();
  let isTargetSpecific = false;

  if (month) {
    const parsedMonth = parseInt(month, 10);
    if (!isNaN(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12) {
      monthNum = parsedMonth;
    } else {
      const idx = SHORT_MONTHS.findIndex(m => m.toLowerCase() === month.toLowerCase());
      if (idx !== -1) {
        monthNum = idx + 1;
      } else {
        const idx2 = FULL_MONTHS.findIndex(m => m.toLowerCase() === month.toLowerCase());
        if (idx2 !== -1) {
          monthNum = idx2 + 1;
        }
      }
    }
    isTargetSpecific = true;
  }

  if (year) {
    yearNum = Number(year);
    isTargetSpecific = true;
  }

  const maintenanceIncluded = lease.terms?.maintenanceIncluded === true;
  const paymentMode = lease.terms?.maintenancePaymentMode || "Prepaid";

  // 🔄 If Postpaid, shift the target billing month back by 1 month
  if (paymentMode === "Postpaid") {
    monthNum -= 1;
    if (monthNum === 0) {
      monthNum = 12;
      yearNum -= 1;
    }
  }

  const targetMonth = SHORT_MONTHS[monthNum - 1];
  const targetYear = yearNum;

  // -----------------------------------------------
  // Fetch current month's expenses for this lease
  // -----------------------------------------------
  const currentExpenses = await LeaseExpense.find({
    leaseAgreement: lease._id,
    $or: [
      { addEveryMonth: true },
      { month: targetMonth, year: targetYear },
    ],
  })
    .select("serviceType amount expenseDate addEveryMonth remark status")
    .lean();

  const expensesTotal = currentExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);

  // -----------------------------------------------
  // Query expense payments if maintenanceIncluded = false
  // -----------------------------------------------
  let expensePayments = [];
  if (!maintenanceIncluded) {
    const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthIndex = SHORT_MONTHS.indexOf(targetMonth);
    const startOfMonth = moment.tz([targetYear, monthIndex !== -1 ? monthIndex : 0, 1], IST).startOf("month").toDate();
    const endOfMonth = moment.tz([targetYear, monthIndex !== -1 ? monthIndex : 0, 1], IST).endOf("month").toDate();

    expensePayments = await LeaseExpensePayment.find({
      leaseAgreement: lease._id,
      paymentDate: { $gte: startOfMonth, $lte: endOfMonth }
    }).lean();
  }

  // -----------------------------------------------
  // CASE A: maintenanceIncluded = true → find installment
  // -----------------------------------------------
  if (maintenanceIncluded) {
    // 🩹 Self-Healing: Merge any orphaned merged expenses for this lease
    const orphanedExpenses = await LeaseExpense.find({
      leaseAgreement: lease._id,
      status: "Merged",
      linkedMaintenancePayment: null,
    });

    if (orphanedExpenses.length > 0) {
      for (const expense of orphanedExpenses) {
        const parsedDate = moment.tz(expense.expenseDate, IST);
        const expMonth = parsedDate.format("MMM");
        const expYear = parsedDate.year();

        let mp = await MaintenancePayment.findOne({
          leaseAgreement: lease._id,
          month: expMonth,
          year: expYear,
        });

        if (!mp) {
          mp = await MaintenancePayment.findOne({
            leaseAgreement: lease._id,
            startDate: { $lte: expense.expenseDate },
            endDate: { $gte: expense.expenseDate },
          });
        }

        if (!mp && paymentMode === "Postpaid") {
          mp = await MaintenancePayment.findOne({
            leaseAgreement: lease._id,
          }).sort({ installmentNumber: -1 });
        }

        if (mp) {
          const alreadyLinked = mp.expenses.some(eId => String(eId) === String(expense._id));
          if (!alreadyLinked) {
            mp.expenses.push(expense._id);
            mp.expensesTotal = (mp.expensesTotal || 0) + expense.amount;
            await mp.save(); // Triggers pre-save hook to recalculate totalPayable

            expense.linkedMaintenancePayment = mp._id;
            await expense.save();

            // Cascade changes to subsequent payments
            await cascadeMaintenancePayments(mp.leaseAgreement, mp.installmentNumber + 1);
          }
        }
      }
    }

    let payment = null;

    if (paymentMode === "Postpaid" && !isTargetSpecific) {
      // Show oldest pending/partially paid whose period has ended
      payment = await MaintenancePayment.findOne({
        leaseAgreement: lease._id,
        status: { $in: ["Pending", "Partially Paid", "Overdue"] },
        dueDate: { $lte: now.toDate() },
      }).sort({ installmentNumber: 1 });
    }

    if (!payment) {
      // Prepaid or fallback or specific target: find the installment matching target month/year
      payment = await MaintenancePayment.findOne({
        leaseAgreement: lease._id,
        month: targetMonth,
        year: targetYear,
      });
    }

    if (!payment && !isTargetSpecific) {
      // Absolute fallback: find the next upcoming pending installment
      payment = await MaintenancePayment.findOne({
        leaseAgreement: lease._id,
        status: { $in: ["Pending", "Partially Paid"] },
      }).sort({ installmentNumber: 1 });
    }

    if (!payment) {
      // No installments at all
      return buildEmptyResponse(lease, currentExpenses, expensesTotal, targetMonth, targetYear, expensePayments);
    }

    // Find previous installment for previousBalance context
    let previousBalance = 0;
    if (payment.installmentNumber > 1) {
      const prevPayment = await MaintenancePayment.findOne({
        leaseAgreement: lease._id,
        installmentNumber: payment.installmentNumber - 1,
      }).select("remainingBalance").lean();
      if (prevPayment) {
        previousBalance = prevPayment.remainingBalance || 0;
      }
    }

    if (payment.previousBalance !== previousBalance) {
      payment.previousBalance = previousBalance;
      await payment.save();
      await cascadeMaintenancePayments(lease._id, payment.installmentNumber + 1);
    }

    // IST date formatting
    const dueDateIST = moment.tz(payment.dueDate, IST);
    const leaseStartIST = moment.tz(lease.leaseStartDate, IST);
    const leaseEndIST = moment.tz(lease.leaseEndDate, IST);

    // Check Overdue status dynamically
    let paymentStatus = payment.status;
    if (paymentStatus === "Pending" && now.isAfter(dueDateIST.clone().endOf("day"))) {
      paymentStatus = "Overdue";
    }

    // Fetch only the expenses linked to this specific installment
    const installmentExpenses = await LeaseExpense.find({
      leaseAgreement: lease._id,
      linkedMaintenancePayment: payment._id
    }).lean();
     //maintenance hide for farst month
    const nowIST = moment().tz("Asia/Kolkata").startOf('day');
    const endDateStr = moment.utc(payment.endDate).format("YYYY-MM-DD");
    const endDateIST = moment.tz(endDateStr, "YYYY-MM-DD", "Asia/Kolkata").startOf('day');

    const isStillInPeriod = nowIST.isSameOrBefore(endDateIST, 'day');

    let isRentHidden = false;
    let maintenanceAmountToShow = payment.maintenanceAmount || 0;
    let totalPayableVal = payment.totalPayable || 0;
    let remainingBalanceVal = payment.remainingBalance || 0;

    if (paymentMode === "Postpaid" && isStillInPeriod) {
      isRentHidden = true;
      totalPayableVal = Math.max(0, totalPayableVal - maintenanceAmountToShow);
      remainingBalanceVal = Math.max(0, remainingBalanceVal - maintenanceAmountToShow);
      maintenanceAmountToShow = 0;
    }

    const isLeaseExpired = now.isAfter(leaseEndIST.clone().endOf("day"));
    let statusMessage = "Current maintenance installment.";
    if (isLeaseExpired) {
      if (paymentStatus === "Overdue" || remainingBalanceVal > 0) {
        statusMessage = "Lease period has ended. Outstanding balance must be settled.";
      } else {
        statusMessage = "Lease period has ended. Pending owner/manager settlement.";
      }
    }

    const paymentRecords = await LeaseMaintenancePaymentRecord.find({
      maintenancePayment: payment._id
    }).lean();

    let paymentList = paymentRecords.map(rec => ({
      paymentId: rec._id,
      paymentDate: rec.paymentDate,
      amount: rec.amount,
      paymentMethod: rec.paymentMethod,
      transactionId: rec.transactionId || "",
      remarks: rec.remarks || "",
      receiptNumber: rec.receiptNumber || "",
      createdAt: rec.createdAt || rec.paymentDate,
    }));

    if (paymentList.length === 0 && payment.paymentDate) {
      paymentList = [
        {
          paymentId: payment._id,
          paymentDate: payment.paymentDate,
          amount: payment.totalPaid || 0,
          paymentMethod: payment.paymentMode || "",
          transactionId: payment.transactionId || "",
          remarks: payment.paymentNote || "",
          receiptNumber: payment.receiptNumber || "",
          createdAt: payment.updatedAt || payment.paymentDate,
        }
      ];
    }

    // Build getCurrentRent-shaped response
    const cleanedFlat = cleanFlatDetails(lease.flat);
    const responseData = {
      _id: payment._id,
      leaseAgreement: lease._id,

      // Period info
      month: payment.month || currentMonth,
      year: payment.year || currentYear,
      periodLabel: payment.periodLabel || `${currentMonth} ${currentYear}`,
      installmentNumber: payment.installmentNumber,

      // Original fields
      maintenanceAmount: maintenanceAmountToShow,
      lateFeeAmount: payment.lateFeeAmount || 0,
      expensesTotal: payment.expensesTotal || 0,
      previousBalance: payment.previousBalance || 0,
      discountAmount: payment.discountAmount || 0,
      totalPayable: totalPayableVal,
      totalPaid: payment.totalPaid || 0,
      remainingBalance: remainingBalanceVal,
      totalPayablewithlease: totalPayableVal + (lease.leaseAmountRemaining || 0),
      remainingBalancewithlease: remainingBalanceVal + (lease.leaseAmountRemaining || 0),
      leaseAmountRemaining: lease.leaseAmountRemaining || 0,
      //maintenance hide for farst month
      // Status & tracking
      status: paymentStatus,
      paymentDate: payment.paymentDate || null,
      paymentMode: payment.paymentMode || null,
      transactionId: payment.transactionId || null,
      delayDays: payment.delayDays || 0,
      lateFeeApplied: payment.lateFeeApplied || false,

      // Dates
      leaseStartDate: lease.leaseStartDate,
      leaseEndDate: lease.leaseEndDate,
      dueDate: payment.dueDate,
      startDate: payment.startDate ? moment.tz(payment.startDate, IST).format("YYYY-MM-DD") : null,
      endDate: payment.endDate ? moment.tz(payment.endDate, IST).format("YYYY-MM-DD") : null,

      // IST formatted dates
      leaseStartDateIST: leaseStartIST.format("YYYY-MM-DD"),
      leaseEndDateIST: leaseEndIST.format("YYYY-MM-DD"),
      dueDateIST: dueDateIST.format("YYYY-MM-DD"),
      leaseStartDateFormatted: leaseStartIST.format("D MMM YYYY"),
      leaseEndDateFormatted: leaseEndIST.format("D MMM YYYY"),
      dueDateFormatted: dueDateIST.format("D MMM YYYY"),
      startDateIST: payment.startDate ? moment.tz(payment.startDate, IST).format("YYYY-MM-DD") : null,
      endDateIST: payment.endDate ? moment.tz(payment.endDate, IST).format("YYYY-MM-DD") : null,
      startDateFormatted: payment.startDate ? moment.tz(payment.startDate, IST).format("D MMM YYYY") : null,
      endDateFormatted: payment.endDate ? moment.tz(payment.endDate, IST).format("D MMM YYYY") : null,

      // Expenses
      currentExpenses: installmentExpenses,
      nextMonthExpenses: [],
      payments: paymentList,

      // Lease-specific
      isLeaseSystem: true,
      maintenanceIncluded: true,
      maintenancePaymentMode: paymentMode,
      isRentHidden: isRentHidden,
      isLeaseExpired: isLeaseExpired,

      paymentStatusMessage: statusMessage,

      // Denormalized
      flatNumber: cleanedFlat?.flatNumber || null,
      buildingName: cleanedFlat?.building?.buildingName || null,
      managerInfo: lease.manager ? {
        id: lease.manager._id,
        name: lease.manager.fullName,
        phone: lease.manager.phone,
        rehotraID: lease.manager.rehotraID,
      } : null,
    };

    return responseData;
  }

  // -----------------------------------------------
  // CASE B: maintenanceIncluded = false → expenses only
  // -----------------------------------------------
  return buildEmptyResponse(lease, currentExpenses, expensesTotal, targetMonth, targetYear, expensePayments);
};

/**
 * Helper: Build a zero-charge response (no maintenance) with only expenses
 */
const buildEmptyResponse = (lease, currentExpenses, expensesTotal, targetMonth, targetYear, expensePayments = []) => {
  const now = moment.tz(IST);
  const leaseStartIST = moment.tz(lease.leaseStartDate, IST);
  const leaseEndIST = moment.tz(lease.leaseEndDate, IST);
  const cleanedFlat = cleanFlatDetails(lease.flat);

  const isLeaseExpired = now.isAfter(leaseEndIST.clone().endOf("day"));
  let statusMessage = "No maintenance charges. Showing only expenses.";
  if (isLeaseExpired) {
    statusMessage = "Lease period has ended. Pending owner/manager settlement.";
  }

  return {
    _id: null,
    leaseAgreement: lease._id,

    month: targetMonth || now.format("MMM"),
    year: targetYear || now.year(),
    periodLabel: `${targetMonth || now.format("MMM")} ${targetYear || now.year()}`,
    installmentNumber: null,

    maintenanceAmount: 0,
    lateFeeAmount: 0,
    expensesTotal: expensesTotal,
    previousBalance: 0,
    discountAmount: 0,
    totalPayable: expensesTotal,
    totalPaid: 0,
    remainingBalance: expensesTotal,
    totalPayablewithlease: expensesTotal + (lease.leaseAmountRemaining || 0),
    remainingBalancewithlease: expensesTotal + (lease.leaseAmountRemaining || 0),
    leaseAmountRemaining: lease.leaseAmountRemaining || 0,

    status: expensesTotal > 0 ? "Pending" : "Paid",
    paymentDate: null,
    paymentMode: null,
    transactionId: null,
    delayDays: 0,
    lateFeeApplied: false,

    leaseStartDate: lease.leaseStartDate,
    leaseEndDate: lease.leaseEndDate,
    dueDate: null,
    startDate: null,
    endDate: null,

    leaseStartDateIST: leaseStartIST.format("YYYY-MM-DD"),
    leaseEndDateIST: leaseEndIST.format("YYYY-MM-DD"),
    dueDateIST: null,
    leaseStartDateFormatted: leaseStartIST.format("D MMM YYYY"),
    leaseEndDateFormatted: leaseEndIST.format("D MMM YYYY"),
    dueDateFormatted: null,
    startDateIST: null,
    endDateIST: null,
    startDateFormatted: null,
    endDateFormatted: null,

    currentExpenses: currentExpenses,
    nextMonthExpenses: [],
    payments: expensePayments.map(p => ({
      paymentId: p._id,
      paymentDate: p.paymentDate,
      amount: p.amount,
      paymentMethod: p.paymentMode,
      transactionId: p.transactionId,
      remarks: p.paymentNote,
      receiptNumber: p.receiptNumber,
      receivedBy: p.receivedBy,
      createdAt: p.createdAt
    })),

    isLeaseSystem: true,
    maintenanceIncluded: false,
    maintenancePaymentMode: lease.terms?.maintenancePaymentMode || "Postpaid",
    isRentHidden: false,
    isLeaseExpired: isLeaseExpired,

    paymentStatusMessage: statusMessage,

    flatNumber: cleanedFlat?.flatNumber || null,
    buildingName: cleanedFlat?.building?.buildingName || null,
    managerInfo: lease.manager ? {
      id: lease.manager._id,
      name: lease.manager.fullName,
      phone: lease.manager.phone,
      rehotraID: lease.manager.rehotraID,
    } : null,
  };
};

const getPaymentSummary = async ({ leaseId }) => {
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  // Heal all maintenance payments before calculating the summary
  await cascadeMaintenancePayments(lease._id, 1);

  // Lease amount summary
  const leaseAmountSummary = {
    totalAmount: lease.leaseAmount,
    totalPaid: lease.leaseAmountPaid,
    remaining: lease.leaseAmountRemaining,
    status: lease.leasePaymentStatus,
  };

  // Maintenance summary (if applicable)
  let maintenanceSummary = null;
  if (lease.terms?.maintenanceIncluded) {
    const allMaintenance = (await leaseRepository.findMaintenancePaymentsByLease(leaseId, 1, 500)).docs;
    const overdue = await leaseRepository.findOverdueMaintenancePayments(leaseId);

    const totalMaintenancePaid = allMaintenance
      .filter(p => ["Paid", "Late Paid"].includes(p.status))
      .reduce((sum, p) => sum + (p.totalPaid || 0), 0);

    const totalMaintenancePayable = allMaintenance.reduce((sum, p) => sum + (p.totalPayable || 0), 0);

    maintenanceSummary = {
      chargePerPeriod: lease.terms.maintenanceCharges,
      frequency: "Monthly",
      totalInstallments: allMaintenance.length,
      paidInstallments: allMaintenance.filter(p => ["Paid", "Late Paid"].includes(p.status)).length,
      pendingInstallments: allMaintenance.filter(p => ["Pending", "Partially Paid"].includes(p.status)).length,
      overdueInstallments: overdue.length,
      totalPaid: totalMaintenancePaid,
      totalPayable: totalMaintenancePayable,
      totalOutstanding: Math.max(0, totalMaintenancePayable - totalMaintenancePaid),
      lateFeeTotal: allMaintenance.reduce((sum, p) => sum + (p.lateFeeAmount || 0), 0),
    };
  }

  return { leaseId, leaseAmountSummary, maintenanceSummary };
};



const createLeaseFlat = async ({ user, body = {} }) => {
  const {
    buildingId,
    floorNumber,
    flatNumber,
    flatType,
    areaInSqFt,
    leaseAmount,
    leaseMaintenanceAmount,
    preferences,
    parking,
    petsAllowed,
    membersAllowed,
  } = body;

  if (!buildingId) throw new ApiError(400, "buildingId is required");

  // ==============================
  // 1️⃣ Fetch Building
  // ==============================
  const building = await flatRepository.findBuildingById(buildingId);
  if (!building) throw new ApiError(404, "Building not found");

  // ==============================
  // 2️⃣ Validate Lease Support
  // ==============================
  if (!["Lease", "Both"].includes(building.propertyMode)) {
    throw new ApiError(400, "Building does not support lease properties");
  }

  // ==============================
  // 3️⃣ Permission Check
  // ==============================
  if (user.role === "Owner") {
    if (building.owner.toString() !== user._id.toString()) {
      throw new ApiError(403, "Access denied");
    }
  }

  if (user.role === "Manager") {
    const isManager = building.managers.some(
      (m) => m.toString() === user._id.toString()
    );
    if (!isManager) {
      throw new ApiError(403, "Access denied");
    }
  }

  // ==============================
  // 4️⃣ Duplicate Check
  // ==============================
  const existingFlat = await flatRepository.findFlatByUnique({
    buildingId,
    floorNumber,
    flatNumber,
  });

  if (existingFlat) {
    throw new ApiError(400, "Flat already exists on this floor");
  }

  // JSON parser helper
  const parseMaybeJSON = (v) => {
    try {
      return typeof v === "string" ? JSON.parse(v) : v;
    } catch {
      return v;
    }
  };

  // ==============================
  // 5️⃣ Create Flat with full utilities and inventories
  // ==============================
  const flatData = {
    building: buildingId,
    owner: building.owner,
    manager: user.role === "Manager" ? user._id : null,

    floorNumber,
    flatNumber,
    flatType,
    areaInSqFt,

    usageType: "Lease",

    leaseAmount: leaseAmount || 0,
    leaseMaintenanceAmount: leaseMaintenanceAmount || 0,

    rent: 0,
    securityDeposit: 0,
    maintenanceCharges: 0,

    preferences: parseMaybeJSON(preferences),
    parking: parseMaybeJSON(parking),
    petsAllowed,
    membersAllowed,

    // Dynamic utilities, layout & inventories
    layoutDetails: (flatType === "BHK" || flatType?.includes("BHK")) ? parseMaybeJSON(body.layoutDetails || body.layout) : null,
    water: parseMaybeJSON(body.water),
    electricity: parseMaybeJSON(body.electricity),
    appliances: parseMaybeJSON(body.appliances),
    electronnics: parseMaybeJSON(body.electronnics),
    kitchenAppliances: parseMaybeJSON(body.kitchenAppliances),
    entertainment: parseMaybeJSON(body.entertainment),
    furnitureItems: parseMaybeJSON(body.furnitureItems),
    decorations: parseMaybeJSON(body.decorations),
    security: parseMaybeJSON(body.security),
    other: parseMaybeJSON(body.other),
    fitments: parseMaybeJSON(body.fitments),

    isAvailable: true,
    tolet: true,
  };

  const flat = await flatRepository.createFlat(flatData);

  // ==============================
  // 6️⃣ Link to Building
  // ==============================
  await flatRepository.addFlatToBuilding(buildingId, flat._id);

  return flat;
};

/**
 * 🔄 Recalculate all maintenance payments for a lease agreement.
 * This runs the unified cascade from installment #1 all the way to the end.
 */
const recalculateLeaseMaintenance = async ({ leaseId }) => {
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  await cascadeMaintenancePayments(lease._id, 1);
  return { success: true, message: "Lease maintenance payments recalculated successfully." };
};

// =============================================
//  EXPORT
// =============================================

export const leaseService = {
  createLeaseFlat,
  // Agreement
  createLease,
  getLeaseDetails,
  updateLeaseTerms,
  terminateLease,
  getLeasesByFlat,
  getLeasesByTenant,
  getLeasesByOwner,
  // Lease Amount (flexible)
  recordLeaseAmountPayment,
  getLeaseAmountPayments,
  // Maintenance (scheduled)
  getMaintenancePayments,
  processMaintenancePayment,
  applyMaintenanceDiscount,
  getCurrentMaintenance,
  recalculateLeaseMaintenance,
  cascadeMaintenancePayments,
  // Summary
  getPaymentSummary,
  acceptLease,
  rejectLease,
  updateLeaseAgreementDocument,
};
