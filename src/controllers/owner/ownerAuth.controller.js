import mongoose from "mongoose";
import moment from "moment"; // ✅ Added moment
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Owner } from "../../models/users/Owner.model.js";
import { deleteObjectByUrl } from "../../utils/Aws/deletObject.js";
import Otp from "../../models/users/Otp.model.js";
import { generateSMSOtp } from "../../utils/sms/generateRandomCode.js";
import { validateVerifyOtp } from "../../validation/ownerValidatior.validation.js";
import { Manager } from "../../models/users/Manager.model.js";
import BuildingModel from "../../models/Building.model.js";
import FlatModel from "../../models/Flat.model.js";
import { User } from "../../models/users/User.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import Rent from "../../models/rent.model.js";
import Payment from "../../models/payment.model.js";
import Assignment from "../../models/Assignment.model.js";
import { LeaseAgreement } from "../../lease/LeaseAgreement.model.js";
import { MaintenancePayment } from "../../lease/LeasePayment.model.js";
import { leaseService } from "../../lease/lease.service.js";
import { NotificationSetting, NOTIFICATION_KEYS } from "../../models/notification.model.js";
import { Rehotraid } from "../../models/users/Rehotraid.model.js";
import { createOrGetRehotraIdByPhone, normalizePhone } from "../../utils/rehotraId.util.js";
import {
  calculatePaymentDeadline,
  isPaymentLate,
  isPaymentOnTime,
  calculateDaysLate,
  isDeadlinePassed
} from "../../utils/rentUtils.js";


// Helper: map 1-12 → month name used in Rent.month
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const ensureOwnerNotificationSettings = async (ownerId) => {
  const existing = await NotificationSetting.findOne({ owner: ownerId });
  if (existing) return existing;

  return NotificationSetting.create({ owner: ownerId, user: ownerId });
};

// ==========================================
// 🛠️ Shared Helper: Fetch Rents with Dashboard Logic
// ==========================================
const fetchOwnerDashboardRents = async (req, res, type) => {
  const user = req.user;
  const { search = "", page = 1, limit = 10, month, year } = req.query;

  // ✅ Allow Owner OR Manager
  if (!user || (user.role !== "Owner" && user.role !== "Manager")) {
    throw new ApiError(403, "Only owners or managers can access this data");
  }

  // Determine ownerId and scope
  const ownerId = user.role === "Owner" ? user._id : user.owner;

  // Parse Month/Year
  const now = new Date();
  const yearInt = year ? parseInt(year, 10) : now.getFullYear();
  let monthName;

  if (!month) {
    monthName = MONTH_NAMES[now.getMonth()];
  } else {
    const monthNum = parseInt(month, 10);
    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthName = MONTH_NAMES[monthNum - 1];
    } else {
      monthName = MONTH_NAMES.find((n) => n.toLowerCase() === month.toLowerCase()) || MONTH_NAMES[now.getMonth()];
    }
  }

  // Logic: Prepaid=Current, Postpaid=Next
  const monthIndex = MONTH_NAMES.indexOf(monthName);
  const currentMoment = moment({ year: yearInt, month: monthIndex });
  const prevMoment = currentMoment.clone().subtract(1, "month");
  const prevPrevMoment = currentMoment.clone().subtract(2, "month");

  let isLastMonthQuery = type === "lastMonthPending";

  const monthsToFetch = isLastMonthQuery
    ? [
      { month: prevMoment.format("MMMM"), year: prevMoment.year() },
      { month: prevPrevMoment.format("MMMM"), year: prevPrevMoment.year() }
    ]
    : [
      { month: currentMoment.format("MMMM"), year: currentMoment.year() },
      { month: prevMoment.format("MMMM"), year: prevMoment.year() }
    ];

  // Fetch candidate rents
  let query = {
    owner: ownerId,
    $and: [
      { $or: monthsToFetch.map(m => ({ month: m.month, year: m.year })) },
      { $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ]}
    ]
  };

  // 🔒 If Manager, restrict to managed flats
  if (user.role === "Manager") {
    query.flat = { $in: user.managedFlats || [] };
  }

  const allRents = await Rent.find(query)
    .populate({
      path: "flat",
      select: "flatNumber floorNumber building flatType layoutDetails leaseAmount leaseMaintenanceAmount usageType",
      populate: { path: "building", select: "buildingName floors" } // ✅ Added 'floors' to get labels
    })
    .populate("tenant", "fullName phone profilePhoto conditions leaseStart refreshTokens")
    .populate("assignment", "conditions status")
    .lean();

  // Filter Logic Helper
  // Filter Logic Helper
  const isForTargetMonth = (rent, dashMonth, dashYear) => {
    // ✅ Logic Update: Always match Rent's stored Month/Year
    const rentMonth = rent.month;
    const rentYear = rent.year;
    return rentMonth === dashMonth && rentYear === dashYear;
  };

  // Filter based on Dashboard Logic
  let filteredRents = [];
  if (isLastMonthQuery) {
    const lastMonthName = prevMoment.format("MMMM");
    const lastMonthYear = prevMoment.year();
    filteredRents = allRents.filter(r => isForTargetMonth(r, lastMonthName, lastMonthYear));
  } else {
    filteredRents = allRents.filter(r => isForTargetMonth(r, monthName, yearInt));
  }

  // Apply Type Filter
  switch (type) {
    case "received":
      filteredRents = filteredRents.filter(r => (r.totalPaid || 0) > 0 && r.flat?.usageType !== "Lease");
      break;
    case "pending":
      filteredRents = filteredRents.filter(r => (r.remainingBalance || 0) > 0 && r.flat?.usageType !== "Lease");
      break;
    case "lastMonthPending":
      filteredRents = filteredRents.filter(r => (r.remainingBalance || 0) > 0 && r.flat?.usageType !== "Lease");
      break;
    case "onTime":
      filteredRents = filteredRents.filter(r => {
        if ((r.totalPaid || 0) === 0 || r.flat?.usageType === "Lease") return false;
        const paymentMode = r.assignment?.conditions?.paymentMode || r.tenant?.conditions?.paymentMode || "Postpaid";
        return isPaymentOnTime(r, paymentMode);
      });
      break;
    case "late":
      filteredRents = filteredRents.filter(r => {
        if ((r.totalPaid || 0) === 0 || r.flat?.usageType === "Lease") return false;
        const paymentMode = r.assignment?.conditions?.paymentMode || r.tenant?.conditions?.paymentMode || "Postpaid";
        return !isPaymentOnTime(r, paymentMode);
      });
      break;
    case "discount":
      filteredRents = filteredRents.filter(r => (r.discountAmount || 0) > 0 && r.flat?.usageType !== "Lease");
      break;
    case "total":
    default:
      break;
  }

  // Handle Search
  if (search) {
    const s = search.toLowerCase();
    filteredRents = filteredRents.filter(r =>
      r.tenant?.fullName?.toLowerCase().includes(s) ||
      r.flat?.flatNumber?.toString().toLowerCase().includes(s) ||
      r.flat?.building?.buildingName?.toLowerCase().includes(s)
    );
  }

  const total = filteredRents.length;
  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const perPage = Math.max(parseInt(limit, 10) || 10, 1);
  const start = (currentPage - 1) * perPage;
  const paginatedRents = filteredRents.slice(start, start + perPage);

  const leaseFlats = paginatedRents.filter(r => r.flat?.usageType === "Lease");
  const activeLeases = leaseFlats.length
    ? await LeaseAgreement.find({ flat: { $in: leaseFlats.map(r => r.flat._id) }, status: "Active" }).lean()
    : [];
  const leaseMap = new Map();
  activeLeases.forEach(l => leaseMap.set(l.flat.toString(), l));

  // Helper for safe strings
  const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

  const list = paginatedRents.map(r => {
    const flat = r.flat;
    const floorMeta = flat?.building?.floors?.find(
      (floor) => floor.floorNumber === flat?.floorNumber
    );
    const lease = flat ? leaseMap.get(flat._id.toString()) : null;

    return {
      rentId: r._id,
      flatId: r.flat?._id,
      flatNumber: safe(r.flat?.flatNumber),
      flatType: safe(r.flat?.flatType), // ✅ Added flatType
      leaseAmount: r.flat?.leaseAmount || 0,
      leaseMaintenanceAmount: r.flat?.leaseMaintenanceAmount || 0,
      usageType: r.flat?.usageType || "Rent",
      isLease: r.flat?.usageType === "Lease",
      ...(r.flat?.flatType?.includes("BHK") && { layoutDetails: r.flat?.layoutDetails || null }), // ✅ Added layoutDetails if BHK
      floorNumber: safe(r.flat?.floorNumber, 0), // ✅ Added floorNumber
      floorLabel: safe(floorMeta?.floorLabel || r.flat?.floorLabel), // ✅ Added floorLabel
      buildingName: safe(r.flat?.building?.buildingName),
      tenantId: r.tenant?._id,
      tenantName: safe(r.tenant?.fullName),
      tenantPhone: r.tenant?.phone,
      tenantProfilePhoto: r.tenant?.profilePhoto,

      baseRent: r.baseRent || 0,
      maintenance: r.maintenanceCharges || 0,
      expenses: r.expenses || 0,
      discountAmount: r.discountAmount || 0,
      previousBalance: r.previousBalance || 0,

      // The Dashboard "Total" Amount
      currentMonthGeneratedAmount:
        (r.baseRent || 0) +
        (r.maintenanceCharges || 0) +
        (r.expenses || 0) -
        (r.discountAmount || 0),

      totalPayable: r.totalPayable,
      totalPaid: r.totalPaid || 0,
      remainingBalance: r.remainingBalance || 0,

      status: r.status,
      paymentStatus: r.paymentStatus,
      paidByAdvance: r.paidByAdvance || false,
      carryForwardBalance: r.carryForwardBalance || 0,
      rentDueDate: r.rentDueDate ? moment(r.rentDueDate).utcOffset("+05:30").hour(12).minute(0).second(0).format() : null,
      month: r.month,
      year: r.year,
      assignmentId: r.assignment?._id || r.assignment || "",
      assignmentStatus: lease ? lease.status : (r.assignment?.status || "Active"),
      paymentMode:
        r.assignment?.conditions?.paymentMode ||
        r.tenant?.conditions?.paymentMode,
      isLoggedIn: Boolean(r.tenant?.refreshTokens && r.tenant.refreshTokens.length > 0)
    }
  });

  return res.status(200).json(
    ApiResponse.success(list, `Rents fetched successfully for ${type}`, {
      total,
      page: currentPage,
      limit: perPage,
      totalPages: Math.ceil(total / perPage),
      selectedMonth: monthIndex + 1,
      selectedYear: yearInt
    })
  );
};


