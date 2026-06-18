import mongoose from "mongoose";
import moment from "moment-timezone";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { MaintenancePayment } from "./LeasePayment.model.js";

const IST = "Asia/Kolkata";
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Helper to determine if a maintenance payment is late
const isPaymentOnTime = (payment) => {
  if (!payment.dueDate || !payment.paymentDate) return true; // Can't determine, assume on time or not late yet
  return moment(payment.paymentDate).isSameOrBefore(moment(payment.dueDate), "day");
};

/**
 * 🛠️ Shared Helper: Fetch Maintenance Payments for Dashboard
 */
const fetchDashboardLeaseMaintenance = async (req, res, type) => {
  const user = req.user;
  const { search = "", page = 1, limit = 10, month, year } = req.query;

  // ✅ Allow Owner OR Manager
  if (!user || (user.role !== "Owner" && user.role !== "Manager")) {
    throw new ApiError(403, "Only owners or managers can access this data");
  }

  // Determine ownerId and scope
  const ownerId = user.role === "Owner" ? user._id : user.owner;

  // Parse Month/Year
  const now = moment.tz(IST);
  const yearInt = year ? parseInt(year, 10) : now.year();
  let targetMonthShort;
  let targetMonthIndex;

  if (!month) {
    targetMonthShort = now.format("MMM");
    targetMonthIndex = now.month();
  } else {
    const monthNum = parseInt(month, 10);
    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      targetMonthIndex = monthNum - 1;
      targetMonthShort = SHORT_MONTHS[targetMonthIndex];
    } else {
      targetMonthIndex = SHORT_MONTHS.findIndex(m => m.toLowerCase() === month.toLowerCase());
      if (targetMonthIndex !== -1) {
        targetMonthShort = SHORT_MONTHS[targetMonthIndex];
      } else {
        const fullIdx = FULL_MONTHS.findIndex(m => m.toLowerCase() === month.toLowerCase());
        if (fullIdx !== -1) {
          targetMonthIndex = fullIdx;
          targetMonthShort = SHORT_MONTHS[fullIdx];
        } else {
          targetMonthIndex = now.month();
          targetMonthShort = now.format("MMM");
        }
      }
    }
  }

  // Logic: Calculate current, prev, and prevPrev months
  const currentMoment = moment.tz({ year: yearInt, month: targetMonthIndex }, IST);
  const prevMoment = currentMoment.clone().subtract(1, "month");
  const prevPrevMoment = currentMoment.clone().subtract(2, "month");

  let isLastMonthQuery = type === "lastMonthPending";

  const monthsToFetch = isLastMonthQuery
    ? [
      { month: prevMoment.format("MMM"), year: prevMoment.year() },
      { month: prevPrevMoment.format("MMM"), year: prevPrevMoment.year() }
    ]
    : [
      { month: currentMoment.format("MMM"), year: currentMoment.year() },
      { month: prevMoment.format("MMM"), year: prevMoment.year() }
    ];

  // Fetch candidate maintenance payments
  let query = {
    $or: monthsToFetch.map(m => ({ month: m.month, year: m.year }))
  };

  const allMaintenance = await MaintenancePayment.find(query)
    .populate({
      path: "flat",
      select: "flatNumber floorNumber building flatType layoutDetails usageType",
      populate: { path: "building", select: "buildingName floors owner" }
    })
    .populate("tenant", "fullName phone profilePhoto conditions leaseStart")
    .populate("leaseAgreement", "terms leaseStartDate leaseEndDate manager")
    .lean();

  // 1️⃣ Filter by Owner and (if Manager) by managed flats
  let filteredMaintenance = allMaintenance.filter(m => {
    // Check owner
    const buildingOwner = m.flat?.building?.owner?.toString();
    if (buildingOwner !== ownerId.toString()) return false;

    // Check manager if applicable
    if (user.role === "Manager") {
      const leaseManager = m.leaseAgreement?.manager?.toString();
      if (leaseManager !== user._id.toString()) return false;
    }

    return true;
  });

  // Filter Logic Helper
  const isForTargetMonth = (payment, dashMonth, dashYear) => {
    return payment.month === dashMonth && payment.year === dashYear;
  };

  // 2️⃣ Filter based on Dashboard Month Logic
  if (isLastMonthQuery) {
    const lastMonthShort = prevMoment.format("MMM");
    const lastMonthYear = prevMoment.year();
    filteredMaintenance = filteredMaintenance.filter(m => isForTargetMonth(m, lastMonthShort, lastMonthYear));
  } else {
    filteredMaintenance = filteredMaintenance.filter(m => isForTargetMonth(m, targetMonthShort, yearInt));
  }

  // 3️⃣ Apply Type Filter
  switch (type) {
    case "received":
      filteredMaintenance = filteredMaintenance.filter(m => (m.totalPaid || 0) > 0);
      break;
    case "pending":
      filteredMaintenance = filteredMaintenance.filter(m => (m.remainingBalance || 0) > 0);
      break;
    case "lastMonthPending":
      filteredMaintenance = filteredMaintenance.filter(m => (m.remainingBalance || 0) > 0);
      break;
    case "onTime":
      filteredMaintenance = filteredMaintenance.filter(m => {
        if ((m.totalPaid || 0) === 0) return false;
        return isPaymentOnTime(m);
      });
      break;
    case "late":
      filteredMaintenance = filteredMaintenance.filter(m => {
        if ((m.totalPaid || 0) === 0) return false;
        return !isPaymentOnTime(m);
      });
      break;
    case "discount":
      filteredMaintenance = filteredMaintenance.filter(m => (m.discountAmount || 0) > 0);
      break;
    case "total":
    default:
      break;
  }

  // 4️⃣ Handle Search
  if (search) {
    const s = search.toLowerCase();
    filteredMaintenance = filteredMaintenance.filter(m =>
      m.tenant?.fullName?.toLowerCase().includes(s) ||
      m.flat?.flatNumber?.toString().toLowerCase().includes(s) ||
      m.flat?.building?.buildingName?.toLowerCase().includes(s)
    );
  }

  // Calculate sum for meta response
  let specificTotalAmount = 0;
  if (type === 'received') {
    specificTotalAmount = filteredMaintenance.reduce((sum, m) => sum + (m.totalPaid || 0), 0);
    filteredMaintenance.sort((a, b) => new Date(b.paymentDate || 0) - new Date(a.paymentDate || 0));
  } else if (type === 'pending' || type === 'lastMonthPending') {
    specificTotalAmount = filteredMaintenance.reduce((sum, m) => sum + (m.remainingBalance || 0), 0);
    filteredMaintenance.sort((a, b) => new Date(a.dueDate || 0) - new Date(b.dueDate || 0));
  } else {
    filteredMaintenance.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  // Pagination
  const total = filteredMaintenance.length;
  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const perPage = Math.max(parseInt(limit, 10) || 10, 1);
  const start = (currentPage - 1) * perPage;
  const paginatedMaintenance = filteredMaintenance.slice(start, start + perPage);

  const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

  // Map to dashboard item shape (mirroring rents but with leaseMaintenanceAmount values)
  const list = paginatedMaintenance.map(m => {
    const flat = m.flat;
    const floorMeta = flat?.building?.floors?.find(
      (floor) => floor.floorNumber === flat?.floorNumber
    );

    return {
      rentId: m._id, // Used for frontend compatibility if they use rentId
      maintenancePaymentId: m._id,
      leaseAgreementId: m.leaseAgreement?._id,
      flatId: flat?._id,
      flatNumber: safe(flat?.flatNumber),
      flatType: safe(flat?.flatType),
      usageType: flat?.usageType || "Lease",
      isLease: true,
      ...(flat?.flatType?.includes("BHK") && { layoutDetails: flat?.layoutDetails || null }),
      floorNumber: safe(flat?.floorNumber, 0),
      floorLabel: safe(floorMeta?.floorLabel || flat?.floorLabel),
      buildingName: safe(flat?.building?.buildingName),
      tenantId: m.tenant?._id,
      tenantName: safe(m.tenant?.fullName),
      tenantPhone: m.tenant?.phone,
      tenantProfilePhoto: m.tenant?.profilePhoto,

      // Breakdown of Maintenance
      maintenanceAmount: m.maintenanceAmount || 0,
      expensesTotal: m.expensesTotal || 0,
      lateFeeAmount: m.lateFeeAmount || 0,
      previousBalance: m.previousBalance || 0,
      discountAmount: m.discountAmount || 0,

      // Total Generated Amount matching Rent logic (Payable without discount but wait, 
      // totalPayable in model is maintenance + lateFee + expenses + prev - discount.
      // currentMonthGeneratedAmount in Rent is base+maint+exp-discount.
      currentMonthGeneratedAmount: (m.maintenanceAmount || 0) + (m.expensesTotal || 0) + (m.lateFeeAmount || 0) - (m.discountAmount || 0),

      totalPayable: m.totalPayable,
      totalPaid: m.totalPaid || 0,
      remainingBalance: m.remainingBalance || 0,

      status: m.status,
      paymentStatus: (m.status === "Paid" || m.status === "Late Paid") ? "Paid" : (m.status === "Partially Paid" ? "Partially Paid" : "Pending"),
      rentDueDate: m.dueDate ? moment.tz(m.dueDate, IST).hour(12).minute(0).second(0).format() : null,
      lastPaymentDate: m.paymentDate ? moment.tz(m.paymentDate, IST).format() : null,
      month: m.month, // Short month "Jun"
      year: m.year,
      // paymentMode: m.leaseAgreement?.terms?.maintenancePaymentMode || "Postpaid",
      maintenancePaymentMode: m.leaseAgreement?.terms?.maintenancePaymentMode || "Postpaid",
      transactionPaymentMode: m.paymentMode || null
    }
  });

  const responseMeta = {
    total,
    page: currentPage,
    limit: perPage,
    totalPages: Math.ceil(total / perPage),
    selectedMonth: targetMonthIndex + 1,
    selectedYear: yearInt,
  };

  if (type === 'received') responseMeta.totalReceivedAmount = specificTotalAmount;
  if (type === 'pending' || type === 'lastMonthPending') responseMeta.totalPendingAmount = specificTotalAmount;

  return res.status(200).json(
    ApiResponse.success(list, `Lease maintenance fetched successfully for ${type}`, responseMeta)
  );
};

// ==========================================
// 🚀 Controller Endpoints
// ==========================================

export const getOwnerReceivedFlatLeases = asyncHandler(async (req, res) => {
  return fetchDashboardLeaseMaintenance(req, res, 'received');
});

export const getOwnerNotPaidFlatLeases = asyncHandler(async (req, res) => {
  return fetchDashboardLeaseMaintenance(req, res, 'pending');
});

export const getDiscountLeases = asyncHandler(async (req, res) => {
  return fetchDashboardLeaseMaintenance(req, res, 'discount');
});

export const getLastMonthBalanceLeases = asyncHandler(async (req, res) => {
  return fetchDashboardLeaseMaintenance(req, res, 'lastMonthPending');
});

export const getOnTimeLeases = asyncHandler(async (req, res) => {
  return fetchDashboardLeaseMaintenance(req, res, 'onTime');
});

export const getLateLeases = asyncHandler(async (req, res) => {
  return fetchDashboardLeaseMaintenance(req, res, 'late');
});

export const leaseDashboardController = {
  getOwnerReceivedFlatLeases,
  getOwnerNotPaidFlatLeases,
  getDiscountLeases,
  getLastMonthBalanceLeases,
  getOnTimeLeases,
  getLateLeases
};
