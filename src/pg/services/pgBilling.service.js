import pgRepository from "../repository/pg.repository.js";
import { calculateRentPeriod, getDaysCountInclusive } from "../utils/pgHelper.js";
import PgBill from "../model/PgBill.model.js";
import PgExpense from "../model/PgExpense.model.js";
import PgLeaveRequest from "../model/PgLeaveRequest.model.js";
import PgPayment from "../model/PgPayment.model.js";
import moment from "moment-timezone";
import mongoose from "mongoose";

/**
 * Automates bill generation for all active check-ins whose billing cycles are starting soon (in 3-5 days)
 * Runs daily via cron.
 *
 * @returns {Promise<object>} - Array of generated bills details
 */
const generateCycleBills = async () => {
  const tz = "Asia/Kolkata";
  const today = moment().tz(tz).startOf("day");

  // 1️⃣ Find all active check-ins
  const activeCheckIns = await pgRepository.findActiveCheckInsInBuilding(); // Fetches all active check-ins in database if no building is passed
  const generatedBills = [];

  for (const checkIn of activeCheckIns) {
    try {
      // 2️⃣ Find the latest bill generated for this check-in
      const bills = await pgRepository.findBillsByCheckIn(checkIn._id);
      if (bills.length === 0) {
        // Should not happen as confirmCheckIn creates the first bill, but fallback just in case
        continue;
      }

      const latestBill = bills[0]; // Ordered by rentStartDate desc
      const nextCycleStart = moment(latestBill.rentEndDate).tz(tz).add(1, "second").startOf("day");

      // 3️⃣ Verify if today is at most 5 days before the next cycle start date (or is in the past/overdue)
      const daysRemaining = nextCycleStart.diff(today, "days");

      if (daysRemaining <= 5) {
        // Check if we have already generated a bill for this next cycle to avoid duplicates
        const alreadyExists = await PgBill.findOne({
          pgCheckIn: checkIn._id,
          rentStartDate: nextCycleStart.toDate()
        });

        if (alreadyExists) continue;

        // 4️⃣ Compute next cycle dates
        const period = calculateRentPeriod(checkIn.checkInDate, nextCycleStart.toDate(), checkIn.rentDueDay);

        // Apply scheduled updates if due for this next cycle
        if (checkIn.pendingUpdates && checkIn.pendingUpdates.effectiveDate) {
          const effectiveDate = moment(checkIn.pendingUpdates.effectiveDate).tz(tz).startOf("day");
          if (nextCycleStart.isSameOrAfter(effectiveDate)) {
            // Apply scheduled Room Change if present
            if (checkIn.pendingUpdates.pgRoom && checkIn.pendingUpdates.pgBed) {
              const fromBedId = checkIn.pgBed._id || checkIn.pgBed;
              const toBedId = checkIn.pendingUpdates.pgBed;

              const fromBed = await pgRepository.findBedById(fromBedId);
              const toBed = await pgRepository.findBedById(toBedId);
              const fromRoom = await pgRepository.findRoomById(checkIn.pgRoom._id || checkIn.pgRoom);
              const toRoom = await pgRepository.findRoomById(checkIn.pendingUpdates.pgRoom);

              if (toBed && toBed.status === "Available") {
                // Release old bed
                if (fromBed) {
                  fromBed.status = "Available";
                  fromBed.currentTenant = null;
                  fromBed.currentCheckIn = null;
                  await pgRepository.saveDoc(fromBed);
                }

                // Occupy new bed
                toBed.status = "Occupied";
                toBed.currentTenant = checkIn.tenant._id || checkIn.tenant;
                toBed.currentCheckIn = checkIn._id;
                await pgRepository.saveDoc(toBed);

                const oldRent = checkIn.rentAmount;
                const oldBuildingId = checkIn.pgBuilding._id || checkIn.pgBuilding;
                const oldRoomId = checkIn.pgRoom._id || checkIn.pgRoom;
                const oldBedId = checkIn.pgBed._id || checkIn.pgBed;

                // Update checkIn references
                checkIn.pgBuilding = toBed.pgBuilding._id || toBed.pgBuilding;
                checkIn.pgRoom = toBed.pgRoom._id || toBed.pgRoom;
                checkIn.pgBed = toBed._id;

                // Log the Room Change
                await pgRepository.createRoomChange({
                  tenant: checkIn.tenant._id || checkIn.tenant,
                  pgCheckIn: checkIn._id,
                  fromBuilding: oldBuildingId,
                  toBuilding: toBed.pgBuilding._id || toBed.pgBuilding,
                  fromRoom: oldRoomId,
                  toRoom: toBed.pgRoom._id || toBed.pgRoom,
                  fromBed: oldBedId,
                  toBed: toBed._id,
                  fromRent: oldRent,
                  toRent: checkIn.pendingUpdates.rentAmount || (toRoom ? toRoom.baseRentPerBed : 0),
                  fromSharingCapacity: fromRoom ? fromRoom.sharingCapacity : 0,
                  toSharingCapacity: toRoom ? toRoom.sharingCapacity : 0,
                  fromRoomType: fromRoom ? fromRoom.roomType : "Non-AC",
                  toRoomType: toRoom ? toRoom.roomType : "Non-AC",
                  reason: "Scheduled room change applied at cycle end",
                  changedBy: checkIn.tenant._id || checkIn.tenant
                });
              }
            }

            if (checkIn.pendingUpdates.rentAmount !== undefined && checkIn.pendingUpdates.rentAmount !== null) {
              checkIn.rentAmount = checkIn.pendingUpdates.rentAmount;
            }
            if (checkIn.pendingUpdates.securityDepositPaid !== undefined && checkIn.pendingUpdates.securityDepositPaid !== null) {
              checkIn.securityDepositPaid = checkIn.pendingUpdates.securityDepositPaid;
            }
            if (checkIn.pendingUpdates.bedAmenities && checkIn.pendingUpdates.bedAmenities.length > 0) {
              const bedId = checkIn.pgBed._id || checkIn.pgBed;
              const bed = await pgRepository.findBedById(bedId);
              if (bed) {
                bed.bedAmenities = checkIn.pendingUpdates.bedAmenities;
                await pgRepository.saveDoc(bed);
              }
            }
            checkIn.pendingUpdates = null;
            await pgRepository.saveDoc(checkIn);
          }
        }

        // 5️⃣ Base Rent and Add-ons
        const baseRent = checkIn.rentAmount;
        let foodCharges = 0;
        let otherCharges = 0; // laundry

        if (checkIn.addOns && checkIn.addOns.food && checkIn.addOns.food.enabled) {
          foodCharges = checkIn.addOns.food.monthlyCharges || 0;
        }

        if (checkIn.addOns && checkIn.addOns.laundry && checkIn.addOns.laundry.enabled) {
          otherCharges = checkIn.addOns.laundry.monthlyCharges || 0;
        }

        // 6️⃣ Carry-Forward Balance (Dues or Credits)
        // carryOver = (previousBill.totalPayable - previousBill.totalPaid) - leftoverCredit
        const charges = latestBill.baseRent + latestBill.foodCharges + latestBill.electricityCharges + 
                        latestBill.otherCharges + latestBill.expenseCharges + latestBill.previousBalance;
        const leftoverCredit = Math.max(0, latestBill.discountAmount - charges);
        const previousBalance = (latestBill.totalPayable - latestBill.totalPaid) - leftoverCredit;

        // 7️⃣ Fetch Approved Unapplied Leaves for this cycle
        const approvedLeaves = await pgRepository.findApprovedUnappliedLeaves(checkIn._id);
        let discountAmount = 0;
        approvedLeaves.forEach((leave) => {
          discountAmount += leave.leaveDiscountAmount || 0;
        });

        // 8️⃣ Fetch Unpaid Expenses logged that do not belong to any bill yet
        const unpaidExpenses = await pgRepository.findUnpaidExpensesForCheckIn(checkIn._id);

        // Fetch recurring templates for this check-in
        const recurringExpenses = await PgExpense.find({
          pgCheckIn: checkIn._id,
          isRecurring: true
        });

        let expenseCharges = 0;
        unpaidExpenses.forEach((exp) => {
          expenseCharges += exp.amount || 0;
        });
        recurringExpenses.forEach((exp) => {
          expenseCharges += exp.amount || 0;
        });

        // 9️⃣ Calculate Total Payable
        const totalPayable = Math.max(
          0,
          baseRent + foodCharges + otherCharges + expenseCharges + previousBalance - discountAmount
        );

        // 🔟 Create PgBill
        const nextBill = await pgRepository.createBill({
          pgCheckIn: checkIn._id,
          tenant: checkIn.tenant._id,
          pgBuilding: checkIn.pgBuilding._id,
          pgRoom: checkIn.pgRoom._id,
          pgBed: checkIn.pgBed._id,
          month: period.month,
          year: period.year,
          rentStartDate: period.rentStartDate,
          rentEndDate: period.rentEndDate,
          dueDate: period.dueDate,
          baseRent,
          foodCharges,
          electricityCharges: 0,
          otherCharges, // Laundry charges added here
          expenseCharges,
          previousBalance,
          discountAmount,
          totalPayable,
          totalPaid: 0,
          status: "Pending"
        });

        // Mark leaves as applied and link to the new bill
        if (approvedLeaves.length > 0) {
          await PgLeaveRequest.updateMany(
            { _id: { $in: approvedLeaves.map(l => l._id) } },
            { $set: { leaveDiscountApplied: true } }
          );
        }

        // Link unpaid expenses to the new bill
        if (unpaidExpenses.length > 0) {
          await PgExpense.updateMany(
            { _id: { $in: unpaidExpenses.map(e => e._id) } },
            { $set: { pgBill: nextBill._id } }
          );
        }

        // Generate concrete instances for active recurring templates
        for (const reqExp of recurringExpenses) {
          await PgExpense.create({
            pgCheckIn: checkIn._id,
            pgBuilding: checkIn.pgBuilding._id || null,
            pgRoom: checkIn.pgRoom._id || null,
            pgBed: checkIn.pgBed._id || null,
            expenseType: reqExp.expenseType,
            amount: reqExp.amount,
            description: reqExp.description,
            isRecurring: false,
            status: "Unpaid",
            dateLogged: new Date(),
            pgBill: nextBill._id
          });
        }

        generatedBills.push(nextBill);
      }
    } catch (err) {
      console.error(`❌ Billing generation failed for CheckIn ${checkIn._id}:`, err);
    }
  }

  return {
    count: generatedBills.length,
    bills: generatedBills
  };
};

