import moment from "moment-timezone";
import Rent from "../models/rent.model.js";
import Payment from "../models/payment.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import FlatModel from "../models/Flat.model.js";
import BuildingModel from "../models/Building.model.js";
import FlatExpense from "../models/flatExpense.model.js";
import { notifyRentPaymentReceived, notifyYearlyRentIncrease } from "../services/notification.service.js";
import { formatDateCorrectlyIST } from "../utils/dateUtils.js";
import { generateReceiptNumber } from "../utils/receiptGenerator.js"; // 🧾 Import Generator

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
      { expenseDate: { $gt: S, $lte: E } },
      { expenseDate: { $gte: nextPeriodStart, $lt: nextPeriodEnd } },
    ],
  };
}

/* ============================================================
   🏠 Ensure rent doc exists (for current month and current flat)
============================================================ */
export async function ensureCurrentRent(tenantId, baseDate = new Date()) {
  const tenant = await Tenant.findById(tenantId)
    .populate("flat building owner manager")
    .exec();
  if (!tenant) throw new Error("Tenant not found");

  // Check if tenant is currently assigned to a flat
  if (!tenant.flat) {
    throw new Error("Tenant is not currently assigned to any flat");
  }

  const period = makePeriod(tenant, baseDate);

  // ✅ FIX: Recursive Backfill Check
  // If there's a gap between last rent (or move-in) and this target period, fill it first.
  const lastRentCheck = await Rent.findOne({
    tenant: tenant._id,
    flat: tenant.flat._id || tenant.flat,
    status: "Active"
  }).sort({ rentStartDate: -1 });

  let expectedStart;
  if (lastRentCheck) {
    expectedStart = moment(lastRentCheck.rentEndDate).add(1, 'day').startOf('day');
  } else {
    const moveIn = moment(tenant.conditions?.rentStartDate || tenant.conditions?.moveInDate || tenant.leaseStart).startOf('day');
    expectedStart = moveIn;
  }

  const targetStart = moment(period.rentStartDate).startOf('day');

  // If expected start is > 20 days before target start (allowing flexible buffer for minor deviations)
  // We assume a missing month exists.
  while (expectedStart.isValid() && targetStart.isValid() && expectedStart.isBefore(targetStart.clone().subtract(20, 'days'))) {
    console.log(`🔄 Backfill: Gap detected. Expected: ${expectedStart.format()}, Target: ${targetStart.format()}. Backfilling...`);

    // Recursive call to create the missed rent
    await ensureCurrentRent(tenantId, expectedStart.toDate());

    // 🔄 REFRESH Check after creation to advance the loop
    const refreshedLastRequest = await Rent.findOne({
      tenant: tenant._id,
      flat: tenant.flat._id || tenant.flat,
      status: "Active"
    }).sort({ rentStartDate: -1 });

    if (refreshedLastRequest) {
      expectedStart = moment(refreshedLastRequest.rentEndDate).add(1, 'day').startOf('day');
    } else {
      // Should not happen if create succeeded, but break safety
      break;
    }
  }

  // ✅ FIX: Find rent by overlapping date range to prevent duplicates
  // Check if any existing rent period overlaps with the calculated period
  // Periods overlap if: (start1 <= end2) AND (start2 <= end1)
  let rent = await Rent.findOne({
    tenant: tenant._id,
    flat: tenant.flat._id || tenant.flat, // Match current flat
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
  const flatDoc = tenant.flat._id ? tenant.flat : await FlatModel.findById(tenant.flat).lean();
  const buildingDoc = tenant.building._id ? tenant.building : await BuildingModel.findById(tenant.building).lean();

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
      if (rent.totalPaid >= newTotalPayable) newPaymentStatus = "Paid";
      else if (rent.totalPaid > 0) newPaymentStatus = "Partially Paid";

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
      flat: tenant.flat._id || tenant.flat,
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
      flat: tenant.flat._id || tenant.flat,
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
      flat: tenant.flat._id || tenant.flat,
      status: "Active",
      rentStartDate: { $lt: period.rentStartDate }, // Any rent before this period
    }).sort({ rentStartDate: -1 });

    let previousBalance = 0;
    if (lastRent) {
      const lastRemaining = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
      if (lastRemaining > 0) previousBalance = lastRemaining;
    }
    console.log(`📝 Previous balance from last rent: ₹${previousBalance}`);

    // ✅ FIX: Apply rent increase using cycle-based formula
    // Pattern: With incMonths=1 → 204, 208, 208, 212 (step, flat, step)
    // Cycle = (incMonths + 1). Increase happens every Cycle months.
    let baseRent = tenant.rentAmount || 0;
    const conditions = tenant.conditions || {};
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

          await FlatModel.findByIdAndUpdate(tenant.flat._id || tenant.flat, {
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
      flat: tenant.flat._id || tenant.flat,
      status: "Active",
      rentStartDate: { $lt: rent.rentStartDate },
    }).sort({ rentStartDate: -1 });

    let expectedPreviousBalance = 0;
    if (actualLastRent) {
      const lastRemaining = (actualLastRent.totalPayable || 0) - (actualLastRent.totalPaid || 0);
      if (lastRemaining > 0) expectedPreviousBalance = lastRemaining;
    }

    const currentTotalPayable = (rent.baseRent || 0) + expectedPreviousBalance + (rent.maintenanceCharges || 0) + (rent.expenses || 0);

    // If there is a mismatch (allowing small floating point diffs), update it
    if (Math.abs((rent.previousBalance || 0) - expectedPreviousBalance) > 1 || Math.abs((rent.totalPayable || 0) - currentTotalPayable) > 1) {
      console.log(`🛠️ Self-Healing Rent ${rent._id}: Correcting Balance. Prev: ${rent.previousBalance} -> ${expectedPreviousBalance}, Total: ${rent.totalPayable} -> ${currentTotalPayable}`);

      const remaining = currentTotalPayable - (rent.totalPaid || 0);

      rent = await Rent.findByIdAndUpdate(rent._id, {
        previousBalance: expectedPreviousBalance,
        totalPayable: currentTotalPayable,
        remainingBalance: remaining,
        // Update status if needed
        ...(remaining <= 0 && { paymentStatus: "Paid" }),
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
    flat: tenant.flat._id || tenant.flat,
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
    flat: tenant.flat._id || tenant.flat,
    status: "Active",
    rentStartDate: { $lt: period.rentStartDate }, // Any rent before this period
  }).sort({ rentStartDate: -1 });

  let previousBalance = 0;
  if (lastRent) {
    const lastRemaining = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
    if (lastRemaining > 0) previousBalance = lastRemaining;
  }
  console.log(`📝 Previous balance from last rent: ₹${previousBalance}`);

  // ✅ FIX: Apply rent increase using cycle-based formula
  // Pattern: With incMonths=1 → 204, 208, 208, 212 (step, flat, step)
  let baseRent = tenant.rentAmount || 0;
  const conditions = tenant.conditions || {};
  const { rentIncreaseAfterMonths, rentIncreaseType, rentIncreaseValue, rentStartDate: condRentStartDate } = conditions;

  if (rentIncreaseAfterMonths && rentIncreaseValue) {
    // Get first active rent for this tenant+flat as origin
    const firstActiveRent = await Rent.findOne({
      tenant: tenant._id,
      flat: tenant.flat._id || tenant.flat,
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
        await FlatModel.findByIdAndUpdate(tenant.flat._id || tenant.flat, {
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

  // ✅ totalPayable = baseRent + previousBalance + maintenanceCharges + expenses
  const totalPayable = baseRent + previousBalance + currentMaintenanceCharges + flatExpenseTotal;

  // ✅ Double-check no duplicate/overlapping rent exists (safety check)
  const existingRentCheck = await Rent.findOne({
    tenant: tenant._id,
    flat: tenant.flat._id || tenant.flat,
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
    // Calculate Arrears (Sum of remainingBalance of ALL prior active rents for this tenant/flat)
    const previousRents = await Rent.find({
      tenant: tenant._id,
      flat: tenant.flat._id || tenant.flat,
      status: "Active",
      rentStartDate: { $lt: existingRentCheck.rentStartDate },
    });

    let expectedPreviousBalance = 0;
    if (previousRents.length > 0) {
      expectedPreviousBalance = previousRents.reduce((sum, r) => sum + ((r.totalPayable || 0) - (r.totalPaid || 0)), 0);
    }

    const currentTotalPayable = (existingRentCheck.baseRent || 0) + expectedPreviousBalance + (existingRentCheck.maintenanceCharges || 0) + (existingRentCheck.expenses || 0);

    // If there is a mismatch (allowing small floating point diffs), update it
    if (Math.abs((existingRentCheck.previousBalance || 0) - expectedPreviousBalance) > 1 || Math.abs((existingRentCheck.totalPayable || 0) - currentTotalPayable) > 1) {
      console.log(`🛠️ Self-Healing Existing Rent ${existingRentCheck._id}: Correcting Balance. Prev: ${existingRentCheck.previousBalance} -> ${expectedPreviousBalance}, Total: ${existingRentCheck.totalPayable} -> ${currentTotalPayable}`);

      const remaining = currentTotalPayable - (existingRentCheck.totalPaid || 0);

      existingRentCheck = await Rent.findByIdAndUpdate(existingRentCheck._id, {
        previousBalance: expectedPreviousBalance,
        totalPayable: currentTotalPayable,
        remainingBalance: remaining,
        // Update status if needed
        ...(remaining <= 0 && { paymentStatus: "Paid" }),
        ...(remaining > 0 && remaining < currentTotalPayable && { paymentStatus: "Partially Paid" }),
        ...(remaining === currentTotalPayable && { paymentStatus: "Pending" })
      }, { new: true });
    }

    return existingRentCheck;
  }

  rent = await Rent.create({
    tenant: tenant._id,
    flat: tenant.flat._id || tenant.flat,
    building: tenant.building._id || tenant.building,
    owner: tenant.owner._id || tenant.owner,
    manager: tenant.manager?._id || tenant.manager || null,
    // Denormalized fields for historical accuracy
    flatNumber: flatDoc?.flatNumber || null,
    buildingName: buildingDoc?.buildingName || null,
    ...period,
    baseRent: baseRent,  // ✅ May include rent increase
    previousBalance: previousBalance,  // ✅ FIX: From last rent's remainingBalance
    maintenanceCharges: currentMaintenanceCharges, // ✅ Separate: From Flat.maintenanceCharges
    expenses: flatExpenseTotal, // ✅ Combined Recurring + One-time
    totalPaid: 0,
    totalPayable: totalPayable, // baseRent + previousBalance + maintenanceCharges + expenses
    remainingBalance: totalPayable,
    paymentStatus: "Pending",
    status: "Active",
  });

  // ✅ Add rent to tenant's rentHistory and update rentStatus
  await Tenant.findByIdAndUpdate(tenant._id, {
    $addToSet: { rentHistory: rent._id },  // Add rent ID (avoid duplicates)
    rentStatus: "Pending",  // Set initial rent status
  });
  console.log(`📝 Added rent ${rent._id} to tenant ${tenant._id} rentHistory`);

  return rent;
}

/* ============================================================
   ✅ HTTP: Ensure Current Rent API
============================================================ */
export const ensureCurrentRentHttp = async (req, res) => {
  try {
    const { tenantId } = req.params;
    const rent = await ensureCurrentRent(tenantId, new Date());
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
    const { tenantId } = req.params;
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

    const tenant = await Tenant.findById(tenantId)
      .populate("flat building owner manager")
      .exec();
    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }
    if (!tenant.flat) {
      return res.status(400).json(ApiResponse.error("Tenant is not assigned to any flat"));
    }

    const rentStartDate = tenant.conditions?.rentStartDate || tenant.conditions?.moveInDate || tenant.leaseStart;
    if (!rentStartDate) {
      return res.status(400).json(ApiResponse.error("Tenant has no rent start date (conditions.rentStartDate / moveInDate / leaseStart)."));
    }

    const rentStartMoment = moment(rentStartDate).tz("Asia/Kolkata");
    const dayOfMonth = rentStartMoment.date();
    const daysInTargetMonth = moment.tz({ year, month: month - 1, date: 1 }, "Asia/Kolkata").daysInMonth();
    const safeDay = Math.min(dayOfMonth, daysInTargetMonth);
    const baseDate = moment.tz({ year, month: month - 1, date: safeDay }, "Asia/Kolkata").toDate();

    const period = makePeriod(tenant, baseDate);

    const assignmentStart = moment(rentStartDate).tz("Asia/Kolkata").startOf("day");
    const periodStart = moment(period.rentStartDate).tz("Asia/Kolkata").startOf("day");
    if (periodStart.isBefore(assignmentStart)) {
      return res.status(400).json(ApiResponse.error("Requested period is before tenant assignment start."));
    }

    const flatId = tenant.flat._id || tenant.flat;
    const existingRent = await Rent.findOne({
      tenant: tenant._id,
      flat: flatId,
      status: "Active",
      $or: [
        { rentStartDate: period.rentStartDate, rentEndDate: period.rentEndDate },
        { rentStartDate: { $lte: period.rentEndDate }, rentEndDate: { $gte: period.rentStartDate } },
      ],
    });

    if (existingRent) {
      return res.status(200).json(
        ApiResponse.success(existingRent, "Rent already exists for this period")
      );
    }

    const flatDoc = tenant.flat._id ? tenant.flat : await FlatModel.findById(tenant.flat).lean();
    const buildingDoc = tenant.building?._id ? tenant.building : await BuildingModel.findById(tenant.building).lean();
    const currentMaintenanceCharges = flatDoc?.maintenanceCharges || 0;

    const fallbackAssignmentBase =
      tenant.conditions?.rentStartDate ||
      tenant.conditions?.moveInDate ||
      tenant.leaseStart ||
      tenant.createdAt ||
      new Date(0);

    const expensesList = await FlatExpense.find({
      flat: flatId,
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
      flat: flatId,
      status: "Active",
      rentStartDate: { $lt: period.rentStartDate },
    }).sort({ rentStartDate: -1 });

    let previousBalance = 0;
    if (lastRent) {
      const lastRemaining = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
      if (lastRemaining > 0) previousBalance = lastRemaining;
    }

    let baseRent = tenant.rentAmount || 0;
    const conditions = tenant.conditions || {};
    const { rentIncreaseAfterMonths, rentIncreaseType, rentIncreaseValue, rentStartDate: condRentStartDate } = conditions;

    if (rentIncreaseAfterMonths && rentIncreaseValue) {
      const firstActiveRent = await Rent.findOne({
        tenant: tenant._id,
        flat: flatId,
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

    const totalPayable = baseRent + previousBalance + currentMaintenanceCharges + flatExpenseTotal;

    const rentDoc = await Rent.create({
      tenant: tenant._id,
      flat: flatId,
      building: tenant.building._id || tenant.building,
      owner: tenant.owner._id || tenant.owner,
      manager: tenant.manager?._id || tenant.manager || null,
      flatNumber: flatDoc?.flatNumber || null,
      buildingName: buildingDoc?.buildingName || null,
      ...period,
      baseRent,
      previousBalance,
      maintenanceCharges: currentMaintenanceCharges,
      expenses: flatExpenseTotal,
      totalPaid: 0,
      totalPayable,
      remainingBalance: totalPayable,
      paymentStatus: "Pending",
      status: "Active",
    });

    await Tenant.findByIdAndUpdate(tenant._id, {
      $addToSet: { rentHistory: rentDoc._id },
      rentStatus: "Pending",
    });
    console.log(`📝 [Backdate] Added rent ${rentDoc._id} for ${period.month} ${period.year} to tenant ${tenant._id}`);

    return res.status(201).json(
      ApiResponse.success(rentDoc, `Rent generated for ${period.month} ${period.year}`)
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
    const { tenantId } = req.params;
    const { fromYear, fromMonth, toYear, toMonth } = req.query;

    const tenant = await Tenant.findById(tenantId).select("flat conditions").lean();
    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }
    if (!tenant.flat) {
      return res.status(400).json(ApiResponse.error("Tenant is not assigned to any flat"));
    }

    const query = { tenant: tenantId, flat: tenant.flat, status: "Active" };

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
      .select("_id month year rentStartDate rentEndDate rentDueDate baseRent totalPayable totalPaid remainingBalance paymentStatus")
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
    const { tenantId } = req.params;
    const {
      amount,
      paymentMethod,
      paymentDate,
      remarks,
      transactionId,
      rentId,
    } = req.body;

    if (!amount || !paymentMethod) {
      return res
        .status(400)
        .json(ApiResponse.error("Amount and paymentMethod are required."));
    }

    // Fetch rent by rentId or ensure current rent
    let rent = rentId ? await Rent.findById(rentId) : null;
    if (!rent) {
      rent = await ensureCurrentRent(tenantId, paymentDate || new Date());
    }

    // ✅ IMPORTANT VALIDATION
    if (String(rent.tenant) !== String(tenantId)) {
      return res
        .status(400)
        .json(ApiResponse.error("This rent does not belong to the given tenant."));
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
    const isManager =
      user?.role === "Manager" && String(rent.manager) === String(user._id);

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
   🔁 Generate Next Month Rent
   
   Features:
   - Carries forward unpaid balance from previous month
   - Utilizes carryForward (advance) amounts from previous payments
============================================================ */
export const generateNextMonthRent = async (req, res) => {
  try {
    const { tenantId } = req.params;
    const baseDate = req.body.baseDate || new Date();
    const tenant = await Tenant.findById(tenantId)
      .populate("flat building")
      .exec();

    if (!tenant)
      return res.status(404).json(ApiResponse.error("Tenant not found"));

    if (!tenant.flat)
      return res.status(400).json(ApiResponse.error("Tenant is not assigned to any flat"));

    // ✅ Calculate next period
    const currentPeriod = makePeriod(tenant, baseDate);
    const nextStart = moment(currentPeriod.rentStartDate).add(1, "month").toDate();
    const nextPeriod = makePeriod(tenant, nextStart);

    // Prevent duplicates - only check Active rents
    const existingRent = await Rent.findOne({
      tenant: tenantId,
      flat: tenant.flat._id || tenant.flat,
      month: nextPeriod.month,
      year: nextPeriod.year,
      status: "Active",
    });
    if (existingRent)
      return res
        .status(200)
        .json(ApiResponse.success("Next month's rent already exists", existingRent));

    // ✅ Carry forward unpaid balance from last month
    const lastMonth = moment(nextStart).subtract(1, "month");
    const lastRent = await Rent.findOne({
      tenant: tenantId,
      flat: tenant.flat._id || tenant.flat,
      month: lastMonth.format("MMMM"),
      year: lastMonth.year(),
      status: "Active",
    });

    let arrears = 0;
    if (lastRent && lastRent.remainingBalance > 0) {
      arrears = lastRent.remainingBalance;
    }

    // ✅ Check for advance payments (carryForward amounts) from all previous payments
    const advancePayments = await Payment.find({
      tenant: tenantId,
      carryForwardAmount: { $gt: 0 },
    }).lean();

    const totalAdvance = advancePayments.reduce(
      (sum, p) => sum + (p.carryForwardAmount || 0),
      0
    );

    // ✅ Logic Update: Apply advance as negative previous balance for visualization
    const consolidatedPreviousBalance = arrears - totalAdvance;

    let previousBalance = consolidatedPreviousBalance; // Variable used in create
    let adjustedBaseRent = tenant.rentAmount;

    // Get flat and building details for denormalization
    const flatDoc = tenant.flat._id ? tenant.flat : await FlatModel.findById(tenant.flat).lean();
    const buildingDoc = tenant.building?._id ? tenant.building : await BuildingModel.findById(tenant.building).lean();

    // ✅ Calculate expenses (Recurring + One-time for next period)
    const currentAssignmentStart = tenant.conditions?.moveInDate || tenant.leaseStart || new Date();

    const expensesList = await FlatExpense.find({
      flat: tenant.flat._id || tenant.flat,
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
    const totalPayable = Math.max(0, adjustedBaseRent + previousBalance + maintenanceCharges + flatExpenseTotal);
    const initialTotalPaid = 0; // consumed in previousBalance
    const initialRemainingBalance = totalPayable;

    const newRent = await Rent.create({
      tenant: tenant._id,
      flat: tenant.flat._id || tenant.flat,
      building: tenant.building._id || tenant.building,
      owner: tenant.owner,
      manager: tenant.manager || null,
      // Denormalized fields
      flatNumber: flatDoc?.flatNumber || null,
      buildingName: buildingDoc?.buildingName || null,
      ...nextPeriod,
      baseRent: adjustedBaseRent,
      previousBalance, // ✅ Can be negative
      maintenanceCharges: maintenanceCharges,
      expenses: flatExpenseTotal,
      totalPaid: initialTotalPaid,
      totalPayable,
      remainingBalance: initialRemainingBalance,
      paymentStatus: initialRemainingBalance <= 0 ? "Paid" : "Pending",
      status: "Active",
    });

    // ✅ Clear used carryForward amounts from Payments
    if (totalAdvance > 0) {
      for (const payment of advancePayments) {
        await Payment.findByIdAndUpdate(payment._id, {
          $set: { carryForwardAmount: 0 },
        });
      }
    }

    // ✅ Add new rent to tenant's rentHistory and update rentStatus
    await Tenant.findByIdAndUpdate(tenantId, {
      $addToSet: { rentHistory: newRent._id },  // Add rent ID (avoid duplicates)
      rentStatus: newRent.paymentStatus,  // Update to new rent's status
    });
    console.log(`📝 Added next month rent ${newRent._id} to tenant ${tenantId} rentHistory`);

    return res
      .status(201)
      .json(ApiResponse.success("Next month's rent generated", newRent));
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
    const { tenantId } = req.params;

    // 1. Ensure current rent exists (and trigger backfill recursive logic)
    // This makes sure all historical rents are created up to "now"
    await ensureCurrentRent(tenantId, new Date());

    // ✅ FIX: For Postpaid tenants, check for unpaid previous rents first
    // Return oldest unpaid rent before creating/returning current period rent
    const tenantCheck = await Tenant.findById(tenantId).select("conditions flat").lean();
    const paymentMode = tenantCheck?.conditions?.paymentMode || "Postpaid";

    let rent;

    if (paymentMode === "Postpaid" && tenantCheck?.flat) {
      // Check for any unpaid Active rent (oldest first)
      // ✅ Postpaid: Show LATEST COMPLETED rent (Active & Ended)
      const now = new Date();
      const latestCompletedRent = await Rent.findOne({
        tenant: tenantId,
        flat: tenantCheck.flat,
        status: "Active",
        rentEndDate: { $lt: now } // Only past periods
      }).sort({ rentStartDate: -1 }); // Newest first

      if (latestCompletedRent) {
        // Found a completed rent (cumulative bill)
        rent = latestCompletedRent;
      } else {
        // Fallback
        rent = await ensureCurrentRent(tenantId, new Date());
      }
    } else {
      // Prepaid or no flat - use normal logic
      rent = await ensureCurrentRent(tenantId, new Date());
    }

    if (rent) {
      // 🛠️ SELF-HEALING (Response Level): Check if previousBalance is consistent
      // Calculate Arrears (Sum of remainingBalance of ALL prior active rents for this tenant/flat)
      const previousRents = await Rent.find({
        tenant: tenantId,
        flat: tenantCheck?.flat || rent.flat, // Use flat from tenant check or rent itself
        status: "Active",
        rentStartDate: { $lt: rent.rentStartDate },
      }).sort({ rentStartDate: 1 }); // ASC for First Principles Check

      let expectedPreviousBalance = 0;
      if (previousRents.length > 0) {
        expectedPreviousBalance = previousRents.reduce((sum, r) => sum + ((r.totalPayable || 0) - (r.totalPaid || 0)), 0);
      }

      const currentTotalPayable = (rent.baseRent || 0) + expectedPreviousBalance + (rent.maintenanceCharges || 0) + (rent.expenses || 0);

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
        const newTotalPayable = (rent.baseRent || 0) + expectedPreviousBalance + (rent.maintenanceCharges || 0) + (rent.expenses || 0);
        const remaining = newTotalPayable - (rent.totalPaid || 0);

        rent = await Rent.findByIdAndUpdate(rent._id, {
          baseRent: rent.baseRent,
          previousBalance: expectedPreviousBalance,
          totalPayable: newTotalPayable,
          remainingBalance: remaining,
          ...(remaining <= 0 && { paymentStatus: "Paid" }),
          ...(remaining > 0 && remaining < newTotalPayable && { paymentStatus: "Partially Paid" }),
          ...(remaining === newTotalPayable && { paymentStatus: "Pending" })
        }, { new: true });
      }
    }

    // 2. Fetch full details for calculation (Payment History & Other Rents)
    // We need all rent records to calculate dynamic arrears and carry forward
    const rentRecords = await Rent.find({ tenant: tenantId })
      .populate("payments", "carryForwardAmount")
      .lean();

    // ✅ CRITICAL FIX: Filter rents to ONLY include history for the CURRENT FLAT
    // This prevents debts/credits from a previous, unrelated flat assignment from bleeding into this one.
    const currentFlatRentRecords = rentRecords.filter(r => String(r.flat) === String(rent.flat));

    // 3. Fetch Tenant for Security Deposit
    const tenant = await Tenant.findById(tenantId).select("securityDeposit conditions").lean();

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

    // 1. Calculate Previous Arrears (Sum remainingBalance of OTHER Active rents)
    // ✅ CRITICAL FIX: Only include rents that started BEFORE the current rent
    const previousArrears = currentFlatRentRecords
      .filter(r => {
        if (r.status !== "Active") return false;
        if (r._id.toString() === rent._id.toString()) return false;
        // Strict date check: Arrears come from PAST rents only
        return new Date(r.rentStartDate) < new Date(rent.rentStartDate);
      })
      .reduce((sum, r) => sum + (r.remainingBalance || 0), 0);

    // 2. Calculate Available Advance (Carry Forward)
    // Sum carryForwardAmount from ALL payments in ALL *OTHER* rent Records
    // 🔥 FIX: Exclude current rent's payments because they are already counted in 'totalPaid'
    // Including them here would double-count the deduction (once in previousBalance, once in totalPaid)
    // ✅ FIX: Only include ACTIVE rents - Cancelled rents from previous assignments shouldn't leak carry forward
    const totalAdvanceAvailable = currentFlatRentRecords.reduce((total, r) => {
      if (r._id.toString() === rent._id.toString()) return total; // Skip current rent
      if (r.status !== "Active") return total; // ✅ Skip Cancelled/Archived rents

      const rPayments = r.payments || [];
      const rAdvance = rPayments.reduce((sum, p) => sum + (p.carryForwardAmount || 0), 0);
      return total + rAdvance;
    }, 0);

    // 3. Postpaid Hiding Logic
    let baseRentToCheck = rentData.baseRent || 0;
    let maintenanceToCheck = rentData.maintenanceCharges || 0; // ✅ Add this
    // ✅ POSTPAID Logic: Rent is hidden DURING the period, visible AFTER period ends
    // For period 7 Jan - 6 Feb: Hidden until Feb 6, Visible from Feb 7 onwards
    const nowISTCheck = moment().tz("Asia/Kolkata").startOf('day');
    // Parse YYYY-MM-DD from UTC to avoid 5.5h shift into next day
    const rentEndFormatted = moment.utc(rentData.rentEndDate).format("YYYY-MM-DD");
    const rentEndISTCheck = moment.tz(rentEndFormatted, "YYYY-MM-DD", "Asia/Kolkata").startOf('day');

    // Hidden if today is ON OR BEFORE the rent end date (Visible AFTER the end date)
    const isStillInPeriod = nowISTCheck.isSameOrBefore(rentEndISTCheck, 'day');

    let isRentHidden = false;
    if (paymentMode === "Postpaid" && isStillInPeriod) {
      isRentHidden = true;
      // Hide Rent Components
      baseRentToCheck = 0;
      maintenanceToCheck = 0;
    }

    // 4. Apply Advance deduction and consolidate into previousBalance
    // ✅ CONSOLIDATED: carryForwardBalance is now shown as NEGATIVE previousBalance
    // - Positive previousBalance: Amount owed from previous months
    // - Negative previousBalance: Credit/overpayment (e.g., -750 means ₹750 credit)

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

    // 🔥 FIX: Use dynamically calculated previousArrears instead of stored rentData.previousBalance
    // This ensures that if a past rent was updated (e.g. backdated expense added), the current bill reflects the new arrears immediately.
    const rawPreviousBalance = previousArrears;

    // Consolidate: previousBalance = rawPreviousBalance - totalAdvanceAvailable
    // If overpaid, this will be negative (credit)
    // Consolidate: previousBalance = rawPreviousBalance - totalAdvanceAvailable
    // If overpaid, this will be negative (credit)
    let finalPreviousBalance = rawPreviousBalance - totalAdvanceAvailable;

    // 🔥 FIX: Also deduct any surplus from CURRENT rent payment to reflect "Net Balance"
    // User wants to see: Arrears (120) - Current Surplus (320) = -200
    // Current Surplus = TotalPaid (446) - Current Charges (126)

    // Calculate Current Charges correctly
    // Note: expenses should be the dynamic ones, stored expenses might be stale if not paid
    // But for payment surplus logic, we should use what is *actually* payable for this month
    const currentCharges = (rentData.baseRent || 0) + (rentData.maintenanceCharges || 0) + (dynamicCurrentExpenses || 0);
    const currentPaid = rentData.totalPaid || 0;

    // Surplus is amount paid *beyond* current month's charges
    // This surplus conceptually goes towards clearing arrears first, then carry forward
    const currentRentSurplus = Math.max(0, currentPaid - currentCharges);

    if (currentRentSurplus > 0) {
      finalPreviousBalance -= currentRentSurplus;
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

    // Recalculate Totals from scratch (Components) to avoid double-counting
    // Total = Base + Maint + Expenses + Previous(Adjusted)
    const finalTotalPayable = Math.max(0, baseRentToCheck + maintenanceToCheck + (rentData.expenses || 0) + finalPreviousBalance);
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
            rentData.totalPayable = Math.max(0, dynamicCurrentExpenses + finalPreviousBalance);
            rentData.remainingBalance = Math.max(0, rentData.totalPayable - (rentData.totalPaid || 0));
          }
        } else {
          // expenseDiff < 0: dynamic expenses less than stored (e.g. one-time moved to previous period)
          if (!isRentHidden) {
            rentData.totalPayable = Math.max(0, (rentData.totalPayable || 0) + expenseDiff);
            rentData.remainingBalance = Math.max(0, rentData.totalPayable - (rentData.totalPaid || 0));
          } else {
            rentData.totalPayable = Math.max(0, dynamicCurrentExpenses + finalPreviousBalance);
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
    if (rentData.remainingBalance <= 0) {
      rentData.paymentStatus = "Paid";
      // Clear delay days if fully paid
      rentData.delayDays = 0;
    } else if (rentData.totalPaid > 0) {
      // If partial paid, ensure status reflects it (even if DB says Overdue/Pending)
      rentData.paymentStatus = "Partially Paid";
    }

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
    const { tenantId } = req.params;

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

export const rentController = {
  ensureCurrentRentHttp,
  addPayment,
  generateNextMonthRent,
  getCurrentRent,
  getPaymentMethods,
  triggerPendingRentReminder,
  getSharedFlatRentHistory,
  generateRentByMonth,
  listRentsByTenant,
};
