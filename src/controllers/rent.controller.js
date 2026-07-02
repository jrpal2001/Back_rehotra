import moment from "moment-timezone";
import Rent from "../models/rent.model.js";
import Payment from "../models/payment.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import FlatModel from "../models/Flat.model.js";
import BuildingModel from "../models/Building.model.js";
import FlatExpense from "../models/flatExpense.model.js";
import Assignment from "../models/Assignment.model.js";
import {
  notifyRentDiscountApplied,
  notifyRentPaymentReceived,
  notifyYearlyRentIncrease,
} from "../services/notification.service.js";
import { formatDateCorrectlyIST } from "../utils/dateUtils.js";
import { generateReceiptNumber } from "../utils/receiptGenerator.js"; // 🧾 Import Generator

// 🆕 Lease & Maintenance Imports for unified API support
import LeaseAgreement from "../lease/LeaseAgreement.model.js";
import MaintenancePayment from "../lease/LeasePayment.model.js";
import LeaseExpense from "../lease/LeaseExpense.model.js";
import { leaseService } from "../lease/lease.service.js";

// Helper: Format Lease Maintenance to match getCurrentRent shape
const formatLeaseMaintenanceResponse = async (lease, payment) => {
  if (!payment) return null;
  
  const now = moment.tz("Asia/Kolkata");
  const dueDateIST = moment.tz(payment.dueDate, "Asia/Kolkata");
  
  let paymentStatus = payment.status;
  if (paymentStatus === "Pending" && now.isAfter(dueDateIST.clone().endOf("day"))) {
    paymentStatus = "Overdue";
  }

  const installmentExpenses = await LeaseExpense.find({
    leaseAgreement: lease._id,
    linkedMaintenancePayment: payment._id
  }).lean();

  const f = lease.flat ? (typeof lease.flat.toObject === "function" ? lease.flat.toObject() : lease.flat) : null;
  const cleanedFlat = f ? {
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
  } : null;

  return {
    _id: payment._id,
    leaseAgreement: lease._id,

    // Period info
    month: payment.month,
    year: payment.year,
    periodLabel: payment.periodLabel || `${payment.month} ${payment.year}`,
    installmentNumber: payment.installmentNumber,

    // Original fields
    maintenanceAmount: payment.maintenanceAmount || 0,
    lateFeeAmount: payment.lateFeeAmount || 0,
    expensesTotal: payment.expensesTotal || 0,
    previousBalance: payment.previousBalance || 0,
    discountAmount: payment.discountAmount || 0,
    totalPayable: payment.totalPayable || 0,
    totalPaid: payment.totalPaid || 0,
    remainingBalance: payment.remainingBalance || 0,
    dueDate: payment.dueDate,
    paymentStatus: paymentStatus,
    paymentDate: payment.paymentDate,
    paymentMode: payment.paymentMode,
    transactionId: payment.transactionId,
    paymentNote: payment.paymentNote,
    receiptNumber: payment.receiptNumber,

    // Nested Flat & Building info
    flat: cleanedFlat,
    building: {
      _id: lease.building?._id || lease.building,
      buildingName: lease.building?.buildingName || "",
    },
    managerInfo: lease.manager
      ? {
          id: lease.manager._id,
          name: lease.manager.fullName,
          phone: lease.manager.phone,
          rehotraID: lease.manager.rehotraID,
        }
      : null,

    // Date ranges
    rentStartDate: payment.startDate,
    rentEndDate: payment.endDate,
    rentDueDate: payment.dueDate,

    // Flat expenses list
    expenses: installmentExpenses,
    
    // Backward compatibility fields
    baseRent: 0,
    isLease: true,
  };
};

// Helper: Cascade standard Rent balances forward to subsequent months
export async function cascadeRentBalances(tenantId, flatId) {
  const rents = await Rent.find({
    tenant: tenantId,
    flat: flatId,
    status: "Active",
  }).sort({ rentStartDate: 1 });

  let cumulativeBalance = 0;
  for (let i = 0; i < rents.length; i++) {
    const rent = rents[i];
    if (i > 0) {
      const oldPreviousBalance = rent.previousBalance || 0;
      if (Math.abs(oldPreviousBalance - cumulativeBalance) > 0.01) {
        rent.previousBalance = cumulativeBalance;
        await rent.save();
      }
    }
    if (rent.carryForwardBalance > 0) {
      cumulativeBalance = -(rent.carryForwardBalance);
    } else {
      cumulativeBalance = (rent.totalPayable || 0) - (rent.totalPaid || 0);
    }
  }
}

/* ============================================================
   🆕 Shared Helper: Resolve tenantId + flatId from assignmentId
   Used by all rent APIs to support assignmentId-only routes
============================================================ */
const resolveFromAssignment = async (assignmentId) => {
  const assignment = await Assignment.findById(assignmentId)
    .select("tenant flat building owner manager status")
    .lean();
  if (!assignment) throw new Error("Assignment not found");
  return {
    tenantId: assignment.tenant,
    flatId: assignment.flat,
    buildingId: assignment.building,
    ownerId: assignment.owner,
    managerId: assignment.manager,
    status: assignment.status,
    assignment,
  };
};

/* ============================================================
   🧭 Helper: Generate Rent Period (Prepaid/Postpaid)
   
   ✅ SEPARATE FUNCTIONS for PREPAID and POSTPAID
   - Uses IST timezone consistently to avoid UTC conversion issues
   - Handles rentStartDate from tenant conditions
   - Calculates due date based on paidDateForEveryMonth
   
   End-of-month handling:
   - If rentStartDate falls on 29th/30th/31st (last day of month),
     subsequent periods also use last day of their respective months
============================================================ */

/**
 * ✅ PREPAID Period Calculation
 * - Period: rentStartDate to (rentStartDate + 1 month - 1 day)
 * - Due Date: paidDateForEveryMonth of the SAME month as period start
 * - Month Name: Period start month
 */
function makePrepaidPeriod(tenant, baseDate = new Date()) {
  const paidDateForEveryMonth = tenant?.conditions?.paidDateForEveryMonth || 5;
  const originalRentStartDate = tenant?.conditions?.rentStartDate || tenant?.leaseStart || new Date();

  // ✅ Parse date correctly: Extract date components and create in IST timezone
  // This avoids UTC conversion issues (e.g., "2026-01-07T00:00:00.000Z" should be Jan 7 IST, not Jan 6)
  const originalMoment = moment(originalRentStartDate);
  const rentStartIST = moment.tz(
    `${originalMoment.year()}-${String(originalMoment.month() + 1).padStart(2, '0')}-${String(originalMoment.date()).padStart(2, '0')}`,
    "YYYY-MM-DD",
    "Asia/Kolkata"
  ).startOf("day");

  const baseIST = moment(baseDate).tz("Asia/Kolkata");

  // Detect if original date was on the LAST day of its month
  const originalDay = rentStartIST.date();
  const originalDaysInMonth = rentStartIST.daysInMonth();
  const isLastDayOfMonth = originalDay === originalDaysInMonth;

  // Helper: Calculate period start for a given offset
  function calculatePeriodStart(offset) {
    if (offset === 0) {
      return rentStartIST.clone();
    }

    if (isLastDayOfMonth) {
      const targetMonth = rentStartIST.clone().add(offset, "months");
      return targetMonth.endOf("month").startOf("day");
    } else if (originalDay >= 29) {
      const targetMonth = rentStartIST.clone().add(offset, "months");
      const targetDaysInMonth = targetMonth.daysInMonth();
      if (originalDay > targetDaysInMonth) {
        return targetMonth.endOf("month").startOf("day");
      } else {
        return targetMonth.date(originalDay).startOf("day");
      }
    } else {
      return rentStartIST.clone().add(offset, "months");
    }
  }

  // Edge case: If baseDate is before rentStartDate, use period 0
  if (baseIST.isBefore(rentStartIST)) {
    const periodStart = rentStartIST.clone();
    // ✅ Period end: Same day next month minus 1 day (inclusive end)
    // Example: Jan 7 → Feb 6 (inclusive), stored as Feb 6 23:59:59.999 IST
    const periodEnd = calculatePeriodStart(1).clone().subtract(1, "day").endOf("day");

    // Due date: paidDateForEveryMonth of the SAME month as period start
    const daysInMonth = periodStart.daysInMonth();
    const actualDueDay = Math.min(paidDateForEveryMonth, daysInMonth);
    const dueDateIST = periodStart.clone().date(actualDueDay).startOf("day");

    return {
      month: periodStart.format("MMMM"),
      year: periodStart.year(),
      rentStartDate: periodStart.toDate(),
      rentEndDate: periodEnd.toDate(),
      rentDueDate: dueDateIST.toDate(),
    };
  }

  // Calculate period offset
  const monthsDiff = Math.max(0, baseIST.diff(rentStartIST, "months"));
  const periodStart = calculatePeriodStart(monthsDiff);
  const nextPeriodStart = calculatePeriodStart(monthsDiff + 1);
  // ✅ Period end: Same day next month minus 1 day (inclusive end)
  // Example: Jan 7 → Feb 6 (inclusive), stored as Feb 6 23:59:59.999 IST
  const periodEnd = nextPeriodStart.clone().subtract(1, "day").endOf("day");

  // Due date: paidDateForEveryMonth of the SAME month as period start
  const daysInMonth = periodStart.daysInMonth();
  const actualDueDay = Math.min(paidDateForEveryMonth, daysInMonth);
  const dueDateIST = periodStart.clone().date(actualDueDay).startOf("day");

  return {
    month: periodStart.format("MMMM"),
    year: periodStart.year(),
    rentStartDate: periodStart.toDate(),
    rentEndDate: periodEnd.toDate(),
    rentDueDate: dueDateIST.toDate(),
  };
}

/**
 * ✅ POSTPAID Period Calculation
 * - Period: rentStartDate to (rentStartDate + 1 month - 1 day)
 * - Due Date: paidDateForEveryMonth of the NEXT month after period start
 * - Month Name: Billing month (next month after period start)
 */
function makePostpaidPeriod(tenant, baseDate = new Date()) {
  const paidDateForEveryMonth = tenant?.conditions?.paidDateForEveryMonth || 5;
  const originalRentStartDate = tenant?.conditions?.rentStartDate || tenant?.leaseStart || new Date();

  // ✅ Parse date correctly: Extract date components and create in IST timezone
  // This avoids UTC conversion issues (e.g., "2026-01-07T00:00:00.000Z" should be Jan 7 IST, not Jan 6)
  const originalMoment = moment(originalRentStartDate);
  const rentStartIST = moment.tz(
    `${originalMoment.year()}-${String(originalMoment.month() + 1).padStart(2, '0')}-${String(originalMoment.date()).padStart(2, '0')}`,
    "YYYY-MM-DD",
    "Asia/Kolkata"
  ).startOf("day");

  const baseIST = moment(baseDate).tz("Asia/Kolkata");

  // Detect if original date was on the LAST day of its month
  const originalDay = rentStartIST.date();
  const originalDaysInMonth = rentStartIST.daysInMonth();
  const isLastDayOfMonth = originalDay === originalDaysInMonth;

  // Helper: Calculate period start for a given offset
  function calculatePeriodStart(offset) {
    if (offset === 0) {
      return rentStartIST.clone();
    }

    if (isLastDayOfMonth) {
      const targetMonth = rentStartIST.clone().add(offset, "months");
      return targetMonth.endOf("month").startOf("day");
    } else if (originalDay >= 29) {
      const targetMonth = rentStartIST.clone().add(offset, "months");
      const targetDaysInMonth = targetMonth.daysInMonth();
      if (originalDay > targetDaysInMonth) {
        return targetMonth.endOf("month").startOf("day");
      } else {
        return targetMonth.date(originalDay).startOf("day");
      }
    } else {
      return rentStartIST.clone().add(offset, "months");
    }
  }

  // Edge case: If baseDate is before rentStartDate, use period 0
  if (baseIST.isBefore(rentStartIST)) {
    const periodStart = rentStartIST.clone();
    // ✅ Period end: Same day next month minus 1 day (inclusive end)
    // Example: Jan 7 → Feb 6 (inclusive), stored as Feb 6 23:59:59.999 IST
    const periodEnd = calculatePeriodStart(1).clone().subtract(1, "day").endOf("day");

    // Due date: paidDateForEveryMonth of the NEXT month after period start
    const dueMonth = periodStart.clone().add(1, "month");
    const daysInDueMonth = dueMonth.daysInMonth();
    const actualDueDay = Math.min(paidDateForEveryMonth, daysInDueMonth);
    const dueDateIST = dueMonth.date(actualDueDay).startOf("day");

    // Month name: Billing month (next month)
    const namingDate = periodStart.clone().add(1, "month");

    return {
      month: namingDate.format("MMMM"),
      year: namingDate.year(),
      rentStartDate: periodStart.toDate(),
      rentEndDate: periodEnd.toDate(),
      rentDueDate: dueDateIST.toDate(),
    };
  }

  // Calculate period offset
  const monthsDiff = Math.max(0, baseIST.diff(rentStartIST, "months"));
  const periodStart = calculatePeriodStart(monthsDiff);
  const nextPeriodStart = calculatePeriodStart(monthsDiff + 1);
  // ✅ Period end: Same day next month minus 1 day (inclusive end)
  // Example: Jan 7 → Feb 6 (inclusive), stored as Feb 6 23:59:59.999 IST
  const periodEnd = nextPeriodStart.clone().subtract(1, "day").endOf("day");

  // Due date: paidDateForEveryMonth of the NEXT month after period start
  const dueMonth = periodStart.clone().add(1, "month");
  const daysInDueMonth = dueMonth.daysInMonth();
  const actualDueDay = Math.min(paidDateForEveryMonth, daysInDueMonth);
  const dueDateIST = dueMonth.date(actualDueDay).startOf("day");

  // Month name: Billing month (next month)
  const namingDate = periodStart.clone().add(1, "month");

  return {
    month: namingDate.format("MMMM"),
    year: namingDate.year(),
    rentStartDate: periodStart.toDate(),
    rentEndDate: periodEnd.toDate(),
    rentDueDate: dueDateIST.toDate(),
  };
}

/**
 * Main function that routes to PREPAID or POSTPAID calculation
 */
export function makePeriod(tenant, baseDate = new Date()) {
  const mode = tenant?.conditions?.paymentMode || "Postpaid";

  if (mode === "Prepaid") {
    return makePrepaidPeriod(tenant, baseDate);
  } else {
    return makePostpaidPeriod(tenant, baseDate);
  }
}

/**
 * One-time expense clause for a rent period (for FlatExpense $or).
 * Rule: expenseDate in (periodStart, periodEnd] OR expenseDate on the first day of NEXT period.
 * So "15 Jan" (first day of Feb period) is counted in Jan period (15 Dec–14 Jan), not in Feb.
 */
function oneTimeExpenseClause(rentStartDate, rentEndDate) {
  const S = rentStartDate;
  const E = rentEndDate;
  const nextPeriodStart = moment(E).tz("Asia/Kolkata").add(1, "day").startOf("day").toDate();
  const nextPeriodEnd = moment(E).tz("Asia/Kolkata").add(2, "days").startOf("day").toDate();
  return {
    addEveryMonth: false,
    $or: [
      { expenseDate: { $gte: S, $lte: E } },
      { expenseDate: { $gte: nextPeriodStart, $lt: nextPeriodEnd } },
    ],
  };
}

export function getReportPeriod(paymentMode, rentMonth, rentYear) {
  const validMonths = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  let reportMonth = rentMonth;
  let reportYear = rentYear;

  if (paymentMode === "Postpaid") {
    const nextDate = moment()
      .month(validMonths.indexOf(rentMonth))
      .year(rentYear)
      .add(1, "months");
    reportMonth = nextDate.format("MMMM");
    reportYear = nextDate.year();
  }

  return { reportMonth, reportYear };
}

