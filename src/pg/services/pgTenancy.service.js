import pgRepository from "../repository/pg.repository.js";
import { generateReceiptNumber } from "../../utils/receiptGenerator.js";
import { calculateRentPeriod, calculateProRatedRent, getDaysCountInclusive } from "../utils/pgHelper.js";
import mongoose from "mongoose";
import moment from "moment-timezone";
import PgLeaveRequest from "../model/PgLeaveRequest.model.js";

/**
 * Propose a new booking for a tenant on a specific bed
 */
const createBookingProposal = async (bookingData) => {
  const { tenant, pgBed } = bookingData;

  // 1️⃣ Verify Bed availability
  const bed = await pgRepository.findBedById(pgBed);
  if (!bed) throw new Error("Target bed not found");
  if (bed.status !== "Available") throw new Error("Target bed is not available for booking");

  // 3️⃣ Create PgBooking proposal
  const bookingPayload = {
    ...bookingData,
    pgBuilding: bed.pgBuilding._id,
    pgRoom: bed.pgRoom._id,
    status: "Pending"
  };

  return pgRepository.createBooking(bookingPayload);
};

/**
 * Confirm a booking proposal and register an active prepaid check-in
 */
const confirmCheckIn = async (bookingId, checkoutDate = null) => {
  const booking = await pgRepository.findBookingById(bookingId);
  if (!booking) throw new Error("Booking proposal not found");
  if (booking.status !== "Pending") throw new Error(`Booking proposal has already been ${booking.status}`);

  // 1️⃣ Verify Bed availability again
  const bed = await pgRepository.findBedById(booking.pgBed._id);
  if (bed.status !== "Available") throw new Error("Target bed is no longer available");

  // 2️⃣ Approve Booking
  booking.status = "Approved";
  await pgRepository.saveDoc(booking);

  // 3️⃣ Create active PgCheckIn
  const checkInDate = booking.targetCheckInDate || new Date();
  const checkIn = await pgRepository.createCheckIn({
    tenant: booking.tenant._id,
    pgBuilding: booking.pgBuilding._id,
    pgRoom: booking.pgRoom._id,
    pgBed: booking.pgBed._id,
    checkInDate,
    expectedCheckOutDate: checkoutDate,
    rentAmount: booking.proposedRent,
    securityDepositPaid: booking.proposedDeposit,
    rentDueDay: new Date(checkInDate).getDate(),
    status: "Active",
    addOns: {
      food: { enabled: false, plan: "None", monthlyCharges: 0 },
      laundry: { enabled: false, monthlyCharges: 0 }
    }
  });

  // 4️⃣ Update Bed status to occupied
  bed.status = "Occupied";
  bed.currentTenant = booking.tenant._id;
  bed.currentCheckIn = checkIn._id;
  await pgRepository.saveDoc(bed);

  // 5️⃣ Find Building Owner ID to generate receipts
  const building = await pgRepository.findBuildingById(booking.pgBuilding._id);
  const ownerId = building.owner;

  // 6️⃣ Automatically generate initial payments (Security Deposit and 1st prepaid cycle rent)
  const depositReceipt = await generateReceiptNumber(ownerId, "SDP", new Date());
  const rentReceipt = await generateReceiptNumber(ownerId, "RNT", new Date());

  // Save payments
  const depositPayment = await pgRepository.createPayment({
    pgCheckIn: checkIn._id,
    tenant: booking.tenant._id,
    paymentType: "Security Deposit",
    amount: booking.proposedDeposit,
    paymentDate: new Date(),
    paymentMode: "Direct",
    receiptNumber: depositReceipt
  });

  const rentPayment = await pgRepository.createPayment({
    pgCheckIn: checkIn._id,
    tenant: booking.tenant._id,
    paymentType: "Rent",
    amount: booking.proposedRent,
    paymentDate: new Date(),
    paymentMode: "Direct",
    receiptNumber: rentReceipt
  });

  // 7️⃣ Generate initial Paid PgBill for first cycle
  const period = calculateRentPeriod(checkInDate, checkInDate);
  const initialBill = await pgRepository.createBill({
    pgCheckIn: checkIn._id,
    tenant: booking.tenant._id,
    pgBuilding: booking.pgBuilding._id,
    pgRoom: booking.pgRoom._id,
    pgBed: booking.pgBed._id,
    month: period.month,
    year: period.year,
    rentStartDate: period.rentStartDate,
    rentEndDate: period.rentEndDate,
    dueDate: period.dueDate,
    baseRent: booking.proposedRent,
    foodCharges: 0,
    electricityCharges: 0,
    otherCharges: 0,
    expenseCharges: 0,
    previousBalance: 0,
    discountAmount: 0,
    totalPayable: booking.proposedRent,
    totalPaid: booking.proposedRent,
    status: "Paid"
  });

  // Link payment to bill
  rentPayment.pgBill = initialBill._id;
  await pgRepository.saveDoc(rentPayment);

  // Catch up subsequent billing periods if checkInDate is backdated
  const tz = "Asia/Kolkata";
  const today = moment().tz(tz).startOf("day");

  let lastBill = initialBill;
  let nextCycleStart = moment(lastBill.rentEndDate).tz(tz).add(1, "second").startOf("day");

  while (nextCycleStart.isSameOrBefore(today)) {
    const nextPeriod = calculateRentPeriod(checkInDate, nextCycleStart.toDate());

    const nextBill = await pgRepository.createBill({
      pgCheckIn: checkIn._id,
      tenant: booking.tenant._id,
      pgBuilding: booking.pgBuilding._id,
      pgRoom: booking.pgRoom._id,
      pgBed: booking.pgBed._id,
      month: nextPeriod.month,
      year: nextPeriod.year,
      rentStartDate: nextPeriod.rentStartDate,
      rentEndDate: nextPeriod.rentEndDate,
      dueDate: nextPeriod.dueDate,
      baseRent: booking.proposedRent,
      foodCharges: 0,
      electricityCharges: 0,
      otherCharges: 0,
      expenseCharges: 0,
      previousBalance: lastBill.totalPayable - lastBill.totalPaid,
      discountAmount: 0,
      totalPayable: booking.proposedRent + (lastBill.totalPayable - lastBill.totalPaid),
      totalPaid: 0,
      status: "Pending"
    });

    lastBill = nextBill;
    nextCycleStart = moment(lastBill.rentEndDate).tz(tz).add(1, "second").startOf("day");
  }

  return {
    checkIn,
    booking,
    depositPayment,
    rentPayment,
    initialBill
  };
};