const getOwnerDashboard = asyncHandler(async (req, res) => {
  const authUser = req.user;

  if (!authUser || authUser.role !== "Owner") {
    throw new ApiError(403, "Only owners can access this dashboard");
  }

  const ownerId = authUser._id;

  // =========================
  // 1️⃣ Handle month & year
  // =========================
  let { month, year } = req.query;
  const now = new Date();

  const yearInt = year ? parseInt(year, 10) : now.getFullYear();

  let monthName;

  if (!month) {
    monthName = MONTH_NAMES[now.getMonth()];
  } else {
    const monthNum = parseInt(month, 10);

    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthName = MONTH_NAMES[monthNum - 1];
    } else {
      const m = month.toString().toLowerCase();
      monthName =
        MONTH_NAMES.find((n) => n.toLowerCase() === m) ||
        MONTH_NAMES[now.getMonth()];
    }
  }

  // =========================
  // 2️⃣ Flat stats (filtered by period)
  // =========================
  // Calculate the end of the requested month to filter flats that existed by that time
  const monthIndex = MONTH_NAMES.indexOf(monthName);
  const periodEndDate = new Date(yearInt, monthIndex + 1, 0, 23, 59, 59, 999); // Last day of requested month

  const flats = await FlatModel.find({
    owner: ownerId,
  }).select("_id isAvailable createdAt");

  const totalFlats = flats.length;
  const occupiedFlats = flats.filter((f) => !f.isAvailable).length;
  const emptyFlats = totalFlats - occupiedFlats;

  const occupancyPercent =
    totalFlats > 0 ? Math.round((occupiedFlats / totalFlats) * 100) : 0;

  // Get IDs of currently occupied flats
  const occupiedFlatIds = flats.filter((f) => !f.isAvailable).map((f) => f._id);
  const allFlatIds = flats.map((f) => f._id);

  // =========================
  // 3️⃣ Rent stats (current month)
  // =========================
  // =========================
  // 3️⃣ Rent stats (Logic: Prepaid=Current, Postpaid=Previous)
  // =========================

  // Calculate Target Months for Fetching
  const currentMoment = moment({ year: yearInt, month: monthIndex });
  const prevMoment = currentMoment.clone().subtract(1, "month");
  const prevPrevMoment = currentMoment.clone().subtract(2, "month");

  // We need data for 3 months to cover all cases: M, M-1, M-2
  // M (Current): Prepaid rents for M
  // M-1 (Prev): Postpaid rents for M (billed in M), Prepaid rents for M-1
  // M-2 (PrevPrev): Postpaid rents for M-1 (billed in M-1)

  const monthsToFetch = [
    { month: currentMoment.format("MMMM"), year: currentMoment.year() },
    { month: prevMoment.format("MMMM"), year: prevMoment.year() },
    { month: prevPrevMoment.format("MMMM"), year: prevPrevMoment.year() },
  ];

  // Fetch ALL rents for these 3 months
  let allRents = await Rent.find({
    owner: ownerId,
    flat: { $in: allFlatIds }, // Ensure we check only flat belonging to owner at that time (approx)
    $and: [
      { $or: monthsToFetch.map(m => ({ month: m.month, year: m.year })) },
      { $or: [
        { status: "Active" },
        { status: { $exists: false } }, // Legacy support
      ]}
    ]
  }).select(
    "flat totalPayable totalPaid remainingBalance rentDueDate lastPaymentDate paymentStatus status expenses discountAmount tenant month year baseRent maintenanceCharges"
  ).populate("tenant", "conditions")
   .populate("assignment", "conditions")
   .populate("flat", "usageType")
   .lean();

  // Filter out Lease flats for Rent/Payments/Discount metrics
  allRents = allRents.filter(r => r.flat?.usageType !== "Lease");


  // --- Helper to check if rent belongs to the Dashboard Month ---
  const isForDashboardMonth = (rent, dashMonth, dashYear) => {
    // ✅ Logic Update: Always match Rent's stored `month` and `year`
    // Reason: `rent.controller.js` already explicitly names the rent:
    // - Prepaid: Month = Period Start Month (e.g., Jan Usage -> Jan Rent)
    // - Postpaid: Month = Billing Month (e.g., Dec Usage -> Jan Rent)
    // So "January Rent" should always appear in "January Dashboard", regardless of type.
    const rentMonth = rent.month;
    const rentYear = rent.year;
    return rentMonth === dashMonth && rentYear === dashYear;
  };

  // 1. Current Month Rents (Prepaid M + Postpaid M-1)
  const currentMonthRents = allRents.filter(r => isForDashboardMonth(r, monthName, yearInt));

  // 2. Last Month Rents (Prepaid M-1 + Postpaid M-2)
  const lastMonthNameComputed = prevMoment.format("MMMM");
  const lastMonthYearComputed = prevMoment.year();
  const lastMonthRents = allRents.filter(r => isForDashboardMonth(r, lastMonthNameComputed, lastMonthYearComputed));


  // --- Calculate Metrics ---

  // Current Month Total Rent (Generated Amount)
  // Rule: Use stored totalPayable (includes base + maint + expenses + previousBalance)
  const currentMonthTotalRent = currentMonthRents.reduce((sum, r) => {
    return sum + (r.totalPayable || 0);
  }, 0);

  // Received
  const currentMonthReceivedRent = currentMonthRents.reduce(
    (sum, r) => sum + (r.totalPaid || 0),
    0
  );

  // Remaining (Use actual remaining balance from record, as it reflects unpaid portion)
  const currentMonthRemainingRent = currentMonthRents.reduce((sum, r) => {
    return sum + (r.remainingBalance || 0);
  }, 0);


  // Last Month Remaining (From Last Month's records)
  const lastMonthRemainingRent = lastMonthRents.reduce(
    (sum, r) => sum + (r.remainingBalance || 0),
    0
  );

  const totalDiscountGivenMonthly = currentMonthRents.reduce(
    (sum, r) => sum + (r.discountAmount || 0),
    0
  );
  const discountFlatIds = [...new Set(
    currentMonthRents.filter(r => (r.discountAmount || 0) > 0).map(r => r.flat?._id?.toString() || r.flat?.toString())
  )];
  const discountFlats = discountFlatIds.length;

  // Last Month Total (for percentage calc)
  const lastMonthTotalRent = lastMonthRents.reduce((sum, r) => {
    return sum + (r.totalPayable || 0);
  }, 0);


  // Counts
  const uniqueFlatIds = [...new Set(currentMonthRents.map(r => r.flat?._id?.toString() || r.flat?.toString()))];
  const totalRentFlats = uniqueFlatIds.length;

  const receivedFlatIds = [...new Set(
    currentMonthRents.filter(r => r.totalPaid > 0).map(r => r.flat?._id?.toString() || r.flat?.toString())
  )];
  const receivedRentFlats = receivedFlatIds.length;

  const remainingFlatIds = [...new Set(
    currentMonthRents.filter(r => (r.remainingBalance || 0) > 0).map(r => r.flat?._id?.toString() || r.flat?.toString())
  )];
  const remainingRentFlats = remainingFlatIds.length;

  const lastMonthRemainingFlatIds = [...new Set(
    lastMonthRents.filter(r => (r.remainingBalance || 0) > 0).map(r => r.flat?._id?.toString() || r.flat?.toString())
  )];
  const lastMonthRemainingFlats = lastMonthRemainingFlatIds.length;


  // Percentages
  const receivedPercent =
    currentMonthTotalRent > 0
      ? Math.round((currentMonthReceivedRent / currentMonthTotalRent) * 100)
      : 0; // Cap at 100? No, could be >100 if arrears paid? 
  // If Total excludes arrears but Paid covers them, percent > 100.
  // User usually wants to see collection efficiency. 
  // Let's cap at 100 or leave as is? 
  // Standard logic: min(100, ...)
  // But if I paid 2000 (1000 rent + 1000 arrears) against 1000 rent, is it 200%?
  // The dashboard UI usually expects 0-100 progress bar.
  // I will use Math.min(100, ...) to be safe for UI.

  const remainingPercent =
    currentMonthTotalRent > 0
      ? Math.round((currentMonthRemainingRent / currentMonthTotalRent) * 100)
      : 0;

  const lastMonthPercent =
    lastMonthTotalRent > 0
      ? Math.round((lastMonthRemainingRent / lastMonthTotalRent) * 100)
      : 0;
  // Wait, lastMonthTotalRent (base+exp) vs LastMonthRemaining (includes arrears?). 
  // If Remaining > Total Generated (due to old arrears), percent > 100.
  // I'll leave it raw (no min 100) for "Remaining" as high debt is important to show.


  // On-Time vs Late (Current Month Rents)
  const onTimeFlatIds = new Set();
  const lateFlatIds = new Set();
  let onTimeAmount = 0;
  let lateAmount = 0;

  // Only consider rents that have ANY payment or are past due
  // Actually, user said: "If payment received ... count as ..."
  // "If payment received after 10 Jan Count as latePayment"

  // We iterate currentMonthRents
  currentMonthRents.forEach((r) => {
    const flatIdStr = r.flat?._id?.toString() || r.flat?.toString();
    const paymentMode = r.assignment?.conditions?.paymentMode || r.tenant?.conditions?.paymentMode || "Postpaid";

    // Check payment status from utils or logic
    // We need to know if it was paid ON TIME.
    // If not paid yet, is it late?
    // "On Time" implies Paid On Time.
    // "Late" implies Paid Late OR Overdue (Not Paid & Late)?
    // User text: "If payment is received ... Count as latePayment". 
    // Usually dashboards show "Late Payments" meaning "Paid Late".
    // "Pending" is separate.
    // However, user grouped them under "onTimepayment and latePayment".
    // Let's check `isPaymentOnTime` in utils.

    if (r.totalPaid > 0) {
      if (isPaymentOnTime(r, paymentMode)) {
        onTimeFlatIds.add(flatIdStr);
        onTimeAmount += r.totalPaid || 0;
      } else {
        // It was paid but late
        lateFlatIds.add(flatIdStr);
        lateAmount += r.totalPaid || 0;
      }
    }
    // What if unpaid and overdue? 
    // Usually that falls under "Pending/Remaining". 
    // Dashboard section is "payments": { onTime, late }. 
    // Only Counts actual payments.
  });

  const onTimeCount = onTimeFlatIds.size;
  const lateCount = lateFlatIds.size;
  const totalPaidRentsCount = onTimeCount + lateCount;

  const onTimePercent =
    totalPaidRentsCount > 0
      ? Math.round((onTimeCount / totalPaidRentsCount) * 100)
      : 0;

  const latePercent =
    totalPaidRentsCount > 0
      ? Math.round((lateCount / totalPaidRentsCount) * 100)
      : 0;

  // =========================
  // 4️⃣ Lease Maintenance Stats (Current Month)
  // =========================
  const maintenanceMonthsToFetch = [
    { month: currentMoment.format("MMM"), year: currentMoment.year() },
    { month: prevMoment.format("MMM"), year: prevMoment.year() },
    { month: prevPrevMoment.format("MMM"), year: prevPrevMoment.year() }
  ];

  const allLeaseMaintenance = await MaintenancePayment.find({
    $or: maintenanceMonthsToFetch.map(m => ({ month: m.month, year: m.year })),
  }).populate({
    path: "flat",
    select: "usageType building",
    populate: { path: "building", select: "owner" }
  })
  .populate("leaseAgreement", "terms")
  .lean();

  // 🔄 Bulk resolve and correct previousBalance, totalPayable, remainingBalance, and status in-memory
  const previousInstallmentQueries = allLeaseMaintenance
    .filter(m => m.installmentNumber > 1)
    .map(m => ({
      leaseAgreement: m.leaseAgreement?._id || m.leaseAgreement,
      installmentNumber: m.installmentNumber - 1
    }));

  const prevPaymentsMap = new Map();
  if (previousInstallmentQueries.length > 0) {
    const prevPayments = await MaintenancePayment.find({
      $or: previousInstallmentQueries
    }).select("leaseAgreement installmentNumber remainingBalance").lean();

    prevPayments.forEach(p => {
      const leaseIdStr = (p.leaseAgreement?._id || p.leaseAgreement).toString();
      const key = `${leaseIdStr}-${p.installmentNumber}`;
      prevPaymentsMap.set(key, p.remainingBalance || 0);
    });
  }

  allLeaseMaintenance.forEach(m => {
    if (m.installmentNumber > 1) {
      const leaseIdStr = (m.leaseAgreement?._id || m.leaseAgreement).toString();
      const key = `${leaseIdStr}-${m.installmentNumber - 1}`;
      const dynamicPreviousBalance = prevPaymentsMap.get(key) || 0;

      m.previousBalance = dynamicPreviousBalance;
      const rawTotal = (m.maintenanceAmount || 0) + (m.lateFeeAmount || 0) + (m.expensesTotal || 0) + dynamicPreviousBalance - (m.discountAmount || 0);
      m.totalPayable = Math.max(0, rawTotal);
      m.remainingBalance = Math.max(0, m.totalPayable - (m.totalPaid || 0));

      if (m.totalPayable === 0 && rawTotal <= 0) {
        m.status = m.delayDays > 0 ? "Late Paid" : "Paid";
      } else if (m.totalPaid >= m.totalPayable && m.totalPayable > 0) {
        m.status = m.delayDays > 0 ? "Late Paid" : "Paid";
      } else if (m.totalPaid > 0 && m.totalPaid < m.totalPayable) {
        m.status = "Partially Paid";
      } else {
        const now = new Date();
        if (m.dueDate && now > m.dueDate) {
          m.status = "Overdue";
        } else {
          m.status = "Pending";
        }
      }
    }
  });

  const ownerLeaseMaintenance = allLeaseMaintenance.filter(m => m.flat?.building?.owner?.toString() === ownerId.toString());

  const targetMonthShortFormat = currentMoment.format("MMM");
  const lastMonthShortFormat = prevMoment.format("MMM");

  // Filter Logic Helper
  const isForTargetMonth = (payment, dashMonth, dashYear) => {
    const isPostpaid = payment.leaseAgreement?.terms?.maintenancePaymentMode === "Postpaid";

    if (isPostpaid) {
      // In postpaid, the installment due/collected in dashMonth is for dashMonth - 1
      const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const dashMonthIndex = SHORT_MONTHS.indexOf(dashMonth);
      let expectedMonthNum = dashMonthIndex + 1 - 1; // shift back by 1 month
      let expectedYear = dashYear;
      if (expectedMonthNum === 0) {
        expectedMonthNum = 12;
        expectedYear -= 1;
      }
      const expectedMonthShort = SHORT_MONTHS[expectedMonthNum - 1];
      return payment.month === expectedMonthShort && payment.year === expectedYear;
    } else {
      // Prepaid: due/collected in target month is target month itself
      return payment.month === dashMonth && payment.year === dashYear;
    }
  };

  const currentMonthLeases = ownerLeaseMaintenance.filter(m => isForTargetMonth(m, targetMonthShortFormat, yearInt));
  const lastMonthLeases = ownerLeaseMaintenance.filter(m => isForTargetMonth(m, lastMonthShortFormat, prevMoment.year()));

  const currentMonthTotalLeaseMaintenance = currentMonthLeases.reduce((sum, m) => sum + (m.totalPayable || 0), 0);
  const currentMonthReceivedLeaseMaintenance = currentMonthLeases.reduce((sum, m) => sum + (m.totalPaid || 0), 0);
  const currentMonthRemainingLeaseMaintenance = currentMonthLeases.reduce((sum, m) => sum + (m.remainingBalance || 0), 0);
  const lastMonthRemainingLeaseMaintenance = lastMonthLeases.reduce((sum, m) => sum + (m.remainingBalance || 0), 0);
  const lastMonthTotalLeaseMaintenance = lastMonthLeases.reduce((sum, m) => sum + (m.totalPayable || 0), 0);

  const totalLeaseFlats = new Set(currentMonthLeases.map(m => m.flat?._id?.toString())).size;
  const receivedLeaseFlats = new Set(currentMonthLeases.filter(m => (m.totalPaid || 0) > 0).map(m => m.flat?._id?.toString())).size;
  const remainingLeaseFlats = new Set(currentMonthLeases.filter(m => (m.remainingBalance || 0) > 0).map(m => m.flat?._id?.toString())).size;
  const lastMonthRemainingLeaseFlats = new Set(lastMonthLeases.filter(m => (m.remainingBalance || 0) > 0).map(m => m.flat?._id?.toString())).size;

  const receivedLeasePercent = currentMonthTotalLeaseMaintenance > 0 ? Math.min(100, Math.round((currentMonthReceivedLeaseMaintenance / currentMonthTotalLeaseMaintenance) * 100)) : 0;
  const remainingLeasePercent = currentMonthTotalLeaseMaintenance > 0 ? Math.round((currentMonthRemainingLeaseMaintenance / currentMonthTotalLeaseMaintenance) * 100) : 0;
  const lastMonthLeasePercent = lastMonthTotalLeaseMaintenance > 0 ? Math.round((lastMonthRemainingLeaseMaintenance / lastMonthTotalLeaseMaintenance) * 100) : 0;

  const isLeasePaymentOnTime = (m) => {
    if (!m.paymentDate || !m.dueDate) return false;
    const payDateIST = moment(m.paymentDate).tz("Asia/Kolkata").startOf("day");
    const dueDateIST = moment(m.dueDate).tz("Asia/Kolkata").startOf("day");
    return payDateIST.isSameOrBefore(dueDateIST);
  };

  const onTimeLeaseFlats = new Set();
  const lateLeaseFlats = new Set();
  let onTimeLeaseAmount = 0;
  let lateLeaseAmount = 0;

  currentMonthLeases.forEach((m) => {
    const flatIdStr = m.flat?._id?.toString();
    if ((m.totalPaid || 0) > 0) {
      if (isLeasePaymentOnTime(m)) {
        onTimeLeaseFlats.add(flatIdStr);
        onTimeLeaseAmount += m.totalPaid;
      } else {
        lateLeaseFlats.add(flatIdStr);
        lateLeaseAmount += m.totalPaid;
      }
    }
  });

  const onTimeLeaseCount = onTimeLeaseFlats.size;
  const lateLeaseCount = lateLeaseFlats.size;
  const totalPaidLeasesCount = onTimeLeaseCount + lateLeaseCount;

  const onTimeLeasePercent = totalPaidLeasesCount > 0 ? Math.round((onTimeLeaseCount / totalPaidLeasesCount) * 100) : 0;
  const lateLeasePercent = totalPaidLeasesCount > 0 ? Math.round((lateLeaseCount / totalPaidLeasesCount) * 100) : 0;

  const totalLeaseDiscountGivenMonthly = currentMonthLeases.reduce((sum, m) => sum + (m.discountAmount || 0), 0);
  const leaseDiscountFlats = new Set(currentMonthLeases.filter(m => (m.discountAmount || 0) > 0).map(m => m.flat?._id?.toString())).size;

  // =========================
  // 5️⃣ Final Dashboard Response
  // =========================
  const dashboard = {
    period: {
      month: monthName,
      year: yearInt,
    },

    flats: {
      totalFlats,
      occupiedFlats,
      emptyFlats,
      occupancyPercent,
    },

    rent: {
      currentMonthTotalRent: {
        amount: currentMonthTotalRent,
        percent: currentMonthTotalRent > 0 ? 100 : 0,
        flats: totalRentFlats,
      },
      currentMonthReceivedRent: {
        amount: currentMonthReceivedRent,
        percent: receivedPercent,
        flats: receivedRentFlats,
      },
      currentMonthRemainingRent: {
        amount: currentMonthRemainingRent,
        percent: remainingPercent,
        flats: remainingRentFlats,
      },
      lastMonthRemainingRent: {
        amount: lastMonthRemainingRent,
        percent: lastMonthPercent,
        flats: lastMonthRemainingFlats,
      },
    },

    payments: {
      onTime: {
        count: onTimeCount,
        amount: onTimeAmount,
        percent: onTimePercent,
        flats: onTimeCount,
      },
      late: {
        count: lateCount,
        amount: lateAmount,
        percent: latePercent,
        flats: lateCount,
      },
    },

    discount: {
      amount: totalDiscountGivenMonthly,
      count: discountFlats,
      percent: currentMonthTotalRent > 0
        ? Math.round(((totalDiscountGivenMonthly / currentMonthTotalRent) * 100) * 1000) / 1000
        : 0,
      flats: discountFlats,
    },

    lease: {
      currentMonthTotalLeaseMaintenance: {
        amount: currentMonthTotalLeaseMaintenance,
        percent: currentMonthTotalLeaseMaintenance > 0 ? 100 : 0,
        flats: totalLeaseFlats,
      },
      currentMonthReceivedLeaseMaintenance: {
        amount: currentMonthReceivedLeaseMaintenance,
        percent: receivedLeasePercent,
        flats: receivedLeaseFlats,
      },
      currentMonthRemainingLeaseMaintenance: {
        amount: currentMonthRemainingLeaseMaintenance,
        percent: remainingLeasePercent,
        flats: remainingLeaseFlats,
      },
      lastMonthRemainingLeaseMaintenance: {
        amount: lastMonthRemainingLeaseMaintenance,
        percent: lastMonthLeasePercent,
        flats: lastMonthRemainingLeaseFlats,
      },
      leaseOnTime: {
        count: onTimeLeaseCount,
        amount: onTimeLeaseAmount,
        percent: onTimeLeasePercent,
        flats: onTimeLeaseCount,
      },
      leaseLate: {
        count: lateLeaseCount,
        amount: lateLeaseAmount,
        percent: lateLeasePercent,
        flats: lateLeaseCount,
      },
      leaseDiscount: {
        amount: totalLeaseDiscountGivenMonthly,
        count: leaseDiscountFlats,
        percent: currentMonthTotalLeaseMaintenance > 0
          ? Math.round(((totalLeaseDiscountGivenMonthly / currentMonthTotalLeaseMaintenance) * 100) * 1000) / 1000
          : 0,
        flats: leaseDiscountFlats,
      },
    },
  };

  return res.json(
    ApiResponse.success(dashboard, "Owner dashboard fetched successfully")
  );
});