function calculateTotalPayable({
  baseRent = 0,
  previousBalance = 0,
  maintenanceCharges = 0,
  expenses = 0,
  discountAmount = 0,
  lateFeeAmount = 0,
}) {
  // ✅ NEW: Return raw total (can be negative for credits)
  // The Rent model pre-save hook will handle splitting into totalPayable vs carryForwardBalance
  return (
    (baseRent || 0) +
    (previousBalance || 0) +
    (maintenanceCharges || 0) +
    (expenses || 0) +
    (lateFeeAmount || 0) -
    (discountAmount || 0)
  );
}

/* ============================================================
   🏠 Ensure rent doc exists (for current month and current flat)(main api to generate rent)
============================================================ */
export async function ensureCurrentRent(tenantId, baseDate = new Date(), assignmentId = null) {
  let tenant = null;
  let assignment = null;
  let sourceFlatId, sourceConditions, sourceLeaseStart;

  if (assignmentId) {
    assignment = await Assignment.findById(assignmentId)
      .populate("flat building owner manager")
      .exec();
    if (!assignment) throw new Error("Assignment not found");
    if (assignment.status !== "Active") throw new Error("Assignment is not active");

    tenant = await Tenant.findById(tenantId).populate("flat building owner manager").exec();
    if (!tenant) throw new Error("Tenant not found");

    sourceFlatId = assignment.flat?._id || assignment.flat;
    sourceConditions = assignment.conditions || {};
    sourceLeaseStart = assignment.leaseStart;
  } else {
    tenant = await Tenant.findById(tenantId)
      .populate("flat building owner manager")
      .exec();
    if (!tenant) throw new Error("Tenant not found");
    if (!tenant.flat) {
      throw new Error("Tenant is not currently assigned to any flat");
    }

    assignment = await Assignment.findOne({
      tenant: tenant._id,
      flat: tenant.flat._id || tenant.flat,
      status: "Active",
    });

    sourceFlatId = tenant.flat._id || tenant.flat;
    sourceConditions = assignment?.conditions || tenant.conditions || {};
    sourceLeaseStart = assignment?.leaseStart || tenant.leaseStart;
  }

  // Create a pseudo-tenant object for makePeriod to read conditions
  const tenantForPeriod = {
    conditions: sourceConditions,
    leaseStart: sourceLeaseStart,
  };

  const period = makePeriod(tenantForPeriod, baseDate);

  // ✅ FIX: Recursive Backfill Check
  // If there's a gap between last rent (or move-in) and this target period, fill it first.
  const rentQuery = {
    tenant: tenant._id,
    flat: sourceFlatId,
    status: "Active"
  };
  if (assignment) rentQuery.assignment = assignment._id;

  const lastRentCheck = await Rent.findOne(rentQuery).sort({ rentStartDate: -1 });

  let expectedStart;
  if (lastRentCheck) {
    expectedStart = moment(lastRentCheck.rentEndDate).add(1, 'day').startOf('day');
  } else {
    const moveIn = moment(sourceConditions?.rentStartDate || sourceConditions?.moveInDate || sourceLeaseStart).startOf('day');
    expectedStart = moveIn;
  }

  const targetStart = moment(period.rentStartDate).startOf('day');

  // If expected start is > 20 days before target start (allowing flexible buffer for minor deviations)
  // We assume a missing month exists.
  while (expectedStart.isValid() && targetStart.isValid() && expectedStart.isBefore(targetStart.clone().subtract(20, 'days'))) {
    console.log(`🔄 Backfill: Gap detected. Expected: ${expectedStart.format()}, Target: ${targetStart.format()}. Backfilling...`);

    // Recursive call to create the missed rent
    await ensureCurrentRent(tenantId, expectedStart.toDate(), assignmentId);

    // 🔄 REFRESH Check after creation to advance the loop
    const refreshedLastRequest = await Rent.findOne(rentQuery).sort({ rentStartDate: -1 });

    if (refreshedLastRequest) {
      expectedStart = moment(refreshedLastRequest.rentEndDate).add(1, 'day').startOf('day');
    } else {
      // Should not happen if create succeeded, but break safety
      break;
    }
  }

  // ✅ Chronological Self-Healing of the entire rent chain
  const allRents = await Rent.find(rentQuery).sort({ rentStartDate: 1 });
  let runningArrears = 0;

  for (let i = 0; i < allRents.length; i++) {
    let r = allRents[i];
    let expectedPrev = runningArrears;

    const calcPayable = (opts) =>
      (opts.baseRent || 0) + (opts.previousBalance || 0) + (opts.maintenanceCharges || 0) + (opts.expenses || 0) - (opts.discountAmount || 0);

    const rTotalPayable = calcPayable({
      baseRent: r.baseRent || 0,
      previousBalance: expectedPrev,
      maintenanceCharges: r.maintenanceCharges || 0,
      expenses: r.expenses || 0,
      discountAmount: r.discountAmount || 0,
    });

    if (Math.abs((r.previousBalance || 0) - expectedPrev) > 1 || Math.abs((r.totalPayable || 0) - rTotalPayable) > 1) {
      console.log(`🛠️ [Historical Heal] Rent ${r._id} (${r.month} ${r.year}): Correcting Prev: ${r.previousBalance} -> ${expectedPrev}, Total: ${r.totalPayable} -> ${rTotalPayable}`);
      
      const remaining = Math.max(0, rTotalPayable - (r.totalPaid || 0));
      let healedStatus = r.paymentStatus;
      if (remaining <= 0 && rTotalPayable > 0) {
        healedStatus = (r.lastPaymentDate && r.rentDueDate &&
          r.lastPaymentDate > moment(r.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate())
          ? "Late Paid" : "Paid";
      } else if (remaining > 0 && remaining < rTotalPayable) {
        healedStatus = "Partially Paid";
      } else if (remaining === rTotalPayable) {
        healedStatus = "Pending";
      }

      r = await Rent.findByIdAndUpdate(r._id, {
        previousBalance: expectedPrev,
        totalPayable: rTotalPayable,
        remainingBalance: remaining,
        paymentStatus: healedStatus
      }, { new: true });
    }

    if (r.carryForwardBalance > 0) {
      runningArrears = -(r.carryForwardBalance);
    } else {
      runningArrears = (r.totalPayable || 0) - (r.totalPaid || 0);
    }
  }

  // ✅ FIX: Find rent by overlapping date range to prevent duplicates
  // Check if any existing rent period overlaps with the calculated period
  // Periods overlap if: (start1 <= end2) AND (start2 <= end1)
  let rent = await Rent.findOne({
    tenant: tenant._id,
    flat: sourceFlatId, // 🆕 FIX: Use assignment's flat, not tenant.flat
    status: "Active", // Only find active rents
    // Check for overlapping periods
    $or: [
      // Exact match
      {
        rentStartDate: period.rentStartDate,
        rentEndDate: period.rentEndDate,
      },
      // Overlapping: existing period starts before calculated period ends AND existing period ends after calculated period starts
      {
        rentStartDate: { $lte: period.rentEndDate },
        rentEndDate: { $gte: period.rentStartDate },
      },
    ],
  });

  // Get flat and building details
  const flatDoc = (assignment?.flat?._id ? assignment.flat : null) || await FlatModel.findById(sourceFlatId).lean();
  const buildingDoc = (assignment?.building?._id ? assignment.building : null) || (tenant.building?._id ? tenant.building : await BuildingModel.findById(tenant.building).lean());

  // ✅ Get current maintenanceCharges from Flat model
  const currentMaintenanceCharges = flatDoc?.maintenanceCharges || 0;

  if (rent) {
    // ✅ AUTO-SYNC: Check if flat's maintenanceCharges has changed
    if (rent.maintenanceCharges !== currentMaintenanceCharges) {
      console.log(`🔄 Syncing maintenanceCharges: ${rent.maintenanceCharges} → ${currentMaintenanceCharges}`);

      // Calculate the difference
      const maintenanceDiff = currentMaintenanceCharges - (rent.maintenanceCharges || 0);

      // Update totalPayable and remainingBalance
      const newTotalPayable = rent.totalPayable + maintenanceDiff;
      const newRemainingBalance = rent.remainingBalance + maintenanceDiff;

      // Recalculate payment status
      let newPaymentStatus = "Pending";
      if (rent.totalPaid >= newTotalPayable) {
        // Check for Late Paid
        if (rent.lastPaymentDate && rent.rentDueDate) {
          const dueDateEnd = moment(rent.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate();
          newPaymentStatus = rent.lastPaymentDate > dueDateEnd ? "Late Paid" : "Paid";
        } else {
          newPaymentStatus = "Paid";
        }
      } else if (rent.totalPaid > 0) {
        newPaymentStatus = "Partially Paid";
      }

      // Update the rent record
      rent = await Rent.findByIdAndUpdate(
        rent._id,
        {
          maintenanceCharges: currentMaintenanceCharges,
          totalPayable: newTotalPayable,
          remainingBalance: Math.max(0, newRemainingBalance),
          paymentStatus: newPaymentStatus
        },
        { new: true }
      );

      console.log(`✅ Updated rent ${rent._id}: maintenanceCharges=${currentMaintenanceCharges}, totalPayable=${newTotalPayable}`);
    }

    // ✅ FIX: Self-correct invalid "Overdue" status if due date hasn't passed
    // (Handles stale data from before logic fix)
    const now = new Date();
    if (rent.paymentStatus === "Overdue" && rent.rentDueDate && now <= rent.rentDueDate) {
      console.log(`🔄 Correcting invalid Overdue status for rent ${rent._id}`);
      let correctStatus = "Pending";
      if (rent.totalPaid > 0) correctStatus = "Partially Paid";

      rent = await Rent.findByIdAndUpdate(
        rent._id,
        { paymentStatus: correctStatus },
        { new: true }
      );
    }
    // ✅ Calculate expenses (Recurring + One-time for this period)
    // CRITICAL FIX: Only include expenses created AFTER the current assignment's first ACTIVE rent
    // We detect assignment start from the earliest Active rent.createdAt for this tenant+flat.
    const activeRentsForFlat = await Rent.find({
      tenant: tenant._id,
      flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
      status: "Active",
    })
      .sort({ rentStartDate: 1 })
      .select("createdAt rentStartDate baseRent")
      .lean();

    const fallbackAssignmentBase =
      tenant.conditions?.rentStartDate ||
      tenant.conditions?.moveInDate ||
      tenant.leaseStart ||
      tenant.createdAt ||
      new Date(0);

    const currentAssignmentStart = activeRentsForFlat.length
      ? activeRentsForFlat[0].createdAt
      : fallbackAssignmentBase;

    const expensesList = await FlatExpense.find({
      flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
      tenant: tenant._id,
      includeInRent: true,
      // Date Filter: Must be created during THIS tenancy period (this assignment)
      createdAt: { $gte: currentAssignmentStart },
      $or: [
        { addEveryMonth: true },
        oneTimeExpenseClause(period.rentStartDate, period.rentEndDate),
      ],
    }).lean();

    // ✅ Sum of all applicable expenses
    const flatExpenseTotal = expensesList.reduce(
      (sum, exp) => sum + (exp.amount || 0),
      0
    );

    // ✅ FIX: Calculate previousBalance from last rent's remainingBalance
    const lastRent = await Rent.findOne({
      tenant: tenant._id,
      flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
      status: "Active",
      rentStartDate: { $lt: period.rentStartDate }, // Any rent before this period
    }).sort({ rentStartDate: -1 });

    let previousBalance = 0;
    if (lastRent) {
      if (lastRent.carryForwardBalance > 0) {
        previousBalance = -(lastRent.carryForwardBalance);
      } else {
        previousBalance = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
      }
    }
    console.log(`📝 Previous balance from last rent: ₹${previousBalance}`);

    // ✅ FIX: Apply rent increase using cycle-based formula
    // Pattern: With incMonths=1 → 204, 208, 208, 212 (step, flat, step)
    // Cycle = (incMonths + 1). Increase happens every Cycle months.
    let baseRent = assignment?.rentAmount || tenant.rentAmount || 0;
    const conditions = assignment?.conditions || tenant.conditions || {};
    const { rentIncreaseAfterMonths, rentIncreaseType, rentIncreaseValue, rentStartDate: condRentStartDate } = conditions;

    if (rentIncreaseAfterMonths && rentIncreaseValue) {
      // Use the first active rent's start date and base rent as the origin
      const firstRent = activeRentsForFlat.length > 0 ? activeRentsForFlat[0] : null;
      const originDate = firstRent ? firstRent.rentStartDate : (condRentStartDate || period.rentStartDate);
      const initialBaseRent = firstRent ? firstRent.baseRent : baseRent;

      const currentStart = moment(period.rentStartDate).tz("Asia/Kolkata");
      const originStart = moment(originDate).tz("Asia/Kolkata");
      const monthsFromStart = currentStart.diff(originStart, "months", true);

      if (monthsFromStart >= 0) {
        // "Increase every N months" = increases at N, 2N, 3N... (e.g. N=2 → months 2, 4, 6, 8)
        const expectedCycles = rentIncreaseAfterMonths
          ? Math.floor(monthsFromStart / rentIncreaseAfterMonths)
          : 0;

        let targetRent = initialBaseRent;
        if (expectedCycles > 0) {
          if (rentIncreaseType === "Percent") {
            for (let i = 0; i < expectedCycles; i++) {
              targetRent = Math.round(targetRent * (1 + rentIncreaseValue / 100));
            }
          } else if (rentIncreaseType === "Flat") {
            targetRent = targetRent + (rentIncreaseValue * expectedCycles);
          }
        }

        if (targetRent !== baseRent) {
          const previousRentVal = baseRent;
          baseRent = targetRent;
          console.log(`📈 Rent increase applied (cycle ${expectedCycles}): ₹${previousRentVal} → ₹${baseRent} (${rentIncreaseType}: ${rentIncreaseValue})`);

          // Update tenant's rentAmount
          await Tenant.findByIdAndUpdate(tenant._id, {
            $set: {
              rentAmount: baseRent,
              "conditions.lastIncreaseDate": period.rentStartDate,
            },
          });

          await FlatModel.findByIdAndUpdate(sourceFlatId, {
            rent: baseRent
          });

          // 📱 Notify Owner, Manager, Tenant about rent increase
          try {
            await notifyYearlyRentIncrease(
              tenant.owner?._id || tenant.owner,
              tenant.manager?._id || tenant.manager || null,
              tenant._id,
              {
                tenantName: tenant.fullName,
                buildingName: tenant.building?.buildingName || "",
                floorLabel: tenant.flat?.floorLabel || "",
                flatNumber: tenant.flat?.flatNumber || "",
                oldRent: previousRentVal,
                newRent: baseRent,
              }
            );
          } catch (notifyErr) {
            console.error("⚠️ Rent increase notification failed:", notifyErr.message);
          }
        }
      }
    }

    // ✅ FIX: Apply rent increase checks even if rent exists (Postpaid/Prepaid timing issues)
    // This ensures if the rent was created early, we still apply the increase when the time comes.
    let baseRentCheck = tenant.rentAmount || 0;
    // If the rent record has a lower baseRent than the tenant's current rentAmount, it might need update?
    // No, tenant.rentAmount might have ALREADY increased for a *future* month.
    // We should allow the specific logic to run based on Last Increase Date.

    const conditionsCheck = tenant.conditions || {};
    const { rentIncreaseAfterMonths: incMonths, rentIncreaseType: incType, rentIncreaseValue: incValue, rentStartDate: rStartDate } = conditionsCheck;

    let isRentIncreased = false;

    // ✅ ROBUST FIX: Calculate rent based on Time Elapsed since First Rent (First Principles)
    // We do not rely on 'lastIncreaseDate' because it might be advanced by future rent generations.
    if (incMonths && incValue && activeRentsForFlat.length > 0) {
      // 1. Identify Anchor Point (First Rent)
      const firstRent = activeRentsForFlat[0]; // Sorted by rentStartDate asc
      const firstRentStart = moment(firstRent.rentStartDate).tz("Asia/Kolkata");
      const currentRentStart = moment(rent.rentStartDate).tz("Asia/Kolkata");
      const initialBaseRent = firstRent.baseRent || tenant.rentAmount || 0; // Fallback to tenant rent if missing

      // 2. Calculate Cycles Passed
      // How many full increase-periods have passed between First Rent and This Rent?
      // Use floating point for precision, then floor.
      // e.g. Jan 6 (Month 2) - Dec 6 (Month 1) = 1.0 months.
      // Buffer: 0.1 to handle slight shifts.
      const monthsFromStart = currentRentStart.diff(firstRentStart, "months", true);

      // Safety: ensure we don't process negative time (though query sorted)
      if (monthsFromStart >= 0) {
        // "Increase every N months" = increases at N, 2N, 3N...
        const expectedCycles = incMonths ? Math.floor(monthsFromStart / incMonths) : 0;

        if (expectedCycles > 0) {
          // 3. Calculate Target Rent
          let targetRent = initialBaseRent;

          if (incType === "Percent") {
            // Compound interest: Base * (1 + rate)^cycles
            // Or Simple logic? Usually rent increases compound annually/periodically.
            // Assuming compound:
            for (let i = 0; i < expectedCycles; i++) {
              targetRent = Math.round(targetRent * (1 + incValue / 100));
            }
          } else if (incType === "Flat") {
            targetRent = targetRent + (incValue * expectedCycles);
          }

          // 4. Update if Mismatch
          if (rent.baseRent !== targetRent) {
            const oldRentVal = rent.baseRent;
            console.log(`📈 Correction (Self-Heal): Rent ${rent._id} (Month +${monthsFromStart.toFixed(1)}) should be ${targetRent} (was ${oldRentVal}). Updating.`);

            rent = await Rent.findByIdAndUpdate(rent._id, { baseRent: targetRent }, { new: true });
            isRentIncreased = true;

            // 📱 Notify Owner, Manager, Tenant about rent increase
            try {
              await notifyYearlyRentIncrease(
                rent.owner,
                rent.manager || null,
                rent.tenant,
                {
                  tenantName: tenant.fullName,
                  buildingName: tenant.building?.buildingName || "",
                  floorLabel: tenant.flat?.floorLabel || "",
                  flatNumber: tenant.flat?.flatNumber || "",
                  oldRent: oldRentVal,
                  newRent: targetRent,
                }
              );
            } catch (notifyErr) {
              console.error("⚠️ Rent increase notification failed:", notifyErr.message);
            }

            // Sync checks (Optional: update Tenant Master if this is the latest)
          }
        }
      }
    }

    // ✅ Return existing rent after updates
    // 🛠️ SELF-HEALING: Check if previousBalance is consistent
    const actualLastRent = await Rent.findOne({
      tenant: tenant._id,
      flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
      status: "Active",
      rentStartDate: { $lt: rent.rentStartDate },
    }).sort({ rentStartDate: -1 });

    let expectedPreviousBalance = 0;
    if (actualLastRent) {
      if (actualLastRent.carryForwardBalance > 0) {
        expectedPreviousBalance = -(actualLastRent.carryForwardBalance);
      } else {
        expectedPreviousBalance = (actualLastRent.totalPayable || 0) - (actualLastRent.totalPaid || 0);
      }
    }

    const currentTotalPayable = calculateTotalPayable({
      baseRent: rent.baseRent || 0,
      previousBalance: expectedPreviousBalance,
      maintenanceCharges: rent.maintenanceCharges || 0,
      expenses: rent.expenses || 0,
      discountAmount: rent.discountAmount || 0,
    });

    // If there is a mismatch (allowing small floating point diffs), update it
    if (Math.abs((rent.previousBalance || 0) - expectedPreviousBalance) > 1 || Math.abs((rent.totalPayable || 0) - currentTotalPayable) > 1) {
      console.log(`🛠️ Self-Healing Rent ${rent._id}: Correcting Balance. Prev: ${rent.previousBalance} -> ${expectedPreviousBalance}, Total: ${rent.totalPayable} -> ${currentTotalPayable}`);

      const remaining = Math.max(0, currentTotalPayable - (rent.totalPaid || 0));

      rent = await Rent.findByIdAndUpdate(rent._id, {
        previousBalance: expectedPreviousBalance,
        totalPayable: currentTotalPayable,
        remainingBalance: remaining,
        // Update status: check Late Paid for fully paid rents
        ...(remaining <= 0 && {
          paymentStatus: (rent.lastPaymentDate && rent.rentDueDate &&
            rent.lastPaymentDate > moment(rent.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate())
            ? "Late Paid" : "Paid"
        }),
        ...(remaining > 0 && remaining < currentTotalPayable && { paymentStatus: "Partially Paid" }),
        ...(remaining === currentTotalPayable && { paymentStatus: "Pending" })
      }, { new: true });
    }

    return rent;
  }

  // ✅ Rent doesn't exist - create new one
  // Calculate expenses (Recurring + One-time for this period)
  // For the very first rent of this assignment, assignment start is "now" (this rent's creation),
  // but we still fall back to conditions if needed.
  const fallbackAssignmentBase =
    tenant.conditions?.rentStartDate ||
    tenant.conditions?.moveInDate ||
    tenant.leaseStart ||
    tenant.createdAt ||
    new Date(0);
  const currentAssignmentStart = fallbackAssignmentBase;

  const expensesList = await FlatExpense.find({
    flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
    tenant: tenant._id,
    includeInRent: true,
    // Date Filter: Must be created during THIS tenancy period (this assignment)
    createdAt: { $gte: currentAssignmentStart },
    $or: [
      { addEveryMonth: true },
      oneTimeExpenseClause(period.rentStartDate, period.rentEndDate),
    ],
  }).lean();

  // ✅ Sum of all applicable expenses
  const flatExpenseTotal = expensesList.reduce(
    (sum, exp) => sum + (exp.amount || 0),
    0
  );

  // ✅ FIX: Calculate previousBalance from last rent's remainingBalance
  const lastRent = await Rent.findOne({
    tenant: tenant._id,
    flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
    status: "Active",
    rentStartDate: { $lt: period.rentStartDate }, // Any rent before this period
  }).sort({ rentStartDate: -1 });

  let previousBalance = 0;
  if (lastRent) {


    // 💸 GAP FIX: Prorate late fee if rolling over during an uncompleted late fee interval
    if (lastRent.paymentStatus === "Overdue" && lastRent.nextLateFeeDate) {
      const assignment = await Assignment.findById(lastRent.assignment);
      const lateFeeSettings = assignment?.conditions?.lateFee;

      if (lateFeeSettings && lateFeeSettings.enabled) {
        const { frequency, type, value } = lateFeeSettings;
        if (value && value > 0) {
          const now = moment().tz("Asia/Kolkata");
          const nextTarget = moment(lastRent.nextLateFeeDate).tz("Asia/Kolkata");

          if (now.isBefore(nextTarget)) {
            let intervalDays = 0;
            if (frequency === "Daily") intervalDays = 1;
            else if (frequency === "Weekly") intervalDays = 7;
            else if (frequency === "Monthly") intervalDays = 0; // Monthly hits on day 1, no proration across gap

            if (intervalDays > 0) {
              const lastTarget = nextTarget.clone().subtract(intervalDays, "days");
              const elapsedDays = now.clone().startOf("day").diff(lastTarget.clone().startOf("day"), "days");

              if (elapsedDays > 0 && elapsedDays < intervalDays) {
                let fullFee = 0;
                if (type === "Flat") fullFee = value;
                else if (type === "Percent") fullFee = ((lastRent.baseRent || 0) * value) / 100;

                if (fullFee > 0) {
                  const proratedFee = Number(((fullFee / intervalDays) * elapsedDays).toFixed(2));
                  if (proratedFee > 0) {
                    lastRent.lateFeeAmount = (lastRent.lateFeeAmount || 0) + proratedFee;

                    // Recalculate totalPayable locally bypassing pre(save) safely
                    lastRent.totalPayable = Math.max(
                      0,
                      (lastRent.baseRent || 0) +
                      (lastRent.previousBalance || 0) +
                      (lastRent.maintenanceCharges || 0) +
                      (lastRent.expenses || 0) +
                      lastRent.lateFeeAmount -
                      (lastRent.discountAmount || 0)
                    );
                    lastRent.remainingBalance = Math.max(0, lastRent.totalPayable - (lastRent.totalPaid || 0));

                    console.log(`⏱️ Applied Gap Rollover Prorated Late Fee: ₹${proratedFee} for ${elapsedDays} elapsed days on rent ${lastRent._id}`);
                    await lastRent.save();
                  }
                }
              }
            }
          }
        }
      }
    }

    //the end of the late fee weekly eage case


    if (lastRent.carryForwardBalance > 0) {
      previousBalance = -(lastRent.carryForwardBalance);
    } else {
      previousBalance = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
    }
  }
  console.log(`📝 Previous balance from last rent: ₹${previousBalance}`);

  // ✅ FIX: Apply rent increase using cycle-based formula
  // Pattern: With incMonths=1 → 204, 208, 208, 212 (step, flat, step)
  let baseRent = assignment?.rentAmount || tenant.rentAmount || 0;
  const conditions = assignment?.conditions || tenant.conditions || {};
  const { rentIncreaseAfterMonths, rentIncreaseType, rentIncreaseValue, rentStartDate: condRentStartDate } = conditions;

  if (rentIncreaseAfterMonths && rentIncreaseValue) {
    // Get first active rent for this tenant+flat as origin
    const firstActiveRent = await Rent.findOne({
      tenant: tenant._id,
      flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
      status: "Active",
    }).sort({ rentStartDate: 1 }).select("rentStartDate baseRent").lean();

    const originDate = firstActiveRent ? firstActiveRent.rentStartDate : (condRentStartDate || period.rentStartDate);
    const initialBaseRent = firstActiveRent ? firstActiveRent.baseRent : baseRent;

    const currentStart = moment(period.rentStartDate).tz("Asia/Kolkata");
    const originStart = moment(originDate).tz("Asia/Kolkata");
    const monthsFromStart = currentStart.diff(originStart, "months", true);

    if (monthsFromStart >= 0) {
      // "Increase every N months" = increases at N, 2N, 3N...
      const expectedCycles = rentIncreaseAfterMonths
        ? Math.floor(monthsFromStart / rentIncreaseAfterMonths)
        : 0;

      let targetRent = initialBaseRent;
      if (expectedCycles > 0) {
        if (rentIncreaseType === "Percent") {
          for (let i = 0; i < expectedCycles; i++) {
            targetRent = Math.round(targetRent * (1 + rentIncreaseValue / 100));
          }
        } else if (rentIncreaseType === "Flat") {
          targetRent = targetRent + (rentIncreaseValue * expectedCycles);
        }
      }

      if (targetRent !== baseRent) {
        const previousRentVal = baseRent;
        baseRent = targetRent;
        console.log(`📈 Rent increase applied (cycle ${expectedCycles}): ₹${previousRentVal} → ₹${baseRent} (${rentIncreaseType}: ${rentIncreaseValue})`);

        // Update tenant's rentAmount
        await Tenant.findByIdAndUpdate(tenant._id, {
          $set: {
            rentAmount: baseRent,
            "conditions.lastIncreaseDate": period.rentStartDate,
          },
        });

        // ✅ SYNC: Update Flat Master Rent
        await FlatModel.findByIdAndUpdate(sourceFlatId, {
          rent: baseRent
        });
        console.log(`🏠 Flat master rent updated to ₹${baseRent}`);

        // 📱 Notify Owner, Manager, Tenant about rent increase
        try {
          await notifyYearlyRentIncrease(
            tenant.owner?._id || tenant.owner,
            tenant.manager?._id || tenant.manager || null,
            tenant._id,
            {
              tenantName: tenant.fullName,
              buildingName: tenant.building?.buildingName || "",
              floorLabel: tenant.flat?.floorLabel || "",
              flatNumber: tenant.flat?.flatNumber || "",
              oldRent: previousRentVal,
              newRent: baseRent,
            }
          );
        } catch (notifyErr) {
          console.error("⚠️ Rent increase notification failed:", notifyErr.message);
        }
      }
    }
  }

  // ✅ totalPayable = baseRent + previousBalance + maintenanceCharges + expenses - discountAmount
  const totalPayable = calculateTotalPayable({
    baseRent,
    previousBalance,
    maintenanceCharges: currentMaintenanceCharges,
    expenses: flatExpenseTotal,
    discountAmount: 0,
  });

  // ✅ Double-check no duplicate/overlapping rent exists (safety check)
  const existingRentCheck = await Rent.findOne({
    tenant: tenant._id,
    flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
    status: "Active",
    // Check for overlapping periods
    $or: [
      // Exact match
      {
        rentStartDate: period.rentStartDate,
        rentEndDate: period.rentEndDate,
      },
      // Overlapping: existing period starts before calculated period ends AND existing period ends after calculated period starts
      {
        rentStartDate: { $lte: period.rentEndDate },
        rentEndDate: { $gte: period.rentStartDate },
      },
    ],
  });

  if (existingRentCheck) {
    console.log(`⚠️ Rent already exists for this period: ${existingRentCheck._id}`);

    // 🛠️ SELF-HEALING: Check if previousBalance is consistent
    const lastRentBeforeCheck = await Rent.findOne({
      tenant: tenant._id,
      flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
      status: "Active",
      rentStartDate: { $lt: existingRentCheck.rentStartDate },
    }).sort({ rentStartDate: -1 });

    let expectedPreviousBalance = 0;
    if (lastRentBeforeCheck) {
      if (lastRentBeforeCheck.carryForwardBalance > 0) {
        expectedPreviousBalance = -(lastRentBeforeCheck.carryForwardBalance);
      } else {
        expectedPreviousBalance = (lastRentBeforeCheck.totalPayable || 0) - (lastRentBeforeCheck.totalPaid || 0);
      }
    }

    // If there is a mismatch (allowing small floating point diffs), update it
    if (Math.abs((existingRentCheck.previousBalance || 0) - expectedPreviousBalance) > 1) {
      console.log(`🛠️ Self-Healing Existing Rent ${existingRentCheck._id}: Correcting Balance. Prev: ${existingRentCheck.previousBalance} -> ${expectedPreviousBalance}`);

      existingRentCheck = await Rent.findByIdAndUpdate(existingRentCheck._id, {
        previousBalance: expectedPreviousBalance,
      }, { new: true });
    }

    return existingRentCheck;
  }

  const paymentMode = conditions.paymentMode || "Prepaid";
  const { reportMonth, reportYear } = getReportPeriod(paymentMode, period.month, period.year);

  rent = await Rent.create({
    tenant: tenant._id,
    flat: sourceFlatId, // 🆕 FIX: Use assignment's flat
    building: assignment?.building?._id || assignment?.building || tenant.building?._id || tenant.building,
    owner: assignment?.owner?._id || assignment?.owner || tenant.owner?._id || tenant.owner,
    manager: assignment?.manager?._id || assignment?.manager || tenant.manager?._id || tenant.manager || null,
    assignment: assignment?._id || null, // 🆕 Link to assignment
    // Denormalized fields for historical accuracy
    flatNumber: flatDoc?.flatNumber || null,
    buildingName: buildingDoc?.buildingName || null,
    ...period,
    reportMonth,
    reportYear,
    baseRent: baseRent,  // ✅ May include rent increase
    previousBalance: previousBalance,  // ✅ FIX: From last rent's remainingBalance
    maintenanceCharges: currentMaintenanceCharges, // ✅ Separate: From Flat.maintenanceCharges
    expenses: flatExpenseTotal, // ✅ Combined Recurring + One-time
    discountAmount: 0,
    totalPaid: 0,
    totalPayable: totalPayable, // baseRent + previousBalance + maintenanceCharges + expenses - discountAmount
    remainingBalance: totalPayable,
    paymentStatus: "Pending",
    status: "Active",
  });

  // ✅ Add rent to tenant's rentHistory and update rentStatus
  await Tenant.findByIdAndUpdate(tenant._id, {
    $addToSet: { rentHistory: rent._id },  // Add rent ID (avoid duplicates)
    rentStatus: "Pending",  // Set initial rent status
  });

  // 🆕 Also update Assignment's rentHistory
  if (assignment) {
    await Assignment.findByIdAndUpdate(assignment._id, {
      $addToSet: { rentHistory: rent._id },
      rentStatus: "Pending",
    });
  }

  return rent;
}

/* ============================================================
   ✅ HTTP: Ensure Current Rent API
============================================================ */
export const ensureCurrentRentHttp = async (req, res) => {
  try {
    let { tenantId, assignmentId } = req.params;

    // 🆕 Resolve tenantId from assignmentId if only assignmentId provided
    if (assignmentId && !tenantId) {
      const resolved = await resolveFromAssignment(assignmentId);
      tenantId = resolved.tenantId;
    }

    const rent = await ensureCurrentRent(tenantId, new Date(), assignmentId);
    return res
      .status(200)
      .json(ApiResponse.success(rent, "Current rent ensured successfully"));
  } catch (err) {
    console.error("❌ ensureCurrentRentHttp error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to ensure current rent", err.message));
  }
};

/* ============================================================
   📅 Backdate: Generate rent for a specific month (no backfill)
   Body: { month, year } or { date: "YYYY-MM-DD" } (date takes precedence)
============================================================ */
export const generateRentByMonth = async (req, res) => {
  try {
    // Support leaseId, assignmentId, tenantId
    const { tenantId, assignmentId, leaseId } = req.params;
    const { month: bodyMonth, year: bodyYear, date: bodyDate } = req.body || {};

    let month, year;

    if (bodyDate) {
      const parsed = moment(bodyDate, "YYYY-MM-DD", true);
      if (!parsed.isValid()) {
        return res.status(400).json(ApiResponse.error("Invalid date. Use YYYY-MM-DD."));
      }
      month = parsed.month() + 1; // 1-12
      year = parsed.year();
    } else if (bodyMonth != null && bodyYear != null) {
      month = Number(bodyMonth);
      year = Number(bodyYear);
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json(ApiResponse.error("Invalid month (1-12) or year."));
      }
    } else {
      return res.status(400).json(ApiResponse.error("Provide either (month and year) or date (YYYY-MM-DD)."));
    }

    // ==========================================
    // 🆕 Resolve Lease Agreement (if applicable)
    // ==========================================
    let isLease = false;
    let lease = null;

    if (leaseId) {
      isLease = true;
      lease = await LeaseAgreement.findById(leaseId).populate("flat building owner manager").exec();
    } else if (assignmentId) {
      // Find assignment first, fallback to lease if not found
      const assignmentCheck = await Assignment.findById(assignmentId).populate("flat building owner manager").exec();
      if (assignmentCheck) {
        // Yes, it is a standard assignment
      } else {
        const leaseCheck = await LeaseAgreement.findById(assignmentId).populate("flat building owner manager").exec();
        if (leaseCheck) {
          isLease = true;
          lease = leaseCheck;
        }
      }
    }

    if (isLease) {
      if (!lease) {
        return res.status(404).json(ApiResponse.error("Lease agreement not found"));
      }
      if (lease.status !== "Active") {
        return res.status(400).json(ApiResponse.error("Lease agreement is not active"));
      }
      if (!lease.terms?.maintenanceIncluded || !(lease.terms?.maintenanceCharges > 0)) {
        return res.status(400).json(ApiResponse.error("Maintenance is not included in this lease or charge is 0."));
      }

      const leaseStartDate = lease.leaseStartDate;
      const paymentMode = lease.terms?.maintenancePaymentMode || "Postpaid";

      // 1. Calculate period start and end based on target month & year
      const startDay = moment(leaseStartDate).tz("Asia/Kolkata").date();
      let targetMoment = moment.tz({ year, month: month - 1, date: 1 }, "Asia/Kolkata");
      if (paymentMode === "Postpaid") {
        targetMoment = targetMoment.subtract(1, "month");
      }
      
      const daysInTargetMonth = targetMoment.daysInMonth();
      const safeDay = Math.min(startDay, daysInTargetMonth);
      const periodStart = targetMoment.date(safeDay).startOf("day");
      
      const periodEnd = periodStart.clone().add(1, "month").subtract(1, "day").endOf("day");
      
      // Check if period start is before lease start
      if (periodStart.isBefore(moment(leaseStartDate).tz("Asia/Kolkata").startOf("day"))) {
        return res.status(400).json(ApiResponse.error("Requested period is before lease start date."));
      }

      // 2. Check for existing maintenance payment
      let existingPayment = await MaintenancePayment.findOne({
        leaseAgreement: lease._id,
        $or: [
          { startDate: periodStart.toDate(), endDate: periodEnd.toDate() },
          { startDate: { $lte: periodEnd.toDate() }, endDate: { $gte: periodStart.toDate() } },
        ],
      });

      if (existingPayment) {
        const formattedResponse = await formatLeaseMaintenanceResponse(lease, existingPayment);
        return res.status(200).json(
          ApiResponse.success(formattedResponse, "Maintenance payment already exists for this period")
        );
      }

      // 3. Find previous installment to get previousBalance
      const installmentNumber = periodStart.diff(moment(leaseStartDate).tz("Asia/Kolkata"), "months") + 1;
      let previousBalance = 0;
      if (installmentNumber > 1) {
        const prevPayment = await MaintenancePayment.findOne({
          leaseAgreement: lease._id,
          installmentNumber: installmentNumber - 1,
        }).lean();
        if (prevPayment) {
          previousBalance = prevPayment.remainingBalance || 0;
        }
      }

      // 4. Calculate due date
      const dueDay = lease.terms?.maintenanceDueDay || 5;
      let cycleDueDate = periodStart.clone();
      if (paymentMode === "Postpaid") {
        cycleDueDate.add(1, "month");
      }
      const dueDateDay = Math.min(dueDay, cycleDueDate.daysInMonth());
      let dueDate = cycleDueDate.date(dueDateDay);
      if (dueDate.isBefore(periodStart)) {
        dueDate.add(1, "month");
        const adjustedDay = Math.min(dueDay, dueDate.daysInMonth());
        dueDate.date(adjustedDay);
      }

      // 5. Fetch any expenses for this month
      const targetMonthLabel = periodStart.format("MMM");
      const targetYearLabel = periodStart.year();
      const currentExpenses = await LeaseExpense.find({
        leaseAgreement: lease._id,
        $or: [
          { addEveryMonth: true },
          { month: targetMonthLabel, year: targetYearLabel },
        ],
      }).lean();
      const expensesTotal = currentExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);

      const chargePerPeriod = lease.terms.maintenanceCharges;
      const totalPayable = chargePerPeriod + expensesTotal + previousBalance;

      // 6. Create MaintenancePayment
      const newPayment = await MaintenancePayment.create({
        leaseAgreement: lease._id,
        tenant: lease.tenant,
        flat: lease.flat,
        installmentNumber,
        dueDate: dueDate.toDate(),
        maintenanceAmount: chargePerPeriod,
        expensesTotal,
        previousBalance,
        totalPayable,
        remainingBalance: totalPayable,
        status: "Pending",
        periodLabel: periodStart.format("MMM YYYY"),
        month: targetMonthLabel,
        year: targetYearLabel,
        startDate: periodStart.toDate(),
        endDate: periodEnd.toDate(),
      });

      // 7. Link expenses to this payment
      if (currentExpenses.length > 0) {
        await LeaseExpense.updateMany(
          { _id: { $in: currentExpenses.map(e => e._id) } },
          { $set: { linkedMaintenancePayment: newPayment._id } }
        );
      }

      // 8. Cascade balances forward
      await leaseService.cascadeMaintenancePayments(lease._id, installmentNumber);

      // Fetch the updated newPayment
      const refreshedPayment = await MaintenancePayment.findById(newPayment._id);

      // Format response
      const formattedResponse = await formatLeaseMaintenanceResponse(lease, refreshedPayment);
      return res.status(201).json(
        ApiResponse.success(formattedResponse, `Lease maintenance generated for ${targetMonthLabel} ${targetYearLabel}`)
      );
    }

    // ==========================================
    // 🏠 Standard Rent / Assignment
    // ==========================================
    let assignment = null;
    let tenant = null;
    let sourceRentAmount, sourceConditions, sourceFlatId, sourceOwnerId, sourceManagerId, sourceBuildingId, sourceLeaseStart;

    if (assignmentId) {
      assignment = await Assignment.findById(assignmentId)
        .populate("flat building owner manager")
        .exec();
      if (!assignment) {
        return res.status(404).json(ApiResponse.error("Assignment not found"));
      }
      if (assignment.status !== "Active") {
        return res.status(400).json(ApiResponse.error("Assignment is not active"));
      }
      sourceRentAmount = assignment.rentAmount;
      sourceConditions = assignment.conditions || {};
      sourceFlatId = assignment.flat?._id || assignment.flat;
      sourceOwnerId = assignment.owner?._id || assignment.owner;
      sourceManagerId = assignment.manager?._id || assignment.manager;
      sourceBuildingId = assignment.building?._id || assignment.building;
      sourceLeaseStart = assignment.leaseStart;
      tenant = await Tenant.findById(assignment.tenant).exec();
    } else {
      tenant = await Tenant.findById(tenantId)
        .populate("flat building owner manager")
        .exec();
      if (!tenant) {
        return res.status(404).json(ApiResponse.error("Tenant not found"));
      }
      if (!tenant.flat) {
        return res.status(400).json(ApiResponse.error("Tenant is not assigned to any flat"));
      }
      // Try to find active assignment for this tenant+flat
      assignment = await Assignment.findOne({
        tenant: tenant._id,
        flat: tenant.flat._id || tenant.flat,
        status: "Active",
      });
      sourceRentAmount = assignment?.rentAmount || tenant.rentAmount;
      sourceConditions = assignment?.conditions || tenant.conditions || {};
      sourceFlatId = tenant.flat._id || tenant.flat;
      sourceOwnerId = tenant.owner?._id || tenant.owner;
      sourceManagerId = tenant.manager?._id || tenant.manager;
      sourceBuildingId = tenant.building?._id || tenant.building;
      sourceLeaseStart = assignment?.leaseStart || tenant.leaseStart;
    }

    const rentStartDate = sourceConditions?.rentStartDate || sourceConditions?.moveInDate || sourceLeaseStart;
    if (!rentStartDate) {
      return res.status(400).json(ApiResponse.error("No rent start date found (conditions.rentStartDate / moveInDate / leaseStart)."));
    }

    // Build period using makePeriod helper
    const tenantForPeriod = {
      conditions: sourceConditions,
      leaseStart: sourceLeaseStart,
    };

    const paymentMode = sourceConditions?.paymentMode || "Postpaid";

    // ✅ FIX POSTPAID BASE DATE: For postpaid, the rent generated for month M is for the period starting 1 month before.
    let targetMoment = moment.tz({ year, month: month - 1, date: 1 }, "Asia/Kolkata");
    if (paymentMode === "Postpaid") {
      targetMoment = targetMoment.subtract(1, "month");
    }

    const rentStartMoment = moment(rentStartDate).tz("Asia/Kolkata");
    const dayOfMonth = rentStartMoment.date();
    const daysInTargetMonth = targetMoment.daysInMonth();
    const safeDay = Math.min(dayOfMonth, daysInTargetMonth);
    const baseDate = targetMoment.date(safeDay).toDate();

    const period = makePeriod(tenantForPeriod, baseDate);

    const assignmentStart = moment(rentStartDate).tz("Asia/Kolkata").startOf("day");
    const periodStart = moment(period.rentStartDate).tz("Asia/Kolkata").startOf("day");
    if (periodStart.isBefore(assignmentStart)) {
      return res.status(400).json(ApiResponse.error("Requested period is before assignment start."));
    }

    // Check for existing rent
    const existingRent = await Rent.findOne({
      tenant: tenant._id,
      flat: sourceFlatId,
      status: "Active",
      $or: [
        { rentStartDate: period.rentStartDate, rentEndDate: period.rentEndDate },
        { rentStartDate: { $lte: period.rentEndDate }, rentEndDate: { $gte: period.rentStartDate } },
      ],
    });

    if (existingRent) {
      const rentJson = existingRent.toJSON();
      const securityDepositRemaining = (assignment?.securityDeposit?.remainingDeposit || tenant?.securityDeposit?.remainingDeposit || 0);
      
      // ✅ Use actual DB value or calculate correctly
      rentJson.carryForwardBalance = existingRent.carryForwardBalance ?? (rentJson.previousBalance < 0 ? Math.abs(rentJson.previousBalance) : 0);
      
      rentJson.securityDepositRemaining = securityDepositRemaining;
      rentJson.totalPayableWithSecurityDeposit = (rentJson.totalPayable || 0) + securityDepositRemaining;
      rentJson.totalRemainingWithSecurityDeposit = (rentJson.remainingBalance || 0) + securityDepositRemaining;

      return res.status(200).json(
        ApiResponse.success(rentJson, "Rent already exists for this period")
      );
    }

    const flatDoc = (assignment?.flat?._id ? assignment.flat : null) ||
      (tenant?.flat?._id ? tenant.flat : await FlatModel.findById(sourceFlatId).lean());
    const buildingDoc = (assignment?.building?._id ? assignment.building : null) ||
      (tenant?.building?._id ? tenant.building : await BuildingModel.findById(sourceBuildingId).lean());
    const currentMaintenanceCharges = flatDoc?.maintenanceCharges || 0;

    const fallbackAssignmentBase = rentStartDate || new Date(0);

    const expensesList = await FlatExpense.find({
      flat: sourceFlatId,
      tenant: tenant._id,
      includeInRent: true,
      createdAt: { $gte: fallbackAssignmentBase },
      $or: [
        { addEveryMonth: true },
        oneTimeExpenseClause(period.rentStartDate, period.rentEndDate),
      ],
    }).lean();
    const flatExpenseTotal = expensesList.reduce((sum, exp) => sum + (exp.amount || 0), 0);

    const lastRent = await Rent.findOne({
      tenant: tenant._id,
      flat: sourceFlatId,
      status: "Active",
      rentStartDate: { $lt: period.rentStartDate },
    }).sort({ rentStartDate: -1 });

    let previousBalance = 0;
    if (lastRent) {
      // ✅ SUPPORT CREDITS: Check carryForwardBalance from last month
      if (lastRent.carryForwardBalance > 0) {
        previousBalance = -(lastRent.carryForwardBalance);
      } else {
        previousBalance = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
      }
    }

    let baseRent = sourceRentAmount || 0;
    const { rentIncreaseAfterMonths, rentIncreaseType, rentIncreaseValue, rentStartDate: condRentStartDate } = sourceConditions;

    if (rentIncreaseAfterMonths && rentIncreaseValue) {
      const firstActiveRent = await Rent.findOne({
        tenant: tenant._id,
        flat: sourceFlatId,
        status: "Active",
      }).sort({ rentStartDate: 1 }).select("rentStartDate baseRent").lean();

      const originDate = firstActiveRent ? firstActiveRent.rentStartDate : (condRentStartDate || period.rentStartDate);
      const initialBaseRent = firstActiveRent ? firstActiveRent.baseRent : baseRent;

      const currentStart = moment(period.rentStartDate).tz("Asia/Kolkata");
      const originStart = moment(originDate).tz("Asia/Kolkata");
      const monthsFromStart = currentStart.diff(originStart, "months", true);

      if (monthsFromStart >= 0) {
        const expectedCycles = rentIncreaseAfterMonths ? Math.floor(monthsFromStart / rentIncreaseAfterMonths) : 0;
        let targetRent = initialBaseRent;
        if (expectedCycles > 0) {
          if (rentIncreaseType === "Percent") {
            for (let i = 0; i < expectedCycles; i++) {
              targetRent = Math.round(targetRent * (1 + rentIncreaseValue / 100));
            }
          } else if (rentIncreaseType === "Flat") {
            targetRent = targetRent + (rentIncreaseValue * expectedCycles);
          }
        }
        baseRent = targetRent;
      }
    }

    const totalPayable = calculateTotalPayable({
      baseRent,
      previousBalance,
      maintenanceCharges: currentMaintenanceCharges,
      expenses: flatExpenseTotal,
      discountAmount: 0,
    });

    const { reportMonth, reportYear } = getReportPeriod(paymentMode, period.month, period.year);

    const rentDoc = await Rent.create({
      tenant: tenant._id,
      flat: sourceFlatId,
      building: sourceBuildingId,
      owner: sourceOwnerId,
      manager: sourceManagerId || null,
      assignment: assignment?._id || null,  // 🆕 Link to assignment
      flatNumber: flatDoc?.flatNumber || null,
      buildingName: buildingDoc?.buildingName || null,
      ...period,
      reportMonth,
      reportYear,
      baseRent,
      previousBalance,
      maintenanceCharges: currentMaintenanceCharges,
      expenses: flatExpenseTotal,
      discountAmount: 0,
      totalPaid: 0,
      totalPayable,
      remainingBalance: totalPayable,
      paymentStatus: "Pending",
      status: "Active",
    });

    // Link to assignment's rentHistory if exists
    if (assignment) {
      await Assignment.findByIdAndUpdate(assignment._id, {
        $addToSet: { rentHistory: rentDoc._id },
        rentStatus: "Pending",
      });
    }
    // Backward compat: also update tenant
    await Tenant.findByIdAndUpdate(tenant._id, {
      $addToSet: { rentHistory: rentDoc._id },
      rentStatus: "Pending",
    });

    // ✅ Cascade balances forward
    await cascadeRentBalances(tenant._id, sourceFlatId);

    // Re-fetch rent document to get updated cascaded totals
    const finalRent = await Rent.findById(rentDoc._id);

    const rentJson = finalRent.toJSON();
    const securityDepositRemaining = (assignment?.securityDeposit?.remainingDeposit || tenant?.securityDeposit?.remainingDeposit || 0);
    rentJson.securityDepositRemaining = securityDepositRemaining;
    rentJson.totalPayableWithSecurityDeposit = (rentJson.totalPayable || 0) + securityDepositRemaining;
    rentJson.totalRemainingWithSecurityDeposit = (rentJson.remainingBalance || 0) + securityDepositRemaining;
    rentJson.carryForwardBalance = finalRent.carryForwardBalance ?? (rentJson.previousBalance < 0 ? Math.abs(rentJson.previousBalance) : 0);

    return res.status(201).json(
      ApiResponse.success(rentJson, `Rent generated for ${period.month} ${period.year}`)
    );
  } catch (err) {
    console.error("❌ generateRentByMonth error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to generate rent by month", err.message));
  }
};