/**
 * Execute room/bed change for active check-in
 */
const changeRoom = async (checkInId, toBedId, reason, changedById) => {
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) throw new Error("Active check-in agreement not found");
  if (checkIn.status !== "Active") throw new Error("Tenancy is not active");

  const toBed = await pgRepository.findBedById(toBedId);
  if (!toBed) throw new Error("Target bed not found");
  if (toBed.status !== "Available") throw new Error("Target bed is not available");

  const fromBed = await pgRepository.findBedById(checkIn.pgBed._id);
  const fromRoom = await pgRepository.findRoomById(checkIn.pgRoom._id);
  const toRoom = await pgRepository.findRoomById(toBed.pgRoom._id);

  const oldRent = checkIn.rentAmount;
  const newRent = toRoom.baseRentPerBed;

  // 1️⃣ Release Old Bed
  if (fromBed) {
    fromBed.status = "Available";
    fromBed.currentTenant = null;
    fromBed.currentCheckIn = null;
    await pgRepository.saveDoc(fromBed);
  }

  // 2️⃣ Occupy New Bed
  toBed.status = "Occupied";
  toBed.currentTenant = checkIn.tenant._id;
  toBed.currentCheckIn = checkIn._id;
  await pgRepository.saveDoc(toBed);

  // 3️⃣ Update active Check-In parameters
  const oldBuildingId = checkIn.pgBuilding._id;
  const oldRoomId = checkIn.pgRoom._id;
  const oldBedId = checkIn.pgBed._id;

  checkIn.pgBuilding = toBed.pgBuilding._id;
  checkIn.pgRoom = toBed.pgRoom._id;
  checkIn.pgBed = toBed._id;
  checkIn.rentAmount = newRent;
  await pgRepository.saveDoc(checkIn);

  // 4️⃣ Mid-Cycle Rent Adjustment logic
  let adjustmentAmount = 0;

  // Find current cycle's pending or paid PgBill
  // To verify if there is an active bill for the current period
  const activeBill = await pgRepository.findPendingOrPartiallyPaidBill(checkIn._id) ||
    (await pgRepository.findBillsByCheckIn(checkIn._id))[0];

  if (activeBill && oldRent !== newRent) {
    const start = activeBill.rentStartDate;
    const end = activeBill.rentEndDate;
    const today = new Date();

    // Check if current date falls within this bill cycle
    if (today >= start && today <= end) {
      const totalDays = getDaysCountInclusive(start, end);
      const daysInOldRoom = getDaysCountInclusive(start, today) - 1; // days spent up to transition
      const daysInNewRoom = totalDays - daysInOldRoom;

      const proRatedOld = calculateProRatedRent(oldRent, totalDays, daysInOldRoom);
      const proRatedNew = calculateProRatedRent(newRent, totalDays, daysInNewRoom);
      const targetRentForCycle = proRatedOld + proRatedNew;

      adjustmentAmount = targetRentForCycle - oldRent;

      if (adjustmentAmount !== 0) {
        // Create an adjustment PgExpense for rent differential
        // Positive adjustment: client owes money
        // Negative adjustment: client gets credit
        const rentAdjustmentExpense = await pgRepository.createExpense({
          pgCheckIn: checkIn._id,
          pgBuilding: toBed.pgBuilding._id,
          pgRoom: toBed.pgRoom._id,
          pgBed: toBed._id,
          expenseType: "Room Change Rent Adjustment",
          amount: adjustmentAmount,
          description: `Rent adjustment for mid-cycle room transfer: ${daysInOldRoom} days in old room, ${daysInNewRoom} days in new room.`,
          status: "Unpaid"
        });

        // Trigger dynamic bill updates if current bill is pending
        if (activeBill && (activeBill.status === "Pending" || activeBill.status === "Partially Paid")) {
          activeBill.expenseCharges += adjustmentAmount;
          activeBill.totalPayable = activeBill.baseRent + activeBill.foodCharges +
            activeBill.electricityCharges + activeBill.otherCharges +
            activeBill.expenseCharges + activeBill.previousBalance -
            activeBill.discountAmount;
          await pgRepository.saveDoc(activeBill);

          rentAdjustmentExpense.pgBill = activeBill._id;
          await pgRepository.saveDoc(rentAdjustmentExpense);
        }
      }
    }
  }

  // 5️⃣ Log the Room Change
  const roomChange = await pgRepository.createRoomChange({
    tenant: checkIn.tenant._id,
    pgCheckIn: checkIn._id,
    fromBuilding: oldBuildingId,
    toBuilding: toBed.pgBuilding._id,
    fromRoom: oldRoomId,
    toRoom: toBed.pgRoom._id,
    fromBed: oldBedId,
    toBed: toBed._id,
    fromRent: oldRent,
    toRent: newRent,
    fromSharingCapacity: fromRoom.sharingCapacity,
    toSharingCapacity: toRoom.sharingCapacity,
    fromRoomType: fromRoom.roomType,
    toRoomType: toRoom.roomType,
    reason,
    changedBy: changedById
  });

  return {
    checkIn,
    roomChange,
    adjustmentAmount
  };
};

