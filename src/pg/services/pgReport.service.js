import mongoose from "mongoose";
import moment from "moment-timezone";
import PgBuilding from "../model/PgBuilding.model.js";
import PgRoom from "../model/PgRoom.model.js";
import PgBed from "../model/PgBed.model.js";
import PgCheckIn from "../model/PgCheckIn.model.js";
import PgCheckOut from "../model/PgCheckOut.model.js";
import PgBill from "../model/PgBill.model.js";
import PgPayment from "../model/PgPayment.model.js";
import PgExpense from "../model/PgExpense.model.js";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

// Helper to calculate date range based on optional month and year
const getMonthAndYearRange = (month, year) => {
  const tz = "Asia/Kolkata";
  let startDate = null;
  let endDate = null;
  let queryYear = year ? parseInt(year, 10) : (month ? moment().tz(tz).year() : null);
  let queryMonthName = null;

  if (queryYear) {
    if (month) {
      let monthIndex = -1;
      const monthNum = parseInt(month, 10);
      if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
        monthIndex = monthNum - 1;
      } else {
        const m = month.toString().trim().toLowerCase();
        monthIndex = MONTH_NAMES.findIndex(n => n.toLowerCase() === m);
      }

      if (monthIndex !== -1) {
        queryMonthName = MONTH_NAMES[monthIndex];
        startDate = moment().tz(tz).year(queryYear).month(monthIndex).startOf("month").toDate();
        endDate = moment().tz(tz).year(queryYear).month(monthIndex).endOf("month").toDate();
      }
    }

    if (!startDate) {
      // Filter for the entire year
      startDate = moment().tz(tz).year(queryYear).startOf("year").toDate();
      endDate = moment().tz(tz).year(queryYear).endOf("year").toDate();
    }
  }

  return { startDate, endDate, queryYear, queryMonthName };
};

/**
 * Get financial and occupancy reports for a building or all buildings.
 */
