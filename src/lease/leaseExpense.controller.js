/**
 * 🧾 Lease Expense Controller
 * Handles Add / Get / Pay / Delete of expenses on a Lease Agreement.
 *
 * Behaviour:
 * - maintenanceIncluded: false → Standalone expense, pay anytime, no late fees.
 * - maintenanceIncluded: true  → Expense is merged into the monthly MaintenancePayment.
 */

import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import ApiError from "../utils/ApiError.js";
import moment from "moment-timezone";
import { LeaseExpense } from "./LeaseExpense.model.js";
import { MaintenancePayment } from "./LeasePayment.model.js";
import { LeaseAgreement } from "./LeaseAgreement.model.js";

const IST = "Asia/Kolkata";

// =============================================
//  HELPERS
// =============================================

const ensureActiveLeaseAccess = async (leaseId, user, roleKey) => {
  const lease = await LeaseAgreement.findById(leaseId);
  if (!lease) throw new ApiError(404, "Lease agreement not found.");
  if (lease.status !== "Active") throw new ApiError(400, "Lease is not active.");

  if (roleKey === "owner" && lease.owner.toString() !== user._id.toString()) {
    throw new ApiError(403, "Access denied.");
  }
  if (roleKey === "manager" && (!lease.manager || lease.manager.toString() !== user._id.toString())) {
    throw new ApiError(403, "Access denied.");
  }
  return lease;
};

// =============================================
//  ADD EXPENSE
// =============================================

/**
 * POST /lease/expense/add
 * Add a new expense to a lease.
 * Body: { leaseId, serviceType, amount, remark, addEveryMonth, expenseDate }
 */
export const addLeaseExpense = asyncHandler(async (req, res) => {
  const roleKey = String(req.userType || req.user?.role || "").toLowerCase();
  const { leaseId, serviceType, amount, remark, addEveryMonth = false, expenseDate } = req.body;

  if (!leaseId) throw new ApiError(400, "leaseId is required.");
  if (!serviceType) throw new ApiError(400, "serviceType is required.");
  if (!amount || amount <= 0) throw new ApiError(400, "Amount must be greater than 0.");

  const lease = await ensureActiveLeaseAccess(leaseId, req.user, roleKey);
  const now = moment.tz(IST);
  const startDay = moment.tz(lease.leaseStartDate, IST).date();

  // -----------------------------------------------
  // Parse expenseDate (supports ISO, YYYY-MM-DD, DD-MM-YYYY)
  // -----------------------------------------------
  let parsedDate = now.clone();
  if (expenseDate) {
    let validDate = moment.tz(expenseDate, IST);

    // If invalid, try DD-MM-YYYY
    if (!validDate.isValid()) {
      const parts = String(expenseDate).split(/[-/]/);
      if (parts.length === 3) {
        const day = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const year = parseInt(parts[2], 10);
        validDate = moment.tz(new Date(year, month, day), IST);
      }
    }

    if (!validDate.isValid()) {
      throw new ApiError(400, "Invalid expenseDate format. Use YYYY-MM-DD or DD-MM-YYYY.");
    }
    parsedDate = validDate;
  }

  const expenseMonth = parsedDate.format("MMM");
  const expenseYear = parsedDate.year();

  // Create the expense record
  const expense = await LeaseExpense.create({
    leaseAgreement: lease._id,
    tenant: lease.tenant,
    flat: lease.flat,
    owner: lease.owner,
    manager: lease.manager || null,
    serviceType,
    amount,
    remark: remark || "",
    addEveryMonth: !!addEveryMonth,
    recurringDay: addEveryMonth ? startDay : null,
    month: expenseMonth,
    year: expenseYear,
    expenseDate: parsedDate.toDate(),
    status: lease.terms?.maintenanceIncluded ? "Merged" : "Pending",
    createdBy: roleKey === "owner" ? "Owner" : "Manager",
  });

  // If maintenanceIncluded: true → merge into the target month's MaintenancePayment
  if (lease.terms?.maintenanceIncluded) {
    const maintenancePayment = await MaintenancePayment.findOne({
      leaseAgreement: lease._id,
      month: expenseMonth,
      year: expenseYear,
      status: { $nin: ["Paid", "Late Paid"] },
    });

    if (maintenancePayment) {
      maintenancePayment.expenses.push(expense._id);
      maintenancePayment.expensesTotal = (maintenancePayment.expensesTotal || 0) + amount;
      // pre-save hook auto-recalculates totalPayable
      expense.linkedMaintenancePayment = maintenancePayment._id;
      await maintenancePayment.save();
      await expense.save();
    }
  }

  return res.status(201).json(
    ApiResponse.success(expense, "Expense added successfully.")
  );
});

// =============================================
//  GET EXPENSES FOR A LEASE
// =============================================

/**
 * GET /lease/:id/expenses
 * Get all expenses for a lease (supports ?month=May&year=2026 filters)
 */
