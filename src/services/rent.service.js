// services/rent.service.js
import moment from "moment-timezone";
import Rent from "../models/rent.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import Assignment from "../models/Assignment.model.js";

/**
 * 📆 Generate rent period with correct due date logic
 * - Prepaid: Due on rentStartDate (pay before living)
 * - Postpaid: Due on rentStartDate + 1 month (pay after living)
 */
function makePeriod(tenant, baseDate = new Date()) {
  const mode = tenant?.conditions?.paymentMode || "Postpaid";
  const m = moment(baseDate);
  const start = mode === "Prepaid"
    ? m.clone().add(1, "month").startOf("month")
    : m.clone().startOf("month");
  const end = start.clone().endOf("month");

  // Due date logic:
  // - Prepaid: Due on start date (pay in advance)
  // - Postpaid: Due on start + 1 month (pay after living)
  const due = mode === "Prepaid"
    ? start.toDate()
    : start.clone().add(1, "month").toDate();

  return {
    month: start.format("MMMM"),
    year: start.year(),
    rentStartDate: start.toDate(),
    rentEndDate: end.toDate(),
    rentDueDate: due,
  };
}

// creates next-month rent (idempotent) and carries forward remaining/advance
export async function generateNextForAssignment(assignmentId, baseDate = new Date()) {
  const assignment = await Assignment.findById(assignmentId).exec();
  if (!assignment || assignment.status !== "Active") return null;

  // Create a pseudo-tenant object for makePeriod to read conditions
  const tenantForPeriod = {
    conditions: assignment.conditions,
    leaseStart: assignment.leaseStart,
  };

  // figure the *next* period start based on payment mode
  const currentPeriod = makePeriod(tenantForPeriod, baseDate);
  const nextStart = moment(currentPeriod.rentStartDate).add(1, "month").toDate();
  const nextPeriod = makePeriod(tenantForPeriod, nextStart);

  // last month's rent doc (to know carry forward)
  const lastMonth = moment(nextStart).subtract(1, "month");
  const lastMonthName = lastMonth.format("MMMM");
  const lastYear = lastMonth.year();

  const lastRent = await Rent.findOne({
    tenant: assignment.tenant,
    flat: assignment.flat,
    month: lastMonthName,
    year: lastYear,
  });

  // idempotent: do nothing if already exists
  let nextRent = await Rent.findOne({
    tenant: assignment.tenant,
    flat: assignment.flat,
    month: nextPeriod.month,
    year: nextPeriod.year,
  });
  if (nextRent) return nextRent;

  // compute carry forward (unpaid becomes previousBalance; overpay becomes advance)
  let carryPrev = 0;
  let carryAdvance = 0;

  if (lastRent) {
    const diff = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
    if (diff > 0) carryPrev = diff;            // unpaid → previousBalance
    if (diff < 0) carryAdvance = Math.abs(diff); // overpaid → advance to subtract from next
  }

  // create next doc
  nextRent = await Rent.create({
    tenant: assignment.tenant,
    flat: assignment.flat,
    building: assignment.building,
    owner: assignment.owner,
    manager: assignment.manager || null,
    assignment: assignment._id,
    ...nextPeriod,
    baseRent: assignment.rentAmount,
    previousBalance: carryPrev,
    expenses: 0,
    totalPaid: 0,
    totalPayable: 0,
    remainingBalance: 0,
    paymentStatus: "Pending",
  });

  // if there is advance, reduce payable by recording an internal “advance adjustment”
  if (carryAdvance > 0) {
    // we don’t create a Payment doc here; just reduce remaining by simulating a paid amount
    nextRent.totalPaid += carryAdvance;
    // pre-save hook will recompute totals/status
    await nextRent.save();
  }

  return nextRent;
}

// convenience: generate next for all active assignments
export async function generateNextForAllActiveAssignments() {
  const assignments = await Assignment.find({ status: "Active" }).select("_id tenant").lean();
  const results = [];
  for (const a of assignments) {
    try {
      const doc = await generateNextForAssignment(a._id);
      if (doc) results.push({ assignmentId: a._id, tenantId: a.tenant, month: doc.month, year: doc.year });
    } catch (e) {
      results.push({ assignmentId: a._id, tenantId: a.tenant, error: e.message });
    }
  }
  return results;
}

/**
 * 🗓️ Generate rent period based on tenant's rentStartDate
 * Creates a period that starts on the same day each month
 * Example: If rentStartDate is 10th, period is 10th to 9th of next month
 * 
 * Due date logic:
 * - Prepaid: Due on period start date
 * - Postpaid: Due on period start + 1 month
 */
function makePeriodFromRentStartDate(assignment, today = new Date()) {
  const rentStartDate = assignment?.conditions?.rentStartDate;
  const paymentMode = assignment?.conditions?.paymentMode || "Postpaid";

  if (!rentStartDate) {
    throw new Error("Tenant rentStartDate not found in conditions");
  }

  // Use IST so period is built for the correct calendar day (e.g. 14th in India)
  const todayMoment = moment(today).tz("Asia/Kolkata");

  // Period starts today (which should be the rent start day)
  // e.g., if today is June 10, period starts June 10
  const periodStart = todayMoment.clone().startOf("day");

  // Period ends on the same day next month minus 1 day
  // e.g., June 10 -> July 9 (end of day)
  const periodEnd = periodStart.clone().add(1, "month").subtract(1, "day").endOf("day");

  // Due date logic:
  // - Prepaid: Due on period start date
  // - Postpaid: Due on period start + 1 month
  const dueDate = paymentMode === "Prepaid"
    ? periodStart.toDate()
    : periodStart.clone().add(1, "month").toDate();

  return {
    month: periodStart.format("MMMM"),
    year: periodStart.year(),
    rentStartDate: periodStart.toDate(),
    rentEndDate: periodEnd.toDate(),
    rentDueDate: dueDate,
  };
}