const getBuildingReport = async (buildingId, user, userType, query) => {
  const { month, year } = query;
  const { startDate, endDate, queryYear, queryMonthName } = getMonthAndYearRange(month, year);

  // 1️⃣ Resolve buildings to fetch
  let buildings = [];
  if (buildingId === "all") {
    if (userType === "owner") {
      buildings = await PgBuilding.find({ owner: user._id });
    } else if (userType === "manager") {
      buildings = await PgBuilding.find({ manager: user._id });
    } else {
      // Admin
      buildings = await PgBuilding.find({});
    }
  } else {
    // Specific building
    if (!mongoose.Types.ObjectId.isValid(buildingId)) {
      const error = new Error("Invalid building ID format.");
      error.statusCode = 400;
      throw error;
    }
    const building = await PgBuilding.findById(buildingId);
    if (!building) {
      const error = new Error("Building not found.");
      error.statusCode = 404;
      throw error;
    }

    // Access check
    if (userType === "owner" && building.owner.toString() !== user._id.toString()) {
      const error = new Error("Access Denied: You do not own this building.");
      error.statusCode = 403;
      throw error;
    }
    if (userType === "manager" && (!building.manager || building.manager.toString() !== user._id.toString())) {
      const error = new Error("Access Denied: You do not manage this building.");
      error.statusCode = 403;
      throw error;
    }

    buildings = [building];
  }

  const buildingIds = buildings.map(b => b._id);
  if (buildingIds.length === 0) {
    return {
      summary: {
        totalBuildings: 0,
        financials: {
          expectedRent: 0,
          expectedFood: 0,
          expectedElectricity: 0,
          expectedOther: 0,
          expectedExpenseCharges: 0,
          totalDiscounts: 0,
          totalPayable: 0,
          totalPaid: 0,
          totalPending: 0,
          securityDepositReceived: 0,
          securityDepositRefunded: 0,
          expensesPaid: 0,
          expensesUnpaid: 0,
          totalExpenses: 0,
          netIncome: 0
        },
        occupancy: {
          totalRooms: 0,
          totalBeds: 0,
          occupiedBeds: 0,
          emptyBeds: 0,
          occupancyPercent: 0
        }
      },
      details: []
    };
  }

  // Get all check-ins for the buildings to resolve payments/settlements
  const allCheckIns = await PgCheckIn.find({ pgBuilding: { $in: buildingIds } }).select("_id tenant status");
  const checkInIds = allCheckIns.map(c => c._id);

  // 2️⃣ Query Bills
  const billQuery = { pgBuilding: { $in: buildingIds } };
  if (queryYear) {
    billQuery.year = queryYear;
    if (queryMonthName) {
      billQuery.month = queryMonthName;
    }
  }

  const bills = await PgBill.find(billQuery).lean();

  let expectedRent = 0;
  let expectedFood = 0;
  let expectedElectricity = 0;
  let expectedOther = 0;
  let expectedExpenseCharges = 0;
  let totalDiscounts = 0;
  let totalPayable = 0;
  let totalPaid = 0;
  let paidBillsCount = 0;
  let notPaidBillsCount = 0;
  const tenantBillsMap = {};

  bills.forEach(b => {
    expectedRent += b.baseRent || 0;
    expectedFood += b.foodCharges || 0;
    expectedElectricity += b.electricityCharges || 0;
    expectedOther += b.otherCharges || 0;
    expectedExpenseCharges += b.expenseCharges || 0;
    totalDiscounts += b.discountAmount || 0;
    totalPayable += b.totalPayable || 0;
    totalPaid += b.totalPaid || 0;

    if (b.status === "Paid") {
      paidBillsCount++;
    } else {
      notPaidBillsCount++;
    }

    const tKey = b.pgCheckIn ? b.pgCheckIn.toString() : null;
    if (tKey) {
      if (!tenantBillsMap[tKey]) tenantBillsMap[tKey] = [];
      tenantBillsMap[tKey].push(b.status === "Paid");
    }
  });

  let paidTenantsCount = 0;
  let notPaidTenantsCount = 0;
  Object.values(tenantBillsMap).forEach(statuses => {
    const isFullyPaid = statuses.every(isPaid => isPaid === true);
    if (isFullyPaid) {
      paidTenantsCount++;
    } else {
      notPaidTenantsCount++;
    }
  });

  const totalPending = Math.max(0, totalPayable - totalPaid);

  // 3️⃣ Query All Payments (Rent, Security Deposit, Expense)
  const paymentQuery = { pgCheckIn: { $in: checkInIds } };
  if (startDate && endDate) {
    paymentQuery.paymentDate = { $gte: startDate, $lte: endDate };
  }
  const allPayments = await PgPayment.find(paymentQuery)
    .populate("tenant", "_id fullName phone email")
    .sort({ paymentDate: -1 })
    .lean();

  const depositPayments = allPayments.filter(p => p.paymentType === "Security Deposit");
  const securityDepositReceived = depositPayments.reduce((sum, p) => sum + p.amount, 0);

  // 4️⃣ Query Security Deposits Refunded via checkouts
  const checkoutQuery = { pgCheckIn: { $in: checkInIds } };
  if (startDate && endDate) {
    checkoutQuery.checkOutDate = { $gte: startDate, $lte: endDate };
  }
  const checkouts = await PgCheckOut.find(checkoutQuery).lean();
  const securityDepositRefunded = checkouts.reduce((sum, c) => sum + (c.refundAmount || 0), 0);

  // 5️⃣ Query Expenses
  const expenseQuery = { pgBuilding: { $in: buildingIds } };
  if (startDate && endDate) {
    expenseQuery.dateLogged = { $gte: startDate, $lte: endDate };
  }
  const expensesList = await PgExpense.find(expenseQuery).lean();
  let expensesPaid = 0;
  let expensesUnpaid = 0;
  expensesList.forEach(e => {
    if (e.status === "Paid") {
      expensesPaid += e.amount || 0;
    } else {
      expensesUnpaid += e.amount || 0;
    }
  });

  // 6️⃣ Net Cash Income calculation
  const netIncome = totalPaid + securityDepositReceived - securityDepositRefunded - expensesPaid;

  // 7️⃣ Occupancy details
  const roomsCount = await PgRoom.countDocuments({ pgBuilding: { $in: buildingIds } });
  const beds = await PgBed.find({ pgBuilding: { $in: buildingIds } }).lean();
  const totalBeds = beds.length;
  const occupiedBeds = beds.filter(b => b.status === "Occupied").length;
  const emptyBeds = totalBeds - occupiedBeds;
  const occupancyPercent = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;

  // 8️⃣ Prepare building-wise breakdown
  const details = [];
  for (const building of buildings) {
    const bIdStr = building._id.toString();
    const bBills = bills.filter(b => b.pgBuilding.toString() === bIdStr);
    const bCheckIns = allCheckIns.filter(c => c.pgBuilding?.toString() === bIdStr);
    const bCheckInIds = bCheckIns.map(c => c._id.toString());

    let bExpRent = 0;
    let bExpFood = 0;
    let bExpElec = 0;
    let bExpOther = 0;
    let bExpExpenseCharges = 0;
    let bDiscounts = 0;
    let bPayable = 0;
    let bPaid = 0;
    let bPaidBillsCount = 0;
    let bNotPaidBillsCount = 0;
    const bTenantBillsMap = {};

    bBills.forEach(b => {
      bExpRent += b.baseRent || 0;
      bExpFood += b.foodCharges || 0;
      bExpElec += b.electricityCharges || 0;
      bExpOther += b.otherCharges || 0;
      bExpExpenseCharges += b.expenseCharges || 0;
      bDiscounts += b.discountAmount || 0;
      bPayable += b.totalPayable || 0;
      bPaid += b.totalPaid || 0;

      if (b.status === "Paid") {
        bPaidBillsCount++;
      } else {
        bNotPaidBillsCount++;
      }

      const tKey = b.pgCheckIn ? b.pgCheckIn.toString() : null;
      if (tKey) {
        if (!bTenantBillsMap[tKey]) bTenantBillsMap[tKey] = [];
        bTenantBillsMap[tKey].push(b.status === "Paid");
      }
    });

    let bPaidTenantsCount = 0;
    let bNotPaidTenantsCount = 0;
    Object.values(bTenantBillsMap).forEach(statuses => {
      const isFullyPaid = statuses.every(isPaid => isPaid === true);
      if (isFullyPaid) {
        bPaidTenantsCount++;
      } else {
        bNotPaidTenantsCount++;
      }
    });

    const bPending = Math.max(0, bPayable - bPaid);

    // Security deposit for this building
    const bSDReceived = depositPayments
      .filter(p => bCheckInIds.includes(p.pgCheckIn.toString()))
      .reduce((sum, p) => sum + p.amount, 0);

    const bSDRefunded = checkouts
      .filter(c => bCheckInIds.includes(c.pgCheckIn.toString()))
      .reduce((sum, c) => sum + (c.refundAmount || 0), 0);

    // Expenses for this building
    const bExpenses = expensesList.filter(e => e.pgBuilding && e.pgBuilding.toString() === bIdStr);
    let bExpPaid = 0;
    let bExpUnpaid = 0;
    bExpenses.forEach(e => {
      if (e.status === "Paid") {
        bExpPaid += e.amount || 0;
      } else {
        bExpUnpaid += e.amount || 0;
      }
    });

    // Occupancy for this building
    const bBeds = beds.filter(b => b.pgBuilding.toString() === bIdStr);
    const bTotalBeds = bBeds.length;
    const bOccupiedBeds = bBeds.filter(b => b.status === "Occupied").length;
    const bEmptyBeds = bTotalBeds - bOccupiedBeds;
    const bOccupancyPercent = bTotalBeds > 0 ? Math.round((bOccupiedBeds / bTotalBeds) * 100) : 0;

    const bPayments = allPayments.filter(p => bCheckInIds.includes(p.pgCheckIn.toString()));

    details.push({
      buildingId: building._id,
      buildingName: building.name,
      buildingAddress: building.buildingAddress,
      buildingCity: building.buildingCity,
      financials: {
        expectedRent: bExpRent,
        expectedFood: bExpFood,
        expectedElectricity: bExpElec,
        expectedOther: bExpOther,
        expectedExpenseCharges: bExpExpenseCharges,
        totalDiscounts: bDiscounts,
        totalPayable: bPayable,
        totalPaid: bPaid,
        totalPending: bPending,
        paidBillsCount: bPaidBillsCount,
        notPaidBillsCount: bNotPaidBillsCount,
        paidTenantsCount: bPaidTenantsCount,
        notPaidTenantsCount: bNotPaidTenantsCount,
        securityDepositReceived: bSDReceived,
        securityDepositRefunded: bSDRefunded,
        expensesPaid: bExpPaid,
        expensesUnpaid: bExpUnpaid,
        totalExpenses: bExpPaid + bExpUnpaid,
        netIncome: bPaid + bSDReceived - bSDRefunded - bExpPaid
      },
      occupancy: {
        totalRooms: await PgRoom.countDocuments({ pgBuilding: building._id }),
        totalBeds: bTotalBeds,
        occupiedBeds: bOccupiedBeds,
        emptyBeds: bEmptyBeds,
        occupancyPercent: bOccupancyPercent
      },
      payments: bPayments
    });
  }

  return {
    period: {
      month: queryMonthName || "All Time",
      year: queryYear || "All Time"
    },
    summary: {
      totalBuildings: buildings.length,
      financials: {
        expectedRent,
        expectedFood,
        expectedElectricity,
        expectedOther,
        expectedExpenseCharges,
        totalDiscounts,
        totalPayable,
        totalPaid,
        totalPending,
        paidBillsCount,
        notPaidBillsCount,
        paidTenantsCount,
        notPaidTenantsCount,
        securityDepositReceived,
        securityDepositRefunded,
        expensesPaid,
        expensesUnpaid,
        totalExpenses: expensesPaid + expensesUnpaid,
        netIncome
      },
      occupancy: {
        totalRooms: roomsCount,
        totalBeds,
        occupiedBeds,
        emptyBeds,
        occupancyPercent
      },
      payments: allPayments
    },
    details
  };
};