/**
 * Handle checkout tenant and deposit settlement
 */
const checkoutTenant = async (checkInId, checkOutDate, deductions = [], remarks = "") => {
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) throw new Error("Active check-in not found");
  if (checkIn.status !== "Active") throw new Error("Tenancy is already completed or inactive");

  // 1️⃣ Release Bed
  const bed = await pgRepository.findBedById(checkIn.pgBed._id);
  if (bed) {
    bed.status = "Available";
    bed.currentTenant = null;
    bed.currentCheckIn = null;
    await pgRepository.saveDoc(bed);
  }

  // 2️⃣ Complete Check-In
  checkIn.status = "Completed";
  checkIn.expectedCheckOutDate = checkOutDate;
  await pgRepository.saveDoc(checkIn);

  // 3️⃣ Settle Deductions & Deposit
  const totalDeductions = deductions.reduce((sum, item) => sum + (item.amount || 0), 0);
  const refundAmount = checkIn.securityDepositPaid - totalDeductions;

  // 4️⃣ Create Checkout record
  const checkOut = await pgRepository.createCheckOut({
    pgCheckIn: checkIn._id,
    tenant: checkIn.tenant._id,
    checkOutDate,
    totalDeductions,
    deductionBreakdown: deductions.map(d => ({ reason: d.reason, amount: d.amount })),
    refundAmount,
    remarks,
    status: "Completed" // Marked complete immediately
  });

  return {
    checkIn,
    checkOut
  };
};