/* ============================================================
   📋 List rents by tenant (for backdate UI: which months exist)
============================================================ */
export const listRentsByTenant = async (req, res) => {
  try {
    // Support both assignmentId (new) and tenantId (backward compat)
    const { tenantId, assignmentId } = req.params;
    const { fromYear, fromMonth, toYear, toMonth } = req.query;

    let query = {};

    if (assignmentId) {
      // 🆕 New flow: scope by assignment
      const assignment = await Assignment.findById(assignmentId).select("tenant flat status").lean();
      if (!assignment) {
        return res.status(404).json(ApiResponse.error("Assignment not found"));
      }
      query = { assignment: assignmentId, status: "Active" };
    } else {
      // Backward compat: scope by tenant + flat
      const tenant = await Tenant.findById(tenantId).select("flat conditions").lean();
      if (!tenant) {
        return res.status(404).json(ApiResponse.error("Tenant not found"));
      }
      if (!tenant.flat) {
        return res.status(400).json(ApiResponse.error("Tenant is not assigned to any flat"));
      }

      // Try to find active assignment for better scoping
      const activeAssignment = await Assignment.findOne({
        tenant: tenantId,
        flat: tenant.flat,
        status: "Active",
      }).select("_id").lean();

      if (activeAssignment) {
        query = { assignment: activeAssignment._id, status: "Active" };
      } else {
        query = { tenant: tenantId, flat: tenant.flat, status: "Active" };
      }
    }

    if (fromYear != null && fromMonth != null) {
      const start = moment.tz({ year: Number(fromYear), month: Number(fromMonth) - 1, date: 1 }, "Asia/Kolkata").startOf("day").toDate();
      query.rentStartDate = query.rentStartDate || {};
      query.rentStartDate.$gte = start;
    }
    if (toYear != null && toMonth != null) {
      const end = moment.tz({ year: Number(toYear), month: Number(toMonth) - 1, date: 1 }, "Asia/Kolkata").endOf("month").toDate();
      query.rentStartDate = query.rentStartDate || {};
      query.rentStartDate.$lte = end;
    }

    const rents = await Rent.find(query)
      .sort({ rentStartDate: 1 })
      .select("_id month year rentStartDate rentEndDate rentDueDate baseRent discountAmount totalPayable totalPaid remainingBalance paymentStatus assignment")
      .lean();

    return res.status(200).json(
      ApiResponse.success(rents, "Rent list fetched successfully")
    );
  } catch (err) {
    console.error("❌ listRentsByTenant error:", err);
    return res.status(500).json(ApiResponse.error("Failed to list rents", err.message));
  }
};

