import moment from "moment-timezone";
import PgBuilding from "../model/PgBuilding.model.js";
import PgRoom from "../model/PgRoom.model.js";
import PgBed from "../model/PgBed.model.js";
import PgBooking from "../model/PgBooking.model.js";
import PgComplaint from "../model/PgComplaint.model.js";
import PgBill from "../model/PgBill.model.js";
import PgPayment from "../model/PgPayment.model.js";
import PgLeaveRequest from "../model/PgLeaveRequest.model.js";
import pgFoodService from "./pgFood.service.js";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * Fetch and aggregate PG dashboard metrics for Owner/Manager based on system date in IST.
 * Aligned with the Owner Rent Dashboard structural format.
 * 
 * @param {object} user - Authenticated user object
 * @param {string} userType - Role type of the user ("owner", "manager", "admin")
 * @param {object} query - Query parameters (date, month, year, ownerId)
 * @returns {Promise<object>} Dashboard metrics object
 */
const getDashboardData = async (user, userType, query) => {
  const tz = "Asia/Kolkata";
  const now = moment().tz(tz);
  
  const { date, month, year, ownerId } = query;

  // Resolve target year & month name
  let yearInt = year ? parseInt(year, 10) : now.year();
  let monthName;
  let monthIndex;

  if (!month) {
    monthIndex = now.month();
    monthName = MONTH_NAMES[monthIndex];
  } else {
    const monthNum = parseInt(month, 10);
    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthIndex = monthNum - 1;
      monthName = MONTH_NAMES[monthIndex];
    } else {
      const m = month.toString().trim().toLowerCase();
      monthIndex = MONTH_NAMES.findIndex(n => n.toLowerCase() === m);
      if (monthIndex === -1) {
        monthIndex = now.month();
      }
      monthName = MONTH_NAMES[monthIndex];
    }
  }

  // Resolve target date for food portion counts
  let targetDate;
  if (date) {
    targetDate = moment.tz(date, tz).startOf("day").toDate();
  } else {
    targetDate = moment().tz(tz).startOf("day").toDate();
  }

  // 1️⃣ Fetch Buildings owned/managed by the user
  let buildings = [];
  if (userType === "owner") {
    buildings = await PgBuilding.find({ owner: user._id });
  } else if (userType === "manager") {
    buildings = await PgBuilding.find({ manager: user._id });
  } else {
    // Admin or fallback
    const queryOwnerId = ownerId || user._id;
    buildings = await PgBuilding.find({ owner: queryOwnerId });
  }

  const buildingIds = buildings.map(b => b._id);

  // Return zeroed out metrics if there are no buildings
  if (buildingIds.length === 0) {
    return {
      period: {
        month: monthName,
        year: yearInt,
        date: moment(targetDate).tz(tz).format("YYYY-MM-DD")
      },
      buildings: { total: 0, active: 0, inactive: 0 },
      rooms: { total: 0 },
      beds: {
        totalBeds: 0,
        occupiedBeds: 0,
        emptyBeds: 0,
        availableBeds: 0,
        maintenanceBeds: 0,
        occupancyPercent: 0
      },
      rent: {
        currentMonthTotalRent: { amount: 0, percent: 0, beds: 0 },
        currentMonthReceivedRent: { amount: 0, percent: 0, beds: 0 },
        currentMonthRemainingRent: { amount: 0, percent: 0, beds: 0 },
        lastMonthRemainingRent: { amount: 0, percent: 0, beds: 0 }
      },
      payments: {
        onTime: { count: 0, amount: 0, percent: 0, beds: 0 },
        late: { count: 0, amount: 0, percent: 0, beds: 0 }
      },
      discount: { amount: 0, count: 0, percent: 0, beds: 0 },
      bookings: { total: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0 },
      complaints: { total: 0, open: 0, inProgress: 0, resolved: 0 },
      leaves: { total: 0, pending: 0, approved: 0, rejected: 0 },
      food: {
        date: moment(targetDate).tz(tz).format("YYYY-MM-DD"),
        totalStaying: 0,
        breakfast: { eating: 0, skipping: 0, veg: 0, nonVeg: 0 },
        lunch: { eating: 0, skipping: 0, veg: 0, nonVeg: 0 },
        snacks: { eating: 0, skipping: 0, veg: 0, nonVeg: 0 },
        dinner: { eating: 0, skipping: 0, veg: 0, nonVeg: 0 }
      },
      financials: {
        collectionEfficiency: 0,
        breakdown: {
          baseRent: 0,
          foodCharges: 0,
          electricityCharges: 0,
          otherCharges: 0,
          expenseCharges: 0,
          previousBalance: 0,
          discountAmount: 0
        }
      }
    };
  }

  // 2️⃣ Buildings Statistics
  const totalBuildings = buildings.length;
  const activeBuildings = buildings.filter(b => b.isActive).length;
  const inactiveBuildings = totalBuildings - activeBuildings;

  // 3️⃣ Room & Bed Occupancy
  const totalRooms = await PgRoom.countDocuments({ pgBuilding: { $in: buildingIds } });
  const bedsList = await PgBed.find({ pgBuilding: { $in: buildingIds } });
  const totalBeds = bedsList.length;
  const occupiedBeds = bedsList.filter(b => b.status === "Occupied").length;
  const availableBeds = bedsList.filter(b => b.status === "Available").length;
  const maintenanceBeds = bedsList.filter(b => b.status === "Maintenance").length;
  const occupancyPercent = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;

  // 4️⃣ Booking Statistics
  const bookingsData = await PgBooking.find({ pgBuilding: { $in: buildingIds } });
  const totalBookings = bookingsData.length;
  const pendingBookings = bookingsData.filter(b => b.status === "Pending").length;
  const approvedBookings = bookingsData.filter(b => b.status === "Approved").length;
  const rejectedBookings = bookingsData.filter(b => b.status === "Rejected").length;
  const cancelledBookings = bookingsData.filter(b => b.status === "Cancelled").length;

  // 5️⃣ Complaint Statistics
  const complaintsData = await PgComplaint.find({ pgBuilding: { $in: buildingIds } });
  const totalComplaints = complaintsData.length;
  const openComplaints = complaintsData.filter(c => c.status === "Open").length;
  const inProgressComplaints = complaintsData.filter(c => c.status === "In Progress").length;
  const resolvedComplaints = complaintsData.filter(c => c.status === "Resolved").length;

  // 6️⃣ Leave Request Statistics
  const leavesData = await PgLeaveRequest.find({ pgBuilding: { $in: buildingIds } });
  const totalLeaves = leavesData.length;
  const pendingLeaves = leavesData.filter(l => l.status === "Pending").length;
  const approvedLeaves = leavesData.filter(l => l.status === "Approved").length;
  const rejectedLeaves = leavesData.filter(l => l.status === "Rejected").length;

  // 7️⃣ Food Statistics (for target date)
  const foodStats = {
    date: moment(targetDate).tz(tz).format("YYYY-MM-DD"),
    totalStaying: 0,
    breakfast: { eating: 0, skipping: 0, veg: 0, nonVeg: 0 },
    lunch: { eating: 0, skipping: 0, veg: 0, nonVeg: 0 },
    snacks: { eating: 0, skipping: 0, veg: 0, nonVeg: 0 },
    dinner: { eating: 0, skipping: 0, veg: 0, nonVeg: 0 }
  };

  for (const buildingId of buildingIds) {
    try {
      const counts = await pgFoodService.calculateMealCounts(buildingId, targetDate);
      foodStats.totalStaying += counts.totalStaying || 0;
      
      ["breakfast", "lunch", "snacks", "dinner"].forEach(meal => {
        if (counts[meal]) {
          foodStats[meal].eating += counts[meal].eating || 0;
          foodStats[meal].skipping += counts[meal].skipping || 0;
          foodStats[meal].veg += counts[meal].veg || 0;
          foodStats[meal].nonVeg += counts[meal].nonVeg || 0;
        }
      });
    } catch (e) {
      console.error(`Error calculating meal counts for building ${buildingId}:`, e.message);
    }
  }

  // 8️⃣ Financial Statistics (for target month & year)
  const bills = await PgBill.find({
    pgBuilding: { $in: buildingIds },
    month: monthName,
    year: yearInt
  });

  let currentMonthTotalRent = 0;
  let currentMonthReceivedRent = 0;
  let currentMonthRemainingRent = 0;

  const breakdown = {
    baseRent: 0,
    foodCharges: 0,
    electricityCharges: 0,
    otherCharges: 0,
    expenseCharges: 0,
    previousBalance: 0,
    discountAmount: 0
  };

  const totalBedsSet = new Set();
  const receivedBedsSet = new Set();
  const remainingBedsSet = new Set();

  bills.forEach(bill => {
    currentMonthTotalRent += bill.totalPayable || 0;
    currentMonthReceivedRent += bill.totalPaid || 0;
    const remaining = Math.max(0, (bill.totalPayable || 0) - (bill.totalPaid || 0));
    currentMonthRemainingRent += remaining;

    breakdown.baseRent += bill.baseRent || 0;
    breakdown.foodCharges += bill.foodCharges || 0;
    breakdown.electricityCharges += bill.electricityCharges || 0;
    breakdown.otherCharges += bill.otherCharges || 0;
    breakdown.expenseCharges += bill.expenseCharges || 0;
    breakdown.previousBalance += bill.previousBalance || 0;
    breakdown.discountAmount += bill.discountAmount || 0;

    if (bill.pgBed) {
      const bedIdStr = bill.pgBed.toString();
      totalBedsSet.add(bedIdStr);
      if (bill.totalPaid > 0) {
        receivedBedsSet.add(bedIdStr);
      }
      if (remaining > 0) {
        remainingBedsSet.add(bedIdStr);
      }
    }
  });

  const totalExpectedBeds = totalBedsSet.size;
  const receivedBeds = receivedBedsSet.size;
  const remainingBeds = remainingBedsSet.size;

  // Last Month Financials
  const prevMoment = moment({ year: yearInt, month: monthIndex }).tz(tz).subtract(1, "month");
  const lastMonthName = prevMoment.format("MMMM");
  const lastMonthYear = prevMoment.year();

  const lastMonthBills = await PgBill.find({
    pgBuilding: { $in: buildingIds },
    month: lastMonthName,
    year: lastMonthYear
  });

  const lastMonthRemainingRent = lastMonthBills.reduce((sum, b) => sum + Math.max(0, (b.totalPayable || 0) - (b.totalPaid || 0)), 0);
  const lastMonthTotalRent = lastMonthBills.reduce((sum, b) => sum + (b.totalPayable || 0), 0);
  const lastMonthRemainingPercent = lastMonthTotalRent > 0 ? Math.round((lastMonthRemainingRent / lastMonthTotalRent) * 100) : 0;
  
  const lastMonthRemainingBedsSet = new Set();
  lastMonthBills.forEach(b => {
    if (b.pgBed && (b.totalPayable || 0) - (b.totalPaid || 0) > 0) {
      lastMonthRemainingBedsSet.add(b.pgBed.toString());
    }
  });
  const lastMonthRemainingBeds = lastMonthRemainingBedsSet.size;

  // On-time vs Late payments calculations
  let onTimeCount = 0;
  let onTimeAmount = 0;
  const onTimeBedsSet = new Set();

  let lateCount = 0;
  let lateAmount = 0;
  const lateBedsSet = new Set();

  const billIds = bills.map(b => b._id);
  const paymentsList = await PgPayment.find({ pgBill: { $in: billIds } }).populate("pgBill");

  paymentsList.forEach(payment => {
    if (!payment.pgBill) return;
    const payDate = moment(payment.paymentDate).tz(tz).startOf("day");
    const dueDate = moment(payment.pgBill.dueDate).tz(tz).startOf("day");
    
    if (payDate.isSameOrBefore(dueDate)) {
      onTimeCount++;
      onTimeAmount += payment.amount || 0;
      if (payment.pgBill.pgBed) {
        onTimeBedsSet.add(payment.pgBill.pgBed.toString());
      }
    } else {
      lateCount++;
      lateAmount += payment.amount || 0;
      if (payment.pgBill.pgBed) {
        lateBedsSet.add(payment.pgBill.pgBed.toString());
      }
    }
  });

  const totalPaidBedsCount = onTimeBedsSet.size + lateBedsSet.size;
  const onTimePercent = totalPaidBedsCount > 0 ? Math.round((onTimeBedsSet.size / totalPaidBedsCount) * 100) : 0;
  const latePercent = totalPaidBedsCount > 0 ? Math.round((lateBedsSet.size / totalPaidBedsCount) * 100) : 0;

  // Discount details
  const totalDiscountGivenMonthly = breakdown.discountAmount;
  const discountBedsSet = new Set();
  bills.forEach(b => {
    if (b.pgBed && (b.discountAmount || 0) > 0) {
      discountBedsSet.add(b.pgBed.toString());
    }
  });
  const discountBedsCount = discountBedsSet.size;
  const discountPercent = currentMonthTotalRent > 0
    ? parseFloat(((totalDiscountGivenMonthly / currentMonthTotalRent) * 100).toFixed(3))
    : 0;

  const collectionEfficiency = currentMonthTotalRent > 0
    ? parseFloat(((currentMonthReceivedRent / currentMonthTotalRent) * 100).toFixed(2))
    : 0;

  return {
    period: {
      month: monthName,
      year: yearInt,
      date: moment(targetDate).tz(tz).format("YYYY-MM-DD")
    },
    buildings: {
      total: totalBuildings,
      active: activeBuildings,
      inactive: inactiveBuildings
    },
    rooms: {
      total: totalRooms
    },
    beds: {
      totalBeds,
      occupiedBeds,
      emptyBeds: totalBeds - occupiedBeds,
      availableBeds,
      maintenanceBeds,
      occupancyPercent
    },
    rent: {
      currentMonthTotalRent: {
        amount: currentMonthTotalRent,
        percent: currentMonthTotalRent > 0 ? 100 : 0,
        beds: totalExpectedBeds
      },
      currentMonthReceivedRent: {
        amount: currentMonthReceivedRent,
        percent: currentMonthTotalRent > 0 ? Math.round((currentMonthReceivedRent / currentMonthTotalRent) * 100) : 0,
        beds: receivedBeds
      },
      currentMonthRemainingRent: {
        amount: currentMonthRemainingRent,
        percent: currentMonthTotalRent > 0 ? Math.round((currentMonthRemainingRent / currentMonthTotalRent) * 100) : 0,
        beds: remainingBeds
      },
      lastMonthRemainingRent: {
        amount: lastMonthRemainingRent,
        percent: lastMonthRemainingPercent,
        beds: lastMonthRemainingBeds
      }
    },
    payments: {
      onTime: {
        count: onTimeCount,
        amount: onTimeAmount,
        percent: onTimePercent,
        beds: onTimeBedsSet.size
      },
      late: {
        count: lateCount,
        amount: lateAmount,
        percent: latePercent,
        beds: lateBedsSet.size
      }
    },
    discount: {
      amount: totalDiscountGivenMonthly,
      count: discountBedsCount,
      percent: discountPercent,
      beds: discountBedsCount
    },
    bookings: {
      total: totalBookings,
      pending: pendingBookings,
      approved: approvedBookings,
      rejected: rejectedBookings,
      cancelled: cancelledBookings
    },
    complaints: {
      total: totalComplaints,
      open: openComplaints,
      inProgress: inProgressComplaints,
      resolved: resolvedComplaints
    },
    leaves: {
      total: totalLeaves,
      pending: pendingLeaves,
      approved: approvedLeaves,
      rejected: rejectedLeaves
    },
    food: foodStats,
    financials: {
      collectionEfficiency,
      breakdown
    }
  };
};