/**
 * Directly assign a bed to a tenant (without booking proposal)
 */
const directAssignBed = async (assignmentData) => {
  const { tenant, pgBed, rentAmount, securityDepositPaid, checkInDate, expectedCheckOutDate = null, bedAmenities = null, rentDueDay = null } = assignmentData;

  // 1️⃣ Verify Bed availability
  const bed = await pgRepository.findBedById(pgBed);
  if (!bed) throw new Error("Target bed not found");
  if (bed.status !== "Available") throw new Error("Target bed is not available for assignment");

  // 3️⃣ Create active PgCheckIn
  const checkIn = await pgRepository.createCheckIn({
    tenant,
    pgBuilding: bed.pgBuilding._id,
    pgRoom: bed.pgRoom._id,
    pgBed: bed._id,
    checkInDate,
    expectedCheckOutDate,
    rentAmount,
    securityDepositPaid,
    rentDueDay: rentDueDay !== null && rentDueDay !== undefined ? rentDueDay : new Date(checkInDate).getDate(),
    status: "Active",
    addOns: {
      food: { enabled: false, plan: "None", monthlyCharges: 0 },
      laundry: { enabled: false, monthlyCharges: 0 }
    }
  });

  // 4️⃣ Update Bed status to occupied
  bed.status = "Occupied";
  bed.currentTenant = tenant;
  bed.currentCheckIn = checkIn._id;
  if (bedAmenities) {
    bed.bedAmenities = bedAmenities;
  }
  await pgRepository.saveDoc(bed);

  // Populate checkIn for the response
  await checkIn.populate([
    { path: "tenant", select: "_id fullName phone email" },
    { path: "pgBuilding" },
    { path: "pgRoom" },
    { path: "pgBed" }
  ]);

  // 5️⃣ Find Building Owner ID
  const building = await pgRepository.findBuildingById(bed.pgBuilding._id);

  // 6️⃣ Generate initial Pending PgBill for first cycle (no automatic payment logging)
  const period = calculateRentPeriod(checkInDate, checkInDate);
  const initialBill = await pgRepository.createBill({
    pgCheckIn: checkIn._id,
    tenant,
    pgBuilding: bed.pgBuilding._id,
    pgRoom: bed.pgRoom._id,
    pgBed: bed._id,
    month: period.month,
    year: period.year,
    rentStartDate: period.rentStartDate,
    rentEndDate: period.rentEndDate,
    dueDate: period.dueDate,
    baseRent: rentAmount,
    foodCharges: 0,
    electricityCharges: 0,
    otherCharges: 0,
    expenseCharges: 0,
    previousBalance: 0,
    discountAmount: 0,
    totalPayable: rentAmount,
    totalPaid: 0,
    status: "Pending"
  });

  // Catch up subsequent billing periods if checkInDate is backdated
  const tz = "Asia/Kolkata";
  const today = moment().tz(tz).startOf("day");

  let lastBill = initialBill;
  let nextCycleStart = moment(lastBill.rentEndDate).tz(tz).add(1, "second").startOf("day");

  while (nextCycleStart.isSameOrBefore(today)) {
    const nextPeriod = calculateRentPeriod(checkInDate, nextCycleStart.toDate());

    const nextBill = await pgRepository.createBill({
      pgCheckIn: checkIn._id,
      tenant,
      pgBuilding: bed.pgBuilding._id,
      pgRoom: bed.pgRoom._id,
      pgBed: bed._id,
      month: nextPeriod.month,
      year: nextPeriod.year,
      rentStartDate: nextPeriod.rentStartDate,
      rentEndDate: nextPeriod.rentEndDate,
      dueDate: nextPeriod.dueDate,
      baseRent: rentAmount,
      foodCharges: 0,
      electricityCharges: 0,
      otherCharges: 0,
      expenseCharges: 0,
      previousBalance: lastBill.totalPayable - lastBill.totalPaid,
      discountAmount: 0,
      totalPayable: rentAmount + (lastBill.totalPayable - lastBill.totalPaid),
      totalPaid: 0,
      status: "Pending"
    });

    lastBill = nextBill;
    nextCycleStart = moment(lastBill.rentEndDate).tz(tz).add(1, "second").startOf("day");
  }

  return {
    checkIn,
    initialBill,
    bed,
    building
  };
};