/* ============================================================
   💰 Add Payment API
   
   Note: Payment.pre('save') hook handles updating rent totals,
   so we don't duplicate that logic here.
============================================================ */
const addPayment = async (req, res) => {
  try {
    let { tenantId, assignmentId } = req.params;
    const {
      amount,
      paymentMethod,
      paymentDate,
      remarks,
      transactionId,
      rentId,
    } = req.body;

    // 🆕 Resolve tenantId from assignmentId if only assignmentId provided
    if (assignmentId && !tenantId) {
      const resolved = await resolveFromAssignment(assignmentId);
      tenantId = resolved.tenantId;
    }

    if (!amount || !paymentMethod) {
      return res
        .status(400)
        .json(ApiResponse.error("Amount and paymentMethod are required."));
    }

    // Fetch rent by rentId or ensure current rent
    let rent = rentId ? await Rent.findById(rentId) : null;
    if (!rent) {
      if (assignmentId) {
        // Find latest rent for assignment
        rent = await Rent.findOne({ assignment: assignmentId }).sort({ rentEndDate: -1 });
        if (!rent) return res.status(404).json(ApiResponse.error("No rent generated for this assignment yet."));
      } else if (tenantId) {
        rent = await ensureCurrentRent(tenantId, paymentDate || new Date());
      }
    }

    // ✅ IMPORTANT VALIDATION
    if (assignmentId && String(rent.assignment) !== String(assignmentId)) {
      return res.status(400).json(ApiResponse.error("This rent does not belong to the given assignment."));
    } else if (tenantId && String(rent.tenant) !== String(tenantId)) {
      return res.status(400).json(ApiResponse.error("This rent does not belong to the given tenant."));
    }

    // ✅ Check rent is active
    if (rent.status !== "Active") {
      return res
        .status(400)
        .json(ApiResponse.error("Cannot add payment to cancelled or archived rent."));
    }

    // ============================================================
    // 🔒 PAYMENT DATE VALIDATION (Commented out for future use)
    // Uncomment when ready to enforce payment date restrictions

    // ============================================================
    // const parsedPaymentDate = paymentDate ? new Date(paymentDate) : new Date();
    // 
    // // Validation 1: Payment date cannot be before rent start date
    // if (parsedPaymentDate < rent.rentStartDate) {
    //   return res
    //     .status(400)
    //     .json(ApiResponse.error("Payment date cannot be before the rent period start date."));
    // }
    // 
    // // Validation 2: Payment date cannot be more than 7 days in the future
    // const maxFutureDate = new Date();
    // maxFutureDate.setDate(maxFutureDate.getDate() + 7);
    // if (parsedPaymentDate > maxFutureDate) {
    //   return res
    //     .status(400)
    //     .json(ApiResponse.error("Payment date cannot be more than 7 days in the future."));
    // }
    // ============================================================

    // Authorization checks
    const user = req.user;
    const isOwner =
      user?.role === "Owner" && String(rent.owner) === String(user._id);
    let isManager = false;
    if (user?.role === "Manager") {
      if (rent.manager && String(rent.manager) === String(user._id)) {
        isManager = true;
      } else {
        const building = await BuildingModel.findById(rent.building).select("managers").lean();
        if (building?.managers) {
          isManager = building.managers.some(m => String(m) === String(user._id));
        }
      }
    }

    if (!isOwner && !isManager) {
      return res.status(403).json(ApiResponse.error("Not authorized"));
    }

    // 🧾 Generate Receipt Number
    const receiptNumber = await generateReceiptNumber(rent.owner, "RNT", paymentDate || new Date());

    // Create payment - the Payment.pre('save') hook will update rent totals
    const payment = await Payment.create({
      rent: rent._id,
      tenant: rent.tenant,
      flat: rent.flat,
      building: rent.building,
      owner: rent.owner,
      manager: isManager ? user._id : null,
      assignment: rent.assignment || null,
      amount: Number(amount),
      paymentMethod,
      paymentDate: paymentDate || new Date(),
      transactionId: transactionId || null,
      remarks: remarks || "",
      receivedBy: isOwner ? "Owner" : "Manager",
      receiptNumber, // ✅ Save receipt number
    });

    // Note: We removed the duplicate rent update logic here.
    // Payment.pre('save') hook now handles:
    // - rent.totalPaid += amount
    // - rent.remainingBalance calculation
    // - rent.paymentStatus update
    // - rent.lastPaymentDate update
    // - rent.payments.push(paymentId)

    const updatedRent = await Rent.findById(rent._id).populate("payments");

    // 📱 Send push notification for rent payment received
    try {
      const flat = await FlatModel.findById(rent.flat)
        .populate("building", "buildingName")
        .select("flatNumber floorLabel building")
        .lean();
      const tenantInfo = await Tenant.findById(tenantId).select("fullName").lean();

      await notifyRentPaymentReceived(
        rent.owner,
        rent.manager,
        {
          tenantName: tenantInfo?.fullName || "Tenant",
          buildingName: flat?.building?.buildingName || "",
          floorLabel: flat?.floorLabel || "",
          flatNumber: flat?.flatNumber || "Unknown",
          amount: Number(amount),
        }
      );
    } catch (notifyErr) {
      console.error("⚠️ Push notification failed (continuing):", notifyErr.message);
    }

    return res.status(201).json(
      ApiResponse.success("Payment recorded successfully", {
        rent: updatedRent,
        payment,
      })
    );
  } catch (err) {
    console.error("❌ addPayment error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to add payment", err.message));
  }
};