/**
 * Real-time integration of a new PgExpense into an active Pending or Partially Paid PgBill
 *
 * @param {string} expenseId - Newly logged PgExpense ID
 * @returns {Promise<object|null>} - Updated PgBill if applied, null otherwise
 */
const integrateNewExpense = async (expenseId) => {
  const expense = await pgRepository.findExpenseById(expenseId);
  if (!expense || expense.status !== "Unpaid") return null;

  const checkIn = await pgRepository.findCheckInById(expense.pgCheckIn);
  if (!checkIn) return null;

  // Find all bills for this check-in, sorted by rentStartDate desc (newest first)
  const bills = await pgRepository.findBillsByCheckIn(checkIn._id);
  if (bills.length === 0) return null;

  const latestBill = bills[0];

  // If the latest bill is NOT paid, we add it to the latest bill (current month bill)
  if (latestBill.status !== "Paid") {
    if (expense.isRecurring) {
      // Create concrete, non-recurring instance and link it to the latest bill.
      // The master template remains with pgBill: null.
      const concreteExpense = await PgExpense.create({
        pgCheckIn: expense.pgCheckIn,
        pgBuilding: expense.pgBuilding || null,
        pgRoom: expense.pgRoom || null,
        pgBed: expense.pgBed || null,
        expenseType: expense.expenseType,
        amount: expense.amount,
        description: expense.description,
        isRecurring: false,
        status: "Unpaid",
        dateLogged: new Date(),
        pgBill: latestBill._id
      });

      latestBill.expenseCharges += concreteExpense.amount;
      latestBill.totalPayable = Math.max(
        0,
        latestBill.baseRent + latestBill.foodCharges + latestBill.electricityCharges + 
        latestBill.otherCharges + latestBill.expenseCharges + latestBill.previousBalance - 
        latestBill.discountAmount
      );
      await pgRepository.saveDoc(latestBill);
      return latestBill;
    } else {
      latestBill.expenseCharges += expense.amount;
      latestBill.totalPayable = Math.max(
        0,
        latestBill.baseRent + latestBill.foodCharges + latestBill.electricityCharges + 
        latestBill.otherCharges + latestBill.expenseCharges + latestBill.previousBalance - 
        latestBill.discountAmount
      );
      await pgRepository.saveDoc(latestBill);

      expense.pgBill = latestBill._id;
      // Status stays "Unpaid"
      await pgRepository.saveDoc(expense);
      return latestBill;
    }
  }

  return null;
};