/**
 * 🗓️ Generate next rent for tenant based on their rentStartDate
 * This function creates rent when the tenant's rent cycle renews (e.g., 10th of each month)
 */
export async function generateRentForAssignmentByCycle(assignmentId, today = new Date()) {
  const assignment = await Assignment.findById(assignmentId).exec();
  if (!assignment || assignment.status !== "Active") return null;

  const rentStartDate = assignment?.conditions?.rentStartDate;
  if (!rentStartDate) {
    console.warn(`⚠️ Assignment ${assignmentId} has no rentStartDate, skipping rent generation`);
    return null;
  }

  // Use IST so cron at 00:15 AM IST matches the correct calendar day (e.g. 14th)
  const todayMoment = moment(today).tz("Asia/Kolkata");
  const rentStartMoment = moment(rentStartDate).tz("Asia/Kolkata");
  const rentDay = rentStartMoment.date(); // e.g., 10

  // Check if today matches the tenant's rent start day (in IST)
  if (todayMoment.date() !== rentDay) {
    return null; // Not this tenant's renewal day
  }

  // Generate the period for this cycle
  const period = makePeriodFromRentStartDate(assignment, today);

  // Check if rent for this period already exists (idempotent)
  const existingRent = await Rent.findOne({
    tenant: assignment.tenant,
    flat: assignment.flat,
    month: period.month,
    year: period.year,
  });
  if (existingRent) {
    console.log(`✅ Rent already exists for assignment ${assignmentId} - ${period.month} ${period.year}`);
    return existingRent;
  }

  // Find the most recent previous rent period (to carry forward balance/advance)
  // Look for the most recent rent record before this period's start date
  const lastRent = await Rent.findOne({
    tenant: assignment.tenant,
    flat: assignment.flat,
    rentStartDate: {
      $lt: period.rentStartDate, // Any rent before the current period start
    },
  }).sort({ rentStartDate: -1 }); // Get the most recent one

  // Compute carry forward
  let carryPrev = 0;
  let carryAdvance = 0;
  if (lastRent) {
    const diff = (lastRent.totalPayable || 0) - (lastRent.totalPaid || 0);
    if (diff > 0) carryPrev = diff; // unpaid → previousBalance
    if (diff < 0) carryAdvance = Math.abs(diff); // overpaid → advance
  }

  // Create new rent document
  const newRent = await Rent.create({
    tenant: assignment.tenant,
    flat: assignment.flat,
    building: assignment.building,
    owner: assignment.owner,
    manager: assignment.manager || null,
    assignment: assignment._id,
    ...period,
    baseRent: assignment.rentAmount,
    previousBalance: carryPrev,
    expenses: 0,
    totalPaid: 0,
    totalPayable: 0,
    remainingBalance: 0,
    paymentStatus: "Pending",
  });

  // Apply advance if any
  if (carryAdvance > 0) {
    newRent.totalPaid += carryAdvance;
    await newRent.save();
  }

  return newRent;
}

/**
 * 🗓️ Generate rent for all tenants whose cycle renews today
 * Runs daily and checks which tenants have their rentStartDate day matching today
 */
export async function generateRentForAssignmentsDueToday(today = new Date()) {
  // Use IST so cron at 00:15 AM IST matches the correct calendar day
  const todayMoment = moment(today).tz("Asia/Kolkata");
  const todayDay = todayMoment.date(); // e.g., 10

  // Find all active assignments
  const assignments = await Assignment.find({
    status: "Active",
    "conditions.rentStartDate": { $exists: true, $ne: null }
  }).select("_id tenant conditions.rentStartDate").lean();

  const results = [];

  for (const assignment of assignments) {
    try {
      const rentStartDate = assignment.conditions?.rentStartDate;
      if (!rentStartDate) continue;

      const rentStartMoment = moment(rentStartDate).tz("Asia/Kolkata");
      const rentDay = rentStartMoment.date();

      // Only process assignments whose rent day matches today
      if (rentDay === todayDay) {
        const doc = await generateRentForAssignmentByCycle(assignment._id, today);
        if (doc) {
          results.push({
            assignmentId: assignment._id,
            tenantId: assignment.tenant,
            month: doc.month,
            year: doc.year,
            status: "generated"
          });
        }
      }
    } catch (e) {
      results.push({
        assignmentId: assignment._id,
        tenantId: assignment.tenant,
        error: e.message,
        status: "failed"
      });
    }
  }

  return results;
}

/**
 * 🗓️ Returns assignment IDs whose rent cycle renews today (IST).
 * Used by cron to call ensureCurrentRent so new period is created with full rent-increase logic.
 */
export async function getAssignmentsDueForRentToday(today = new Date()) {
  const todayMoment = moment(today).tz("Asia/Kolkata");
  const todayDay = todayMoment.date();

  const assignments = await Assignment.find({
    status: "Active",
    "conditions.rentStartDate": { $exists: true, $ne: null }
  }).select("_id tenant conditions.rentStartDate").lean();

  const dues = [];
  for (const assignment of assignments) {
    const rentStartDate = assignment.conditions?.rentStartDate;
    if (!rentStartDate) continue;
    const rentDay = moment(rentStartDate).tz("Asia/Kolkata").date();
    if (rentDay === todayDay) dues.push({ tenantId: assignment.tenant, assignmentId: assignment._id });
  }
  return dues;
}