export const getLeaseExpenses = asyncHandler(async (req, res) => {
  const { id: leaseId } = req.params;
  const { month, year, status } = req.query;

  const SHORT_MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const FULL_MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];

  // Parse month: accept number (1-12) or name ("May", "Jun", "June", etc.)
  let shortMonth = null;
  let fullMonth = null;
  if (month) {
    const monthNum = parseInt(month, 10);
    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      shortMonth = SHORT_MONTHS[monthNum - 1];
      fullMonth = FULL_MONTHS[monthNum - 1];
    } else {
      // Try matching as short name first, then full name
      const idx = SHORT_MONTHS.findIndex(m => m.toLowerCase() === month.toLowerCase());
      if (idx !== -1) {
        shortMonth = SHORT_MONTHS[idx];
        fullMonth = FULL_MONTHS[idx];
      } else {
        const idx2 = FULL_MONTHS.findIndex(m => m.toLowerCase() === month.toLowerCase());
        if (idx2 !== -1) {
          shortMonth = SHORT_MONTHS[idx2];
          fullMonth = FULL_MONTHS[idx2];
        } else {
          // Fallback: use as-is
          shortMonth = month;
          fullMonth = month;
        }
      }
    }
  }

  const yearNum = year ? Number(year) : null;

  let filter = { leaseAgreement: leaseId };

  if (shortMonth && yearNum) {
    // Fetch expenses for the target month (short or full name) OR recurring expenses
    filter.$or = [
      { month: { $in: [shortMonth, fullMonth] }, year: yearNum },
      { addEveryMonth: true },
    ];
  } else if (shortMonth) {
    filter.$or = [
      { month: { $in: [shortMonth, fullMonth] } },
      { addEveryMonth: true },
    ];
  } else if (yearNum) {
    filter.$or = [
      { year: yearNum },
      { addEveryMonth: true },
    ];
  }

  if (status) filter.status = status;

  const expenses = await LeaseExpense.find(filter).sort({ expenseDate: -1 }).lean();

  const totalExpenses = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const totalPaid = expenses
    .filter(e => e.status === "Paid")
    .reduce((sum, e) => sum + (e.amount || 0), 0);
  const totalRemaining = expenses
    .filter(e => e.status !== "Paid")
    .reduce((sum, e) => sum + (e.amount || 0), 0);

  return res.status(200).json(
    ApiResponse.success(
      {
        expenses,
        total: totalExpenses,
        totalPaid,
        totalRemaining,
      },
      "Expenses fetched successfully."
    )
  );
});

// =============================================
//  PAY A STANDALONE EXPENSE
// =============================================

/**
 * PATCH /lease/expense/:expenseId/pay
 * Mark a standalone expense (maintenanceIncluded: false) as Paid.
 * Body: { paymentMode, transactionId }
 */
export const payLeaseExpense = asyncHandler(async (req, res) => {
  const roleKey = String(req.userType || req.user?.role || "").toLowerCase();
  const expense = await LeaseExpense.findById(req.params.expenseId);
  if (!expense) throw new ApiError(404, "Expense not found.");
  if (expense.status === "Paid") throw new ApiError(400, "Expense is already paid.");
  if (expense.status === "Merged") {
    throw new ApiError(400, "This expense is part of a maintenance bill. Pay via maintenance payment.");
  }

  const { paymentMode, transactionId } = req.body;
  if (!paymentMode) throw new ApiError(400, "paymentMode is required.");

  // Verify access
  await ensureActiveLeaseAccess(expense.leaseAgreement, req.user, roleKey);

  expense.status = "Paid";
  expense.paidDate = new Date();
  expense.paymentMode = paymentMode;
  expense.transactionId = transactionId || null;
  await expense.save();

  return res.status(200).json(
    ApiResponse.success(expense, "Expense marked as paid.")
  );
});

// =============================================
//  DELETE AN EXPENSE
// =============================================

/**
 * DELETE /lease/expense/:expenseId
 * Delete an unmerged/unpaid expense.
 */
export const deleteLeaseExpense = asyncHandler(async (req, res) => {
  const roleKey = String(req.userType || req.user?.role || "").toLowerCase();
  const expense = await LeaseExpense.findById(req.params.expenseId);
  if (!expense) throw new ApiError(404, "Expense not found.");
  if (expense.status === "Paid") throw new ApiError(400, "Cannot delete a paid expense.");

  await ensureActiveLeaseAccess(expense.leaseAgreement, req.user, roleKey);

  // If merged, un-merge from MaintenancePayment
  if (expense.status === "Merged" && expense.linkedMaintenancePayment) {
    const mp = await MaintenancePayment.findById(expense.linkedMaintenancePayment);
    if (mp && !["Paid", "Late Paid"].includes(mp.status)) {
      mp.expenses = mp.expenses.filter((id) => id.toString() !== expense._id.toString());
      mp.expensesTotal = Math.max(0, (mp.expensesTotal || 0) - expense.amount);
      await mp.save();

      // CASCADE: Recalculate previousBalance on all subsequent installments
      const subsequentPayments = await MaintenancePayment.find({
        leaseAgreement: mp.leaseAgreement,
        installmentNumber: { $gt: mp.installmentNumber },
      }).sort({ installmentNumber: 1 });

      let prevRemaining = mp.remainingBalance || 0;
      for (const future of subsequentPayments) {
        const oldPrev = future.previousBalance || 0;
        if (Math.abs(oldPrev - prevRemaining) > 0.01) {
          future.previousBalance = prevRemaining;
          await future.save();
          console.log(`🔄 [Expense Delete Cascade] Installment #${future.installmentNumber}: previousBalance ${oldPrev} → ${prevRemaining}`);
        }
        prevRemaining = future.remainingBalance || 0;
      }
    }
  }

  await expense.deleteOne();

  return res.status(200).json(
    ApiResponse.success(null, "Expense deleted successfully.")
  );
});
