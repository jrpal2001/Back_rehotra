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
import { deleteObjectByUrl } from "../utils/Aws/deletObject.js";
import moment from "moment-timezone";
import { flatRepository } from "./lease.repository.js";
import {
  notifyAssignmentPending,
  notifyAssignmentAccepted,
  notifyAssignmentRejected,
  notifyNewTenantAdded,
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
    const dueDate = cycleDueDate.clone().date(dueDateDay);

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
      periodLabel,
      month: currentPeriodStart.format("MMM"),
      year: currentPeriodStart.year(),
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

  // 8. Create lease (status defaults to "Pending Acceptance")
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
  };

  const lease = await leaseRepository.createLeaseAgreement(leaseData);

  // 9. Link tenant to owner's collection
  await leaseRepository.updateOwnerTenants(lease.owner, tenantId, "add");

  // 10. Update Tenant Profile (partial - not active yet)
  await leaseRepository.updateTenantProfile(tenantId, {
    building: lease.building,
    flat: lease.flat,
    owner: lease.owner,
    manager: lease.manager,
    isActiveTenant: false, // Remains false until acceptance
  });

  // 11. Mark flat as reserved (double-booking protection) and update lease/terms details
  flat.isAvailable = false;
  flat.tolet = false;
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
    flat.membersAllowed = Number(terms.totalMembers);
  }
  await flat.save();

  // 12. Send notification to tenant
  try {
    await notifyAssignmentPending(tenantId, {
      flatNumber: flat.flatNumber,
      buildingName: flat.building?.buildingName || "Building",
      ownerName: flat.owner?.fullName || "Owner",
    });
  } catch (err) {
    console.error("⚠️ Failed to send lease notification:", err.message);
  }

  return { lease };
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
  await leaseRepository.updateTenantProfile(lease.tenant, { isActiveTenant: true });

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
      flat.membersAllowed = Number(lease.terms.totalMembers);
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
const updateLeaseAgreementDocument = async ({ leaseId, user, userType, agreementUrl }) => {
  const roleKey = String(userType || user?.role || "").toLowerCase();
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

  const flat = await leaseRepository.findFlatById(lease.flat);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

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
      flat.membersAllowed = Number(lease.terms.totalMembers);
    }
    await flat.save();
  }

  return lease;
};

/**
 * ❌ Terminate a lease agreement
 */
const terminateLease = async ({ leaseId, user, userType, body }) => {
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
    reason: body.reason || "Terminated by owner/manager",
    penaltyApplied,
  };

  await leaseRepository.saveLease(lease);

  // Mark flat as available
  flat.isAvailable = true;
  flat.tenant = null;
  flat.tolet = true;
  await flat.save();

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
  const { leaseId, amount, paymentMethod, transactionId, remarks } = body;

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
    paymentDate: new Date(),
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

/**
 * 📋 Get all lease amount payments for a lease
 */
const getLeaseAmountPayments = async ({ leaseId, page, limit }) => {
  return leaseRepository.findLeaseAmountPaymentsByLease(leaseId, page, limit);
};

// =============================================
//  MAINTENANCE PAYMENT SERVICES (Scheduled)
// =============================================

/**
 * 📋 Get all maintenance payments for a lease
 */
const getMaintenancePayments = async ({ leaseId, page, limit }) => {
  return leaseRepository.findMaintenancePaymentsByLease(leaseId, page, limit);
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

  const { amount, paymentMode, transactionId, paymentNote } = body;
  if (!amount || amount <= 0) throw new ApiError(400, "Payment amount must be greater than 0.");

  // Apply late fee if applicable and not already applied
  const lease = await leaseRepository.findLeaseById(payment.leaseAgreement);
  if (lease && lease.terms?.lateFee?.enabled && !payment.lateFeeApplied) {
    const now = moment.tz(IST);
    const dueDate = moment.tz(payment.dueDate, IST);

    // Only apply if overdue (now is past due date) AND nothing has been paid yet
    if (now.isAfter(dueDate) && (payment.totalPaid || 0) === 0) {
      const delayDays = now.diff(dueDate, "days");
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
  payment.paymentDate = new Date();
  payment.paymentMode = paymentMode || payment.paymentMode;
  payment.transactionId = transactionId || payment.transactionId;
  payment.paymentNote = paymentNote || payment.paymentNote;

  // Status is auto-updated by the pre-save hook
  await leaseRepository.saveMaintenancePayment(payment);

  return payment;
};

/**
 * 📊 Get full financial summary for a lease
 */
const getPaymentSummary = async ({ leaseId }) => {
  const lease = await leaseRepository.findLeaseById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");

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
    layoutDetails: flatType === "BHK" ? parseMaybeJSON(body.layoutDetails) : null,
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
  // Summary
  getPaymentSummary,
  acceptLease,
  rejectLease,
  updateLeaseAgreementDocument,
};