// ==========================================
// 📊 Owner Dashboard Drill-down API
// ==========================================
const getOwnerDashboardFlatRents = asyncHandler(async (req, res) => {
  const authUser = req.user;
  if (!authUser || authUser.role !== "Owner") {
    throw new ApiError(403, "Only owners can access this dashboard");
  }
  const ownerId = authUser._id;

  let { month, year, type, page = 1, limit = 10, search = "" } = req.query;
  const now = new Date();
  const yearInt = year ? parseInt(year, 10) : now.getFullYear();
  let monthName;

  if (!month) {
    monthName = MONTH_NAMES[now.getMonth()];
  } else {
    const monthNum = parseInt(month, 10);
    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthName = MONTH_NAMES[monthNum - 1];
    } else {
      monthName = MONTH_NAMES.find((n) => n.toLowerCase() === month.toLowerCase()) || MONTH_NAMES[now.getMonth()];
    }
  }

  // Calculate Target Months
  const monthIndex = MONTH_NAMES.indexOf(monthName);
  const currentMoment = moment({ year: yearInt, month: monthIndex });
  const prevMoment = currentMoment.clone().subtract(1, "month");
  const prevPrevMoment = currentMoment.clone().subtract(2, "month");

  // Determine which set of rents we need based on type
  // Types: total, received, pending, onTime, late -> Current Month Logic
  // Type: lastMonthPending -> Last Month Logic

  let targetRents = [];
  let isLastMonthQuery = type === "lastMonthPending";

  const monthsToFetch = isLastMonthQuery
    ? [
      { month: prevMoment.format("MMMM"), year: prevMoment.year() },
      { month: prevPrevMoment.format("MMMM"), year: prevPrevMoment.year() }
    ]
    : [
      { month: currentMoment.format("MMMM"), year: currentMoment.year() },
      { month: prevMoment.format("MMMM"), year: prevMoment.year() }
    ];

  // Fetch candidate rents
  let query = {
    owner: ownerId,
    $and: [
      { $or: monthsToFetch.map(m => ({ month: m.month, year: m.year })) },
      { $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ]}
    ]
  };

  // Populate needed fields
  const allRents = await Rent.find(query)
    .populate({
      path: "flat",
      select: "flatNumber floorNumber building",
      populate: { path: "building", select: "buildingName" }
    })
    .populate("tenant", "fullName phone profilePhoto conditions")
    .lean();

  // Filter Logic Helper
  const isForTargetMonth = (rent, dashMonth, dashYear) => {
    // ✅ Logic Update: Always match Rent's stored `month` and `year`
    // Match logic with getOwnerDashboard
    const rentMonth = rent.month;
    const rentYear = rent.year;
    return rentMonth === dashMonth && rentYear === dashYear;
  };

  // Filter based on Dashboard Logic
  let filteredRents = [];
  if (isLastMonthQuery) {
    // Logic for Last Month Stats
    const lastMonthName = prevMoment.format("MMMM");
    const lastMonthYear = prevMoment.year();
    filteredRents = allRents.filter(r => isForTargetMonth(r, lastMonthName, lastMonthYear));
  } else {
    // Logic for Current Month Stats
    filteredRents = allRents.filter(r => isForTargetMonth(r, monthName, yearInt));
  }

  // Apply Type Filter
  switch (type) {
    case "received":
      filteredRents = filteredRents.filter(r => (r.totalPaid || 0) > 0);
      break;
    case "pending":
      filteredRents = filteredRents.filter(r => (r.remainingBalance || 0) > 0);
      break;
    case "lastMonthPending":
      filteredRents = filteredRents.filter(r => (r.remainingBalance || 0) > 0);
      break;
    case "onTime":
      filteredRents = filteredRents.filter(r => {
        if ((r.totalPaid || 0) === 0) return false;
        const paymentMode = r.assignment?.conditions?.paymentMode || r.tenant?.conditions?.paymentMode || "Postpaid";
        return isPaymentOnTime(r, paymentMode);
      });
      break;
    case "late":
      filteredRents = filteredRents.filter(r => {
        if ((r.totalPaid || 0) === 0) return false;
        const paymentMode = r.assignment?.conditions?.paymentMode || r.tenant?.conditions?.paymentMode || "Postpaid";
        return !isPaymentOnTime(r, paymentMode);
      });
      break;
    case "total":
    default:
      // No extra filter
      break;
  }

  // Handle Search (Tenant Name or Flat Number)
  if (search) {
    const s = search.toLowerCase();
    filteredRents = filteredRents.filter(r =>
      r.tenant?.fullName?.toLowerCase().includes(s) ||
      r.flat?.flatNumber?.toString().toLowerCase().includes(s) ||
      r.flat?.building?.buildingName?.toLowerCase().includes(s)
    );
  }

  // Pagination
  const total = filteredRents.length;
  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const perPage = Math.max(parseInt(limit, 10) || 10, 1);
  const start = (currentPage - 1) * perPage;
  const paginatedRents = filteredRents.slice(start, start + perPage);

  // Format Response
  const list = paginatedRents.map(r => ({
    rentId: r._id,
    flatId: r.flat?._id,
    flatNumber: r.flat?.flatNumber || "N/A",
    buildingName: r.flat?.building?.buildingName || "N/A",
    tenantId: r.tenant?._id,
    tenantName: r.tenant?.fullName || "Unknown",
    tenantPhone: r.tenant?.phone,
    tenantProfilePhoto: r.tenant?.profilePhoto,

    // Amounts
    baseRent: r.baseRent || 0,
    maintenance: r.maintenanceCharges || 0,
    expenses: r.expenses || 0,
    discountAmount: r.discountAmount || 0,
    previousBalance: r.previousBalance || 0, // Sending for Ref, but Total below excludes it

    // Calculated Total (Rent+Maint+Exp) - MATCHES DASHBOARD
    currentMonthGeneratedAmount:
      (r.baseRent || 0) +
      (r.maintenanceCharges || 0) +
      (r.expenses || 0) -
      (r.discountAmount || 0),

    // Actual Record Values
    totalPayable: r.totalPayable, // Includes Previous Balance
    totalPaid: r.totalPaid || 0,
    remainingBalance: r.remainingBalance || 0,

    status: r.status,
    paymentStatus: r.paymentStatus,
    paidByAdvance: r.paidByAdvance || false,
    carryForwardBalance: r.carryForwardBalance || 0,
    rentDueDate: r.rentDueDate ? moment(r.rentDueDate).utcOffset("+05:30").hour(12).minute(0).second(0).format() : null,
    month: r.month,
    year: r.year,
    paymentMode: r.tenant?.conditions?.paymentMode || "Postpaid"
  }));

  return res.json(
    ApiResponse.success(list, `Rents fetched successfully for ${type}`, {
      total,
      page: currentPage,
      limit: perPage,
      totalPages: Math.ceil(total / perPage)
    })
  );
});