/* ============================================================
   🎯 Apply Discount On Rent
   POST /rent/apply-discount/:rentId
============================================================ */
const applyDiscount = async (req, res) => {
  try {
    const { rentId } = req.params;
    const { discountAmount, remarks } = req.body || {};

    if (!rentId) {
      return res.status(400).json(ApiResponse.error("rentId is required"));
    }

    const parsedDiscount = Number(discountAmount);
    if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0) {
      return res
        .status(400)
        .json(ApiResponse.error("discountAmount must be a valid non-negative number"));
    }

    const rent = await Rent.findById(rentId);
    if (!rent) {
      return res.status(404).json(ApiResponse.error("Rent not found"));
    }

    if (rent.status !== "Active") {
      return res
        .status(400)
        .json(ApiResponse.error("Discount can only be applied on active rent records"));
    }

    const user = req.user;
    const isOwner = user?.role === "Owner" && String(rent.owner) === String(user._id);
    let isManager = false;
    if (user?.role === "Manager") {
      if (rent.manager && String(rent.manager) === String(user._id)) {
        isManager = true;
      } else {
        const building = await BuildingModel.findById(rent.building).select("managers").lean();
        if (building?.managers) {
          isManager = building.managers.some(m => String(m) === String(user._id));
        }
      }
    }
    if (!isOwner && !isManager) {
      return res.status(403).json(ApiResponse.error("Not authorized"));
    }

    const grossPayable =
      (rent.baseRent || 0) +
      (rent.previousBalance || 0) +
      (rent.maintenanceCharges || 0) +
      (rent.expenses || 0);

    if (parsedDiscount > grossPayable) {
      return res.status(400).json(
        ApiResponse.error("discountAmount cannot exceed total charge before discount")
      );
    }

    const previousDiscount = rent.discountAmount || 0;
    rent.discountAmount = parsedDiscount;

    if (typeof remarks === "string" && remarks.trim()) {
      rent.remarks = remarks.trim();
    }

    rent.totalPayable = calculateTotalPayable({
      baseRent: rent.baseRent || 0,
      previousBalance: rent.previousBalance || 0,
      maintenanceCharges: rent.maintenanceCharges || 0,
      expenses: rent.expenses || 0,
      discountAmount: parsedDiscount,
    });
    rent.remainingBalance = Math.max(0, rent.totalPayable - (rent.totalPaid || 0));

    // ✅ Let rent.save() pre-save hook handle paymentStatus (Paid / Late Paid / etc)
    // Just ensure lastPaymentDate is set so the hook can determine late vs on-time
    if (rent.totalPaid >= rent.totalPayable) {
      // lastPaymentDate is already set above → pre-save hook will determine Paid vs Late Paid
    } else if (rent.totalPaid > 0) {
      // pre-save hook handles Partially Paid
    } else {
      // pre-save hook handles Pending/Overdue
    }

    await rent.save();

    // ✅ CASCADE: Recalculate all subsequent rents after this one
    const subsequentRents = await Rent.find({
      status: "Active",
      rentStartDate: { $gt: rent.rentStartDate },
      ...(rent.assignment ? { assignment: rent.assignment } : { flat: rent.flat, tenant: rent.tenant }),
    }).sort({ rentStartDate: 1 });

    let prevRemaining;
    if (rent.carryForwardBalance > 0) {
      prevRemaining = -(rent.carryForwardBalance);
    } else {
      prevRemaining = (rent.totalPayable || 0) - (rent.totalPaid || 0);
    }

    for (const futureRent of subsequentRents) {
      const oldPrev = futureRent.previousBalance || 0;
      if (Math.abs(oldPrev - prevRemaining) > 0.01) {
        futureRent.previousBalance = prevRemaining;
        await futureRent.save();
        console.log(`🔄 [Discount Cascade] ${futureRent.month} ${futureRent.year}: previousBalance ${oldPrev} → ${prevRemaining}`);
      }

      if (futureRent.carryForwardBalance > 0) {
        prevRemaining = -(futureRent.carryForwardBalance);
      } else {
        prevRemaining = (futureRent.totalPayable || 0) - (futureRent.totalPaid || 0);
      }
    }

    if (rent.assignment) {
      await Assignment.findByIdAndUpdate(rent.assignment, {
        rentStatus: rent.paymentStatus,
      });
    } else {
      await Tenant.findByIdAndUpdate(rent.tenant, {
        rentStatus: rent.paymentStatus,
      });
    }

    try {
      const flatInfo = await FlatModel.findById(rent.flat)
        .populate("building", "buildingName")
        .select("flatNumber floorLabel building")
        .lean();
      const tenantInfo = await Tenant.findById(rent.tenant).select("fullName").lean();

      await notifyRentDiscountApplied(rent.tenant, {
        tenantName: tenantInfo?.fullName || "Tenant",
        buildingName: flatInfo?.building?.buildingName || "",
        floorLabel: flatInfo?.floorLabel || "",
        flatNumber: flatInfo?.flatNumber || "Unknown",
        month: rent.month,
        year: rent.year,
        previousDiscount,
        discountAmount: parsedDiscount,
        finalPayable: rent.totalPayable || 0,
      });
    } catch (notifyErr) {
      console.error("⚠️ Rent discount notification failed:", notifyErr.message);
    }

    const updatedRent = await Rent.findById(rent._id)
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .populate("tenant", "fullName");

    return res.status(200).json(
      ApiResponse.success(
        updatedRent,
        parsedDiscount === 0 ? "Discount removed successfully" : "Discount applied successfully"
      )
    );
  } catch (err) {
    console.error("❌ applyDiscount error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to apply discount", err.message));
  }
};