/**
 * Get financial and occupancy details for a specific room.
 */
const getRoomReport = async (roomId, user, userType, query) => {
  const { month, year } = query;
  const { startDate, endDate, queryYear, queryMonthName } = getMonthAndYearRange(month, year);

  if (!mongoose.Types.ObjectId.isValid(roomId)) {
    const error = new Error("Invalid room ID format.");
    error.statusCode = 400;
    throw error;
  }

  const room = await PgRoom.findById(roomId).populate("pgBuilding");
  if (!room) {
    const error = new Error("Room not found.");
    error.statusCode = 404;
    throw error;
  }

  // Access check on room's building
  const building = room.pgBuilding;
  if (userType === "owner" && building.owner.toString() !== user._id.toString()) {
    const error = new Error("Access Denied: You do not own the building this room belongs to.");
    error.statusCode = 403;
    throw error;
  }
  if (userType === "manager" && (!building.manager || building.manager.toString() !== user._id.toString())) {
    const error = new Error("Access Denied: You do not manage the building this room belongs to.");
    error.statusCode = 403;
    throw error;
  }

  // 1️⃣ Find check-ins associated with this room
  const checkIns = await PgCheckIn.find({ pgRoom: roomId }).select("_id tenant status pgBed");
  const checkInIds = checkIns.map(c => c._id);

  // 2️⃣ Query Room Bills
  const billQuery = { pgRoom: roomId };
  if (queryYear) {
    billQuery.year = queryYear;
    if (queryMonthName) {
      billQuery.month = queryMonthName;
    }
  }
  const bills = await PgBill.find(billQuery).lean();

  let expectedRent = 0;
  let expectedFood = 0;
  let expectedElectricity = 0;
  let expectedOther = 0;
  let expectedExpenseCharges = 0;
  let totalDiscounts = 0;
  let totalPayable = 0;
  let totalPaid = 0;

  bills.forEach(b => {
    expectedRent += b.baseRent || 0;
    expectedFood += b.foodCharges || 0;
    expectedElectricity += b.electricityCharges || 0;
    expectedOther += b.otherCharges || 0;
    expectedExpenseCharges += b.expenseCharges || 0;
    totalDiscounts += b.discountAmount || 0;
    totalPayable += b.totalPayable || 0;
    totalPaid += b.totalPaid || 0;
  });

  const totalPending = Math.max(0, totalPayable - totalPaid);

  // 3️⃣ Query All Payments (Rent, Security Deposit, Expense)
  const paymentQuery = { pgCheckIn: { $in: checkInIds } };
  if (startDate && endDate) {
    paymentQuery.paymentDate = { $gte: startDate, $lte: endDate };
  }
  const allPayments = await PgPayment.find(paymentQuery)
    .populate("tenant", "_id fullName phone")
    .sort({ paymentDate: -1 })
    .lean();

  const securityDepositReceived = allPayments
    .filter(p => p.paymentType === "Security Deposit")
    .reduce((sum, p) => sum + p.amount, 0);

  // 4️⃣ Room-level expenses
  const expenseQuery = { pgRoom: roomId };
  if (startDate && endDate) {
    expenseQuery.dateLogged = { $gte: startDate, $lte: endDate };
  }
  const expensesList = await PgExpense.find(expenseQuery).lean();
  let expensesPaid = 0;
  let expensesUnpaid = 0;
  expensesList.forEach(e => {
    if (e.status === "Paid") {
      expensesPaid += e.amount || 0;
    } else {
      expensesUnpaid += e.amount || 0;
    }
  });

  // 5️⃣ Occupied beds in this room
  const beds = await PgBed.find({ pgRoom: roomId }).populate("currentTenant", "_id fullName phone").lean();
  const occupancyDetails = await Promise.all(
    beds.map(async (b) => {
      let totalSecurityDeposit = room.securityDepositPerBed || 0;
      const stays = [];

      // 1. Find all bills generated for this bed in this targeted year (and optional month)
      if (queryYear) {
        const billQuery = { pgBed: b._id, year: queryYear };
        if (queryMonthName) {
          billQuery.month = queryMonthName;
        }

        const targetBills = await PgBill.find(billQuery)
          .populate("tenant", "_id fullName phone")
          .lean();

        for (const bill of targetBills) {
          const checkIn = await PgCheckIn.findById(bill.pgCheckIn).lean();
          const checkout = await PgCheckOut.findOne({ pgCheckIn: bill.pgCheckIn }).lean();
          stays.push({
            checkInId: bill.pgCheckIn,
            checkInDate: checkIn ? checkIn.checkInDate : null,
            checkOutDate: checkout ? checkout.checkOutDate : null,
            tenant: bill.tenant ? {
              tenantId: bill.tenant._id,
              fullName: bill.tenant.fullName,
              phone: bill.tenant.phone
            } : null,
            securityDepositPaid: checkIn ? (checkIn.securityDepositPaid || 0) : 0,
            targetedMonthTotalPayable: bill.totalPayable || 0,
            targetedMonthTotalPaid: bill.totalPaid || 0
          });
        }
      }

      // 2. Add current active tenant check-in if it is not already included in the stays
      if (b.currentTenant) {
        const activeCheckIn = await PgCheckIn.findOne({
          pgBed: b._id,
          tenant: b.currentTenant._id,
          status: "Active"
        }).lean();

        if (activeCheckIn) {
          const alreadyAdded = stays.some(s => s.checkInId && s.checkInId.toString() === activeCheckIn._id.toString());
          if (!alreadyAdded) {
            let targetedMonthTotalPayable = 0;
            let targetedMonthTotalPaid = 0;

            if (queryYear) {
              const activeBillQuery = { pgCheckIn: activeCheckIn._id, year: queryYear };
              if (queryMonthName) {
                activeBillQuery.month = queryMonthName;
              }

              const activeBill = await PgBill.findOne(activeBillQuery).lean();

              if (activeBill) {
                targetedMonthTotalPayable = activeBill.totalPayable || 0;
                targetedMonthTotalPaid = activeBill.totalPaid || 0;
              }
            }

            stays.push({
              checkInId: activeCheckIn._id,
              checkInDate: activeCheckIn.checkInDate || null,
              checkOutDate: null,
              tenant: {
                tenantId: b.currentTenant._id,
                fullName: b.currentTenant.fullName,
                phone: b.currentTenant.phone
              },
              securityDepositPaid: activeCheckIn.securityDepositPaid || 0,
              targetedMonthTotalPayable,
              targetedMonthTotalPaid
            });
          }
        }
      }

      // 3. Fallback: If no stays found and no month/year is specified, find the latest check-in
      if (stays.length === 0 && !queryYear && !queryMonthName) {
        const latestCheckIn = await PgCheckIn.findOne({ pgBed: b._id })
          .sort({ createdAt: -1 })
          .populate("tenant", "_id fullName phone")
          .lean();

        if (latestCheckIn) {
          let targetedMonthTotalPayable = 0;
          let targetedMonthTotalPaid = 0;

          const latestBill = await PgBill.findOne({ pgCheckIn: latestCheckIn._id })
            .sort({ rentStartDate: -1 })
            .lean();

          if (latestBill) {
            targetedMonthTotalPayable = latestBill.totalPayable || 0;
            targetedMonthTotalPaid = latestBill.totalPaid || 0;
          }

          const checkout = await PgCheckOut.findOne({ pgCheckIn: latestCheckIn._id }).lean();
          stays.push({
            checkInId: latestCheckIn._id,
            checkInDate: latestCheckIn.checkInDate || null,
            checkOutDate: checkout ? checkout.checkOutDate : null,
            tenant: latestCheckIn.tenant ? {
              tenantId: latestCheckIn.tenant._id,
              fullName: latestCheckIn.tenant.fullName,
              phone: latestCheckIn.tenant.phone
            } : null,
            securityDepositPaid: latestCheckIn.securityDepositPaid || 0,
            targetedMonthTotalPayable,
            targetedMonthTotalPaid
          });
        }
      }

      // Sort stays by check-in date descending (most recent first)
      stays.sort((a, b) => new Date(b.checkInDate || 0) - new Date(a.checkInDate || 0));

      const recentStay = stays[0] || null;
      const totalSecurityDepositPaid = stays.reduce((sum, s) => sum + s.securityDepositPaid, 0);
      const totalTargetedMonthTotalPayable = stays.reduce((sum, s) => sum + s.targetedMonthTotalPayable, 0);
      const totalTargetedMonthTotalPaid = stays.reduce((sum, s) => sum + s.targetedMonthTotalPaid, 0);

      return {
        bedId: b._id,
        bedCode: b.bedCode,
        status: b.status, // Actual current bed status today
        tenant: b.currentTenant ? { // Actual current tenant today (if any)
          tenantId: b.currentTenant._id,
          fullName: b.currentTenant.fullName,
          phone: b.currentTenant.phone
        } : null,
        totalSecurityDeposit,
        securityDepositPaid: totalSecurityDepositPaid,
        targetedMonthTotalPayable: totalTargetedMonthTotalPayable,
        targetedMonthTotalPaid: totalTargetedMonthTotalPaid,
        tenants: stays.map(s => ({
          tenant: s.tenant,
          securityDepositPaid: s.securityDepositPaid,
          targetedMonthTotalPayable: s.targetedMonthTotalPayable,
          targetedMonthTotalPaid: s.targetedMonthTotalPaid,
          checkInDate: s.checkInDate ? moment(s.checkInDate).tz("Asia/Kolkata").format() : null,
          checkOutDate: s.checkOutDate ? moment(s.checkOutDate).tz("Asia/Kolkata").format() : null
        }))
      };
    })
  );

  const totalBeds = beds.length;
  const occupiedBeds = occupancyDetails.filter(b => b.status === "Occupied").length;
  const emptyBeds = totalBeds - occupiedBeds;

  return {
    roomId: room._id,
    roomNumber: room.roomNumber,
    floorNo: room.floorNo,
    roomType: room.roomType,
    sharingCapacity: room.sharingCapacity,
    baseRentPerBed: room.baseRentPerBed,
    securityDepositPerBed: room.securityDepositPerBed,
    period: {
      month: queryMonthName || "All Time",
      year: queryYear || "All Time"
    },
    financials: {
      expectedRent,
      expectedFood,
      expectedElectricity,
      expectedOther,
      expectedExpenseCharges,
      totalDiscounts,
      totalPayable,
      totalPaid,
      totalPending,
      securityDepositReceived,
      expensesPaid,
      expensesUnpaid,
      totalExpenses: expensesPaid + expensesUnpaid,
      netIncome: totalPaid + securityDepositReceived - expensesPaid
    },
    occupancy: {
      totalBeds,
      occupiedBeds,
      emptyBeds,
      occupancyPercent: totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0,
      beds: occupancyDetails
    },
    payments: allPayments
  };
};