/**
 * Retrieve security deposit details and payments for a check-in
 *
 * @param {string} checkInId
 * @param {object} user
 * @param {string} userType
 * @returns {Promise<object>}
 */
const getSecurityDepositDetails = async (checkInId, user, userType) => {
  // Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(checkInId)) {
    const err = new Error("Invalid Check-In ID.");
    err.statusCode = 400;
    throw err;
  }

  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) {
    const err = new Error("Check-in record not found.");
    err.statusCode = 404;
    throw err;
  }

  // Verify access: owner, manager, admin, or associated tenant
  let hasAccess = false;
  if (userType === "owner") {
    hasAccess = checkIn.pgBuilding.owner.toString() === user._id.toString();
  } else if (userType === "manager") {
    hasAccess = checkIn.pgBuilding.manager && checkIn.pgBuilding.manager.toString() === user._id.toString();
  } else if (userType === "admin") {
    hasAccess = true;
  } else if (userType === "tenant" || userType === "Tenant") {
    hasAccess = checkIn.tenant._id.toString() === user._id.toString();
  }

  if (!hasAccess) {
    const err = new Error("Access Denied. You do not have permission to view these details.");
    err.statusCode = 403;
    throw err;
  }

  // Get all payments of type "Security Deposit" for this check-in
  const payments = await PgPayment.find({
    pgCheckIn: checkInId,
    paymentType: "Security Deposit"
  }).sort({ paymentDate: -1 });

  // Calculate deposit details
  const total = (checkIn.securityDepositPaid !== null && checkIn.securityDepositPaid !== undefined)
    ? checkIn.securityDepositPaid
    : (checkIn.pgRoom?.securityDepositPerBed || 0);
  const paid = payments.reduce((sum, p) => sum + p.amount, 0);
  const remaining = Math.max(0, total - paid);

  let status = "Pending";
  if (paid >= total) {
    status = "Paid";
  } else if (paid > 0) {
    status = "Partially Paid";
  }

  return {
    total,
    paid,
    remaining,
    status,
    payments
  };
};

