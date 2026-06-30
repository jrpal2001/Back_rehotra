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
import { LeaseExpensePayment } from "./LeaseExpensePayment.model.js";
import { leaseService } from "./lease.service.js";
import { generateReceiptNumber } from "../utils/receiptGenerator.js";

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
  if (roleKey === "manager") {
    const isDirectManager = lease.manager && lease.manager.toString() === user._id.toString();
    const isOwnerManager = user.owner && user.owner.toString() === lease.owner.toString();
    if (!isDirectManager && !isOwnerManager) {
      throw new ApiError(403, "Access denied.");
    }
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
    let validDate;
    if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(expenseDate)) {
      validDate = moment.tz(expenseDate, ["DD-MM-YYYY", "DD/MM/YYYY"], true, IST);
    } else if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(expenseDate)) {
      validDate = moment.tz(expenseDate, ["YYYY-MM-DD", "YYYY/MM/DD"], true, IST);
    } else {
      validDate = moment.tz(expenseDate, IST);
    }

    if (!validDate.isValid()) {
      throw new ApiError(400, "Invalid expenseDate format. Use YYYY-MM-DD or DD-MM-YYYY.");
    }
    parsedDate = validDate;
  }

  // 🛡️ Validation: Prevent new expenses after the lease end date
  const leaseEndDateIST = moment.tz(lease.leaseEndDate, IST).endOf("day");
  if (parsedDate.isAfter(leaseEndDateIST)) {
    throw new ApiError(400, "Cannot add expenses after the lease end date.");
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
    let maintenancePayment = await MaintenancePayment.findOne({
      leaseAgreement: lease._id,
      month: expenseMonth,
      year: expenseYear,
      status: { $nin: ["Paid", "Late Paid"] },
    });

    if (!maintenancePayment) {
      // Fallback 1: Find by date range (parsedDate is within the installment's stay period)
      maintenancePayment = await MaintenancePayment.findOne({
        leaseAgreement: lease._id,
        startDate: { $lte: parsedDate.toDate() },
        endDate: { $gte: parsedDate.toDate() },
        status: { $nin: ["Paid", "Late Paid"] },
      });
    }

    if (!maintenancePayment && lease.terms?.maintenancePaymentMode === "Postpaid") {
      // Fallback 2: For postpaid leases, if the expense is added near or on the lease end date,
      // there might not be a corresponding installment for that month. Merge it into the last installment.
      maintenancePayment = await MaintenancePayment.findOne({
        leaseAgreement: lease._id,
      }).sort({ installmentNumber: -1 });
    }

    if (maintenancePayment) {
      maintenancePayment.expenses.push(expense._id);
      maintenancePayment.expensesTotal = (maintenancePayment.expensesTotal || 0) + amount;
      // pre-save hook auto-recalculates totalPayable
      expense.linkedMaintenancePayment = maintenancePayment._id;
      await maintenancePayment.save();
      await expense.save();

      // 🔄 Recalculate and cascade all balances/credits starting from the next installment
      await leaseService.cascadeMaintenancePayments(maintenancePayment.leaseAgreement, maintenancePayment.installmentNumber + 1);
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
 * Get all expenses for a lease (supports ?month=May&year=2026&status=pending|clear filters)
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

  // Status filter: "clear" → Paid, "pending" → Pending + Partially Paid
  if (status) {
    const statusLower = status.toLowerCase();
    if (statusLower === "clear" || statusLower === "paid") {
      filter.status = "Paid";
    } else if (statusLower === "pending") {
      filter.status = { $in: ["Pending", "Partially Paid"] };
    } else {
      filter.status = status;
    }
  }

  const expenses = await LeaseExpense.find(filter).sort({ expenseDate: -1 }).lean();

  const totalExpenses = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const totalPaid = expenses.reduce((sum, e) => sum + (e.amountPaid || 0), 0);
  const totalRemaining = expenses.reduce((sum, e) => {
    const remaining = (e.amount || 0) - (e.amountPaid || 0);
    return sum + Math.max(0, remaining);
  }, 0);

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

/**
 * POST /lease/:id/expenses/pay
 * Pay a bulk amount toward standalone expenses (maintenanceIncluded: false).
 * Distributes payment across unpaid expenses in FIFO order (oldest first).
 * Body: { amount, paymentMode, transactionId, paymentNote }
 */
export const payStandaloneExpenses = asyncHandler(async (req, res) => {
  const roleKey = String(req.userType || req.user?.role || "").toLowerCase();
  const { id: leaseId } = req.params;
  const { amount, paymentMode, transactionId, paymentNote, paymentDate } = req.body;

  if (!amount || amount <= 0) throw new ApiError(400, "Payment amount must be greater than 0.");
  if (!paymentMode) throw new ApiError(400, "paymentMode is required.");

  const finalPaymentDate = paymentDate ? new Date(paymentDate) : new Date();

  // Verify lease exists and is active
  const lease = await ensureActiveLeaseAccess(leaseId, req.user, roleKey);

  if (lease.terms?.maintenanceIncluded === true) {
    throw new ApiError(400, "This lease uses maintenance billing. Use maintenance payment API instead.");
  }

  // Fetch all Pending and Partially Paid expenses, sorted by expenseDate ASC (FIFO)
  const unpaidExpenses = await LeaseExpense.find({
    leaseAgreement: leaseId,
    status: { $in: ["Pending", "Partially Paid"] },
  }).sort({ expenseDate: 1 });

  if (unpaidExpenses.length === 0) {
    throw new ApiError(400, "No pending expenses to pay.");
  }

  // Calculate total pending before payment
  const totalExpensesBefore = unpaidExpenses.reduce((sum, e) => {
    return sum + Math.max(0, (e.amount || 0) - (e.amountPaid || 0));
  }, 0);

  if (amount > totalExpensesBefore) {
    throw new ApiError(400, `Payment amount (${amount}) exceeds total pending (${totalExpensesBefore}).`);
  }

  // Distribute payment across expenses (FIFO)
  let remainingPayment = amount;
  const distributions = [];
  const updatedExpenses = [];

  for (const expense of unpaidExpenses) {
    if (remainingPayment <= 0) break;

    const expenseRemaining = (expense.amount || 0) - (expense.amountPaid || 0);
    if (expenseRemaining <= 0) continue;

    const amountApplied = Math.min(remainingPayment, expenseRemaining);
    expense.amountPaid = (expense.amountPaid || 0) + amountApplied;
    remainingPayment -= amountApplied;

    const fullyPaid = expense.amountPaid >= expense.amount;
    if (fullyPaid) {
      expense.status = "Paid";
      expense.paidDate = finalPaymentDate;
      expense.paymentMode = paymentMode;
      expense.transactionId = transactionId || null;
    } else {
      expense.status = "Partially Paid";
    }

    distributions.push({
      expense: expense._id,
      serviceType: expense.serviceType,
      expenseAmount: expense.amount,
      amountApplied,
      expenseFullyPaid: fullyPaid,
    });

    updatedExpenses.push(expense);
  }

  // Save all updated expenses
  await Promise.all(updatedExpenses.map(e => e.save()));

  // Calculate total pending after payment
  const totalExpensesAfter = totalExpensesBefore - amount;

  // Generate receipt number
  const receiptNumber = await generateReceiptNumber(lease.owner, "LEP", finalPaymentDate);

  // Create the payment history record
  const paymentRecord = await LeaseExpensePayment.create({
    leaseAgreement: lease._id,
    tenant: lease.tenant,
    flat: lease.flat,
    owner: lease.owner,
    manager: lease.manager || null,
    amount,
    paymentDate: finalPaymentDate,
    paymentMode,
    transactionId: transactionId || null,
    paymentNote: paymentNote || null,
    receivedBy: roleKey === "owner" ? "Owner" : "Manager",
    distributions,
    totalExpensesBefore,
    totalExpensesAfter,
    receiptNumber,
  });

  return res.status(200).json(
    ApiResponse.success(
      {
        payment: paymentRecord,
        updatedExpenses: updatedExpenses.map(e => ({
          _id: e._id,
          serviceType: e.serviceType,
          amount: e.amount,
          amountPaid: e.amountPaid,
          remaining: Math.max(0, e.amount - e.amountPaid),
          status: e.status,
        })),
        totalPendingBefore: totalExpensesBefore,
        totalPendingAfter: totalExpensesAfter,
      },
      "Expense payment processed successfully."
    )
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

      // 🔄 Recalculate and cascade all balances/credits starting from the next installment
      await leaseService.cascadeMaintenancePayments(mp.leaseAgreement, mp.installmentNumber + 1);
    }
  }

  await expense.deleteOne();

  return res.status(200).json(
    ApiResponse.success(null, "Expense deleted successfully.")
  );
});

// =============================================
//  EXPENSE PAYMENT HISTORY
// =============================================

/**
 * GET /lease/:id/expense-payments
 * Get all expense payment records for a lease (for reports).
 * Supports ?page=1&limit=20 pagination.
 */
export const getExpensePaymentHistory = asyncHandler(async (req, res) => {
  const { id: leaseId } = req.params;
  const { page = 1, limit = 20 } = req.query;

  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.max(1, Math.min(100, Number(limit)));
  const skip = (pageNum - 1) * limitNum;

  const [payments, total] = await Promise.all([
    LeaseExpensePayment.find({ leaseAgreement: leaseId })
      .sort({ paymentDate: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    LeaseExpensePayment.countDocuments({ leaseAgreement: leaseId }),
  ]);

  return res.status(200).json(
    ApiResponse.success(
      {
        payments,
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
      "Expense payment history fetched successfully."
    )
  );
});

/**
 * GET /lease/:id/expenses-with-payments
 * Get both expenses list and their payment list for a lease agreement with optional filters.
 * Supports ?month=June&year=2026&status=pending query filters.
 */
export const getLeaseExpensesAndPayments = asyncHandler(async (req, res) => {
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
          shortMonth = month;
          fullMonth = month;
        }
      }
    }
  }

  const yearNum = year ? Number(year) : null;

  // 1. Build LeaseExpense query
  let expenseFilter = { leaseAgreement: leaseId };
  if (shortMonth && yearNum) {
    expenseFilter.$or = [
      { month: { $in: [shortMonth, fullMonth] }, year: yearNum },
      { addEveryMonth: true },
    ];
  } else if (shortMonth) {
    expenseFilter.$or = [
      { month: { $in: [shortMonth, fullMonth] } },
      { addEveryMonth: true },
    ];
  } else if (yearNum) {
    expenseFilter.$or = [
      { year: yearNum },
      { addEveryMonth: true },
    ];
  }

  if (status) {
    const statusLower = status.toLowerCase();
    if (statusLower === "clear" || statusLower === "paid") {
      expenseFilter.status = "Paid";
    } else if (statusLower === "pending") {
      expenseFilter.status = { $in: ["Pending", "Partially Paid"] };
    } else {
      expenseFilter.status = status;
    }
  }

  // 2. Build LeaseExpensePayment query
  let paymentFilter = { leaseAgreement: leaseId };
  if (shortMonth && yearNum) {
    const monthIndex = SHORT_MONTHS.indexOf(shortMonth);
    const startOfMonth = moment.tz([yearNum, monthIndex, 1], IST).startOf("month").toDate();
    const endOfMonth = moment.tz([yearNum, monthIndex, 1], IST).endOf("month").toDate();
    paymentFilter.paymentDate = { $gte: startOfMonth, $lte: endOfMonth };
  } else if (yearNum) {
    const yearStart = moment.tz(`${yearNum}-01-01`, IST).startOf("year").toDate();
    const yearEnd = moment.tz(`${yearNum}-12-31`, IST).endOf("year").toDate();
    paymentFilter.paymentDate = { $gte: yearStart, $lte: yearEnd };
  } else if (shortMonth) {
    const monthIndex = SHORT_MONTHS.indexOf(shortMonth) + 1;
    paymentFilter.$expr = { $eq: [{ $month: "$paymentDate" }, monthIndex] };
  }

  // 3. Execute queries
  const [expenses, payments] = await Promise.all([
    LeaseExpense.find(expenseFilter).sort({ expenseDate: -1 }).lean(),
    LeaseExpensePayment.find(paymentFilter).sort({ paymentDate: -1 }).lean(),
  ]);

  // Calculate totals
  const totalExpenses = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  const totalPaidExpenses = expenses.reduce((sum, e) => sum + (e.amountPaid || 0), 0);
  const totalRemainingExpenses = expenses.reduce((sum, e) => {
    const remaining = (e.amount || 0) - (e.amountPaid || 0);
    return sum + Math.max(0, remaining);
  }, 0);
  const totalPaymentsAmount = payments.reduce((sum, p) => sum + (p.amount || 0), 0);

  return res.status(200).json(
    ApiResponse.success(
      {
        expenses,
        payments,
        totals: {
          expenses: totalExpenses,
          paid: totalPaidExpenses,
          remaining: totalRemainingExpenses,
          paymentsReceived: totalPaymentsAmount,
        },
      },
      "Lease expenses and payments retrieved successfully."
    )
  );
});
