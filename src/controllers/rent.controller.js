import moment from "moment";
import Rent from "../models/rent.model.js";
import Payment from "../models/payment.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import FlatModel from "../models/Flat.model.js";
import { notifyRentPaymentReceived } from "../services/notification.service.js";

/* ============================================================
   🧭 Helper: Generate Rent Period (Prepaid/Postpaid)
   
   Due date logic:
   - Prepaid: Due on rentStartDate (pay before living)
   - Postpaid: Due on rentStartDate + 1 month (pay after living)
============================================================ */
function makePeriod(tenant, baseDate = new Date()) {
  const mode = tenant?.conditions?.paymentMode || "Postpaid";
  const m = moment(baseDate);

  // Prepaid means rent period starts from next month
  const start =
    mode === "Prepaid"
      ? m.clone().add(1, "month").startOf("month")
      : m.clone().startOf("month");

  const end = start.clone().endOf("month");

  // Due date logic:
  // - Prepaid: Due on start date (pay in advance)
  // - Postpaid: Due on start + 1 month (pay after living)
  const dueDate = mode === "Prepaid"
    ? start.toDate()
    : start.clone().add(1, "month").toDate();

  return {
    month: start.format("MMMM"),
    year: start.year(),
    rentStartDate: start.toDate(),
    rentEndDate: end.toDate(),
    rentDueDate: dueDate,
  };
}

/* ============================================================
   🏠 Ensure rent doc exists (for current month and current flat)
============================================================ */
async function ensureCurrentRent(tenantId, baseDate = new Date()) {
  const tenant = await Tenant.findById(tenantId)
    .populate("flat building owner manager")
    .exec();
  if (!tenant) throw new Error("Tenant not found");

  // Check if tenant is currently assigned to a flat
  if (!tenant.flat) {
    throw new Error("Tenant is not currently assigned to any flat");
  }

  const period = makePeriod(tenant, baseDate);

  // Find rent for current tenant + current flat + current period
  // This ensures we don't return old rent records from previous flat assignments
  let rent = await Rent.findOne({
    tenant: tenant._id,
    flat: tenant.flat._id || tenant.flat, // Match current flat
    month: period.month,
    year: period.year,
  });

  if (!rent) {
    rent = await Rent.create({
      tenant: tenant._id,
      flat: tenant.flat._id || tenant.flat,
      building: tenant.building,
      owner: tenant.owner,
      manager: tenant.manager || null,
      ...period,
      baseRent: tenant.rentAmount,
      previousBalance: 0,
      expenses: 0,
      totalPaid: 0,
      totalPayable: tenant.rentAmount,
      remainingBalance: tenant.rentAmount,
      paymentStatus: "Pending",
    });
  }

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
      .json(ApiResponse.success("Current rent ensured successfully", rent));
  } catch (err) {
    console.error("❌ ensureCurrentRentHttp error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to ensure current rent", err.message));
  }
};

/* ============================================================
   💰 Add Payment API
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

    // ✅ IMPORTANT VALIDATION (your missing logic)
    if (String(rent.tenant) !== String(tenantId)) {
      return res
        .status(400)
        .json(ApiResponse.error("This rent does not belong to the given tenant."));
    }

    // Authorization checks
    const user = req.user;
    const isOwner =
      user?.role === "Owner" && String(rent.owner) === String(user._id);
    const isManager =
      user?.role === "Manager" && String(rent.manager) === String(user._id);

    if (!isOwner && !isManager) {
      return res.status(403).json(ApiResponse.error("Not authorized"));
    }

    // Create payment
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
    });

    // Update rent
    rent.totalPaid += Number(amount);
    rent.remainingBalance = Math.max(0, rent.totalPayable - rent.totalPaid);
    rent.paymentStatus =
      rent.remainingBalance <= 0 ? "Paid" : "Partially Paid";

    await rent.save();

    const updatedRent = await Rent.findById(rent._id).populate("payments");

    // 📱 Send push notification for rent payment received
    try {
      const flat = await FlatModel.findById(rent.flat).select("flatNumber owner manager").lean();
      if (flat) {
        await notifyRentPaymentReceived(
          rent.owner,
          rent.manager,
          flat.flatNumber,
          Number(amount)
        );
      }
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
============================================================ */
export const generateNextMonthRent = async (req, res) => {
  try {
    const { tenantId } = req.params;
    const baseDate = req.body.baseDate || new Date();
    const tenant = await Tenant.findById(tenantId).exec();

    if (!tenant)
      return res.status(404).json(ApiResponse.error("Tenant not found"));

    // ✅ Calculate next period
    const currentPeriod = makePeriod(tenant, baseDate);
    const nextStart = moment(currentPeriod.rentStartDate).add(1, "month").toDate();
    const nextPeriod = makePeriod(tenant, nextStart);

    // Prevent duplicates
    const existingRent = await Rent.findOne({
      tenant: tenantId,
      month: nextPeriod.month,
      year: nextPeriod.year,
    });
    if (existingRent)
      return res
        .status(200)
        .json(ApiResponse.success("Next month's rent already exists", existingRent));

    // ✅ Carry forward unpaid / adjust advance
    const lastMonth = moment(nextStart).subtract(1, "month");
    const lastRent = await Rent.findOne({
      tenant: tenantId,
      month: lastMonth.format("MMMM"),
      year: lastMonth.year(),
    });

    let previousBalance = 0;
    let adjustedBaseRent = tenant.rentAmount;

    if (lastRent) {
      if (lastRent.remainingBalance > 0)
        previousBalance = lastRent.remainingBalance;
    }

    // ✅ Create next month rent
    const newRent = await Rent.create({
      tenant: tenant._id,
      flat: tenant.flat,
      building: tenant.building,
      owner: tenant.owner,
      manager: tenant.manager || null,
      ...nextPeriod,
      baseRent: adjustedBaseRent,
      previousBalance,
      expenses: 0,
      totalPaid: 0,
      totalPayable: adjustedBaseRent + previousBalance,
      remainingBalance: adjustedBaseRent + previousBalance,
      paymentStatus: "Pending",
    });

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

    const rent = await ensureCurrentRent(tenantId, new Date());
    const populated = await Rent.findById(rent._id).populate("payments");

    return res.status(200).json(
      ApiResponse.success(
        populated,
        "Current rent fetched successfully"
      )
    );
  } catch (err) {
    console.error("❌ getCurrentRent error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch current rent", err.message));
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
        const flat = await FlatModel.findById(rent.flat).select("flatNumber").lean();
        const flatNumber = flat?.flatNumber || "Unknown";

        await notifyPendingRentReminder(
          rent.owner,
          rent.manager,
          rent.tenant?._id,
          flatNumber,
          Number(daysAhead)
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

export const rentController = {
  ensureCurrentRentHttp,
  addPayment,
  generateNextMonthRent,
  getCurrentRent,
  getPaymentMethods,
  triggerPendingRentReminder
};