/**
 * Get assigned and unassigned tenants of a building.
 */
const getBuildingTenants = async (buildingId, user, userType, query) => {
  const { filter = "all", search } = query;

  if (!mongoose.Types.ObjectId.isValid(buildingId)) {
    const error = new Error("Invalid building ID format.");
    error.statusCode = 400;
    throw error;
  }

  const building = await PgBuilding.findById(buildingId);
  if (!building) {
    const error = new Error("Building not found.");
    error.statusCode = 404;
    throw error;
  }

  // Access check
  if (userType === "owner" && building.owner.toString() !== user._id.toString()) {
    const error = new Error("Access Denied: You do not own this building.");
    error.statusCode = 403;
    throw error;
  }
  if (userType === "manager" && (!building.manager || building.manager.toString() !== user._id.toString())) {
    const error = new Error("Access Denied: You do not manage this building.");
    error.statusCode = 403;
    throw error;
  }

  const searchMatch = {};
  if (search) {
    searchMatch.$or = [
      { fullName: { $regex: search, $options: "i" } },
      { phone: { $regex: search, $options: "i" } },
      { email: { $regex: search, $options: "i" } }
    ];
  }

  const result = {};

  // 1️⃣ Fetch Assigned (Active) Tenants
  if (filter === "assigned" || filter === "all") {
    const activeCheckIns = await PgCheckIn.find({ pgBuilding: buildingId, status: "Active" })
      .populate({
        path: "tenant",
        select: "_id fullName phone email profilePhoto idProof addressProof panCard",
        match: searchMatch
      })
      .populate("pgRoom", "roomNumber floorNo roomType sharingCapacity")
      .populate("pgBed", "bedCode")
      .lean();

    const activeCheckInIds = activeCheckIns.map(c => c._id);
    const activePayments = await PgPayment.find({ pgCheckIn: { $in: activeCheckInIds } })
      .sort({ paymentDate: -1 })
      .lean();

    const assignedList = activeCheckIns
      .filter(c => c.tenant) // Remove if match filter eliminated the tenant
      .map(c => {
        const cPayments = activePayments.filter(p => p.pgCheckIn.toString() === c._id.toString());
        return {
          checkInId: c._id,
          checkInDate: c.checkInDate,
          rentAmount: c.rentAmount,
          securityDepositPaid: c.securityDepositPaid,
          rentDueDay: c.rentDueDay,
          tenant: c.tenant,
          room: c.pgRoom ? {
            roomId: c.pgRoom._id,
            roomNumber: c.pgRoom.roomNumber,
            floorNo: c.pgRoom.floorNo,
            roomType: c.pgRoom.roomType,
            sharingCapacity: c.pgRoom.sharingCapacity
          } : null,
          bed: c.pgBed ? {
            bedId: c.pgBed._id,
            bedCode: c.pgBed.bedCode
          } : null,
          payments: cPayments
        };
      });

    result.assigned = assignedList;
  }

  // 2️⃣ Fetch Unassigned (Completed/Checked out) Tenants
  if (filter === "unassigned" || filter === "all") {
    const completedCheckIns = await PgCheckIn.find({ pgBuilding: buildingId, status: "Completed" })
      .populate({
        path: "tenant",
        select: "_id fullName phone email profilePhoto idProof addressProof panCard",
        match: searchMatch
      })
      .populate("pgRoom", "roomNumber floorNo roomType sharingCapacity")
      .populate("pgBed", "bedCode")
      .lean();

    const checkInIds = completedCheckIns.map(c => c._id);
    const checkouts = await PgCheckOut.find({ pgCheckIn: { $in: checkInIds } }).lean();
    const checkoutMap = new Map();
    checkouts.forEach(c => {
      checkoutMap.set(c.pgCheckIn.toString(), c);
    });

    const completedPayments = await PgPayment.find({ pgCheckIn: { $in: checkInIds } })
      .sort({ paymentDate: -1 })
      .lean();

    const unassignedList = completedCheckIns
      .filter(c => c.tenant)
      .map(c => {
        const checkoutInfo = checkoutMap.get(c._id.toString());
        const cPayments = completedPayments.filter(p => p.pgCheckIn.toString() === c._id.toString());
        return {
          checkInId: c._id,
          checkInDate: c.checkInDate,
          rentAmount: c.rentAmount,
          securityDepositPaid: c.securityDepositPaid,
          tenant: c.tenant,
          room: c.pgRoom ? {
            roomId: c.pgRoom._id,
            roomNumber: c.pgRoom.roomNumber,
            floorNo: c.pgRoom.floorNo,
            roomType: c.pgRoom.roomType,
            sharingCapacity: c.pgRoom.sharingCapacity
          } : null,
          bed: c.pgBed ? {
            bedId: c.pgBed._id,
            bedCode: c.pgBed.bedCode
          } : null,
          payments: cPayments,
          settlement: checkoutInfo ? {
            checkoutId: checkoutInfo._id,
            checkOutDate: checkoutInfo.checkOutDate,
            totalDeductions: checkoutInfo.totalDeductions,
            deductionBreakdown: checkoutInfo.deductionBreakdown,
            refundAmount: checkoutInfo.refundAmount,
            remarks: checkoutInfo.remarks,
            status: checkoutInfo.status
          } : null
        };
      });

    result.unassigned = unassignedList;
  }

  return result;
};