/**
 * 🛠️ Shared Helper: Fetch PG Bills for Dashboard Drill-downs
 */
const fetchDashboardPgBills = async (user, userType, query, type) => {
  const tz = "Asia/Kolkata";
  const now = moment().tz(tz);
  const { search = "", page = 1, limit = 10, month, year, ownerId } = query;

  // Resolve target year & month name
  let yearInt = year ? parseInt(year, 10) : now.year();
  let monthName;
  let monthIndex;

  if (!month) {
    monthIndex = now.month();
    monthName = MONTH_NAMES[monthIndex];
  } else {
    const monthNum = parseInt(month, 10);
    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthIndex = monthNum - 1;
      monthName = MONTH_NAMES[monthIndex];
    } else {
      const m = month.toString().trim().toLowerCase();
      monthIndex = MONTH_NAMES.findIndex(n => n.toLowerCase() === m);
      if (monthIndex === -1) {
        monthIndex = now.month();
      }
      monthName = MONTH_NAMES[monthIndex];
    }
  }

  // 1️⃣ Fetch Buildings owned/managed by the user
  let buildings = [];
  if (userType === "owner") {
    buildings = await PgBuilding.find({ owner: user._id });
  } else if (userType === "manager") {
    buildings = await PgBuilding.find({ manager: user._id });
  } else {
    const queryOwnerId = ownerId || user._id;
    buildings = await PgBuilding.find({ owner: queryOwnerId });
  }

  const buildingIds = buildings.map(b => b._id);

  // Return empty list if there are no buildings
  if (buildingIds.length === 0) {
    return {
      list: [],
      meta: {
        total: 0,
        page: Math.max(parseInt(page, 10) || 1, 1),
        limit: Math.max(parseInt(limit, 10) || 10, 1),
        totalPages: 0,
        selectedMonth: monthIndex + 1,
        selectedYear: yearInt
      }
    };
  }

  // Determine month to fetch
  const currentMoment = moment({ year: yearInt, month: monthIndex }).tz(tz);
  const prevMoment = currentMoment.clone().subtract(1, "month");

  let isLastMonthQuery = type === "lastMonthPending";

  const monthsToFetch = isLastMonthQuery
    ? [{ month: prevMoment.format("MMMM"), year: prevMoment.year() }]
    : [{ month: currentMoment.format("MMMM"), year: currentMoment.year() }];

  let dbQuery = {
    pgBuilding: { $in: buildingIds },
    $or: monthsToFetch.map(m => ({ month: m.month, year: m.year }))
  };

  const allBills = await PgBill.find(dbQuery)
    .populate("tenant", "_id fullName phone profilePhoto foodPreference")
    .populate("pgBuilding", "_id name buildingAddress buildingCity caretaker")
    .populate("pgRoom", "_id roomNumber floorNo roomType sharingCapacity")
    .populate("pgBed", "_id bedCode status")
    .populate("pgCheckIn", "_id checkInDate expectedCheckOutDate rentAmount securityDepositPaid")
    .lean();

  let filteredBills = [];

  // Filter bills by type
  switch (type) {
    case "received":
      filteredBills = allBills.filter(b => (b.totalPaid || 0) > 0);
      break;
    case "pending":
    case "lastMonthPending":
      filteredBills = allBills.filter(b => Math.max(0, (b.totalPayable || 0) - (b.totalPaid || 0)) > 0);
      break;
    case "discount":
      filteredBills = allBills.filter(b => (b.discountAmount || 0) > 0);
      break;
    case "onTime":
    case "late": {
      const billIds = allBills.map(b => b._id);
      const payments = await PgPayment.find({ pgBill: { $in: billIds } }).lean();
      const paymentsMap = new Map();
      payments.forEach(p => {
        if (p.pgBill) {
          const bId = p.pgBill.toString();
          if (!paymentsMap.has(bId)) {
            paymentsMap.set(bId, []);
          }
          paymentsMap.get(bId).push(p);
        }
      });

      if (type === "onTime") {
        filteredBills = allBills.filter(b => {
          const billPayments = paymentsMap.get(b._id.toString()) || [];
          if (billPayments.length === 0) return false;
          return billPayments.some(p => {
            const payDate = moment(p.paymentDate).tz(tz).startOf("day");
            const dueDate = moment(b.dueDate).tz(tz).startOf("day");
            return payDate.isSameOrBefore(dueDate);
          });
        });
      } else {
        filteredBills = allBills.filter(b => {
          const billPayments = paymentsMap.get(b._id.toString()) || [];
          if (billPayments.length === 0) return false;
          return billPayments.some(p => {
            const payDate = moment(p.paymentDate).tz(tz).startOf("day");
            const dueDate = moment(b.dueDate).tz(tz).startOf("day");
            return payDate.isAfter(dueDate);
          });
        });
      }
      break;
    }
    case "total":
    default:
      filteredBills = allBills;
      break;
  }

  // Filter search query
  if (search) {
    const s = search.toLowerCase();
    filteredBills = filteredBills.filter(b =>
      b.tenant?.fullName?.toLowerCase().includes(s) ||
      b.pgRoom?.roomNumber?.toLowerCase().includes(s) ||
      b.pgBed?.bedCode?.toLowerCase().includes(s) ||
      b.pgBuilding?.name?.toLowerCase().includes(s)
    );
  }

  // Sorting
  if (type === "received") {
    filteredBills.sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  } else if (type === "pending" || type === "lastMonthPending") {
    filteredBills.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
  } else {
    filteredBills.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  // Calculate totals
  let specificTotalAmount = 0;
  if (type === "received") {
    specificTotalAmount = filteredBills.reduce((sum, b) => sum + (b.totalPaid || 0), 0);
  } else if (type === "pending" || type === "lastMonthPending") {
    specificTotalAmount = filteredBills.reduce((sum, b) => sum + Math.max(0, (b.totalPayable || 0) - (b.totalPaid || 0)), 0);
  }

  // Pagination
  const total = filteredBills.length;
  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const perPage = Math.max(parseInt(limit, 10) || 10, 1);
  const start = (currentPage - 1) * perPage;
  const paginatedBills = filteredBills.slice(start, start + perPage);

  const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

  const roomMap = new Map();
  paginatedBills.forEach(b => {
    const roomId = b.pgRoom?._id?.toString() || "unknown";
    if (!roomMap.has(roomId)) {
      roomMap.set(roomId, {
        roomId: b.pgRoom?._id,
        roomNumber: safe(b.pgRoom?.roomNumber),
        floorNo: b.pgRoom?.floorNo ?? null,
        roomType: safe(b.pgRoom?.roomType),
        sharingCapacity: b.pgRoom?.sharingCapacity ?? null,
        building: {
          id: b.pgBuilding?._id,
          name: safe(b.pgBuilding?.name),
          address: safe(b.pgBuilding?.buildingAddress),
          city: safe(b.pgBuilding?.buildingCity)
        },
        bills: []
      });
    }

    const remainingBalance = Math.max(0, (b.totalPayable || 0) - (b.totalPaid || 0));
    roomMap.get(roomId).bills.push({
      billId: b._id,
      month: b.month,
      year: b.year,
      rentStartDate: b.rentStartDate,
      rentEndDate: b.rentEndDate,
      dueDate: b.dueDate,
      baseRent: b.baseRent || 0,
      foodCharges: b.foodCharges || 0,
      electricityCharges: b.electricityCharges || 0,
      otherCharges: b.otherCharges || 0,
      expenseCharges: b.expenseCharges || 0,
      previousBalance: b.previousBalance || 0,
      discountAmount: b.discountAmount || 0,
      totalPayable: b.totalPayable || 0,
      totalPaid: b.totalPaid || 0,
      remainingBalance,
      status: b.status,
      bed: {
        id: b.pgBed?._id,
        bedCode: safe(b.pgBed?.bedCode)
      },
      tenant: {
        id: b.tenant?._id,
        fullName: safe(b.tenant?.fullName),
        phone: safe(b.tenant?.phone),
        profilePhoto: b.tenant?.profilePhoto
      },
      checkIn: b.pgCheckIn ? {
        id: b.pgCheckIn._id,
        checkInDate: b.pgCheckIn.checkInDate,
        expectedCheckOutDate: b.pgCheckIn.expectedCheckOutDate,
        rentAmount: b.pgCheckIn.rentAmount,
        securityDepositPaid: b.pgCheckIn.securityDepositPaid,
        dueDate: b.dueDate ? moment(b.dueDate).tz("Asia/Kolkata").toISOString(true) : null
      } : null
    });
  });

  const list = Array.from(roomMap.values());

  const responseMeta = {
    total,
    page: currentPage,
    limit: perPage,
    totalPages: Math.ceil(total / perPage),
    selectedMonth: monthIndex + 1,
    selectedYear: yearInt
  };

  if (type === "received") responseMeta.totalReceivedAmount = specificTotalAmount;
  if (type === "pending" || type === "lastMonthPending") responseMeta.totalPendingAmount = specificTotalAmount;

  return {
    list,
    meta: responseMeta
  };
};