/**
 * Retrieve current rent bill details, approved leave status, and expenses for a check-in
 *
 * @param {string} checkInId
 * @param {object} user
 * @param {string} userType
 * @returns {Promise<object>}
 */
const getCurrentPgRent = async (checkInId, user, userType) => {
  // Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(checkInId)) {
    const err = new Error("Invalid Check-In ID.");
    err.statusCode = 400;
    throw err;
  }

  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) {
    const err = new Error("Check-in record not found.");
    err.statusCode = 404;
    throw err;
  }

  // Verify access: owner, manager, admin, or associated tenant
  let hasAccess = false;
  if (userType === "owner") {
    hasAccess = checkIn.pgBuilding.owner.toString() === user._id.toString();
  } else if (userType === "manager") {
    hasAccess = checkIn.pgBuilding.manager && checkIn.pgBuilding.manager.toString() === user._id.toString();
  } else if (userType === "admin") {
    hasAccess = true;
  } else if (userType === "tenant" || userType === "Tenant") {
    hasAccess = checkIn.tenant._id.toString() === user._id.toString();
  }

  if (!hasAccess) {
    const err = new Error("Access Denied. You do not have permission to view these details.");
    err.statusCode = 403;
    throw err;
  }

  const today = new Date();

  // Find the monthly bill covering today's date
  let bill = await PgBill.findOne({
    pgCheckIn: checkInId,
    rentStartDate: { $lte: today },
    rentEndDate: { $gte: today }
  });

  // Fallback: If no bill covers today's date, return the latest generated bill
  if (!bill) {
    bill = await PgBill.findOne({ pgCheckIn: checkInId })
      .sort({ rentStartDate: -1 });
  }

  if (!bill) {
    const err = new Error("No bills found for this check-in.");
    err.statusCode = 404;
    throw err;
  }

  // Check if leave request is approved for this month's bill period
  const leave = await PgLeaveRequest.findOne({
    pgCheckIn: checkInId,
    status: "Approved",
    $or: [
      { startDate: { $gte: bill.rentStartDate, $lte: bill.rentEndDate } },
      { endDate: { $gte: bill.rentStartDate, $lte: bill.rentEndDate } }
    ]
  });

  const toIST = (date) => (date ? moment(date).tz("Asia/Kolkata").toISOString(true) : null);

  const isLeaveApproved = !!leave;
  const leaveStartDate = leave ? toIST(leave.startDate) : null;
  const leaveEndDate = leave ? toIST(leave.endDate) : null;

  // Retrieve expenses list for that month
  const expenses = await PgExpense.find({ pgBill: bill._id });

  // Retrieve payments list for that month
  const payments = await PgPayment.find({ pgBill: bill._id }).lean();

  const remainingBalance = Math.max(0, bill.totalPayable - bill.totalPaid);

  return {
    _id: bill._id,
    pgCheckIn: bill.pgCheckIn,
    month: bill.month,
    year: bill.year,
    rentStartDate: toIST(bill.rentStartDate),
    rentEndDate: toIST(bill.rentEndDate),
    dueDate: toIST(bill.dueDate),
    baseRent: bill.baseRent,
    foodCharges: bill.foodCharges,
    electricityCharges: bill.electricityCharges,
    otherCharges: bill.otherCharges,
    expenseCharges: bill.expenseCharges,
    previousBalance: bill.previousBalance,
    discountAmount: bill.discountAmount,
    totalPayable: bill.totalPayable,
    totalPaid: bill.totalPaid,
    status: bill.status,
    createdAt: toIST(bill.createdAt),
    updatedAt: toIST(bill.updatedAt),
    __v: bill.__v,
    remainingBalance,
    isLeaveApproved,
    leaveStartDate,
    leaveEndDate,
    expenses,
    payments
  };
};