/**
 * Get settlement report by room, building, or overall managed properties.
 */
const getSettlementReport = async (user, userType, query) => {
  const { buildingId, roomId, month, year } = query;
  const { startDate, endDate } = getMonthAndYearRange(month, year);

  let checkInQuery = {};

  if (roomId) {
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      const error = new Error("Invalid room ID format.");
      error.statusCode = 400;
      throw error;
    }
    const room = await PgRoom.findById(roomId).populate("pgBuilding");
    if (!room) {
      const error = new Error("Room not found.");
      error.statusCode = 404;
      throw error;
    }
    // Access check
    const b = room.pgBuilding;
    if (userType === "owner" && b.owner.toString() !== user._id.toString()) {
      const error = new Error("Access Denied: You do not own the building this room belongs to.");
      error.statusCode = 403;
      throw error;
    }
    if (userType === "manager" && (!b.manager || b.manager.toString() !== user._id.toString())) {
      const error = new Error("Access Denied: You do not manage the building this room belongs to.");
      error.statusCode = 403;
      throw error;
    }

    checkInQuery = { pgRoom: roomId };
  } else if (buildingId) {
    if (!mongoose.Types.ObjectId.isValid(buildingId)) {
      const error = new Error("Invalid building ID format.");
      error.statusCode = 400;
      throw error;
    }
    const building = await PgBuilding.findById(buildingId);
    if (!building) {
      const error = new Error("Building not found.");
      error.statusCode = 404;
      throw error;
    }
    // Access check
    if (userType === "owner" && building.owner.toString() !== user._id.toString()) {
      const error = new Error("Access Denied: You do not own this building.");
      error.statusCode = 403;
      throw error;
    }
    if (userType === "manager" && (!building.manager || building.manager.toString() !== user._id.toString())) {
      const error = new Error("Access Denied: You do not manage this building.");
      error.statusCode = 403;
      throw error;
    }

    checkInQuery = { pgBuilding: buildingId };
  } else {
    // Neither: fetch for all owned or managed buildings
    let buildings = [];
    if (userType === "owner") {
      buildings = await PgBuilding.find({ owner: user._id });
    } else if (userType === "manager") {
      buildings = await PgBuilding.find({ manager: user._id });
    } else {
      buildings = await PgBuilding.find({});
    }
    const buildingIds = buildings.map(b => b._id);
    checkInQuery = { pgBuilding: { $in: buildingIds } };
  }

  // Find all check-in IDs
  const checkIns = await PgCheckIn.find(checkInQuery).select("_id");
  const checkInIds = checkIns.map(c => c._id);

  // Query checkout settlements
  const checkoutQuery = { pgCheckIn: { $in: checkInIds } };
  if (startDate && endDate) {
    checkoutQuery.checkOutDate = { $gte: startDate, $lte: endDate };
  }

  const checkouts = await PgCheckOut.find(checkoutQuery)
    .populate("tenant", "_id fullName phone email")
    .populate({
      path: "pgCheckIn",
      populate: [
        { path: "pgBuilding", select: "_id name buildingAddress buildingCity" },
        { path: "pgRoom", select: "_id roomNumber floorNo roomType" },
        { path: "pgBed", select: "_id bedCode" }
      ]
    })
    .sort({ checkOutDate: -1 })
    .lean();

  return checkouts.map(c => ({
    checkoutId: c._id,
    checkOutDate: c.checkOutDate,
    totalDeductions: c.totalDeductions,
    deductionBreakdown: c.deductionBreakdown,
    refundAmount: c.refundAmount,
    remarks: c.remarks,
    status: c.status,
    tenant: c.tenant,
    checkIn: c.pgCheckIn ? {
      checkInId: c.pgCheckIn._id,
      checkInDate: c.pgCheckIn.checkInDate,
      rentAmount: c.pgCheckIn.rentAmount,
      securityDepositPaid: c.pgCheckIn.securityDepositPaid,
      building: c.pgCheckIn.pgBuilding,
      room: c.pgCheckIn.pgRoom,
      bed: c.pgCheckIn.pgBed
    } : null
  }));
};