/**
 * Update tenancy conditions (rent, bed amenities) scheduled to apply starting from next cycle
 */
const updateTenancyConditions = async (checkInId, updateData, user, userType) => {
  const { rentAmount, bedAmenities } = updateData;

  // 1️⃣ Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(checkInId)) {
    const err = new Error("Invalid Check-In ID.");
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Find the check-in
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) {
    const err = new Error("Active PG check-in not found.");
    err.statusCode = 404;
    throw err;
  }
  if (checkIn.status !== "Active") {
    const err = new Error("Check-in is not active.");
    err.statusCode = 400;
    throw err;
  }

  // 3️⃣ Verify authorization (Only building owner/manager/admin)
  const building = checkIn.pgBuilding;
  if (!building) {
    const err = new Error("PG Building details not found for this check-in.");
    err.statusCode = 404;
    throw err;
  }
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (userType !== "admin" && !isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to update conditions for this tenancy.");
    err.statusCode = 403;
    throw err;
  }

  // 4️⃣ Find the latest generated bill to determine the current rent cycle
  const bills = await pgRepository.findBillsByCheckIn(checkIn._id);
  let nextCycleStart;
  const tz = "Asia/Kolkata";

  if (bills.length === 0) {
    const period = calculateRentPeriod(checkIn.checkInDate, checkIn.checkInDate);
    nextCycleStart = moment(period.rentEndDate).tz(tz).add(1, "second").startOf("day").toDate();
  } else {
    const latestBill = bills[0]; // Ordered by rentStartDate desc
    nextCycleStart = moment(latestBill.rentEndDate).tz(tz).add(1, "second").startOf("day").toDate();
  }

  // 5️⃣ Store pending updates
  const currentPending = checkIn.pendingUpdates || {};
  checkIn.pendingUpdates = {
    rentAmount: rentAmount !== undefined ? rentAmount : (currentPending.rentAmount !== undefined && currentPending.rentAmount !== null ? currentPending.rentAmount : checkIn.rentAmount),
    bedAmenities: bedAmenities !== undefined ? bedAmenities : (currentPending.bedAmenities !== undefined && currentPending.bedAmenities !== null ? currentPending.bedAmenities : (checkIn.pgBed ? checkIn.pgBed.bedAmenities : [])),
    effectiveDate: nextCycleStart
  };

  await pgRepository.saveDoc(checkIn);

  return checkIn;
};