/**
 * Retrieve all payment list for a check-in by checkInId
 *
 * @param {string} checkInId
 * @param {object} user
 * @param {string} userType
 * @returns {Promise<object>}
 */
const getPaymentsByCheckIn = async (checkInId, query = {}, user, userType) => {
  if (!mongoose.Types.ObjectId.isValid(checkInId)) {
    const err = new Error("Invalid Check-In ID.");
    err.statusCode = 400;
    throw err;
  }

  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) {
    const err = new Error("Check-in record not found.");
    err.statusCode = 404;
    throw err;
  }

  // Verify access: owner, manager, admin, or associated tenant
  let hasAccess = false;
  if (userType === "owner") {
    hasAccess = checkIn.pgBuilding.owner.toString() === user._id.toString();
  } else if (userType === "manager") {
    hasAccess = checkIn.pgBuilding.manager && checkIn.pgBuilding.manager.toString() === user._id.toString();
  } else if (userType === "admin") {
    hasAccess = true;
  } else if (userType === "tenant" || userType === "Tenant") {
    hasAccess = checkIn.tenant._id.toString() === user._id.toString();
  }

  if (!hasAccess) {
    const err = new Error("Access Denied. You do not have permission to view these details.");
    err.statusCode = 403;
    throw err;
  }

  const { page = 1, limit = 10 } = query;
  const result = await pgRepository.findDetailedPaymentsByCheckIn(checkInId, { page, limit });

  return {
    list: result.payments,
    meta: {
      checkInId: checkIn._id,
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: result.totalPages,
      totalPaidAmount: result.totalPaidAmount
    }
  };
};

export const pgBillingService = {
  generateCycleBills,
  integrateNewExpense,
  getSecurityDepositDetails,
  getCurrentPgRent,
  getPaymentsByCheckIn
};

export default pgBillingService;