/**
 * Get tenant personal financial summary by accessToken with optional checkInId, month, and year filters.
 */
const getTenantSelfReport = async (tenantId, query = {}) => {
  const { pgCheckInId, checkInId, month, year } = query;
  const selectedCheckInId = (pgCheckInId || checkInId || "").toString().trim() || null;

  // 1️⃣ Fetch all check-in stays for this tenant
  const allCheckIns = await PgCheckIn.find({ tenant: tenantId })
    .populate("pgBuilding", "_id name buildingAddress buildingCity caretaker")
    .populate("pgRoom", "_id roomNumber floorNo roomType sharingCapacity")
    .populate("pgBed", "_id bedCode")
    .sort({ createdAt: -1 })
    .lean();

  const formattedStays = allCheckIns.map(c => ({
    checkInId: c._id,
    status: c.status,
    checkInDate: c.checkInDate,
    expectedCheckOutDate: c.expectedCheckOutDate,
    rentAmount: c.rentAmount,
    rentDueDay: c.rentDueDay,
    securityDepositPaid: c.securityDepositPaid,
    addOns: c.addOns,
    building: c.pgBuilding,
    room: c.pgRoom,
    bed: c.pgBed
  }));

  const activeStays = formattedStays.filter(s => s.status === "Active");

  // Validate selectedCheckInId if supplied
  if (selectedCheckInId) {
    if (!mongoose.Types.ObjectId.isValid(selectedCheckInId)) {
      const err = new Error("Invalid pgCheckInId format.");
      err.statusCode = 400;
      throw err;
    }
    const exists = formattedStays.some(s => s.checkInId.toString() === selectedCheckInId);
    if (!exists) {
      const err = new Error("Check-in record not found for this tenant.");
      err.statusCode = 404;
      throw err;
    }
  }

  // Determine stayDetails to highlight
  const currentStay = selectedCheckInId
    ? formattedStays.find(s => s.checkInId.toString() === selectedCheckInId) || null
    : (activeStays.length > 0 ? activeStays[0] : (formattedStays.length > 0 ? formattedStays[0] : null));

  // 2️⃣ Date range filter
  const { startDate, endDate, queryYear, queryMonthName } = getMonthAndYearRange(month, year);

  // 3️⃣ Query Bills
  const billQuery = { tenant: tenantId };
  if (selectedCheckInId) {
    billQuery.pgCheckIn = selectedCheckInId;
  }
  if (queryYear) {
    billQuery.year = queryYear;
    if (queryMonthName) {
      billQuery.month = queryMonthName;
    }
  }

  const bills = await PgBill.find(billQuery)
    .populate("pgBuilding", "_id name buildingAddress buildingCity")
    .populate("pgRoom", "_id roomNumber")
    .sort({ rentStartDate: -1 })
    .lean();

  // 4️⃣ Query Payments
  const paymentQuery = { tenant: tenantId };
  if (selectedCheckInId) {
    paymentQuery.pgCheckIn = selectedCheckInId;
  }
  if (startDate && endDate) {
    paymentQuery.paymentDate = { $gte: startDate, $lte: endDate };
  }

  const allPayments = await PgPayment.find(paymentQuery)
    .populate("pgBill", "month year")
    .sort({ paymentDate: -1 })
    .lean();

  // 5️⃣ Financial totals
  const totalPayable = bills.reduce((sum, b) => sum + (b.totalPayable || 0), 0);
  const totalPaid = bills.reduce((sum, b) => sum + (b.totalPaid || 0), 0);
  const totalPending = Math.max(0, totalPayable - totalPaid);
  const totalDiscountReceived = bills.reduce((sum, b) => sum + (b.discountAmount || 0), 0);

  const securityDepositPaid = allPayments
    .filter(p => p.paymentType === "Security Deposit")
    .reduce((sum, p) => sum + (p.amount || 0), 0);

  return {
    hasActiveStay: activeStays.length > 0,
    period: {
      month: queryMonthName || "All Time",
      year: queryYear || "All Time"
    },
    selectedCheckInId: selectedCheckInId || null,
    stayDetails: currentStay,
    stays: formattedStays,
    summary: {
      totalPayable,
      totalPaid,
      totalPending,
      totalDiscountReceived,
      securityDepositPaid
    },
    billingHistory: bills,
    payments: allPayments
  };
};