const ownerRegister = asyncHandler(async (req, res) => {
  const { fullName, phone } = req.body;
  const phoneTrimmed = normalizePhone(phone);

  const existingOwner = await Owner.findOne({ phone: phoneTrimmed });
  if (existingOwner) {
    throw new ApiError(409, "Owner already registered with this phone number");
  }

  const rehotraID = await createOrGetRehotraIdByPhone({
    RehotraidModel: Rehotraid,
    phone: phoneTrimmed,
    role: "Owner",
    roleSuffix: "RO",
  });

  const ownerPayload = { fullName, phone: phoneTrimmed, rehotraID };

  const owner = await Owner.create(ownerPayload);

  return res
    .status(201)
    .json(ApiResponse.success(owner, "Owner registered successfully"));
});

const ownerProfile = asyncHandler(async (req, res) => {
  try {
    const ownerId = req.user?._id;

    if (!ownerId) {
      return res.status(401).json(ApiResponse.error("Unauthorized access"));
    }

    // Fetch owner WITH refreshToken (do NOT exclude it)
    const owner = await Owner.findById(ownerId)
      .select(
        "fullName phone email address role religion gender dateOfBirth bankDetails rehotraID " +
        "isActive buildings managers tenants totalFlats addressProof idProof panCard profilePhoto " +
        "occupation education createdAt updatedAt refreshToken"
      )
      .lean();

    if (!owner) {
      return res.status(404).json(ApiResponse.error("Owner not found"));
    }

    // Ensure bankDetails object always exists
    owner.bankDetails = owner.bankDetails || {
      bankName: null,
      accountNumber: null,
      ifscCode: null,
      accountHolderName: null,
      upiId: null,
      signature: null,
    };

    return res.json(
      ApiResponse.success(owner, "Owner profile fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error in ownerProfile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch owner profile"));
  }
});

// const ownerProfile = asyncHandler(async (req, res) => {
//   try {
//     const ownerId = req.user?._id;

//     if (!ownerId) {
//       return res.status(401).json(ApiResponse.error("Unauthorized access"));
//     }

//     // Fetch all owner data from MongoDB (exclude only sensitive fields)
//     const owner = await Owner.findById(ownerId)
//       .select("-token -__v")
//       .lean();

//     if (!owner) {
//       return res.status(404).json(ApiResponse.error("Owner not found"));
//     }

//     // Ensure bankDetails object always exists
//     owner.bankDetails = owner.bankDetails || {
//       bankName: null,
//       accountNumber: null,
//       ifscCode: null,
//       accountHolderName: null,
//       upiId: null,
//       signature: null,
//     };

//     return res.json(
//       ApiResponse.success(owner, "Owner profile fetched successfully")
//     );
//   } catch (error) {
//     console.error("❌ Error in ownerProfile:", error);
//     return res
//       .status(500)
//       .json(ApiResponse.error("Failed to fetch owner profile"));
//   }
// });

const getRoles = asyncHandler(async (req, res) => {
  try {
    // 🔥 Get enum list directly from User model
    let roleList = User.schema.path("role").enumValues;

    // ❌ Remove "Admin" from the list
    roleList = roleList.filter((r) => r !== "Admin");

    return res.status(200).json(
      ApiResponse.success(roleList, "Role list fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error in getRoles:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch role list"));
  }
});

const getReligion = asyncHandler(async (req, res) => {
  try {
    //Extract enum values dynamically from schema
    const religionList = Owner.schema.path("religion").enumValues;

    return res.status(200).json(
      ApiResponse.success(
        religionList,
        "Religion list fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in getReligion:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch religion list"));
  }
});

const getGender = asyncHandler(async (req, res) => {
  try {
    // 🔥 extract enum values dynamically from schema
    const genderList = User.schema.path("gender").enumValues;

    return res.status(200).json(
      ApiResponse.success(genderList, "Gender list fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error in getGender:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch gender list"));
  }
});

const ownerEditProfile = asyncHandler(async (req, res) => {
  const { id } = req.params; // ✅ Get ID from URL
  const user = req.user; // ✅ Authenticated user (from JWT)

  // ✅ Step 1: Authentication check
  if (!user?._id) {
    throw new ApiError(401, "Unauthorized - Please login first");
  }

  // ✅ Step 2: Role validation
  if (user.role !== "Owner" && user.role?.toLowerCase() !== "owner") {
    throw new ApiError(403, "Access denied - Only owners can update owner profiles");
  }

  // ✅ Step 3: Ensure user can only update their own profile
  if (user._id.toString() !== id.toString()) {
    throw new ApiError(403, "Access denied - You can only update your own profile");
  }

  // ✅ Step 4: Extract and sanitize body
  const {
    fullName,
    phone,
    email,
    address,
    isActive,
    religion,
    gender,
    dateOfBirth,
    education,
    occupation,
    idProof,
    addressProof,
    panCard,
    profilePhoto,
    rehotraID,
    bankDetails,
  } = req.validatedBody || req.body;

  // ✅ Step 5: Find owner in DB
  const owner = await Owner.findById(id);
  if (!owner) {
    throw new ApiError(404, "Owner not found");
  }

  // ✅ Step 6: Check for duplicate phone number
  if (phone && phone !== owner.phone) {
    const existingOwner = await Owner.findOne({ phone });
    if (existingOwner && existingOwner._id.toString() !== id.toString()) {
      throw new ApiError(409, "Phone number already exists");
    }
  }

  // ✅ Step 7: Build update object
  const updateData = {};

  // Basic info
  if (fullName !== undefined) updateData.fullName = fullName.trim();
  if (phone !== undefined) updateData.phone = phone.trim();
  if (email !== undefined) updateData.email = email ? email.toLowerCase().trim() : email;
  if (address !== undefined) updateData.address = address ? address.trim() : address;
  if (isActive !== undefined) updateData.isActive = isActive;
  if (religion !== undefined) updateData.religion = religion || null;
  if (gender !== undefined) updateData.gender = gender || null;
  if (dateOfBirth !== undefined) updateData.dateOfBirth = dateOfBirth || null;
  if (education !== undefined) updateData.education = education ? education.trim() : education;
  if (occupation !== undefined) updateData.occupation = occupation ? occupation.trim() : occupation;

  // Identity proofs
  if (idProof !== undefined) updateData.idProof = idProof || null;
  if (addressProof !== undefined) updateData.addressProof = addressProof || null;
  if (panCard !== undefined) updateData.panCard = panCard || null;
  if (profilePhoto !== undefined) updateData.profilePhoto = profilePhoto || null;
  if (rehotraID !== undefined) updateData.rehotraID = rehotraID || null;

  // ✅ Bank details
  if (bankDetails !== undefined) {
    updateData.bankDetails = {
      ...(owner.bankDetails || {}),
      ...(bankDetails.bankName !== undefined && { bankName: bankDetails.bankName || null }),
      ...(bankDetails.accountNumber !== undefined && { accountNumber: bankDetails.accountNumber || null }),
      ...(bankDetails.ifscCode !== undefined && { ifscCode: bankDetails.ifscCode || null }),
      ...(bankDetails.accountHolderName !== undefined && { accountHolderName: bankDetails.accountHolderName || null }),
      ...(bankDetails.upiId !== undefined && { upiId: bankDetails.upiId || null }),
      ...(bankDetails.signature !== undefined && { signature: bankDetails.signature || null }),
    };
  }

  // ✅ Step 8: Handle S3 file uploads (supports nested keys)
  const uploads = req.s3Uploads || {};
  console.log("🚀 ~ req.s3Uploads:", JSON.stringify(uploads, null, 2));

  for (const [key, value] of Object.entries(uploads)) {
    // Handle nested bankDetails object (from middleware)
    if (key === "bankDetails" && typeof value === "object" && !value.url) {
      // Iterate through nested fields (e.g., signature, etc.)
      for (const [nestedKey, nestedFile] of Object.entries(value)) {
        if (nestedFile?.url) {
          updateData.bankDetails = {
            ...(owner.bankDetails || {}),
            ...(updateData.bankDetails || {}),
            [nestedKey]: nestedFile.url,
          };
          // 🗑️ Delete old nested file if it exists
          if (owner.bankDetails && owner.bankDetails[nestedKey]) {
            await deleteObjectByUrl(owner.bankDetails[nestedKey]);
          }
        }
      }
    }
    // Handle flat signature field
    else if (key === "signature" && value?.url) {
      updateData.bankDetails = {
        ...(owner.bankDetails || {}),
        ...(updateData.bankDetails || {}),
        signature: value.url,
      };
      // 🗑️ Delete old signature if it exists
      if (owner.bankDetails && owner.bankDetails.signature) {
        await deleteObjectByUrl(owner.bankDetails.signature);
      }
    }
    // Handle top-level file uploads (idProof, panCard, etc.)
    else if (value?.url) {
      updateData[key] = value.url;
      // 🗑️ Delete old top-level file if it exists
      if (owner[key]) {
        await deleteObjectByUrl(owner[key]);
      }
    }
  }

  console.log("🚀 ~ updateData.bankDetails:", JSON.stringify(updateData.bankDetails, null, 2));

  // ✅ Step 9: Save updates
  const updatedOwner = await Owner.findByIdAndUpdate(
    id,
    { $set: updateData },
    { new: true, runValidators: true }
  ).select("-refreshToken -__v");

  if (!updatedOwner) {
    throw new ApiError(404, "Owner not found");
  }

  // ✅ Step 10: Respond
  return res.json(ApiResponse.success(updatedOwner, "Owner profile updated successfully"));
});

const ownerDeleteProfile = asyncHandler(async (req, res) => {
});

const getallflatbybuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Allow owner, manager, admin
    if (!user || !["owner", "manager", "admin"].includes(user.role?.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    const { buildingId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Invalid Building ID"));
    }

    // Fetch building floors
    const building = await BuildingModel.findById(buildingId);
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Fetch only flats that are NOT assigned to a manager
    const flats = await FlatModel.find({
      building: buildingId,
      $or: [
        { manager: null },
        { manager: { $exists: false } }
      ]
    }).sort({ floorNumber: 1 });

    // Group by floor
    const grouped = building.floors.map((floor) => {
      return {
        floorNumber: floor.floorNumber,
        floorLabel: floor.floorLabel,
        flats: flats
          .filter((f) => f.floorNumber === floor.floorNumber)
          .map((f) => ({
            flatId: f._id,
            flatNumber: f.flatNumber,
            isAvailable: f.isAvailable,
          })),
      };
    });

    return res
      .status(200)
      .json(
        ApiResponse.success(
          { floors: grouped },
          "Flats fetched floor-wise successfully"
        )
      );

  } catch (error) {
    console.error("❌ Error:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});
// const getallflatbybuilding = asyncHandler(async (req, res) => {
//   try {
//     const user = req.user;

//     // Allow owner, manager, admin
//     if (!user || !["owner", "manager", "admin"].includes(user.role?.toLowerCase())) {
//       return res.status(403).json(ApiResponse.error("Access denied"));
//     }

//     const { buildingId } = req.params;

//     if (!mongoose.Types.ObjectId.isValid(buildingId)) {
//       return res.status(400).json(ApiResponse.error("Invalid Building ID"));
//     }

//     // Fetch building floors
//     const building = await BuildingModel.findById(buildingId);
//     if (!building) {
//       return res.status(404).json(ApiResponse.error("Building not found"));
//     }

//     // Fetch all flats for this building
//     const flats = await FlatModel.find({ building: buildingId }).sort({ floorNumber: 1 });

//     // Group by floor
//     const grouped = building.floors.map((floor) => {
//       return {
//         floorNumber: floor.floorNumber,
//         floorLabel: floor.floorLabel,
//         flats: flats
//           .filter((f) => f.floorNumber === floor.floorNumber)
//           .map((f) => ({
//             flatId: f._id,
//             flatNumber: f.flatNumber,
//             isAvailable: f.isAvailable,
//           })),
//       };
//     });

//     return res
//       .status(200)
//       .json(
//         ApiResponse.success(
//           { floors: grouped },
//           "Flats fetched floor-wise successfully"
//         )
//       );

//   } catch (error) {
//     console.error("❌ Error:", error);
//     return res.status(500).json(ApiResponse.error("Failed to fetch flats", error.message));
//   }
// });


const assignPropertyToManager = asyncHandler(async (req, res) => {
  try {
    const owner = req.user;
    const { managerId, buildingId, flatIds, responsibilities } = req.body;

    // 🧩 Validate required fields
    if (!managerId || !buildingId || !flatIds?.length) {
      return res
        .status(400)
        .json(ApiResponse.error("managerId, buildingId, and flatIds are required."));
    }

    // 🔍 1. Verify Manager belongs to this Owner
    const manager = await Manager.findOne({ _id: managerId, owner: owner._id });
    if (!manager) {
      return res
        .status(403)
        .json(ApiResponse.error("Invalid or unauthorized manager."));
    }

    // 🔍 2. Verify Building belongs to this Owner
    const building = await BuildingModel.findOne({ _id: buildingId, owner: owner._id });
    if (!building) {
      return res
        .status(403)
        .json(ApiResponse.error("Building not found or not owned by you."));
    }

    // 🚫 3. Check if flats already assigned to a manager
    const flatsWithManager = await FlatModel.find({
      _id: { $in: flatIds },
      owner: owner._id,
      building: buildingId,
      manager: { $ne: null },
    }).populate("manager", "fullName");

    if (flatsWithManager.length > 0) {
      // Separate flats assigned to different manager vs same manager
      const flatsWithDifferentManager = flatsWithManager.filter(
        (f) => f.manager._id.toString() !== managerId.toString()
      );
      const flatsAlreadyAssignedToSameManager = flatsWithManager.filter(
        (f) => f.manager._id.toString() === managerId.toString()
      );

      // If any flats are assigned to a different manager, block the operation
      if (flatsWithDifferentManager.length > 0) {
        const conflictFlats = flatsWithDifferentManager.map((f) => ({
          flatNumber: f.flatNumber,
          currentManager: f.manager?.fullName || "Unknown",
        }));

        return res.status(400).json(
          ApiResponse.error(
            "Some flats are already assigned to another manager. Please unassign them first.",
            { conflictFlats }
          )
        );
      }

      // If all flats are already assigned to the same manager, inform the user
      if (flatsAlreadyAssignedToSameManager.length === flatIds.length) {
        return res.status(400).json(
          ApiResponse.error(
            "All selected flats are already assigned to this manager.",
            {
              alreadyAssignedFlats: flatsAlreadyAssignedToSameManager.map((f) => ({
                flatNumber: f.flatNumber,
                manager: f.manager?.fullName || "Unknown",
              })),
            }
          )
        );
      }

      // If some flats are already assigned to the same manager, warn but continue
      if (flatsAlreadyAssignedToSameManager.length > 0) {
        console.log(
          `⚠️ ${flatsAlreadyAssignedToSameManager.length} flat(s) already assigned to this manager, skipping them.`
        );
      }
    }

    // ✅ 4. Assign flats to manager
    const updatedFlats = await FlatModel.updateMany(
      {
        _id: { $in: flatIds },
        owner: owner._id,
        building: buildingId,
      },
      { $set: { manager: managerId } }
    );

    // ✅ 4b. Also update any existing Active/Pending Assignments on these flats
    // so the manager reference is consistent everywhere
    const assignmentUpdate = await Assignment.updateMany(
      {
        flat: { $in: flatIds },
        status: { $in: ["Active", "Pending Acceptance", "Upcoming"] },
        $or: [
          { manager: null },
          { manager: { $exists: false } },
        ],
      },
      { $set: { manager: managerId } }
    );
    if (assignmentUpdate.modifiedCount > 0) {
      console.log(`✅ Updated ${assignmentUpdate.modifiedCount} active assignment(s) with manager ${managerId}`);
    }

    // ✅ 4c. Also update tenant.manager for any active tenants in these flats
    const activeTenants = await Tenant.find({
      flat: { $in: flatIds },
      isActiveTenant: true,
      $or: [
        { manager: null },
        { manager: { $exists: false } },
      ],
    }).select("_id");
    if (activeTenants.length > 0) {
      await Tenant.updateMany(
        { _id: { $in: activeTenants.map(t => t._id) } },
        { $set: { manager: managerId } }
      );
      console.log(`✅ Updated ${activeTenants.length} active tenant(s) with manager ${managerId}`);
    }

    // ✅ 5. Update manager's flat list
    const flatSet = new Set([
      ...manager.managedFlats.map((f) => f.toString()),
      ...flatIds.map((id) => id.toString()),
    ]);
    manager.managedFlats = Array.from(flatSet);

    // Add building if manager has any flat inside this building
    const hasFlatsInBuilding = await FlatModel.exists({
      manager: managerId,
      building: buildingId,
    });
    if (hasFlatsInBuilding && !manager.managedBuildings.includes(buildingId)) {
      manager.managedBuildings.push(buildingId);
    }

    // ✅ Update assignedProperties array
    const existingPropertyIndex = manager.assignedProperties.findIndex(
      (prop) => prop.building?.toString() === buildingId.toString()
    );

    if (existingPropertyIndex >= 0) {
      // Building already exists, merge flats
      const existingFlats = manager.assignedProperties[existingPropertyIndex].flats.map(f => f.toString());
      const mergedFlats = [...new Set([...existingFlats, ...flatIds.map(id => id.toString())])];
      manager.assignedProperties[existingPropertyIndex].flats = mergedFlats;
    } else {
      // New building assignment
      manager.assignedProperties.push({
        building: buildingId,
        flats: flatIds,
      });
    }

    if (responsibilities) {
      manager.responsibilities = responsibilities;
    }

    await manager.save();

    // ✅ 6. Update building.managers array (add manager if not already present)
    const newManagerId = managerId.toString();
    const isManagerInBuilding = building.managers?.some(m => m.toString() === newManagerId);

    if (!isManagerInBuilding) {
      if (!building.managers) building.managers = [];
      building.managers.push(managerId);
      await building.save();
    }

    // Verify the update by fetching the building again
    const verifyBuilding = await BuildingModel.findById(buildingId).select('managers buildingName').lean();

    // 🎯 Final Correct Response Format
    return res.status(200).json(
      ApiResponse.success(
        {
          managerId,
          buildingId,
          assignedFlats: flatIds,
          updatedFlatsCount: updatedFlats.matchedCount, // Use matchedCount instead of modifiedCount
          modifiedCount: updatedFlats.modifiedCount, // How many were actually updated
          buildingManagerUpdated: verifyBuilding.managers?.some(m => m.toString() === newManagerId),
        },
        "Flats assigned successfully to manager"
      )
    );
  } catch (error) {
    console.error("❌ Error assigning property:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to assign property", error.message));
  }
});

const unassignProperty = asyncHandler(async (req, res) => {
  try {
    const owner = req.user;
    const { managerId, buildingId, flatIds, responsibilities } = req.body;

    // ✅ 1. Validate input
    if (!managerId || !buildingId || !flatIds?.length) {
      return res
        .status(400)
        .json(ApiResponse.error("managerId, buildingId, and flatIds are required."));
    }

    // ✅ 2. Verify manager belongs to this owner
    const manager = await Manager.findOne({
      _id: managerId,
      owner: owner._id,
    });

    if (!manager) {
      return res
        .status(403)
        .json(ApiResponse.error("Invalid or unauthorized manager."));
    }

    // ✅ 3. Verify building belongs to this owner
    const building = await BuildingModel.findOne({
      _id: buildingId,
      owner: owner._id,
    });

    if (!building) {
      return res
        .status(403)
        .json(ApiResponse.error("Building not found or not owned by you."));
    }

    // ✅ 4. Unassign manager from selected flats
    const updatedFlats = await FlatModel.updateMany(
      {
        _id: { $in: flatIds },
        owner: owner._id,
        manager: managerId,
      },
      { $set: { manager: null } }
    );

    // ✅ 4b. Also clear manager from active Assignments on these flats
    const assignmentClear = await Assignment.updateMany(
      {
        flat: { $in: flatIds },
        manager: managerId,
        status: { $in: ["Active", "Pending Acceptance", "Upcoming"] },
      },
      { $set: { manager: null } }
    );
    if (assignmentClear.modifiedCount > 0) {
      console.log(`✅ Cleared manager from ${assignmentClear.modifiedCount} active assignment(s)`);
    }

    // ✅ 4c. Also clear manager from active tenants in these flats
    await Tenant.updateMany(
      {
        flat: { $in: flatIds },
        manager: managerId,
        isActiveTenant: true,
      },
      { $set: { manager: null } }
    );

    // ✅ 5. Remove these flats from manager’s managedFlats
    manager.managedFlats = manager.managedFlats.filter(
      (flatId) => !flatIds.includes(flatId.toString())
    );

    // ✅ 6. If manager no longer manages any flat from this building, remove building from manager
    const remainingFlatsInBuilding = await FlatModel.countDocuments({
      building: buildingId,
      manager: managerId,
    });

    if (remainingFlatsInBuilding === 0) {
      manager.managedBuildings = manager.managedBuildings.filter(
        (b) => b.toString() !== buildingId.toString()
      );

      // Remove from assignedProperties as well
      manager.assignedProperties = manager.assignedProperties.filter(
        (prop) => prop.building?.toString() !== buildingId.toString()
      );
    } else {
      // Remove only the unassigned flats from assignedProperties
      const propertyIndex = manager.assignedProperties.findIndex(
        (prop) => prop.building?.toString() === buildingId.toString()
      );

      if (propertyIndex >= 0) {
        manager.assignedProperties[propertyIndex].flats = manager.assignedProperties[propertyIndex].flats.filter(
          (flatId) => !flatIds.includes(flatId.toString())
        );

        // ✅ FIX: If manager has no assigned flats left for this building, remove building entirely
        if (manager.assignedProperties[propertyIndex].flats.length === 0) {
          manager.assignedProperties.splice(propertyIndex, 1);

          manager.managedBuildings = manager.managedBuildings.filter(
            (b) => b.toString() !== buildingId.toString()
          );

          // Force remove manager from building managers list
          building.managers = building.managers?.filter(m => m.toString() !== managerId.toString()) || [];
          await building.save();
        }
      }
    }

    // ✅ Update responsibilities if provided
    if (responsibilities) {
      manager.responsibilities = responsibilities;
    }

    await manager.save();

    // ✅ 7. If manager has no more flats in this building, remove from managers array
    if (remainingFlatsInBuilding === 0) {
      building.managers = building.managers?.filter(m => m.toString() !== managerId.toString()) || [];
      await building.save();
    }

    // ✅ 8. Success Response
    return res.status(200).json(
      ApiResponse.success(
        {
          managerId,
          buildingId,
          unassignedFlatsCount: updatedFlats.modifiedCount,
        },
        "Manager unassigned successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error unassigning manager:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to unassign manager", error.message));
  }
});

const getManagersByOwner = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view managers."));
    }

    const managers = await Manager.find({ owner: user._id })
      .select("_id fullName rehotraID phone isActive profilePhoto")
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json(
        ApiResponse.success(
          managers,                        // ✅ data
          "Managers fetched successfully"  // ✅ message
        )
      );
  } catch (error) {
    console.error("❌ Error fetching managers:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch managers", error.message));
  }
});