/* ============================================================
   🔁 Generate Next Month Rent
   
   Features:
   - Carries forward unpaid balance from previous month
   - Utilizes carryForward (advance) amounts from previous payments
============================================================ */
export const generateNextMonthRent = async (req, res) => {
  try {
    const { tenantId, assignmentId } = req.params;
    const baseDate = req.body.baseDate || new Date();

    // ==============================
    // 🆕 Resolve data source: Assignment (preferred) or Tenant (fallback)
    // ==============================
    let assignment = null;
    let tenant = null;
    let sourceRentAmount, sourceConditions, sourceFlatId, sourceOwnerId, sourceManagerId, sourceBuildingId, sourceLeaseStart;

    if (assignmentId) {
      assignment = await Assignment.findById(assignmentId)
        .populate("flat building owner manager")
        .exec();
      if (!assignment) {
        return res.status(404).json(ApiResponse.error("Assignment not found"));
      }
      if (assignment.status !== "Active") {
        return res.status(400).json(ApiResponse.error("Assignment is not active"));
      }
      sourceRentAmount = assignment.rentAmount;
      sourceConditions = assignment.conditions || {};
      sourceFlatId = assignment.flat?._id || assignment.flat;
      sourceOwnerId = assignment.owner?._id || assignment.owner;
      sourceManagerId = assignment.manager?._id || assignment.manager;
      sourceBuildingId = assignment.building?._id || assignment.building;
      sourceLeaseStart = assignment.leaseStart;
      tenant = await Tenant.findById(assignment.tenant).exec();
    } else {
      tenant = await Tenant.findById(tenantId)
        .populate("flat building owner manager")
        .exec();
      if (!tenant) {
        return res.status(404).json(ApiResponse.error("Tenant not found"));
      }
      if (!tenant.flat) {
        return res.status(400).json(ApiResponse.error("Tenant is not assigned to any flat"));
      }
      // Try to find active assignment for this tenant+flat
      assignment = await Assignment.findOne({
        tenant: tenant._id,
        flat: tenant.flat._id || tenant.flat,
        status: "Active",
      });
      sourceRentAmount = assignment?.rentAmount || tenant.rentAmount;
      sourceConditions = assignment?.conditions || tenant.conditions || {};
      sourceFlatId = tenant.flat._id || tenant.flat;
      sourceOwnerId = tenant.owner?._id || tenant.owner;
      sourceManagerId = tenant.manager?._id || tenant.manager;
      sourceBuildingId = tenant.building?._id || tenant.building;
      sourceLeaseStart = assignment?.leaseStart || tenant.leaseStart;
    }

    const tenantForPeriod = {
      conditions: sourceConditions,
      leaseStart: sourceLeaseStart,
    };

    // ✅ Calculate next period
    const currentPeriod = makePeriod(tenantForPeriod, baseDate);
    const nextStart = moment(currentPeriod.rentStartDate).add(1, "month").toDate();
    const nextPeriod = makePeriod(tenantForPeriod, nextStart);

    // Prevent duplicates - only check Active rents
    const existingRentQuery = {
      tenant: tenant._id,
      flat: sourceFlatId,
      month: nextPeriod.month,
      year: nextPeriod.year,
      status: "Active",
    };
    if (assignment) existingRentQuery.assignment = assignment._id;

    const existingRent = await Rent.findOne(existingRentQuery);
    if (existingRent)
      return res
        .status(200)
        .json(ApiResponse.success("Next month's rent already exists", existingRent));

    // ✅ Carry forward unpaid balance from last month
    const lastMonth = moment(nextStart).subtract(1, "month");
    const lastRentQuery = {
      tenant: tenant._id,
      flat: sourceFlatId,
      month: lastMonth.format("MMMM"),
      year: lastMonth.year(),
      status: "Active",
    };
    if (assignment) lastRentQuery.assignment = assignment._id;

    const lastRent = await Rent.findOne(lastRentQuery);

    // ✅ Calculate Previous Balance (Arrears/Credit)
    // We look at the very last rent record's remaining balance vs carryForward
    let previousBalance = 0;
    if (lastRent) {
      if (lastRent.carryForwardBalance > 0) {
        previousBalance = -(lastRent.carryForwardBalance);
      } else {
        previousBalance = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
      }
    }

    let adjustedBaseRent = sourceRentAmount;

    // Get flat and building details for denormalization
    const flatDoc = (assignment?.flat?._id ? assignment.flat : null) ||
      (tenant?.flat?._id ? tenant.flat : await FlatModel.findById(sourceFlatId).lean());
    const buildingDoc = (assignment?.building?._id ? assignment.building : null) ||
      (tenant?.building?._id ? tenant.building : await BuildingModel.findById(sourceBuildingId).lean());

    // ✅ Calculate expenses (Recurring + One-time for next period)
    const currentAssignmentStart = sourceConditions?.moveInDate || sourceLeaseStart || new Date();

    const expensesList = await FlatExpense.find({
      flat: sourceFlatId,
      tenant: tenant._id,
      includeInRent: true,
      // Date Filter: Must be created during THIS tenancy period
      expenseDate: { $gte: currentAssignmentStart },
      $or: [
        { addEveryMonth: true },
        oneTimeExpenseClause(nextPeriod.rentStartDate, nextPeriod.rentEndDate),
      ],
    }).lean();

    // ✅ Sum of all applicable expenses
    const flatExpenseTotal = expensesList.reduce(
      (sum, exp) => sum + (exp.amount || 0),
      0
    );

    // ✅ Get maintenanceCharges from Flat model (kept separate)
    const maintenanceCharges = flatDoc?.maintenanceCharges || 0;

    // ✅ Create next month rent - Logic updated to match spreadsheet
    const totalPayable = calculateTotalPayable({
      baseRent: adjustedBaseRent,
      previousBalance,
      maintenanceCharges,
      expenses: flatExpenseTotal,
      discountAmount: 0,
    });
    const initialTotalPaid = 0; // consumed in previousBalance
    const initialRemainingBalance = totalPayable;

    const paymentMode = sourceConditions?.paymentMode || "Prepaid";
    const { reportMonth, reportYear } = getReportPeriod(paymentMode, nextPeriod.month, nextPeriod.year);

    const newRent = await Rent.create({
      tenant: tenant._id,
      flat: sourceFlatId,
      building: sourceBuildingId,
      owner: sourceOwnerId,
      manager: sourceManagerId || null,
      assignment: assignment?._id || null, // 🆕 Link to assignment
      // Denormalized fields
      flatNumber: flatDoc?.flatNumber || null,
      buildingName: buildingDoc?.buildingName || null,
      ...nextPeriod,
      reportMonth,
      reportYear,
      baseRent: adjustedBaseRent,
      previousBalance, // ✅ Can be negative
      maintenanceCharges: maintenanceCharges,
      expenses: flatExpenseTotal,
      discountAmount: 0,
      totalPaid: initialTotalPaid,
      totalPayable,
      remainingBalance: initialRemainingBalance,
      paymentStatus: initialRemainingBalance <= 0 ? "Paid" : "Pending",
      status: "Active",
    });

    // ✅ Cascade handled by Rent.pre('save') which splits raw totals
    // No need to clear Payment.carryForwardAmount as it is now audit-only

    // Link to assignment's rentHistory if exists
    if (assignment) {
      await Assignment.findByIdAndUpdate(assignment._id, {
        $addToSet: { rentHistory: newRent._id },
        rentStatus: newRent.paymentStatus,
      });
    }

    // Backward compat: also update tenant
    await Tenant.findByIdAndUpdate(tenant._id, {
      $addToSet: { rentHistory: newRent._id },  // Add rent ID (avoid duplicates)
      rentStatus: newRent.paymentStatus,  // Update to new rent's status
    });
    console.log(`📝 Added next month rent ${newRent._id} to tenant ${tenant._id} rentHistory`);

    return res
      .status(201)
      .json(ApiResponse.success(newRent, `Next month rent generated for ${nextPeriod.month} ${nextPeriod.year}`));
  } catch (err) {
    console.error("❌ generateNextMonthRent error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to generate next rent", err.message));
  }
};