/**
 * Get tenant personal checkout/settlement records by accessToken.
 */
const getTenantSelfSettlement = async (tenantId) => {
  const checkouts = await PgCheckOut.find({ tenant: tenantId })
    .populate({
      path: "pgCheckIn",
      populate: [
        { path: "pgBuilding", select: "_id name buildingAddress buildingCity caretaker" },
        { path: "pgRoom", select: "_id roomNumber floorNo roomType" },
        { path: "pgBed", select: "_id bedCode" }
      ]
    })
    .sort({ checkOutDate: -1 })
    .lean();

  return checkouts.map(c => ({
    checkoutId: c._id,
    checkOutDate: c.checkOutDate,
    totalDeductions: c.totalDeductions,
    deductionBreakdown: c.deductionBreakdown,
    refundAmount: c.refundAmount,
    remarks: c.remarks,
    status: c.status,
    checkIn: c.pgCheckIn ? {
      checkInId: c.pgCheckIn._id,
      checkInDate: c.pgCheckIn.checkInDate,
      rentAmount: c.pgCheckIn.rentAmount,
      securityDepositPaid: c.pgCheckIn.securityDepositPaid,
      building: c.pgCheckIn.pgBuilding,
      room: c.pgCheckIn.pgRoom,
      bed: c.pgCheckIn.pgBed
    } : null
  }));
};