const gettenantsbyowner = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user) {
      return res
        .status(401)
        .json(ApiResponse.error("Unauthorized access"));
    }

    const role = user.role?.toLowerCase();
    if (!["owner", "manager", "admin"].includes(role)) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    // 📌 Pagination & Search Input
    let page = parseInt(req.query.page) || 1;
    let limit = parseInt(req.query.limit) || 10;
    let skip = (page - 1) * limit;
    const search = req.query.search?.trim() || "";

    let query = {}; // ✅ Show ALL tenants (supports multi-flat assignment)
    const searchFilter = search
      ? {
        $or: [
          // { fullName: { $regex: search, $options: "i" } },
          { religion: { $regex: search, $options: "i" } },
          { gender: { $regex: search, $options: "i" } },
          { rehotraID: { $regex: search, $options: "i" } },
          { phone: { $regex: search, $options: "i" } },
        ],
      }
      : null;

    // ---------------------------------------------------------
    //  ADMIN → all inactive tenants
    // ---------------------------------------------------------
    if (role === "admin") {
      // Add search filter - search by name, religion, gender, rehotraID, phone
      if (searchFilter) query = { ...query, ...searchFilter };

      const total = await Tenant.countDocuments(query);

      const tenants = await Tenant.find(query)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant education occupation owner manager flat building createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit);

      return res.status(200).json(
        ApiResponse.success(
          tenants,
          "Tenants fetched successfully",
          {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          }
        )
      );
    }

    // ---------------------------------------------------------
    //  OWNER → show own/manager-created tenants first, then ALL unassigned
    // ---------------------------------------------------------
    if (role === "owner") {
      // Get owner's managers
      const ownerManagers = await Manager.find({ owner: user._id }).select("_id");
      const managerIds = ownerManagers.map(m => m._id);

      // Query 1: Tenants created by owner OR their managers (PRIORITY)
      const priorityQuery = {
        $and: [
          {
            $or: [
              { createdBy: user._id },
              { createdBy: { $in: managerIds } },
            ],
          },
          ...(searchFilter ? [searchFilter] : []),
        ],
      };

      // Query 2: ALL other unassigned tenants (not created by owner/managers)
      const otherQuery = {
        $and: [
          { createdBy: { $nin: [user._id, ...managerIds] } },
          ...(searchFilter ? [searchFilter] : []),
        ],
      };

      // Get counts
      const priorityCount = await Tenant.countDocuments(priorityQuery);
      const otherCount = await Tenant.countDocuments(otherQuery);
      const total = priorityCount + otherCount;

      // Fetch priority tenants (own/manager created)
      const priorityTenants = await Tenant.find(priorityQuery)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .lean();

      // Fetch other unassigned tenants
      const otherTenants = await Tenant.find(otherQuery)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .lean();

      // Merge: priority first, then others
      const allTenants = [...priorityTenants, ...otherTenants];

      // ✅ Deduplicate by _id to prevent duplicate tenants
      const seen = new Set();
      const uniqueTenants = allTenants.filter(tenant => {
        const id = tenant._id.toString();
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });

      // Apply pagination to deduplicated result
      const paginatedTenants = uniqueTenants.slice(skip, skip + limit);

      return res.status(200).json(
        ApiResponse.success(
          paginatedTenants,
          "Tenants fetched successfully",
          {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            priorityCount,  // How many are own/manager-created
            otherCount,     // How many are from other owners
          }
        )
      );
    }

    // ---------------------------------------------------------
    //  MANAGER → show own-created first, then owner's, then ALL unassigned
    // ---------------------------------------------------------
    if (role === "manager") {
      const managerRecord = await Manager.findById(user._id).select("owner");

      if (!managerRecord) {
        return res
          .status(403)
          .json(ApiResponse.error("Manager record not found"));
      }

      const ownerId = managerRecord.owner;

      // Query 1: Tenants created by this manager (HIGHEST PRIORITY)
      const myTenantsQuery = {
        $and: [
          { createdBy: user._id },
          ...(searchFilter ? [searchFilter] : []),
        ],
      };

      // Query 2: ALL other unassigned tenants
      const otherQuery = {
        $and: [
          { createdBy: { $ne: user._id } },
          ...(searchFilter ? [searchFilter] : []),
        ],
      };

      // Get counts
      const myCount = await Tenant.countDocuments(myTenantsQuery);
      const otherCount = await Tenant.countDocuments(otherQuery);
      const total = myCount + otherCount;

      // Fetch manager's own created tenants
      const myTenants = await Tenant.find(myTenantsQuery)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .lean();

      // Fetch all other unassigned tenants
      const otherTenants = await Tenant.find(otherQuery)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .lean();

      // Merge: own first, then others
      const allTenants = [...myTenants, ...otherTenants];

      // ✅ Deduplicate by _id to prevent duplicate tenants
      const seen = new Set();
      const uniqueTenants = allTenants.filter(tenant => {
        const id = tenant._id.toString();
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });

      // Apply pagination to deduplicated result
      const paginatedTenants = uniqueTenants.slice(skip, skip + limit);

      return res.status(200).json(
        ApiResponse.success(
          paginatedTenants,
          "Tenants fetched successfully",
          {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            myCreatedCount: myCount,
            otherCount,
          }
        )
      );
    }

  } catch (error) {
    console.error("❌ Error fetching tenants:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});

/**
 * 📋 GET MY CREATED TENANTS (Only show tenants created by owner/manager)
 * - Owner,manager: Shows tenants created by owner OR their managers (no other unassigned)
 * Supports: search, pagination
 */
const getMyCreatedTenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const role = req.userType || user.role;

    if (!["owner", "manager"].includes(role.toLowerCase())) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only Owner or Manager can access."));
    }

    // Pagination
    let { page = 1, limit = 10, search = "" } = req.query;
    page = parseInt(page);
    limit = parseInt(limit);
    const skip = (page - 1) * limit;
    search = search.trim();

    // Search filter
    const searchFilter = search ? {
      $or: [
        { fullName: { $regex: search, $options: "i" } },
        { phone: { $regex: search, $options: "i" } },
        { rehotraID: { $regex: search, $options: "i" } },
        { religion: { $regex: search, $options: "i" } },
      ]
    } : {};

    let query = {};

    // ---------------------------------------------------------
    //  OWNER → show tenants created by owner OR their managers OR linked to owner
    // ---------------------------------------------------------
    if (role.toLowerCase() === "owner") {
      // Get owner's managers
      const ownerManagers = await Manager.find({ owner: user._id }).select("_id");
      const managerIds = ownerManagers.map(m => m._id);

      query = {
        $or: [
          { createdBy: user._id },
          { createdBy: { $in: managerIds } },
          { owner: user._id },  // ✅ Fallback: tenants linked to this owner
        ],
        ...searchFilter,
      };
    }

    // ---------------------------------------------------------
    //  MANAGER → show tenants created by manager OR their owner OR linked to owner
    // ---------------------------------------------------------
    if (role.toLowerCase() === "manager") {
      const managerRecord = await Manager.findById(user._id).select("owner");
      const ownerId = managerRecord?.owner;

      query = {
        $or: [
          { createdBy: user._id },          // Manager's own created
          ...(ownerId ? [{ createdBy: ownerId }] : []),  // Owner's created
          ...(ownerId ? [{ owner: ownerId }] : []),      // ✅ Fallback: tenants linked to owner
        ],
        ...searchFilter,
      };
    }

    // ✅ Only show unassigned tenants (exclude already assigned)
    // query.isActiveTenant = false;
    // ✅ Exclude tenants who were assigned as Roommates (they should be assigned via addBachelorToSharedFlat)
    // query.tenantType = { $ne: "Roommate" };  // Not needed after unassignTenant fix

    // Get total count
    const total = await Tenant.countDocuments(query);

    // Fetch tenants
    const tenants = await Tenant.find(query)
      .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
      .populate("flat", "flatNumber floorNumber")
      .populate("building", "buildingName")
      .populate("createdBy", "fullName phone role")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    return res.status(200).json(
      ApiResponse.success(
        tenants,
        "My created tenants fetched successfully",
        {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          searchApplied: Boolean(search),
        }
      )
    );

  } catch (error) {
    console.error("❌ Error fetching my created tenants:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});

const getOwnerNotificationSettings = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      throw new ApiError(403, "Only owners can access notification settings");
    }

    const settings = await ensureOwnerNotificationSettings(user._id);

    return res
      .status(200)
      .json(
        ApiResponse.success(
          settings,
          "Notification settings fetched successfully"
        )
      );
  } catch (error) {
    console.error("❌ Error fetching notification settings:", error);
    return res
      .status(error.statusCode || 500)
      .json(ApiResponse.error(error.message || "Failed to fetch notifications"));
  }
});

const toggleOwnerNotification = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { key, enabled, updates } = req.body;

    if (!user || user.role !== "Owner") {
      throw new ApiError(403, "Only owners can update notification settings");
    }

    let updatePayload = {};

    if (updates && typeof updates === "object" && !Array.isArray(updates)) {
      updatePayload = updates;
    } else if (key !== undefined) {
      updatePayload = { [key]: enabled };
    }

    const updateEntries = Object.entries(updatePayload);

    if (!updateEntries.length) {
      throw new ApiError(400, "Provide at least one notification key to update");
    }

    const invalidEntries = updateEntries.filter(
      ([notificationKey, value]) =>
        !NOTIFICATION_KEYS.includes(notificationKey) || typeof value !== "boolean"
    );

    if (invalidEntries.length) {
      const invalidKeys = invalidEntries.map(([k]) => k).join(", ");
      throw new ApiError(400, `Invalid notification keys or values: ${invalidKeys}`);
    }

    const updatedSettings = await NotificationSetting.findOneAndUpdate(
      { owner: user._id },
      {
        $set: updatePayload,
        $setOnInsert: { owner: user._id, user: user._id },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    return res
      .status(200)
      .json(
        ApiResponse.success(
          updatedSettings,
          "Notification settings updated successfully"
        )
      );
  } catch (error) {
    console.error("❌ Error toggling notification setting:", error);
    return res
      .status(error.statusCode || 500)
      .json(ApiResponse.error(error.message || "Failed to update notification"));
  }
});

const getassignesdflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { managerId, buildingId } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view assigned flats"));
    }

    if (!managerId || !buildingId) {
      return res
        .status(400)
        .json(ApiResponse.error("managerId and buildingId are required"));
    }

    if (!mongoose.Types.ObjectId.isValid(managerId) || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Invalid managerId or buildingId"));
    }

    const manager = await Manager.findOne({ _id: managerId, owner: user._id })
      .select("_id fullName phone rehotraID")
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found or not linked to you"));
    }

    const building = await BuildingModel.findOne({ _id: buildingId, owner: user._id })
      .select("_id buildingName floors")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found or not owned by you"));
    }

    const assignedFlats = await FlatModel.find({
      building: buildingId,
      owner: user._id,
      manager: managerId,
    })
      .select("_id flatNumber floorNumber floorLabel building manager")
      .lean();

    const floorMeta = {};
    building.floors?.forEach((floor) => {
      floorMeta[floor.floorNumber] = {
        floorId: floor._id,
        floorNumber: floor.floorNumber,
        floorLabel: floor.floorLabel,
      };
    });

    const grouped = {};

    assignedFlats.forEach((flat) => {
      const floorNumber = typeof flat.floorNumber === "number" ? flat.floorNumber : 0;
      if (!grouped[floorNumber]) {
        const meta = floorMeta[floorNumber] || {
          floorId: null,
          floorNumber,
          floorLabel: flat.floorLabel || `Floor ${floorNumber}`,
        };

        grouped[floorNumber] = {
          ...meta,
          flats: [],
        };
      }

      grouped[floorNumber].flats.push({
        flatId: flat._id,
        flatNumber: flat.flatNumber,
        buildingId: flat.building?.toString(),
        managerId: flat.manager?.toString(),
      });
    });

    const floors = Object.values(grouped).sort((a, b) => a.floorNumber - b.floorNumber);

    return res.status(200).json(
      ApiResponse.success(
        {
          building: {
            buildingId: building._id,
            buildingName: building.buildingName,
          },
          manager: {
            managerId: manager._id,
            name: manager.fullName,
            phone: manager.phone || null,
            rehotraID: manager.rehotraID || null,
          },
          totalAssignedFlats: assignedFlats.length,
          floors,
        },
        floors.length
          ? "Assigned flats fetched successfully"
          : "No flats assigned to this manager for the selected building"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching assigned flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch assigned flats", error.message));
  }
});

const gettotalflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view their flats"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { owner: user._id };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Flats should NOT be filtered by date - we always show all flats owned by the user
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: user._id,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      orConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      filter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(filter);

    const flats = await FlatModel.find(filter)
      .populate({
        path: "building",
        select: "_id buildingName",
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart refreshTokens",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    // ✅ Parse Month/Year properly for filtering
    let filterMonthName = null;
    let filterYear = null;

    if (month) {
      const monthNum = parseInt(month, 10);
      if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
        filterMonthName = MONTH_NAMES[monthNum - 1];
      } else {
        filterMonthName = MONTH_NAMES.find(m => m.toLowerCase() === month.toLowerCase());
      }
    }
    if (year) {
      filterYear = parseInt(year, 10);
    }

    // 🆕 Fetch Active/Pending Assignments for these flats to get accurate assignmentId and conditions
    const flatIds = flats.map((flat) => flat._id);
    const activeAssignments = await Assignment.find({
      flat: { $in: flatIds },
      status: { $in: ["Active", "Pending Acceptance"] }
    }).populate({
      path: "tenant",
      select: "_id fullName phone conditions leaseStart refreshTokens",
    }).lean();

    const assignmentMap = new Map();
    activeAssignments.forEach((a) => {
      assignmentMap.set(a.flat.toString(), a);
    });

    // 🆕 Fetch active/pending LeaseAgreements for these flats
    const leaseFlats = flats.filter(f => f.usageType === "Lease");
    const activeLeases = leaseFlats.length
      ? await LeaseAgreement.find({
          flat: { $in: leaseFlats.map(f => f._id) },
          status: { $in: ["Active", "Pending Acceptance"] }
        }).populate({
          path: "tenant",
          select: "_id fullName phone conditions leaseStart refreshTokens",
        }).lean()
      : [];
    const leaseMap = new Map();
    activeLeases.forEach(l => leaseMap.set(l.flat.toString(), l));

    const tenantIdSet = new Set();
    flats.forEach(f => {
      if (f.tenant) tenantIdSet.add(f.tenant._id.toString());
    });
    activeAssignments.forEach(a => {
      if (a.tenant?._id) tenantIdSet.add(a.tenant._id.toString());
    });
    activeLeases.forEach(l => {
      if (l.tenant?._id) tenantIdSet.add(l.tenant._id.toString());
    });
    const tenantIds = Array.from(tenantIdSet).map(id => new mongoose.Types.ObjectId(id));

    let rentMap = new Map();
    if (tenantIds.length) {
      const rentQuery = { tenant: { $in: tenantIds } };

      // ✅ Apply Date Filter if provided
      if (filterMonthName) rentQuery.month = filterMonthName;
      if (filterYear) rentQuery.year = filterYear;

      const rentRecords = await Rent.find(rentQuery)
        .sort({ createdAt: -1 })
        .select("tenant flat rentDueDate totalPayable totalPaid remainingBalance paymentStatus month year rentStartDate")
        .lean();

      rentRecords.forEach((record) => {
        if (!rentMap.has(record.tenant.toString())) {
          rentMap.set(record.tenant.toString(), record);
        }
      });
    }

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    const list = await Promise.all(flats.map(async (flat) => {
      const assignment = assignmentMap.get(flat._id.toString());
      const lease = leaseMap.get(flat._id.toString());
      const activeTenant = assignment?.tenant || lease?.tenant || flat.tenant;
      const isOccupied = Boolean(activeTenant);

      const paymentMode = isOccupied
        ? (flat.usageType === "Lease"
            ? (lease?.terms?.maintenancePaymentMode || "Postpaid")
            : (assignment?.conditions?.paymentMode ?? activeTenant?.conditions?.paymentMode))
        : undefined;
      // ✅ Agreement must come from THIS flat's tenant only (not shared)
      const tenantInfo = isOccupied
        ? {
          tenantId: activeTenant?._id || "",
          tenantName: safe(activeTenant?.fullName),
          assignmentId: flat.usageType === "Lease" && lease ? lease._id.toString() : (assignment ? assignment._id.toString() : ""),
          agreement: flat.usageType === "Lease" && lease ? (lease.agreementDocument || null) : (assignment?.conditions?.agreement || activeTenant?.conditions?.agreement || null),
          rentDueDate: rentMap.get(activeTenant?._id?.toString() || "")?.rentDueDate
            ? moment(rentMap.get(activeTenant?._id?.toString() || "")?.rentDueDate).utcOffset("+05:30").hour(12).minute(0).second(0).format()
            : "",
          assignedDate: assignment?.conditions?.rentStartDate || activeTenant?.conditions?.moveInDate || activeTenant?.leaseStart || rentMap.get(activeTenant?._id?.toString())?.rentStartDate || null,
          unassignedDate: null,
          status: lease ? lease.status : (assignment?.status || "Active"),
          isLoggedIn: Boolean(activeTenant?.refreshTokens && activeTenant.refreshTokens.length > 0),
          paymentMode
        }
        : {
          tenantId: "",
          tenantName: "",
          assignmentId: "",
          agreement: null,
          rentDueDate: "",
          assignedDate: null,
          unassignedDate: null,
          status: "Inactive",
          isLoggedIn: false,
          paymentMode
        };

      const buildingInfo = flat.building
        ? {
          buildingId: flat.building._id,
          buildingName: safe(flat.building.buildingName),
        }
        : {
          buildingId: "",
          buildingName: "",
        };

      // Get rent info for this flat
      const rentInfo = activeTenant ? rentMap.get(activeTenant._id.toString()) : null;

      // Rent details object (only for occupied flats with rent records)
      const rentDetails = isOccupied && rentInfo
        ? {
          totalPayable: rentInfo.totalPayable || 0,
          totalPaid: rentInfo.totalPaid || 0,
          remainingBalance: rentInfo.remainingBalance || 0,
          paymentStatus: rentInfo.paymentStatus || "Pending",
          month: rentInfo.month || "",
          year: rentInfo.year || "",
          rentDueDate: rentInfo.rentDueDate ? moment(rentInfo.rentDueDate).utcOffset("+05:30").hour(12).minute(0).second(0).format() : "",
          paymentMode
        }
        : {
          totalPayable: 0,
          totalPaid: 0,
          remainingBalance: 0,
          paymentStatus: "",
          month: "",
          year: "",
          rentDueDate: "",
          paymentMode
        };

      let leaseAmountPaymentStatus = null;
      let maintenancePaymentStatus = null;
      let maintenanceIncluded = false;

      if (flat.usageType === "Lease") {
        if (lease) {
          maintenanceIncluded = lease.terms?.maintenanceIncluded || false;
          leaseAmountPaymentStatus = lease.leasePaymentStatus || "Pending";
          try {
            const maintObj = await leaseService.getCurrentMaintenance({
              leaseId: lease._id,
              month,
              year
            });
            maintenancePaymentStatus = maintObj?.status || "Pending";
          } catch (error) {
            maintenancePaymentStatus = "Error";
          }
        }
      }

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: safe(flat.flatType),
        leaseAmount: flat.leaseAmount || 0,
        leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
        usageType: flat.usageType || "Rent",
        isLease: flat.usageType === "Lease",
        maintenanceIncluded,
        leaseAmountPaymentStatus,
        maintenancePaymentStatus,
        ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
        status: isOccupied ? "Occupied" : "Vacant",
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(flat.floorLabel),
        building: buildingInfo,
        tenant: tenantInfo,
        rent: rentDetails,
        paymentMode,
        assignmentStatus: lease ? lease.status : (assignment?.status || (isOccupied ? "Active" : "Inactive")),
      };
    }));

    return res.status(200).json(
      ApiResponse.success(list, "Flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching total flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const getOccupiedflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view occupied flats"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { owner: user._id, isAvailable: false };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Occupied flats should NOT be filtered by date - we always show current occupied flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: user._id,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      const tenantMatches = await Tenant.find({
        owner: user._id,
        fullName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const tenantIds = tenantMatches.map((t) => t._id);
      if (tenantIds.length) {
        orConditions.push({ tenant: { $in: tenantIds } });
      }

      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      orConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      filter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(filter);

    const flats = await FlatModel.find(filter)
      .populate({
        path: "building",
        select: "_id buildingName floors",
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart refreshTokens",
      })
      .populate({
        path: "manager",
        select: "_id fullName",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    // ✅ Parse Month/Year properly for filtering
    let filterMonthName = null;
    let filterYear = null;

    if (month) {
      const monthNum = parseInt(month, 10);
      if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
        filterMonthName = MONTH_NAMES[monthNum - 1];
      } else {
        filterMonthName = MONTH_NAMES.find(m => m.toLowerCase() === month.toLowerCase());
      }
    }
    if (year) {
      filterYear = parseInt(year, 10);
    }

    const flatIds = flats.map((flat) => flat._id);

    // 🆕 Fetch Active/Pending Assignments for accurate assignmentId and conditions
    const activeAssignments = await Assignment.find({
      flat: { $in: flatIds },
      status: { $in: ["Active", "Pending Acceptance"] }
    }).populate({
      path: "tenant",
      select: "_id fullName phone conditions leaseStart refreshTokens",
    }).lean();

    const assignmentMap = new Map();
    activeAssignments.forEach((a) => assignmentMap.set(a.flat.toString(), a));

    const rentQuery = { flat: { $in: flatIds } };

    // ✅ Apply Date Filter if provided
    if (filterMonthName) rentQuery.month = filterMonthName;
    if (filterYear) rentQuery.year = filterYear;

    const rentRecords = await Rent.find(rentQuery)
      .sort({ createdAt: -1 })
      .select("flat rentDueDate totalPayable paymentStatus month year")
      .lean();

    const rentMap = new Map();
    rentRecords.forEach((record) => {
      const flatId = record.flat?.toString();
      if (flatId && !rentMap.has(flatId)) {
        rentMap.set(flatId, record);
      }
    });

    // 🆕 Fetch active/pending LeaseAgreements for these flats
    const leaseFlats = flats.filter(f => f.usageType === "Lease");
    const activeLeases = leaseFlats.length
      ? await LeaseAgreement.find({
          flat: { $in: leaseFlats.map(f => f._id) },
          status: { $in: ["Active", "Pending Acceptance"] }
        }).populate({
          path: "tenant",
          select: "_id fullName phone conditions leaseStart refreshTokens",
        }).lean()
      : [];
    const leaseMap = new Map();
    activeLeases.forEach(l => leaseMap.set(l.flat.toString(), l));

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    const list = await Promise.all(flats.map(async (flat) => {
      const assignment = assignmentMap.get(flat._id.toString());
      const lease = leaseMap.get(flat._id.toString());
      const rentInfo = rentMap.get(flat._id.toString());
      const activeTenant = assignment?.tenant || lease?.tenant || flat.tenant;
      const floorMeta = flat.building?.floors?.find(
        (floor) => floor.floorNumber === flat.floorNumber
      );

      const paymentMode = flat.usageType === "Lease"
        ? (lease?.terms?.maintenancePaymentMode || "Postpaid")
        : (assignment?.conditions?.paymentMode || activeTenant?.conditions?.paymentMode);
      let leaseAmountPaymentStatus = null;
      let maintenancePaymentStatus = null;
      let maintenanceIncluded = false;

      if (flat.usageType === "Lease") {
        if (lease) {
          maintenanceIncluded = lease.terms?.maintenanceIncluded || false;
          leaseAmountPaymentStatus = lease.leasePaymentStatus || "Pending";
          try {
            const maintObj = await leaseService.getCurrentMaintenance({
              leaseId: lease._id,
              month,
              year
            });
            maintenancePaymentStatus = maintObj?.status || "Pending";
          } catch (error) {
            maintenancePaymentStatus = "Error";
          }
        }
      }

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: safe(flat.flatType),
        leaseAmount: flat.leaseAmount || 0,
        leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
        usageType: flat.usageType || "Rent",
        isLease: flat.usageType === "Lease",
        maintenanceIncluded,
        leaseAmountPaymentStatus,
        maintenancePaymentStatus,
        ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat.floorLabel),
        floorId: floorMeta?._id || "",
        building: {
          buildingId: flat.building?._id || "",
          buildingName: safe(flat.building?.buildingName),
        },
        tenant: {
          tenantId: activeTenant?._id || "",
          tenantName: safe(activeTenant?.fullName),
          assignmentId: flat.usageType === "Lease" && lease ? lease._id.toString() : (assignment ? assignment._id.toString() : ""),
          agreement: flat.usageType === "Lease" && lease ? (lease.agreementDocument || null) : (assignment?.conditions?.agreement || activeTenant?.conditions?.agreement || null),
          isLoggedIn: Boolean(activeTenant?.refreshTokens && activeTenant.refreshTokens.length > 0),
          // paymentMode
        },
        manager: {
          managerId: flat.manager?._id || "",
          managerName: safe(flat.manager?.fullName),
        },
        rent: {
          dueDate: rentInfo?.rentDueDate ? moment(rentInfo.rentDueDate).utcOffset("+05:30").hour(12).minute(0).second(0).format() : "",
          amount: safe(rentInfo?.totalPayable, 0),
          paymentStatus: safe(rentInfo?.paymentStatus),
          // paymentMode
        },
        assignedDate: assignment?.conditions?.rentStartDate || activeTenant?.conditions?.moveInDate || activeTenant?.leaseStart || rentInfo?.rentStartDate || null,
        unassignedDate: null, // Occupied flats don't have unassigned date
        status: "Active",     // Always active for occupied flats
        paymentMode,
        assignmentStatus: lease ? lease.status : (assignment?.status || "Active"),
      };
    }));

    return res.status(200).json(
      ApiResponse.success(list, "Occupied flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching occupied flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch occupied flats", error.message));
  }
});

const getTotalflatrents = asyncHandler(async (req, res) => {
  return fetchOwnerDashboardRents(req, res, 'total');
});

const getOwnerReceivedflatrents = asyncHandler(async (req, res) => {
  return fetchOwnerDashboardRents(req, res, 'received');
});

const getOwnernotpaidflatrents = asyncHandler(async (req, res) => {
  return fetchOwnerDashboardRents(req, res, 'pending');
});

/**
 * 🏢 Get Owner's Buildings with Managers
 * Returns only building id/name and manager id/name
 */
const getOwnerBuildingsWithManagers = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can access this"));
    }

    const buildings = await BuildingModel.find({ owner: user._id })
      .select("_id buildingName managers")
      .populate("managers", "_id fullName")
      .lean();

    const result = buildings.map(building => ({
      buildingId: building._id,
      buildingName: building.buildingName,
      managers: (building.managers || []).map(m => ({
        managerId: m._id,
        managerName: m.fullName,
      })),
    }));

    return res.status(200).json(
      ApiResponse.success(result, "Buildings with managers fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error fetching buildings with managers:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch buildings", error.message));
  }
});

/**
 * 🏠 Get Flats for Manager Assignment
 * Shows: 1) Flats assigned to this manager  2) Flats not assigned to ANY manager
 * Used for assign/unassign flow in Flutter mobile app
 */
const getFlatsForManagerAssignment = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can access this"));
    }

    const { buildingId, managerId } = req.query;

    if (!buildingId || !managerId) {
      return res.status(400).json(ApiResponse.error("buildingId and managerId are required"));
    }

    if (!mongoose.Types.ObjectId.isValid(buildingId) || !mongoose.Types.ObjectId.isValid(managerId)) {
      return res.status(400).json(ApiResponse.error("Invalid buildingId or managerId"));
    }

    // Verify building belongs to owner
    const building = await BuildingModel.findOne({ _id: buildingId, owner: user._id });
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found or not owned by you"));
    }

    // Verify manager belongs to owner
    const manager = await Manager.findOne({ _id: managerId, owner: user._id });
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found or not linked to you"));
    }

    // Get all flats in this building
    const allFlats = await FlatModel.find({ building: buildingId, owner: user._id })
      .select("_id flatNumber floorNumber floorLabel isAvailable manager")
      .lean();

    // Separate: assigned to this manager vs unassigned (no manager)
    const assignedToManager = [];
    const unassignedFlats = [];

    allFlats.forEach(flat => {
      const flatInfo = {
        flatId: flat._id,
        flatNumber: flat.flatNumber,
        floorNumber: flat.floorNumber,
        floorLabel: flat.floorLabel || `Floor ${flat.floorNumber}`,
        isOccupied: !flat.isAvailable,
      };

      if (flat.manager?.toString() === managerId) {
        // Assigned to this manager
        assignedToManager.push({ ...flatInfo, isAssigned: true });
      } else if (!flat.manager) {
        // Not assigned to any manager - available for assignment
        unassignedFlats.push({ ...flatInfo, isAssigned: false });
      }
      // Flats assigned to OTHER managers are not shown
    });

    return res.status(200).json(
      ApiResponse.success(
        {
          buildingId,
          buildingName: building.buildingName,
          managerId,
          managerName: manager.fullName,
          responsibilities: manager.responsibilities || {},
          assignedFlats: assignedToManager,
          unassignedFlats: unassignedFlats,
          summary: {
            assignedCount: assignedToManager.length,
            unassignedCount: unassignedFlats.length,
          }
        },
        "Flats for manager assignment fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching flats for assignment:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const getLatePayments = asyncHandler(async (req, res) => {
  return fetchOwnerDashboardRents(req, res, 'late');
});