/**
 * Fetch current tenancy conditions (rent, bed amenities, pendingUpdates) by checkInId
 */
const getTenancyConditions = async (checkInId, user, userType) => {
  // 1️⃣ Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(checkInId)) {
    const err = new Error("Invalid Check-In ID.");
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Find the check-in
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) {
    const err = new Error("Active PG check-in not found.");
    err.statusCode = 404;
    throw err;
  }
  if (checkIn.status !== "Active") {
    const err = new Error("Check-in is not active.");
    err.statusCode = 400;
    throw err;
  }

  // 3️⃣ Verify authorization (Only building owner/manager/admin)
  const building = checkIn.pgBuilding;
  if (!building) {
    const err = new Error("PG Building details not found for this check-in.");
    err.statusCode = 404;
    throw err;
  }
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (userType !== "admin" && !isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to view conditions for this tenancy.");
    err.statusCode = 403;
    throw err;
  }

  // 4️⃣ Return formatted tenancy conditions
  return {
    checkInId: checkIn._id,
    rentAmount: checkIn.rentAmount,
    bedAmenities: checkIn.pgBed ? checkIn.pgBed.bedAmenities || [] : [],
    pendingUpdates: checkIn.pendingUpdates || null
  };
};

/**
 * Fetch leave requests for a check-in with optional status filtering
 */
const getLeaveRequests = async (checkInId, statusFilter, user, userType) => {
  // 1️⃣ Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(checkInId)) {
    const err = new Error("Invalid Check-In ID.");
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Find the check-in
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) {
    const err = new Error("Active PG check-in not found.");
    err.statusCode = 404;
    throw err;
  }

  // 3️⃣ Verify authorization (Tenant, Owner, Manager, Admin)
  const isTenantOfCheckIn = userType === "tenant" && checkIn.tenant && checkIn.tenant._id.toString() === user._id.toString();
  const building = checkIn.pgBuilding;
  const isOwnerOfBuilding = userType === "owner" && building && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building && building.manager && building.manager.toString() === user._id.toString();

  if (userType !== "admin" && !isTenantOfCheckIn && !isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to view leave requests for this tenancy.");
    err.statusCode = 403;
    throw err;
  }

  // 4️⃣ Build query
  const query = { pgCheckIn: checkInId };
  if (statusFilter) {
    const cleanStatus = statusFilter.trim().toLowerCase();
    if (cleanStatus === "approved" || cleanStatus === "aprove") {
      query.status = "Approved";
    } else if (cleanStatus === "rejected" || cleanStatus === "reject") {
      query.status = "Rejected";
    } else if (cleanStatus === "pending" || cleanStatus === "painding") {
      query.status = "Pending";
    }
  }

  // 5️⃣ Fetch leave requests
  const leaves = await PgLeaveRequest.find(query)
    .lean({ virtuals: false })
    .populate("tenant", "_id fullName phone email")
    .populate("approvedBy", "_id fullName role")
    .populate("pgBuilding", "_id name")
    .populate("pgRoom", "_id name roomNumber")
    .populate("pgBed", "_id name bedCode")
    .sort({ startDate: -1 });

  // Remove duplicate virtual 'id' fields from populated references
  const cleanLeaves = leaves.map((leave) => {
    if (leave.pgBuilding) delete leave.pgBuilding.id;
    if (leave.pgRoom) delete leave.pgRoom.id;
    if (leave.pgBed) delete leave.pgBed.id;
    return leave;
  });
  return cleanLeaves;
};

export const pgTenancyService = {
  createBookingProposal,
  confirmCheckIn,
  changeRoom,
  checkoutTenant,
  directAssignBed,
  updateTenancyConditions,
  getTenancyConditions,
  getLeaveRequests
};

export default pgTenancyService;