/* ============================================================
   📅 Get Current Rent
============================================================ */
const getCurrentRent = async (req, res) => {
  try {
    let { tenantId, assignmentId } = req.params;

    // 🆕 Resolve tenantId from assignmentId if only assignmentId provided
    let resolvedFlatId = null;
    if (assignmentId && !tenantId) {
      const resolved = await resolveFromAssignment(assignmentId);
      tenantId = resolved.tenantId;
      resolvedFlatId = resolved.flatId;
    }

    // 🆕 If no assignmentId from URL, try to find the active assignment for this tenant
    if (!assignmentId) {
      const tenantForAssignment = await Tenant.findById(tenantId).select("flat").lean();
      if (tenantForAssignment?.flat) {
        const activeAssignment = await Assignment.findOne({
          tenant: tenantId,
          flat: tenantForAssignment.flat,
          status: "Active",
        }).select("_id").lean();
        if (activeAssignment) {
          assignmentId = activeAssignment._id;
        }
      }
    }

    // 1. Ensure current rent exists (and trigger backfill recursive logic)
    // ✅ FIX: Pass assignmentId so new rents get properly linked
    await ensureCurrentRent(tenantId, new Date(), assignmentId || null);

    // ✅ FIX: For Postpaid tenants, check for unpaid previous rents first
    // Return oldest unpaid rent before creating/returning current period rent
    const tenantCheck = await Tenant.findById(tenantId).select("conditions flat").lean();

    // 🆕 If assignmentId available, use Assignment's conditions for paymentMode
    let paymentMode = tenantCheck?.conditions?.paymentMode || "Postpaid";
    if (assignmentId) {
      const assignmentForMode = await Assignment.findById(assignmentId).select("conditions").lean();
      if (assignmentForMode?.conditions?.paymentMode) {
        paymentMode = assignmentForMode.conditions.paymentMode;
      }
    }

    // 🆕 Use assignment's flat if available, otherwise fall back to tenant's flat
    const scopedFlatId = resolvedFlatId || tenantCheck?.flat;

    let rent;

    if (paymentMode === "Postpaid" && scopedFlatId) {
      // Check for any unpaid Active rent (oldest first)
      // ✅ Postpaid: Show LATEST COMPLETED rent (Active & Ended)
      const now = new Date();
      const latestCompletedRent = await Rent.findOne({
        tenant: tenantId,
        flat: scopedFlatId,
        ...(assignmentId && { assignment: assignmentId }), // 🆕 Scope by assignment
        status: "Active",
        rentEndDate: { $lt: now } // Only past periods
      }).sort({ rentStartDate: -1 }); // Newest first

      if (latestCompletedRent) {
        // Found a completed rent (cumulative bill)
        rent = latestCompletedRent;
      } else {
        // Fallback
        rent = await ensureCurrentRent(tenantId, new Date(), assignmentId || null);
      }
    } else {
      // Prepaid or no flat - use normal logic
      rent = await ensureCurrentRent(tenantId, new Date(), assignmentId || null);
    }

    if (rent) {
      // ============================================================
      // 🛠️ SELF-HEALING: Link orphan rents to their active assignment
      // If this rent has assignment: null but we have a valid assignmentId,
      // patch ALL orphan rents for this tenant+flat
      // ============================================================
      if (assignmentId && !rent.assignment) {
        console.log(`🛠️ [Self-Heal] Linking orphan rents for tenant ${tenantId} + flat ${scopedFlatId || rent.flat} to assignment ${assignmentId}`);
        const patchResult = await Rent.updateMany(
          {
            tenant: tenantId,
            flat: scopedFlatId || rent.flat,
            status: "Active",
            $or: [{ assignment: null }, { assignment: { $exists: false } }],
          },
          { $set: { assignment: assignmentId } }
        );
        console.log(`✅ [Self-Heal] Patched ${patchResult.modifiedCount} orphan rent(s)`);

        // Re-fetch the current rent with the updated assignment
        rent = await Rent.findById(rent._id);
      }

      // 🛠️ SELF-HEALING (Response Level): Check if previousBalance is consistent
      // Calculate Arrears (Sum of remainingBalance of ALL prior active rents for this tenant/flat)
      const previousRents = await Rent.find({
        tenant: tenantId,
        flat: scopedFlatId || rent.flat, // Use assignment's flat, tenant's flat, or rent's flat
        status: "Active",
        rentStartDate: { $lt: rent.rentStartDate },
      }).sort({ rentStartDate: 1 }); // ASC for First Principles Check

      let expectedPreviousBalance = 0;
      if (previousRents.length > 0) {
        const lastPastRentForHealing = previousRents[previousRents.length - 1];
        if (lastPastRentForHealing.carryForwardBalance > 0) {
          expectedPreviousBalance = -(lastPastRentForHealing.carryForwardBalance);
        } else {
          expectedPreviousBalance = (lastPastRentForHealing.totalPayable || 0) - (lastPastRentForHealing.totalPaid || 0);
        }
      }

      const currentTotalPayable = calculateTotalPayable({
        baseRent: rent.baseRent || 0,
        previousBalance: expectedPreviousBalance,
        maintenanceCharges: rent.maintenanceCharges || 0,
        expenses: rent.expenses || 0,
        discountAmount: rent.discountAmount || 0,
      });

      console.log(`🔍 Self-Healing Check: Rent ${rent._id}, PrevDB: ${rent.previousBalance}, Expected: ${expectedPreviousBalance}, Diff: ${Math.abs((rent.previousBalance || 0) - expectedPreviousBalance)}`);

      // If there is a mismatch (allowing small floating point diffs), update it
      let needsUpdate = false;
      if (Math.abs((rent.previousBalance || 0) - expectedPreviousBalance) > 1 || Math.abs((rent.totalPayable || 0) - currentTotalPayable) > 1) {
        needsUpdate = true;
        console.log(`🛠️ Balance Mismatch Detected`);
      }

      // ✅ FIRST PRINCIPLES RENT CHECK (Duplicate Logic for Safety)
      // Check if the Base Rent itself is correct based on time elapsed
      if (tenantCheck?.conditions?.rentIncreaseAfterMonths && previousRents.length > 0) {
        const { rentIncreaseAfterMonths: incMonths, rentIncreaseType: incType, rentIncreaseValue: incValue } = tenantCheck.conditions;

        const firstRent = previousRents[0];
        const firstRentStart = moment(firstRent.rentStartDate).tz("Asia/Kolkata");
        const currentRentStart = moment(rent.rentStartDate).tz("Asia/Kolkata");
        const initialBaseRent = firstRent.baseRent || 204; // Fallback hardcoded for safety or fetch from tenant? Default to current if unknown.
        // Better: Use the first rent's baseRent if available.

        const monthsFromStart = currentRentStart.diff(firstRentStart, "months", true);

        if (monthsFromStart >= 0) {
          // "Increase every N months" = increases at N, 2N, 3N... (e.g. N=2 → months 2, 4, 6, 8)
          const expectedCycles = incMonths ? Math.floor(monthsFromStart / incMonths) : 0;

          if (expectedCycles > 0) {
            // 3. Calculate Target Rent
            let targetRent = initialBaseRent;

            if (incType === "Percent") {
              for (let i = 0; i < expectedCycles; i++) {
                targetRent = Math.round(targetRent * (1 + incValue / 100));
              }
            } else if (incType === "Flat") {
              targetRent = targetRent + (incValue * expectedCycles);
            }

            if (rent.baseRent !== targetRent) {
              rent.baseRent = targetRent;
              // Recalculate Payable with new Base Rent
              needsUpdate = true;
            }
          }
        }
      }

      if (needsUpdate) {
        const newTotalPayable = calculateTotalPayable({
          baseRent: rent.baseRent || 0,
          previousBalance: expectedPreviousBalance,
          maintenanceCharges: rent.maintenanceCharges || 0,
          expenses: rent.expenses || 0,
          discountAmount: rent.discountAmount || 0,
        });
        const remaining = Math.max(0, newTotalPayable - (rent.totalPaid || 0));

        rent = await Rent.findByIdAndUpdate(rent._id, {
          baseRent: rent.baseRent,
          previousBalance: expectedPreviousBalance,
          totalPayable: newTotalPayable,
          remainingBalance: remaining,
          ...(remaining <= 0 && {
            paymentStatus: (rent.lastPaymentDate && rent.rentDueDate &&
              rent.lastPaymentDate > moment(rent.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate())
              ? "Late Paid" : "Paid"
          }),
          ...(remaining > 0 && remaining < newTotalPayable && { paymentStatus: "Partially Paid" }),
          ...(remaining === newTotalPayable && { paymentStatus: "Pending" })
        }, { new: true });
      }
    }

    // 2. Fetch full details for calculation (Payment History & Other Rents)
    // We need all rent records to calculate dynamic arrears and carry forward
    const rentRecordsQuery = { tenant: tenantId };
    // 🆕 Scope by assignment to prevent cross-assignment data bleeding
    if (assignmentId) {
      rentRecordsQuery.assignment = assignmentId;
    }
    const rentRecords = await Rent.find(rentRecordsQuery)
      .populate("payments", "carryForwardAmount")
      .lean();

    // ✅ CRITICAL FIX: Filter rents to ONLY include history for the CURRENT FLAT
    // This prevents debts/credits from a previous, unrelated flat assignment from bleeding into this one.
    const currentFlatRentRecords = rentRecords.filter(r => String(r.flat) === String(rent.flat));

    // 3. Fetch Tenant for Security Deposit
    const tenant = await Tenant.findById(tenantId).select("securityDeposit conditions").lean();

    // 🆕 If assignmentId provided, use assignment's security deposit and conditions
    if (assignmentId) {
      const assignmentData = await Assignment.findById(assignmentId).select("securityDeposit conditions").lean();
      if (assignmentData) {
        if (assignmentData.securityDeposit) tenant.securityDeposit = assignmentData.securityDeposit;
        if (assignmentData.conditions) tenant.conditions = assignmentData.conditions;
      }
    }

    // 4. Find the *current* populated rent for response
    const populated = await Rent.findById(rent._id)
      .populate("payments")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .populate("manager", "fullName phone rehotraID");


    // paymentMode already declared above at line 909
    const now = new Date();
    const dueDate = new Date(populated.rentDueDate);
    // ✅ Compare dates only (ignore time) - rent shows from START of due date (00:00 AM)
    const nowDateOnly = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dueDateOnly = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());
    const isDueDateReached = nowDateOnly >= dueDateOnly;

    const rentData = populated.toObject();

    // Fix null names
    if (!rentData.flatNumber && populated.flat?.flatNumber) rentData.flatNumber = populated.flat.flatNumber;
    if (!rentData.buildingName && populated.building?.buildingName) rentData.buildingName = populated.building.buildingName;
    if (populated.manager) {
      rentData.managerInfo = {
        id: populated.manager._id,
        name: populated.manager.fullName,
        phone: populated.manager.phone,
        rehotraID: populated.manager.rehotraID,
      };
    }

    // ============================================================
    // 🧮 LOGIC ALIGNMENT WITH TENANT PROFILE
    // ============================================================

    // 4. Calculate Previous Balance (Arrears/Credit)
    // ✅ NEW: Find the latest rent record before this one to get its carryForwardBalance
    const lastPastRent = currentFlatRentRecords
      .filter(r => r.status === "Active" && new Date(r.rentStartDate) < new Date(rent.rentStartDate))
      .sort((a, b) => new Date(b.rentStartDate) - new Date(a.rentStartDate))[0];

    let previousBalance = 0;
    if (lastPastRent) {
      if (lastPastRent.carryForwardBalance > 0) {
        previousBalance = -(lastPastRent.carryForwardBalance);
      } else {
        previousBalance = (lastPastRent.totalPayable || 0) - (lastPastRent.totalPaid || 0);
      }
    }

    // ============================================================
    // 🧾 EXPENSES PRE-CALCULATION (Moved Up for Usage)
    // ============================================================

    // ============================================================
    // 🧾 EXPENSES LIST RETRIEVAL
    // ============================================================

    // ✅ CRITICAL: Only show expenses created during THIS assignment
    // Detect assignment start from earliest ACTIVE rent for this tenant+flat
    const activeRentsForFlat = currentFlatRentRecords.filter((r) => {
      if (r.status !== "Active") return false; // ignore cancelled/archived rents
      const rentFlatId = r.flat?._id || r.flat;
      return String(rentFlatId) === String(rent.flat);
    });

    const fallbackAssignmentBase =
      tenant?.conditions?.rentStartDate ||
      tenant?.conditions?.moveInDate ||
      tenant.leaseStart ||
      tenant.createdAt ||
      new Date(0);

    const currentAssignmentStart = activeRentsForFlat.length
      ? activeRentsForFlat
        .map((r) => r.createdAt || new Date(0))
        .reduce((min, cur) => (cur < min ? cur : min), activeRentsForFlat[0].createdAt || new Date(0))
      : fallbackAssignmentBase;

    // Helper to fetch expenses for a date range (filtered by current assignment)
    const fetchExpensesForPeriod = async (startDate, endDate) => {
      return FlatExpense.find({
        flat: rent.flat,
        tenant: tenantId,
        includeInRent: true,
        // ✅ Only expenses created on or after current rent was created
        createdAt: { $gte: currentAssignmentStart },
        $or: [
          { addEveryMonth: true },
          oneTimeExpenseClause(startDate, endDate),
        ],
      }).select("serviceType amount expenseDate addEveryMonth remark").lean();
    };

    // A. Current Month Expenses
    const currentPeriodStart = new Date(populated.rentStartDate);
    const currentPeriodEnd = new Date(populated.rentEndDate);
    const currentExpensesList = await fetchExpensesForPeriod(currentPeriodStart, currentPeriodEnd);
    rentData.currentExpenses = currentExpensesList;

    // B. Next Month Expenses (Only if Current Rent is Paid)
    let nextMonthExpensesList = [];
    if (populated.paymentStatus === "Paid") {
      const nextPeriodStart = moment(currentPeriodStart).add(1, "month").toDate();
      const nextPeriodEnd = moment(currentPeriodEnd).add(1, "month").toDate();
      nextMonthExpensesList = await fetchExpensesForPeriod(nextPeriodStart, nextPeriodEnd);
    }
    rentData.nextMonthExpenses = nextMonthExpensesList;

    // condition to show relevant expenses
    rentData.displayExpenses = populated.paymentStatus === "Paid" ? nextMonthExpensesList : currentExpensesList;

    // ✅ ALWAYS calculate expenses dynamically from expense list (not stored rent.expenses)
    const dynamicCurrentExpenses = currentExpensesList.reduce((sum, item) => sum + (item.amount || 0), 0);

    // ✅ NEW: previousBalance is already calculated above from the Rent chain (lastPastRent)
    // It can be negative (credit from overpayment) or positive (arrears)
    let finalPreviousBalance = previousBalance;

    // 🔥 FIX: Surplus = amount paid BEYOND the rent's ACTUAL total payable (from DB)
    // Only a true overpayment (totalPaid > rent.totalPayable in DB) should count as surplus.
    const actualRentTotalPayable = populated.totalPayable || 0;
    const currentPaid = rentData.totalPaid || 0;
    const currentRentSurplus = Math.max(0, currentPaid - actualRentTotalPayable);

    if (currentRentSurplus > 0) {
      finalPreviousBalance -= currentRentSurplus;
    }

    // Postpaid Hiding Logic
    let baseRentToCheck = rentData.baseRent || 0;
    let maintenanceToCheck = rentData.maintenanceCharges || 0;
    const nowISTCheck = moment().tz("Asia/Kolkata").startOf('day');
    const rentEndFormatted = moment.utc(rentData.rentEndDate).format("YYYY-MM-DD");
    const rentEndISTCheck = moment.tz(rentEndFormatted, "YYYY-MM-DD", "Asia/Kolkata").startOf('day');
    const isStillInPeriod = nowISTCheck.isSameOrBefore(rentEndISTCheck, 'day');

    let isRentHidden = false;
    if (paymentMode === "Postpaid" && isStillInPeriod) {
      isRentHidden = true;
      baseRentToCheck = 0;
      maintenanceToCheck = 0;
    }

    // ----------------------------------------------------------------------
    // 🙈 isRentHidden Logic (Postpaid - Living Month)
    // ----------------------------------------------------------------------
    // If Postpaid AND we are inside the rent period (e.g. Living in Jan, Bill due Feb)
    // Then we HIDE the Base Rent & Maintenance (show as 0)
    // But we SHOW the Expenses.
    const currentTime = new Date();
    const isPostpaid = tenant?.conditions?.paymentMode === "Postpaid";
    const livingMonthStart = new Date(rentData.rentStartDate);
    const livingMonthEnd = new Date(rentData.rentEndDate);

    // Check if "Now" is between Start and End (Active Living Month)
    // And it is Postpaid
    const isLivingMonth = isPostpaid && (currentTime >= livingMonthStart && currentTime <= livingMonthEnd);
    const shouldHideRent = isLivingMonth && populated.paymentStatus !== "Paid"; // Only hide if not already paid? Usually paid means logic handled above.

    // 5. Update Rent Data
    rentData.baseRent = baseRentToCheck;
    rentData.maintenanceCharges = maintenanceToCheck;
    rentData.discountAmount = rentData.discountAmount || 0;

    // Recalculate Totals from scratch (Components) to avoid double-counting
    // Total = Base + Maint + Expenses + Previous(Adjusted)
    const finalTotalPayable = calculateTotalPayable({
      baseRent: baseRentToCheck,
      previousBalance: finalPreviousBalance,
      maintenanceCharges: maintenanceToCheck,
      expenses: rentData.expenses || 0,
      discountAmount: rentData.discountAmount || 0,
    });
    const finalRemainingBalance = Math.max(0, finalTotalPayable - (rentData.totalPaid || 0));

    rentData.totalPayable = finalTotalPayable;
    rentData.remainingBalance = finalRemainingBalance;

    rentData.previousBalance = finalPreviousBalance; // ✅ Can be negative for credit
    // ✅ FIX: carryForwardBalance should reflect the Net Credit (if previousBalance is negative)
    rentData.carryForwardBalance = finalPreviousBalance < 0 ? Math.abs(finalPreviousBalance) : 0;
    rentData.isRentHidden = shouldHideRent;

    // 6. Security Deposit info
    // ✅ Logic Update: Hide security deposit amount if rent is hidden
    const securityDepositRemaining = tenant?.securityDeposit?.remainingDeposit || 0;
    rentData.securityDepositRemaining = securityDepositRemaining;
    rentData.totalPayableWithSecurityDeposit = rentData.totalPayable + securityDepositRemaining;
    rentData.totalRemainingWithSecurityDeposit = rentData.remainingBalance + securityDepositRemaining;

    // ✅ When rent is Paid, zero out current month charges (they are cleared)
    // But show next month's expenses total for preview
    if (populated.paymentStatus === "Paid") {
      rentData.baseRent = 0;
      rentData.maintenanceCharges = 0;
      // ✅ Sync "expenses" to next month's total from displayExpenses
      rentData.expenses = rentData.displayExpenses.reduce((sum, item) => sum + (item.amount || 0), 0);
    } else {
      // ✅ For non-paid rent, update expenses from dynamic calculation
      rentData.expenses = dynamicCurrentExpenses;
      // ✅ Also update totalPayable and remainingBalance to include dynamic expenses
      // recalculate: totalPayable = baseRent + previousBalance + maintenanceCharges + expenses
      const storedExpenses = populated.expenses || 0;
      const expenseDiff = dynamicCurrentExpenses - storedExpenses;

      // Update totals (Logic duplicated inside isRentHidden check above, but we need raw totals first)
      // Actually, if we are Hidden, we ignore these raw totals for display.
      // But we should update the DB values correctly? No, this is GET api. We manipulate response data.

      // Simpler approach: Calculate Full Totals first, THEN apply Hidden Mask at end.
      if (expenseDiff !== 0) {
        if (expenseDiff > 0) {
          if (!isRentHidden) {
            rentData.totalPayable = (rentData.totalPayable || 0) + expenseDiff;
            rentData.remainingBalance = (rentData.remainingBalance || 0) + expenseDiff;
          } else {
            rentData.totalPayable = calculateTotalPayable({
              baseRent: 0,
              previousBalance: finalPreviousBalance,
              maintenanceCharges: 0,
              expenses: dynamicCurrentExpenses,
              discountAmount: rentData.discountAmount || 0,
            });
            rentData.remainingBalance = Math.max(0, rentData.totalPayable - (rentData.totalPaid || 0));
          }
        } else {
          // expenseDiff < 0: dynamic expenses less than stored (e.g. one-time moved to previous period)
          if (!isRentHidden) {
            rentData.totalPayable = Math.max(0, (rentData.totalPayable || 0) + expenseDiff);
            rentData.remainingBalance = Math.max(0, rentData.totalPayable - (rentData.totalPaid || 0));
          } else {
            rentData.totalPayable = calculateTotalPayable({
              baseRent: 0,
              previousBalance: finalPreviousBalance,
              maintenanceCharges: 0,
              expenses: dynamicCurrentExpenses,
              discountAmount: rentData.discountAmount || 0,
            });
            rentData.remainingBalance = Math.max(0, rentData.totalPayable - (rentData.totalPaid || 0));
          }
        }
        rentData.remainingBalance = Math.max(0, rentData.totalPayable - (rentData.totalPaid || 0));
      }

      // ✅ RE-APPLY Logic Update: If Rent is Hidden, DO allow Security Deposit
      const securityDepositToAdd = rentData.securityDepositRemaining || 0;

      rentData.totalPayableWithSecurityDeposit = rentData.totalPayable + securityDepositToAdd;
      rentData.totalRemainingWithSecurityDeposit = rentData.remainingBalance + securityDepositToAdd;
    }

    // Helper message (optional)
    rentData.paymentStatusMessage = shouldHideRent
      ? "Rent is not due yet. Showing only expenses."
      : "Total pending amount including arrears.";

    // ✅ CRITICAL: Force dynamic status update based on RECALCULATED remaining balance
    // DB status might be stale if we dynamically updated totals (e.g. expenses removed/added)
    if (rentData.remainingBalance <= 0 && rentData.totalPayable > 0) {
      // ✅ Check for Late Paid
      if (populated.lastPaymentDate && populated.rentDueDate) {
        const dueDateEnd = moment(populated.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate();
        rentData.paymentStatus = populated.lastPaymentDate > dueDateEnd ? "Late Paid" : "Paid";
      } else {
        rentData.paymentStatus = "Paid";
      }
      rentData.delayDays = 0;
    } else if (rentData.remainingBalance <= 0 && rentData.totalPayable <= 0) {
      rentData.paymentStatus = "Pending";
    } else if (rentData.totalPaid > 0) {
      rentData.paymentStatus = "Partially Paid";
    }

    // ✅ paidByAdvance flag for response
    rentData.paidByAdvance = populated.paidByAdvance || false;

    // ============================================================
    // 🗓️ IST FORMATTED DATES (for Flutter display - correct date display)
    // ============================================================
    const rentStartIST = formatDateCorrectlyIST(rentData.rentStartDate);
    const rentEndIST = formatDateCorrectlyIST(rentData.rentEndDate);
    const dueDateIST = formatDateCorrectlyIST(rentData.rentDueDate);

    // YYYY-MM-DD format (for easy parsing)
    rentData.rentStartDateIST = rentStartIST?.format("YYYY-MM-DD") || null;
    rentData.rentEndDateIST = rentEndIST?.format("YYYY-MM-DD") || null;
    rentData.rentDueDateIST = dueDateIST?.format("YYYY-MM-DD") || null;

    // Human-readable format (for direct display)
    rentData.rentStartDateFormatted = rentStartIST?.format("D MMM YYYY") || null;
    rentData.rentEndDateFormatted = rentEndIST?.format("D MMM YYYY") || null;
    rentData.rentDueDateFormatted = dueDateIST?.format("D MMM YYYY") || null;

    return res.status(200).json(ApiResponse.success(rentData, "Current rent fetched successfully"));

  } catch (err) {
    console.error("❌ getCurrentRent error:", err);
    return res.status(500).json(ApiResponse.error("Failed to fetch current rent", err.message));
  }
};

const getPaymentMethods = (req, res) => {
  try {
    // 🔥 Get enum values directly from schema
    const paymentMethods = Payment.schema.path("paymentMethod").enumValues;

    return res.status(200).json(
      ApiResponse.success(
        paymentMethods,
        "Payment methods fetched successfully"
      )
    );
  } catch (error) {
    return res.status(500).json(
      ApiResponse.error("Failed to fetch payment methods", error.message)
    );
  }
}

/* ============================================================
   🧪 Test: Trigger Pending Rent Reminder Manually
============================================================ */
const triggerPendingRentReminder = async (req, res) => {
  try {
    const moment = (await import("moment-timezone")).default;
    const { notifyPendingRentReminder } = await import("../services/notification.service.js");

    const now = moment().tz("Asia/Kolkata");
    const { daysAhead = 2 } = req.query; // Default 2 days, can override with ?daysAhead=1

    const targetDate = now.clone().add(Number(daysAhead), "days").startOf("day");
    const targetDateEnd = targetDate.clone().endOf("day");

    console.log(`🔍 Checking for rents due between ${targetDate.format("YYYY-MM-DD")} and ${targetDateEnd.format("YYYY-MM-DD")}`);

    const rentsDueSoon = await Rent.find({
      rentDueDate: {
        $gte: targetDate.toDate(),
        $lte: targetDateEnd.toDate(),
      },
      paymentStatus: { $in: ["Pending", "Partially Paid"] },
    })
      .populate("tenant", "fullName")
      .lean();

    if (rentsDueSoon.length === 0) {
      return res.status(200).json(
        ApiResponse.success(
          { count: 0, reminders: [] },
          `No pending rents due in ${daysAhead} day(s)`
        )
      );
    }

    const results = [];
    for (const rent of rentsDueSoon) {
      try {
        const flat = await FlatModel.findById(rent.flat)
          .populate("building", "buildingName")
          .select("flatNumber floorLabel building")
          .lean();
        const flatNumber = flat?.flatNumber || "Unknown";
        const dueDate = moment(rent.rentDueDate).format("DD MMM YYYY");

        await notifyPendingRentReminder(
          rent.owner,
          rent.manager,
          rent.tenant?._id,
          {
            tenantName: rent.tenant?.fullName || "Tenant",
            buildingName: flat?.building?.buildingName || "",
            floorLabel: flat?.floorLabel || "",
            flatNumber: flatNumber,
            daysUntilDue: Number(daysAhead),
            dueDate: dueDate,
          }
        );

        results.push({ flatNumber, tenantName: rent.tenant?.fullName, status: "sent" });
      } catch (err) {
        results.push({ rentId: rent._id, status: "failed", error: err.message });
      }
    }

    return res.status(200).json(
      ApiResponse.success(
        { count: rentsDueSoon.length, reminders: results },
        `Sent ${results.filter(r => r.status === "sent").length} reminder(s)`
      )
    );
  } catch (error) {
    console.error("❌ triggerPendingRentReminder error:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to trigger reminders", error.message)
    );
  }
};