/**
 * 🛏️ PG Bed Payments Report (with pagination, year/month filtering, and aggregates)
 */
const getBedPaymentsReport = async (bedId, user, userType, query) => {
  const { month, year, page = 1, limit = 10 } = query;
  const pageNum = Math.max(1, parseInt(page, 10));
  const limitNum = Math.max(1, parseInt(limit, 10));
  const skip = (pageNum - 1) * limitNum;

  // 1. Find all check-ins (active and completed) for this bed
  const checkIns = await PgCheckIn.find({ pgBed: bedId }).populate("pgRoom", "securityDepositPerBed").lean();
  const checkInIds = checkIns.map(c => c._id);

  if (checkInIds.length === 0) {
    return {
      payments: [],
      totals: {
        rent: { payable: 0, paid: 0, remaining: 0 },
        securityDeposit: { payable: 0, paid: 0, remaining: 0 },
        combined: { payable: 0, paid: 0, remaining: 0 }
      },
      pagination: {
        total: 0,
        page: pageNum,
        limit: limitNum,
        pages: 0
      }
    };
  }

  // 2. Build payment filter query
  const paymentQuery = { pgCheckIn: { $in: checkInIds } };
  let startDate = null;
  let endDate = null;
  let queryMonthName = null;

  if (year) {
    const range = getMonthAndYearRange(month, year);
    startDate = range.startDate;
    endDate = range.endDate;
    queryMonthName = range.queryMonthName;
    if (range.startDate && range.endDate) {
      paymentQuery.paymentDate = { $gte: range.startDate, $lte: range.endDate };
    } else {
      const tz = "Asia/Kolkata";
      startDate = moment().tz(tz).year(parseInt(year, 10)).startOf("year").toDate();
      endDate = moment().tz(tz).year(parseInt(year, 10)).endOf("year").toDate();
      paymentQuery.paymentDate = { $gte: startDate, $lte: endDate };
    }
  }

  // 3. Query all matching payments to compute totals
  const allMatchingPayments = await PgPayment.find(paymentQuery).lean();
  
  const rentPaid = allMatchingPayments
    .filter(p => p.paymentType === "Rent")
    .reduce((sum, p) => sum + (p.amount || 0), 0);

  const securityPaid = allMatchingPayments
    .filter(p => p.paymentType === "Security Deposit")
    .reduce((sum, p) => sum + (p.amount || 0), 0);

  const combinedPaid = rentPaid + securityPaid;

  // 4. Calculate expected/payable totals
  let rentPayable = 0;
  let securityPayable = 0;

  // Rent payable from bills matching queried period
  const billQuery = { pgBed: bedId };
  if (year) {
    billQuery.year = parseInt(year, 10);
    if (queryMonthName) {
      billQuery.month = queryMonthName;
    }
  }
  const matchingBills = await PgBill.find(billQuery).lean();
  rentPayable = matchingBills.reduce((sum, b) => sum + (b.totalPayable || 0), 0);

  // Security deposit payable from check-ins matching queried period
  for (const c of checkIns) {
    let isWithinPeriod = true;
    if (year) {
      const cid = new Date(c.checkInDate);
      if (queryMonthName && startDate && endDate) {
        isWithinPeriod = cid >= startDate && cid <= endDate;
      } else {
        isWithinPeriod = cid.getFullYear() === parseInt(year, 10);
      }
    }

    if (isWithinPeriod) {
      const expectedDep = (c.securityDepositPaid !== null && c.securityDepositPaid !== undefined)
        ? c.securityDepositPaid
        : (c.pgRoom?.securityDepositPerBed || 0);
      securityPayable += expectedDep;
    }
  }

  const combinedPayable = rentPayable + securityPayable;
  const rentRemaining = Math.max(0, rentPayable - rentPaid);
  const securityRemaining = Math.max(0, securityPayable - securityPaid);
  const combinedRemaining = rentRemaining + securityRemaining;

  // 5. Query paginated payments
  const totalCount = allMatchingPayments.length;
  const paginatedPayments = await PgPayment.find(paymentQuery)
    .populate("tenant", "_id fullName phone email profilePhoto")
    .sort({ paymentDate: -1 })
    .skip(skip)
    .limit(limitNum)
    .lean();

  const formattedPayments = paginatedPayments.map(p => ({
    ...p,
    paymentDate: p.paymentDate ? moment(p.paymentDate).tz("Asia/Kolkata").format() : null,
    createdAt: p.createdAt ? moment(p.createdAt).tz("Asia/Kolkata").format() : null
  }));

  return {
    payments: formattedPayments,
    totals: {
      rent: {
        payable: rentPayable,
        paid: rentPaid,
        remaining: rentRemaining
      },
      securityDeposit: {
        payable: securityPayable,
        paid: securityPaid,
        remaining: securityRemaining
      },
      combined: {
        payable: combinedPayable,
        paid: combinedPaid,
        remaining: combinedRemaining
      }
    },
    pagination: {
      total: totalCount,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(totalCount / limitNum)
    }
  };
};

export default {
  getBuildingReport,
  getRoomReport,
  getBuildingTenants,
  getSettlementReport,
  getTenantSelfReport,
  getTenantSelfSettlement,
  getBedPaymentsReport
};