const getDiscountFlats = asyncHandler(async (req, res) => {
  return fetchOwnerDashboardRents(req, res, "discount");
});

const getOnTimePayments = asyncHandler(async (req, res) => {
  return fetchOwnerDashboardRents(req, res, 'onTime');
});

const getLastMonthBalance = asyncHandler(async (req, res) => {
  return fetchOwnerDashboardRents(req, res, "lastMonthPending");
});

/**
 * 👤 Get Manager Details by ID (for Owner)
 * Returns full manager profile with assigned properties
 */
const getManagerDetailsById = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { managerId } = req.params;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view manager details"));
    }

    if (!mongoose.Types.ObjectId.isValid(managerId)) {
      return res.status(400).json(ApiResponse.error("Invalid manager ID"));
    }

    const manager = await Manager.findOne({ _id: managerId, owner: user._id })
      .populate("managedBuildings", "buildingName buildingAddress buildingCity propertyDirection")
      .populate("managedFlats", "flatNumber floorLabel building")
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found or not linked to you"));
    }

    // Format response
    const response = {
      managerId: manager._id,
      fullName: manager.fullName || "",
      phone: manager.phone || "",
      email: manager.email || "",
      rehotraID: manager.rehotraID || "",
      profilePhoto: manager.profilePhoto || "",
      dateOfBirth: manager.dateOfBirth || "",
      gender: manager.gender || "",
      religion: manager.religion || "",
      education: manager.education || "",
      occupation: manager.occupation || "",
      address: manager.address || "",
      city: manager.city || "",
      state: manager.state || "",
      pincode: manager.pincode || "",
      isActive: manager.isActive ?? true,
      responsibilities: manager.responsibilities || {},
      buildingCount: manager.buildingCount || 0,
      flatCount: manager.flatCount || 0,
      tenantCount: manager.tenantCount || 0,
      assignedBuildings: manager.managedBuildings?.map(b => ({
        buildingId: b._id,
        buildingName: b.buildingName,
        address: b.buildingAddress,
        city: b.buildingCity,
      })) || [],
      assignedFlats: manager.managedFlats?.map(f => ({
        flatId: f._id,
        flatNumber: f.flatNumber,
        floorLabel: f.floorLabel,
      })) || [],
      bankDetails: manager.bankDetails || {},
      idProof: manager.idProof || "",
      addressProof: manager.addressProof || "",
      panCard: manager.panCard || "",
      createdAt: manager.createdAt,
      updatedAt: manager.updatedAt,
    };

    return res.status(200).json(
      ApiResponse.success(response, "Manager details fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error fetching manager details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch manager details", error.message));
  }
});

/**
 * ✏️ Edit Manager (for Owner)
 * Update manager profile fields and responsibilities
 */
const editOwnerManager = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { managerId } = req.params;
    const updates = req.body;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can edit managers"));
    }

    if (!mongoose.Types.ObjectId.isValid(managerId)) {
      return res.status(400).json(ApiResponse.error("Invalid manager ID"));
    }

    // Verify manager belongs to this owner
    const manager = await Manager.findOne({ _id: managerId, owner: user._id });
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found or not linked to you"));
    }

    const updateData = {};

    // 1️⃣ Handle phone and email duplicate checks if updating
    if (updates.phone && updates.phone !== manager.phone) {
      const existingPhone = await User.findOne({ phone: updates.phone, _id: { $ne: managerId } });
      if (existingPhone) {
        return res.status(400).json(ApiResponse.error("Phone number is already registered with another user"));
      }
      updateData.phone = updates.phone;
    }

    if (updates.email && updates.email !== manager.email) {
      const existingEmail = await User.findOne({ email: updates.email, _id: { $ne: managerId } });
      if (existingEmail) {
        return res.status(400).json(ApiResponse.error("Email address is already registered with another user"));
      }
      updateData.email = updates.email;
    }

    // 2️⃣ Handle Date of Birth (supports both `dateOfBirth` and `dob`)
    const dobInput = updates.dateOfBirth !== undefined ? updates.dateOfBirth : updates.dob;
    if (dobInput !== undefined && dobInput !== "") {
      updateData.dateOfBirth = dobInput;
    }

    // 3️⃣ Handle text & status fields
    const allowedTextFields = [
      "fullName", "education", "occupation",
      "address", "city", "state", "pincode",
      "religion", "gender"
    ];

    for (const field of allowedTextFields) {
      if (updates[field] !== undefined && updates[field] !== "") {
        updateData[field] = updates[field];
      }
    }

    if (updates.isActive !== undefined) {
      updateData.isActive = updates.isActive === true || updates.isActive === "true";
    }

    // 4️⃣ Handle responsibilities object
    if (updates.responsibilities) {
      try {
        const responsibilities = typeof updates.responsibilities === "string"
          ? JSON.parse(updates.responsibilities)
          : updates.responsibilities;
        if (typeof responsibilities === "object" && responsibilities !== null) {
          updateData.responsibilities = responsibilities;
        }
      } catch (e) {
        console.error("Failed to parse responsibilities:", e);
      }
    }

    // 5️⃣ Handle bankDetails object
    if (updates.bankDetails) {
      try {
        const bankDetails = typeof updates.bankDetails === "string"
          ? JSON.parse(updates.bankDetails)
          : updates.bankDetails;
        if (typeof bankDetails === "object" && bankDetails !== null) {
          updateData.bankDetails = bankDetails;
        }
      } catch (e) {
        console.error("Failed to parse bankDetails:", e);
      }
    }

    // 6️⃣ Handle file uploads from S3 middleware (req.s3Uploads) and req.body
    const getS3Url = (fileField) => {
      if (!fileField) return null;
      if (typeof fileField === "string") return fileField;
      if (Array.isArray(fileField)) return fileField[0]?.url || null;
      if (fileField.url) return fileField.url;
      return null;
    };

    const profilePhotoUrl = getS3Url(req.s3Uploads?.profilePhoto) || getS3Url(req.body?.profilePhoto);
    const idProofUrl = getS3Url(req.s3Uploads?.idProof) || getS3Url(req.body?.idProof);
    const addressProofUrl = getS3Url(req.s3Uploads?.addressProof) || getS3Url(req.body?.addressProof);
    const panCardUrl = getS3Url(req.s3Uploads?.panCard) || getS3Url(req.body?.panCard);
    const signatureUrl = getS3Url(req.s3Uploads?.signature) || getS3Url(req.s3Uploads?.bankDetails?.signature) || getS3Url(req.body?.signature);

    if (profilePhotoUrl) {
      updateData.profilePhoto = profilePhotoUrl;
      if (manager.profilePhoto && manager.profilePhoto !== profilePhotoUrl) {
        await deleteObjectByUrl(manager.profilePhoto);
      }
    }
    if (idProofUrl) {
      updateData.idProof = idProofUrl;
      if (manager.idProof && manager.idProof !== idProofUrl) {
        await deleteObjectByUrl(manager.idProof);
      }
    }
    if (addressProofUrl) {
      updateData.addressProof = addressProofUrl;
      if (manager.addressProof && manager.addressProof !== addressProofUrl) {
        await deleteObjectByUrl(manager.addressProof);
      }
    }
    if (panCardUrl) {
      updateData.panCard = panCardUrl;
      if (manager.panCard && manager.panCard !== panCardUrl) {
        await deleteObjectByUrl(manager.panCard);
      }
    }
    if (signatureUrl) {
      if (updateData.bankDetails) {
        updateData.bankDetails.signature = signatureUrl;
      } else {
        updateData["bankDetails.signature"] = signatureUrl;
      }
      if (manager.bankDetails?.signature && manager.bankDetails.signature !== signatureUrl) {
        await deleteObjectByUrl(manager.bankDetails.signature);
      }
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json(ApiResponse.error("No valid fields to update"));
    }

    console.log("📝 Updating manager with data:", updateData);

    const updatedManager = await Manager.findByIdAndUpdate(
      managerId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).select("_id fullName phone email rehotraID isActive responsibilities profilePhoto idProof addressProof panCard bankDetails dateOfBirth gender religion address city state pincode education occupation");

    if (!updatedManager) {
      return res.status(404).json(ApiResponse.error("Manager update failed - not found"));
    }

    return res.status(200).json(
      ApiResponse.success(updatedManager, "Manager updated successfully")
    );
  } catch (error) {
    console.error("❌ Error updating manager:", error);
    return res.status(500).json(ApiResponse.error("Failed to update manager", error.message));
  }
});

/**
 * 🗑️ Delete Manager(s) (for Owner)
 * Removes manager(s) and cleans up all references
 * Accepts single managerId in params OR array of managerIds in body
 */
const deleteOwnerManager = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can delete managers"));
    }

    // Get manager IDs - support both single (from params) and multiple (from body)
    let managerIds = [];

    if (req.params.managerId) {
      // Single manager from URL params
      managerIds = [req.params.managerId];
    } else if (req.body.managerIds && Array.isArray(req.body.managerIds)) {
      // Array of managers from body
      managerIds = req.body.managerIds;
    } else if (req.body.managerId) {
      // Single manager from body
      managerIds = [req.body.managerId];
    }

    if (managerIds.length === 0) {
      return res.status(400).json(ApiResponse.error("Manager ID(s) required"));
    }

    // Validate all IDs
    const invalidIds = managerIds.filter(id => !mongoose.Types.ObjectId.isValid(id));
    if (invalidIds.length > 0) {
      return res.status(400).json(ApiResponse.error("Invalid manager ID(s)", { invalidIds }));
    }

    // Verify all managers belong to this owner
    const managers = await Manager.find({ _id: { $in: managerIds }, owner: user._id });
    const foundIds = managers.map(m => m._id.toString());
    const notFoundIds = managerIds.filter(id => !foundIds.includes(id.toString()));

    if (notFoundIds.length > 0) {
      return res.status(404).json(
        ApiResponse.error("Some managers not found or not linked to you", { notFoundIds })
      );
    }

    // 1. Unassign all flats from these managers
    const unassignedFlats = await FlatModel.updateMany(
      { manager: { $in: managerIds } },
      { $set: { manager: null } }
    );

    // 2. Remove managers from all buildings
    await BuildingModel.updateMany(
      { managers: { $in: managerIds } },
      { $pullAll: { managers: managerIds } }
    );

    // 3. Remove from Owner's managers array
    await Owner.findByIdAndUpdate(user._id, {
      $pullAll: { managers: managerIds }
    });

    // 4. Delete S3 files for all managers
    for (const manager of managers) {
      if (manager.profilePhoto) await deleteObjectByUrl(manager.profilePhoto);
      if (manager.idProof) await deleteObjectByUrl(manager.idProof);
      if (manager.addressProof) await deleteObjectByUrl(manager.addressProof);
      if (manager.panCard) await deleteObjectByUrl(manager.panCard);
      if (manager.bankDetails?.signature) await deleteObjectByUrl(manager.bankDetails.signature);
    }

    // 5. Delete all the manager records
    const deleteResult = await Manager.deleteMany({ _id: { $in: managerIds } });

    return res.status(200).json(
      ApiResponse.success(
        {
          deletedCount: deleteResult.deletedCount,
          deletedManagerIds: managerIds,
          unassignedFlatsCount: unassignedFlats.modifiedCount,
        },
        `${deleteResult.deletedCount} manager(s) deleted successfully`
      )
    );
  } catch (error) {
    console.error("❌ Error deleting manager(s):", error);
    return res.status(500).json(ApiResponse.error("Failed to delete manager(s)", error.message));
  }
});

export const ownerAuthController = {
  ownerRegister,
  ownerProfile,
  getReligion,
  getRoles,
  getGender,
  ownerEditProfile,
  ownerDeleteProfile,
  assignPropertyToManager,
  getManagersByOwner,
  getManagerDetailsById,
  editOwnerManager,
  deleteOwnerManager,
  unassignProperty,
  getallflatbybuilding,
  gettenantsbyowner,
  getassignesdflats,
  getOwnerDashboard,
  getOwnerNotificationSettings,
  toggleOwnerNotification,
  gettotalflats,
  getOccupiedflats,
  getTotalflatrents,
  getOwnerReceivedflatrents,
  getOwnernotpaidflatrents,
  getOwnerBuildingsWithManagers,
  getFlatsForManagerAssignment,
  getLatePayments,
  getDiscountFlats,
  getOnTimePayments,
  getLastMonthBalance,
  getMyCreatedTenants,
};