/**
 * GET /rent/shared-flat-history/:tenantId
 * Get flat's rent history during a tenant's stay period
 * Useful for bachelor roommates who don't pay directly but want to see flat's payment history
 */
const getSharedFlatRentHistory = async (req, res) => {
  try {
    const user = req.user;
    let { tenantId, assignmentId } = req.params;

    // 🆕 Resolve tenantId from assignmentId if only assignmentId provided
    if (assignmentId && !tenantId) {
      const resolved = await resolveFromAssignment(assignmentId);
      tenantId = resolved.tenantId;
    }

    if (!user) {
      return res.status(401).json(ApiResponse.error("Unauthorized"));
    }

    // Find the tenant
    const tenant = await Tenant.findById(tenantId)
      .select("fullName flat building leaseStart conditions isActiveTenant createdAt")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .lean();

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    if (!tenant.flat) {
      return res.status(400).json(ApiResponse.error("Tenant is not assigned to any flat"));
    }

    // Determine tenant's stay period
    const stayStartDate = tenant.conditions?.moveInDate || tenant.leaseStart || tenant.createdAt;
    const stayEndDate = tenant.isActiveTenant ? new Date() : (tenant.conditions?.moveOutDate || new Date());

    // Find all rent records for this flat during tenant's stay period
    // Rent model uses rentStartDate/rentEndDate (not periodStart/periodEnd)
    const rentRecords = await Rent.find({
      flat: tenant.flat._id,
      status: "Active",
      $or: [
        // Rent period overlaps with tenant's stay
        { rentStartDate: { $lte: stayEndDate }, rentEndDate: { $gte: stayStartDate } },
        // Rent created during tenant's stay
        { createdAt: { $gte: stayStartDate, $lte: stayEndDate } }
      ]
    })
      .populate("tenant", "fullName phone")
      .populate({
        path: "payments",
        select: "paymentDate amount paymentMethod receivedBy",
      })
      .sort({ rentStartDate: 1 })
      .lean();

    // Format response (use rentStartDate/rentEndDate from schema)
    const rentHistory = rentRecords.map(rent => ({
      rentId: rent._id,
      periodStart: rent.rentStartDate,
      periodEnd: rent.rentEndDate,
      rentDueDate: rent.rentDueDate,
      totalPayable: rent.totalPayable,
      totalPaid: rent.totalPaid,
      remainingBalance: rent.remainingBalance,
      paymentStatus: rent.paymentStatus,
      paidBy: {
        tenantId: rent.tenant?._id,
        tenantName: rent.tenant?.fullName || "Unknown",
        tenantPhone: rent.tenant?.phone || "",
      },
      payments: rent.payments || [],
    }));

    return res.status(200).json(
      ApiResponse.success(
        {
          tenant: {
            tenantId: tenant._id,
            tenantName: tenant.fullName,
            stayStartDate,
            stayEndDate,
            isCurrentlyActive: tenant.isActiveTenant,
          },
          flat: {
            flatId: tenant.flat._id,
            flatNumber: tenant.flat.flatNumber,
            floorLabel: tenant.flat.floorLabel,
          },
          building: {
            buildingId: tenant.building?._id,
            buildingName: tenant.building?.buildingName,
          },
          rentHistory,
          totalRentRecords: rentHistory.length,
        },
        "Shared flat rent history fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ getSharedFlatRentHistory error:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to fetch shared flat rent history", error.message)
    );
  }
};

/* ============================================================
   💰 Record Backdated Payment (Manual Control)
   This API is strictly for backdating. It requires a specific rentId
   and NEVER triggers automatic rent generation (backfill).
============================================================ */
const recordBackdatedPayment = async (req, res) => {
  try {
    const { assignmentId, leaseId } = req.params;
    const {
      rentId,
      paymentId, // for lease
      amount,
      paymentMethod,
      paymentDate,
      remarks,
      transactionId,
    } = req.body;

    // ==========================================
    // 🆕 Resolve Lease Agreement (if applicable)
    // ==========================================
    let isLease = false;
    let lease = null;
    let assignment = null;

    if (leaseId) {
      isLease = true;
      lease = await LeaseAgreement.findById(leaseId).exec();
    } else if (assignmentId) {
      assignment = await Assignment.findById(assignmentId).exec();
      if (!assignment) {
        lease = await LeaseAgreement.findById(assignmentId).exec();
        if (lease) {
          isLease = true;
        }
      }
    }

    if (isLease) {
      const targetPaymentId = paymentId || rentId;

      if (!targetPaymentId || !amount || !paymentMethod) {
        return res.status(400).json(
          ApiResponse.error("paymentId/rentId, amount, and paymentMethod are required.")
        );
      }

      // Fetch the specific MaintenancePayment
      const payment = await MaintenancePayment.findById(targetPaymentId);
      if (!payment) {
        return res.status(404).json(ApiResponse.error("Maintenance payment not found."));
      }

      // Ensure payment belongs to the lease
      const finalLease = lease || await LeaseAgreement.findById(payment.leaseAgreement);
      if (finalLease && String(payment.leaseAgreement) !== String(finalLease._id)) {
        return res.status(400).json(
          ApiResponse.error("This payment does not belong to the given lease agreement.")
        );
      }

      // Record the payment details
      const user = req.user;
      
      // Generate receipt number
      const receiptNumber = await generateReceiptNumber(
        finalLease.owner,
        "LMP",
        paymentDate || new Date()
      );

      payment.totalPaid = (payment.totalPaid || 0) + Number(amount);
      payment.paymentDate = paymentDate ? new Date(paymentDate) : new Date();
      payment.paymentMode = paymentMethod;
      payment.transactionId = transactionId || null;
      payment.paymentNote = remarks || "";
      payment.receiptNumber = receiptNumber;

      await payment.save();

      // Recalculate and cascade all balances starting from the next installment
      await leaseService.cascadeMaintenancePayments(payment.leaseAgreement, payment.installmentNumber + 1);

      // Re-fetch the updated payment to get latest calculated totals
      const refreshedPayment = await MaintenancePayment.findById(payment._id);
      const formatted = await formatLeaseMaintenanceResponse(finalLease, refreshedPayment);

      return res.status(200).json(
        ApiResponse.success(
          {
            payment: formatted,
          },
          "Backdated lease payment recorded successfully. Future months cascaded."
        )
      );
    } else {
      // ==========================================
      // 🏠 Standard Rent / Assignment
      // ==========================================
      if (!rentId || !amount || !paymentMethod) {
        return res.status(400).json(
          ApiResponse.error("rentId, amount, and paymentMethod are required.")
        );
      }

      // 1. Fetch the specific rent record
      const rent = await Rent.findById(rentId);
      if (!rent) {
        return res.status(404).json(ApiResponse.error("Rent record not found."));
      }

      // 2. Security Check: Ensure rent belongs to this assignment
      if (assignment && String(rent.assignment) !== String(assignment._id)) {
        return res.status(400).json(
          ApiResponse.error("This rent does not belong to the given assignment.")
        );
      }

      // 3. Status check
      if (rent.status !== "Active") {
        return res.status(400).json(
          ApiResponse.error("Cannot add payment to a cancelled or archived rent.")
        );
      }

      // 4. Record the payment
      const user = req.user;
      const isManager = user?.role === "Manager";

      // Generate Receipt Number
      const receiptNumber = await generateReceiptNumber(
        rent.owner,
        "RNT",
        paymentDate || new Date()
      );

      const payment = await Payment.create({
        rent: rent._id,
        tenant: rent.tenant,
        flat: rent.flat,
        building: rent.building,
        owner: rent.owner,
        manager: isManager ? user._id : null,
        assignment: rent.assignment || null,
        amount: Number(amount),
        paymentMethod,
        paymentDate: paymentDate || new Date(),
        transactionId: transactionId || null,
        remarks: remarks || "",
        receivedBy: user.role === "Manager" ? "Manager" : "Owner",
        receiptNumber,
      });

      // ✅ Cascade balances forward since this is a backdated payment
      await cascadeRentBalances(rent.tenant, rent.flat);

      // Re-fetch rent to get updated totals (from Payment pre-save hook and balance cascade)
      const updatedRent = await Rent.findById(rent._id).populate("payments");

      return res.status(200).json(
        ApiResponse.success(
          {
            rent: updatedRent,
            payment: payment,
          },
          "Backdated payment recorded successfully. Future months cascaded."
        )
      );
    }
  } catch (err) {
    console.error("❌ recordBackdatedPayment error:", err);
    return res.status(500).json(
      ApiResponse.error("Failed to record backdated payment", err.message)
    );
  }
};

export const showRentByMonth = async (req, res) => {
  try {
    const { assignmentId, leaseId } = req.params;
    const { month: queryMonth, year: queryYear } = req.query || {};

    let month, year;
    const now = moment().tz("Asia/Kolkata");

    if (queryMonth != null && queryYear != null) {
      month = Number(queryMonth);
      year = Number(queryYear);
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json(ApiResponse.error("Invalid month (1-12) or year."));
      }
    } else {
      month = now.month() + 1;
      year = now.year();
    }

    let isLease = false;
    let lease = null;
    let assignment = null;

    if (leaseId) {
      isLease = true;
      lease = await LeaseAgreement.findById(leaseId).populate("flat building owner manager").exec();
    } else if (assignmentId) {
      assignment = await Assignment.findById(assignmentId).populate("flat building owner manager").exec();
      if (!assignment) {
        lease = await LeaseAgreement.findById(assignmentId).populate("flat building owner manager").exec();
        if (lease) {
          isLease = true;
        }
      }
    }

    if (isLease) {
      if (!lease) {
        return res.status(404).json(ApiResponse.error("Lease agreement not found."));
      }

      const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const targetMonthLabel = SHORT_MONTHS[month - 1];

      const payment = await MaintenancePayment.findOne({
        leaseAgreement: lease._id,
        month: targetMonthLabel,
        year: year,
      });

      if (!payment) {
        return res.status(404).json(ApiResponse.error(`Maintenance installment not found for ${targetMonthLabel} ${year}.`));
      }

      const formatted = await formatLeaseMaintenanceResponse(lease, payment);
      return res.status(200).json(ApiResponse.success(formatted, "Lease maintenance retrieved successfully."));
    } else {
      if (!assignment) {
        return res.status(404).json(ApiResponse.error("Assignment not found."));
      }

      // ✅ Self-heal/Cascade to fix any corrupted database records
      await cascadeRentBalances(assignment.tenant, assignment.flat);

      const FULL_MONTHS = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"
      ];
      const targetMonthLabel = FULL_MONTHS[month - 1];

      const rent = await Rent.findOne({
        tenant: assignment.tenant,
        flat: assignment.flat,
        assignment: assignment._id,
        status: "Active",
        month: targetMonthLabel,
        year: year,
      })
      .populate("payments")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .populate("manager", "fullName phone rehotraID");

      if (!rent) {
        return res.status(404).json(ApiResponse.error(`Rent record not found for ${targetMonthLabel} ${year}.`));
      }

      const tenant = await Tenant.findById(assignment.tenant).select("securityDeposit conditions").lean();
      
      const rentData = rent.toObject();
      if (!rentData.flatNumber && rent.flat?.flatNumber) rentData.flatNumber = rent.flat.flatNumber;
      if (!rentData.buildingName && rent.building?.buildingName) rentData.buildingName = rent.building.buildingName;
      if (rent.manager) {
        rentData.managerInfo = {
          id: rent.manager._id,
          name: rent.manager.fullName,
          phone: rent.manager.phone,
          rehotraID: rent.manager.rehotraID,
        };
      }

      const securityDepositRemaining = assignment.securityDeposit?.remainingDeposit || tenant?.securityDeposit?.remainingDeposit || 0;
      rentData.securityDepositRemaining = securityDepositRemaining;
      rentData.totalPayableWithSecurityDeposit = (rentData.totalPayable || 0) + securityDepositRemaining;
      rentData.totalRemainingWithSecurityDeposit = (rentData.remainingBalance || 0) + securityDepositRemaining;
      rentData.carryForwardBalance = rent.carryForwardBalance ?? (rentData.previousBalance < 0 ? Math.abs(rentData.previousBalance) : 0);

      rentData.displayExpenses = await FlatExpense.find({
        flat: rent.flat._id || rent.flat,
        tenant: rent.tenant,
        includeInRent: true,
        $or: [
          { addEveryMonth: true },
          oneTimeExpenseClause(rent.rentStartDate, rent.rentEndDate),
        ],
      }).lean();

      return res.status(200).json(ApiResponse.success(rentData, "Rent details retrieved successfully."));
    }
  } catch (err) {
    console.error("❌ showRentByMonth error:", err);
    return res.status(500).json(ApiResponse.error("Failed to retrieve rent by month", err.message));
  }
};

export const rentController = {
  ensureCurrentRentHttp,
  addPayment,
  recordBackdatedPayment,
  applyDiscount,
  generateNextMonthRent,
  getCurrentRent,
  getPaymentMethods,
  triggerPendingRentReminder,
  getSharedFlatRentHistory,
  generateRentByMonth,
  listRentsByTenant,
  showRentByMonth,
};