const getDashboardTotalRents = async (user, userType, query) => fetchDashboardPgBills(user, userType, query, "total");
const getDashboardReceivedRents = async (user, userType, query) => fetchDashboardPgBills(user, userType, query, "received");
const getDashboardPendingRents = async (user, userType, query) => fetchDashboardPgBills(user, userType, query, "pending");
const getDashboardLastMonthPendingRents = async (user, userType, query) => fetchDashboardPgBills(user, userType, query, "lastMonthPending");
const getDashboardOnTimeRents = async (user, userType, query) => fetchDashboardPgBills(user, userType, query, "onTime");
const getDashboardLateRents = async (user, userType, query) => fetchDashboardPgBills(user, userType, query, "late");
const getDashboardDiscountRents = async (user, userType, query) => fetchDashboardPgBills(user, userType, query, "discount");

/**
 * 🛠️ Shared Helper: Fetch PG Beds for Dashboard Drill-downs
 */
const fetchDashboardPgBeds = async (user, userType, query, statusFilter) => {
  const { search = "", page = 1, limit = 10, ownerId } = query;

  // 1️⃣ Fetch Buildings owned/managed by the user
  let buildings = [];
  if (userType === "owner") {
    buildings = await PgBuilding.find({ owner: user._id });
  } else if (userType === "manager") {
    buildings = await PgBuilding.find({ manager: user._id });
  } else {
    const queryOwnerId = ownerId || user._id;
    buildings = await PgBuilding.find({ owner: queryOwnerId });
  }

  const buildingIds = buildings.map(b => b._id);

  // Return empty list if there are no buildings
  if (buildingIds.length === 0) {
    return {
      list: [],
      meta: {
        total: 0,
        page: Math.max(parseInt(page, 10) || 1, 1),
        limit: Math.max(parseInt(limit, 10) || 10, 1),
        totalPages: 0
      }
    };
  }

  let dbQuery = {
    pgBuilding: { $in: buildingIds }
  };

  if (statusFilter === "occupied") {
    dbQuery.status = "Occupied";
  } else if (statusFilter === "empty") {
    dbQuery.status = { $in: ["Available", "Maintenance"] };
  }

  // Populate bed's building, room, and current tenant/check-in details
  const allBeds = await PgBed.find(dbQuery)
    .populate("pgBuilding", "_id name buildingAddress buildingCity caretaker")
    .populate("pgRoom", "_id roomNumber floorNo roomType sharingCapacity baseRentPerBed securityDepositPerBed")
    .populate("currentTenant", "_id fullName phone profilePhoto")
    .populate("currentCheckIn", "_id checkInDate expectedCheckOutDate rentAmount securityDepositPaid")
    .lean();

  let filteredBeds = allBeds;

  // Apply search query
  if (search) {
    const s = search.toLowerCase();
    filteredBeds = filteredBeds.filter(b => 
      b.bedCode?.toLowerCase().includes(s) ||
      b.pgRoom?.roomNumber?.toLowerCase().includes(s) ||
      b.pgBuilding?.name?.toLowerCase().includes(s) ||
      b.currentTenant?.fullName?.toLowerCase().includes(s)
    );
  }

  // Pagination
  const total = filteredBeds.length;
  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const perPage = Math.max(parseInt(limit, 10) || 10, 1);
  const start = (currentPage - 1) * perPage;
  const paginatedBeds = filteredBeds.slice(start, start + perPage);

  // Fetch bill due dates for beds with active check-ins
  const activeCheckInIds = paginatedBeds
    .filter(b => b.currentCheckIn && b.currentCheckIn._id)
    .map(b => b.currentCheckIn._id);

  const billMap = {};
  if (activeCheckInIds.length > 0) {
    const today = new Date();
    const currentBills = await PgBill.find({
      pgCheckIn: { $in: activeCheckInIds },
      rentStartDate: { $lte: today },
      rentEndDate: { $gte: today }
    }).lean();

    currentBills.forEach(bill => {
      if (bill.pgCheckIn) {
        billMap[bill.pgCheckIn.toString()] = bill;
      }
    });

    const missingCheckInIds = activeCheckInIds.filter(id => !billMap[id.toString()]);
    if (missingCheckInIds.length > 0) {
      const fallbackBills = await PgBill.find({
        pgCheckIn: { $in: missingCheckInIds }
      }).sort({ rentStartDate: -1 }).lean();

      fallbackBills.forEach(bill => {
        if (bill.pgCheckIn) {
          const key = bill.pgCheckIn.toString();
          if (!billMap[key]) {
            billMap[key] = bill;
          }
        }
      });
    }
  }

  const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

  const roomMap = new Map();
  paginatedBeds.forEach(b => {
    const roomId = b.pgRoom?._id?.toString() || "unknown";
    if (!roomMap.has(roomId)) {
      roomMap.set(roomId, {
        roomId: b.pgRoom?._id,
        roomNumber: safe(b.pgRoom?.roomNumber),
        floorNo: b.pgRoom?.floorNo ?? null,
        roomType: safe(b.pgRoom?.roomType),
        sharingCapacity: b.pgRoom?.sharingCapacity ?? null,
        baseRentPerBed: b.pgRoom?.baseRentPerBed || 0,
        securityDepositPerBed: b.pgRoom?.securityDepositPerBed || 0,
        building: {
          id: b.pgBuilding?._id,
          name: safe(b.pgBuilding?.name),
          address: safe(b.pgBuilding?.buildingAddress),
          city: safe(b.pgBuilding?.buildingCity)
        },
        beds: []
      });
    }

    const checkInIdStr = b.currentCheckIn?._id?.toString();
    const bill = checkInIdStr ? billMap[checkInIdStr] : null;
    const dueDate = bill && bill.dueDate ? moment(bill.dueDate).tz("Asia/Kolkata").toISOString(true) : null;

    roomMap.get(roomId).beds.push({
      bedId: b._id,
      bedCode: safe(b.bedCode),
      status: safe(b.status),
      tenant: b.currentTenant ? {
        id: b.currentTenant._id,
        fullName: safe(b.currentTenant.fullName),
        phone: safe(b.currentTenant.phone),
        profilePhoto: b.currentTenant.profilePhoto
      } : null,
      checkIn: b.currentCheckIn ? {
        id: b.currentCheckIn._id,
        checkInDate: b.currentCheckIn.checkInDate,
        expectedCheckOutDate: b.currentCheckIn.expectedCheckOutDate,
        rentAmount: b.currentCheckIn.rentAmount,
        securityDepositPaid: b.currentCheckIn.securityDepositPaid,
        dueDate: dueDate
      } : null
    });
  });

  const list = Array.from(roomMap.values());

  return {
    list,
    meta: {
      total,
      page: currentPage,
      limit: perPage,
      totalPages: Math.ceil(total / perPage)
    }
  };
};

const getDashboardTotalBeds = async (user, userType, query) => fetchDashboardPgBeds(user, userType, query, "total");
const getDashboardOccupiedBeds = async (user, userType, query) => fetchDashboardPgBeds(user, userType, query, "occupied");
const getDashboardEmptyBeds = async (user, userType, query) => fetchDashboardPgBeds(user, userType, query, "empty");

export const pgDashboardService = {
  getDashboardData,
  getDashboardTotalRents,
  getDashboardReceivedRents,
  getDashboardPendingRents,
  getDashboardLastMonthPendingRents,
  getDashboardOnTimeRents,
  getDashboardLateRents,
  getDashboardDiscountRents,
  getDashboardTotalBeds,
  getDashboardOccupiedBeds,
  getDashboardEmptyBeds
};

export default pgDashboardService;
