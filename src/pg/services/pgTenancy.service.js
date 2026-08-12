import pgRepository from "../repository/pg.repository.js";
import { generateReceiptNumber } from "../../utils/receiptGenerator.js";
import { calculateRentPeriod, calculateProRatedRent, getDaysCountInclusive, cleanMealConfig } from "../utils/pgHelper.js";
import mongoose from "mongoose";
import moment from "moment-timezone";
import PgLeaveRequest from "../model/PgLeaveRequest.model.js";
import PgExpense from "../model/PgExpense.model.js";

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
  const period = calculateRentPeriod(checkInDate, checkInDate, checkIn.rentDueDay);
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
    const nextPeriod = calculateRentPeriod(checkInDate, nextCycleStart.toDate(), checkIn.rentDueDay);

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

  const activeBill = await pgRepository.findPendingOrPartiallyPaidBill(checkIn._id) ||
    (await pgRepository.findBillsByCheckIn(checkIn._id))[0];

  if (activeBill) {
    const start = activeBill.rentStartDate;
    const end = activeBill.rentEndDate;
    const today = new Date();

    if (today >= start && today <= end) {
      const totalDays = getDaysCountInclusive(start, end);

      // Fetch previous room changes in this cycle
      const prevChanges = await pgRepository.findRoomChangesByCheckIn(checkIn._id);
      const cycleChanges = prevChanges.filter(c => c.changeDate >= start && c.changeDate <= end)
        .sort((a, b) => a.changeDate - b.changeDate);

      // Reconstruct timeline segments
      const segments = [];
      let currentSegmentStart = moment(start).tz("Asia/Kolkata").startOf("day");

      for (const change of cycleChanges) {
        const changeMoment = moment(change.changeDate).tz("Asia/Kolkata").startOf("day");
        const segmentEnd = moment(changeMoment).subtract(1, "day").endOf("day");
        const segmentDays = getDaysCountInclusive(currentSegmentStart.toDate(), segmentEnd.toDate());
        if (segmentDays > 0) {
          segments.push({
            rentRate: change.fromRent,
            days: segmentDays
          });
        }
        currentSegmentStart = changeMoment;
      }

      // Add segment for the room we are leaving today
      const todayStart = moment(today).tz("Asia/Kolkata").startOf("day");
      const segmentEnd = moment(todayStart).subtract(1, "day").endOf("day");
      const segmentDays = getDaysCountInclusive(currentSegmentStart.toDate(), segmentEnd.toDate());
      if (segmentDays > 0) {
        segments.push({
          rentRate: oldRent,
          days: segmentDays
        });
      }

      // Add segment for the new room from today until end of cycle
      const cycleEnd = moment(end).tz("Asia/Kolkata").endOf("day");
      const remainingDays = getDaysCountInclusive(todayStart.toDate(), cycleEnd.toDate());
      if (remainingDays > 0) {
        segments.push({
          rentRate: newRent,
          days: remainingDays
        });
      }

      // Sum targeted prorated rents
      let targetRentForCycle = 0;
      segments.forEach(seg => {
        targetRentForCycle += calculateProRatedRent(seg.rentRate, totalDays, seg.days);
      });

      const originalRent = activeBill.baseRent;
      adjustmentAmount = targetRentForCycle - originalRent;

      // Create or update the adjustment PgExpense
      let adjustmentExpense = await PgExpense.findOne({
        pgCheckIn: checkIn._id,
        pgBill: activeBill._id,
        expenseType: "Room Change Rent Adjustment"
      });

      if (adjustmentAmount !== 0) {
        const desc = `Rent adjustment for mid-cycle room transfer: ` +
          segments.map(s => `${s.days} days @ ₹${s.rentRate}`).join(", ") + ".";

        if (adjustmentExpense) {
          const oldExpenseAmount = adjustmentExpense.amount || 0;
          adjustmentExpense.amount = adjustmentAmount;
          adjustmentExpense.description = desc;
          await pgRepository.saveDoc(adjustmentExpense);

          if (activeBill.status === "Pending" || activeBill.status === "Partially Paid") {
            activeBill.expenseCharges = activeBill.expenseCharges - oldExpenseAmount + adjustmentAmount;
            activeBill.totalPayable = activeBill.baseRent + activeBill.foodCharges +
              activeBill.electricityCharges + activeBill.otherCharges +
              activeBill.expenseCharges + activeBill.previousBalance -
              activeBill.discountAmount;
            activeBill.totalPayable = Math.max(0, activeBill.totalPayable);
            await pgRepository.saveDoc(activeBill);
          }
        } else {
          adjustmentExpense = await pgRepository.createExpense({
            pgCheckIn: checkIn._id,
            pgBuilding: toBed.pgBuilding._id,
            pgRoom: toBed.pgRoom._id,
            pgBed: toBed._id,
            expenseType: "Room Change Rent Adjustment",
            amount: adjustmentAmount,
            description: desc,
            status: "Unpaid"
          });

          if (activeBill.status === "Pending" || activeBill.status === "Partially Paid") {
            activeBill.expenseCharges += adjustmentAmount;
            activeBill.totalPayable = activeBill.baseRent + activeBill.foodCharges +
              activeBill.electricityCharges + activeBill.otherCharges +
              activeBill.expenseCharges + activeBill.previousBalance -
              activeBill.discountAmount;
            activeBill.totalPayable = Math.max(0, activeBill.totalPayable);
            await pgRepository.saveDoc(activeBill);

            adjustmentExpense.pgBill = activeBill._id;
            await pgRepository.saveDoc(adjustmentExpense);
          }
        }
      } else {
        if (adjustmentExpense) {
          const oldExpenseAmount = adjustmentExpense.amount || 0;
          await PgExpense.deleteOne({ _id: adjustmentExpense._id });

          if (activeBill.status === "Pending" || activeBill.status === "Partially Paid") {
            activeBill.expenseCharges -= oldExpenseAmount;
            activeBill.totalPayable = activeBill.baseRent + activeBill.foodCharges +
              activeBill.electricityCharges + activeBill.otherCharges +
              activeBill.expenseCharges + activeBill.previousBalance -
              activeBill.discountAmount;
            activeBill.totalPayable = Math.max(0, activeBill.totalPayable);
            await pgRepository.saveDoc(activeBill);
          }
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
 * Schedule room/bed change to take effect at cycle end
 */
const scheduleRoomChange = async (checkInId, toBedId, reason, changedById, options = {}) => {
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) throw new Error("Active check-in agreement not found");
  if (checkIn.status !== "Active") throw new Error("Tenancy is not active");

  const toBed = await pgRepository.findBedById(toBedId);
  if (!toBed) throw new Error("Target bed not found");
  if (toBed.status !== "Available") throw new Error("Target bed is not available");

  const toRoom = await pgRepository.findRoomById(toBed.pgRoom._id || toBed.pgRoom);

  const activeBill = await pgRepository.findPendingOrPartiallyPaidBill(checkIn._id) ||
    (await pgRepository.findBillsByCheckIn(checkIn._id))[0];

  let nextCycleStart;
  if (activeBill) {
    nextCycleStart = moment(activeBill.rentEndDate).tz("Asia/Kolkata").add(1, "second").startOf("day").toDate();
  } else {
    nextCycleStart = moment().tz("Asia/Kolkata").add(1, "month").date(checkIn.rentDueDay || 1).startOf("day").toDate();
  }

  const { rentAmount, securityDepositPaid, bedAmenities } = options;

  // Update checkIn's pendingUpdates
  checkIn.pendingUpdates = {
    pgRoom: toBed.pgRoom._id || toBed.pgRoom,
    pgBed: toBed._id,
    rentAmount: rentAmount !== undefined ? rentAmount : (toRoom ? toRoom.baseRentPerBed : checkIn.rentAmount),
    securityDepositPaid: securityDepositPaid !== undefined ? securityDepositPaid : null,
    bedAmenities: bedAmenities !== undefined ? bedAmenities : [],
    effectiveDate: nextCycleStart
  };

  await pgRepository.saveDoc(checkIn);

  return checkIn;
};

/**
 * Calculate mid-cycle rent adjustment preview for a potential room/bed change
 */
const previewRoomChangeRent = async (checkInId, toBedId, rentAmount = null) => {
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) throw new Error("Active check-in agreement not found");
  if (checkIn.status !== "Active") throw new Error("Tenancy is not active");

  const toBed = await pgRepository.findBedById(toBedId);
  if (!toBed) throw new Error("Target bed not found");

  const toRoom = await pgRepository.findRoomById(toBed.pgRoom._id || toBed.pgRoom);
  if (!toRoom) throw new Error("Target room not found");

  const oldRent = checkIn.rentAmount;
  const newRent = rentAmount !== undefined && rentAmount !== null ? rentAmount : toRoom.baseRentPerBed;

  let adjustmentAmount = 0;
  let segments = [];
  let totalDays = 0;
  let targetRentForCycle = 0;

  const activeBill = await pgRepository.findPendingOrPartiallyPaidBill(checkIn._id) ||
    (await pgRepository.findBillsByCheckIn(checkIn._id))[0];

  const originalRent = activeBill ? activeBill.baseRent : oldRent;

  if (activeBill) {
    const start = activeBill.rentStartDate;
    const end = activeBill.rentEndDate;
    const today = new Date();

    if (today >= start && today <= end) {
      totalDays = getDaysCountInclusive(start, end);

      // Fetch previous room changes in this cycle
      const prevChanges = await pgRepository.findRoomChangesByCheckIn(checkIn._id);
      const cycleChanges = prevChanges.filter(c => c.changeDate >= start && c.changeDate <= end)
        .sort((a, b) => a.changeDate - b.changeDate);

      // Reconstruct timeline segments
      let currentSegmentStart = moment(start).tz("Asia/Kolkata").startOf("day");

      for (const change of cycleChanges) {
        const changeMoment = moment(change.changeDate).tz("Asia/Kolkata").startOf("day");
        const segmentEnd = moment(changeMoment).subtract(1, "day").endOf("day");
        const segmentDays = getDaysCountInclusive(currentSegmentStart.toDate(), segmentEnd.toDate());
        if (segmentDays > 0) {
          segments.push({
            rentRate: change.fromRent,
            days: segmentDays
          });
        }
        currentSegmentStart = changeMoment;
      }

      // Add segment for the room we are leaving today
      const todayStart = moment(today).tz("Asia/Kolkata").startOf("day");
      const segmentEnd = moment(todayStart).subtract(1, "day").endOf("day");
      const segmentDays = getDaysCountInclusive(currentSegmentStart.toDate(), segmentEnd.toDate());
      if (segmentDays > 0) {
        segments.push({
          rentRate: oldRent,
          days: segmentDays
        });
      }

      // Add segment for the new room from today until end of cycle
      const cycleEnd = moment(end).tz("Asia/Kolkata").endOf("day");
      const remainingDays = getDaysCountInclusive(todayStart.toDate(), cycleEnd.toDate());
      if (remainingDays > 0) {
        segments.push({
          rentRate: newRent,
          days: remainingDays
        });
      }

      // Sum targeted prorated rents
      segments.forEach(seg => {
        targetRentForCycle += calculateProRatedRent(seg.rentRate, totalDays, seg.days);
      });

      adjustmentAmount = targetRentForCycle - originalRent;
    }
  }

  return {
    originalRent,
    newRent,
    adjustmentAmount,
    segments,
    totalDays,
    targetRentForCycle
  };
};

/**
 * Force apply a scheduled room change immediately (useful for testing or manual overrides)
 */
const applyScheduledRoomChange = async (checkInId) => {
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) throw new Error("Active check-in agreement not found");
  if (checkIn.status !== "Active") throw new Error("Tenancy is not active");

  if (!checkIn.pendingUpdates || !checkIn.pendingUpdates.pgRoom || !checkIn.pendingUpdates.pgBed) {
    throw new Error("No scheduled room change pending for this check-in");
  }

  const fromBedId = checkIn.pgBed._id || checkIn.pgBed;
  const toBedId = checkIn.pendingUpdates.pgBed;

  const fromBed = await pgRepository.findBedById(fromBedId);
  const toBed = await pgRepository.findBedById(toBedId);
  const fromRoom = await pgRepository.findRoomById(checkIn.pgRoom._id || checkIn.pgRoom);
  const toRoom = await pgRepository.findRoomById(checkIn.pendingUpdates.pgRoom);

  if (!toBed) throw new Error("Scheduled target bed not found");
  if (toBed.status !== "Available") throw new Error("Scheduled target bed is no longer available");

  // 1️⃣ Release old bed
  if (fromBed) {
    fromBed.status = "Available";
    fromBed.currentTenant = null;
    fromBed.currentCheckIn = null;
    await pgRepository.saveDoc(fromBed);
  }

  // 2️⃣ Occupy new bed
  toBed.status = "Occupied";
  toBed.currentTenant = checkIn.tenant._id || checkIn.tenant;
  toBed.currentCheckIn = checkIn._id;
  await pgRepository.saveDoc(toBed);

  const oldRent = checkIn.rentAmount;
  const oldBuildingId = checkIn.pgBuilding._id || checkIn.pgBuilding;
  const oldRoomId = checkIn.pgRoom._id || checkIn.pgRoom;
  const oldBedId = checkIn.pgBed._id || checkIn.pgBed;

  // 3️⃣ Update checkIn references
  checkIn.pgBuilding = toBed.pgBuilding._id || toBed.pgBuilding;
  checkIn.pgRoom = toBed.pgRoom._id || toBed.pgRoom;
  checkIn.pgBed = toBed._id;

  if (checkIn.pendingUpdates.rentAmount !== undefined && checkIn.pendingUpdates.rentAmount !== null) {
    checkIn.rentAmount = checkIn.pendingUpdates.rentAmount;
  }
  if (checkIn.pendingUpdates.securityDepositPaid !== undefined && checkIn.pendingUpdates.securityDepositPaid !== null) {
    checkIn.securityDepositPaid = checkIn.pendingUpdates.securityDepositPaid;
  }
  if (checkIn.pendingUpdates.bedAmenities && checkIn.pendingUpdates.bedAmenities.length > 0) {
    toBed.bedAmenities = checkIn.pendingUpdates.bedAmenities;
    await pgRepository.saveDoc(toBed);
  }

  // 4️⃣ Log the Room Change
  const roomChange = await pgRepository.createRoomChange({
    tenant: checkIn.tenant._id || checkIn.tenant,
    pgCheckIn: checkIn._id,
    fromBuilding: oldBuildingId,
    toBuilding: toBed.pgBuilding._id || toBed.pgBuilding,
    fromRoom: oldRoomId,
    toRoom: toBed.pgRoom._id || toBed.pgRoom,
    fromBed: oldBedId,
    toBed: toBed._id,
    fromRent: oldRent,
    toRent: checkIn.rentAmount,
    fromSharingCapacity: fromRoom ? fromRoom.sharingCapacity : 0,
    toSharingCapacity: toRoom ? toRoom.sharingCapacity : 0,
    fromRoomType: fromRoom ? fromRoom.roomType : "Non-AC",
    toRoomType: toRoom ? toRoom.roomType : "Non-AC",
    reason: "Scheduled room change applied immediately (manually triggered)",
    changedBy: checkIn.tenant._id || checkIn.tenant
  });

  checkIn.pendingUpdates = null;
  await pgRepository.saveDoc(checkIn);

  return {
    checkIn,
    roomChange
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

  // 3️⃣ Check if tenant has paid a security deposit
  if (checkIn.securityDepositPaid && checkIn.securityDepositPaid > 0) {
    // Settle Deductions & Deposit
    const totalDeductions = deductions.reduce((sum, item) => sum + (item.amount || 0), 0);
    const refundAmount = checkIn.securityDepositPaid - totalDeductions;

    // Create Checkout record (directly approved / Completed)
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
  }

  // If no security deposit paid, no checkout settlement record is needed
  return {
    checkIn,
    checkOut: null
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
  const period = calculateRentPeriod(checkInDate, checkInDate, checkIn.rentDueDay);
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
    const nextPeriod = calculateRentPeriod(checkInDate, nextCycleStart.toDate(), checkIn.rentDueDay);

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
  const { rentAmount, bedAmenities, immediate } = updateData;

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

  if (immediate) {
    // 4️⃣ Direct Immediate Update
    if (rentAmount !== undefined && rentAmount !== null) {
      checkIn.rentAmount = rentAmount;

      // Update active bill baseRent and totalPayable if present
      const PgBill = mongoose.model("PgBill");
      const today = new Date();
      let activeBill = await PgBill.findOne({
        pgCheckIn: checkIn._id,
        rentStartDate: { $lte: today },
        rentEndDate: { $gte: today }
      });
      if (!activeBill) {
        activeBill = await PgBill.findOne({ pgCheckIn: checkIn._id }).sort({ rentStartDate: -1 });
      }

      if (activeBill) {
        activeBill.baseRent = rentAmount;
        activeBill.totalPayable = Math.max(0, activeBill.baseRent + activeBill.foodCharges +
          activeBill.electricityCharges + activeBill.otherCharges +
          activeBill.expenseCharges + activeBill.previousBalance -
          activeBill.discountAmount);

        if (activeBill.totalPaid >= activeBill.totalPayable) {
          activeBill.status = "Paid";
        } else if (activeBill.totalPaid > 0) {
          activeBill.status = "Partially Paid";
        } else {
          activeBill.status = "Pending";
        }

        await pgRepository.saveDoc(activeBill);
      }
    }
    if (bedAmenities !== undefined && bedAmenities !== null) {
      const bedId = checkIn.pgBed?._id || checkIn.pgBed;
      const bed = await pgRepository.findBedById(bedId);
      if (bed) {
        bed.bedAmenities = bedAmenities;
        await pgRepository.saveDoc(bed);
      }
    }
    await pgRepository.saveDoc(checkIn);
    return checkIn;
  } else {
    // 5️⃣ Store pending updates for next cycle
    const bills = await pgRepository.findBillsByCheckIn(checkIn._id);
    let nextCycleStart;
    const tz = "Asia/Kolkata";

    if (bills.length === 0) {
      const period = calculateRentPeriod(checkIn.checkInDate, checkIn.checkInDate, checkIn.rentDueDay);
      nextCycleStart = moment(period.rentEndDate).tz(tz).add(1, "second").startOf("day").toDate();
    } else {
      const latestBill = bills[0]; // Ordered by rentStartDate desc
      nextCycleStart = moment(latestBill.rentEndDate).tz(tz).add(1, "second").startOf("day").toDate();
    }

    const currentPending = checkIn.pendingUpdates || {};
    checkIn.pendingUpdates = {
      rentAmount: rentAmount !== undefined ? rentAmount : (currentPending.rentAmount !== undefined && currentPending.rentAmount !== null ? currentPending.rentAmount : checkIn.rentAmount),
      bedAmenities: bedAmenities !== undefined ? bedAmenities : (currentPending.bedAmenities !== undefined && currentPending.bedAmenities !== null ? currentPending.bedAmenities : (checkIn.pgBed ? checkIn.pgBed.bedAmenities : [])),
      effectiveDate: nextCycleStart
    };

    await pgRepository.saveDoc(checkIn);
    return checkIn;
  }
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

  // 3️⃣ Verify authorization (building owner, manager, admin, or the tenant of the check-in)
  const building = checkIn.pgBuilding;
  if (!building) {
    const err = new Error("PG Building details not found for this check-in.");
    err.statusCode = 404;
    throw err;
  }
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  const isTenantOfCheckIn = (userType === "tenant" || userType === "Tenant") && checkIn.tenant && checkIn.tenant._id.toString() === user._id.toString();

  if (userType !== "admin" && !isOwnerOfBuilding && !isManagerOfBuilding && !isTenantOfCheckIn) {
    const err = new Error("You are not authorized to view conditions for this tenancy.");
    err.statusCode = 403;
    throw err;
  }

  // 4️⃣ Resolve details for pending updates if they exist
  let pendingRoomDetails = null;
  let pendingBedDetails = null;

  if (checkIn.pendingUpdates) {
    if (checkIn.pendingUpdates.pgRoom) {
      pendingRoomDetails = await pgRepository.findRoomById(checkIn.pendingUpdates.pgRoom);
    }
    if (checkIn.pendingUpdates.pgBed) {
      pendingBedDetails = await pgRepository.findBedById(checkIn.pendingUpdates.pgBed);
    }
  }

  // 5️⃣ Return compared conditions
  const response = {
    checkInId: checkIn._id,
    currentAssignment: {
      building: checkIn.pgBuilding ? {
        _id: checkIn.pgBuilding._id,
        name: checkIn.pgBuilding.name,
        buildingAddress: checkIn.pgBuilding.buildingAddress,
        buildingCity: checkIn.pgBuilding.buildingCity
      } : null,
      room: checkIn.pgRoom ? {
        _id: checkIn.pgRoom._id,
        roomNumber: checkIn.pgRoom.roomNumber,
        floorNo: checkIn.pgRoom.floorNo,
        roomType: checkIn.pgRoom.roomType,
        sharingCapacity: checkIn.pgRoom.sharingCapacity
      } : null,
      bed: checkIn.pgBed ? {
        _id: checkIn.pgBed._id,
        bedCode: checkIn.pgBed.bedCode,
        bedAmenities: checkIn.pgBed.bedAmenities || []
      } : null,
      rentAmount: checkIn.rentAmount,
      securityDepositPaid: checkIn.securityDepositPaid
    },
    pendingUpdates: null
  };

  if (checkIn.pendingUpdates) {
    response.pendingUpdates = {
      room: pendingRoomDetails ? {
        _id: pendingRoomDetails._id,
        roomNumber: pendingRoomDetails.roomNumber,
        floorNo: pendingRoomDetails.floorNo,
        roomType: pendingRoomDetails.roomType,
        sharingCapacity: pendingRoomDetails.sharingCapacity
      } : null,
      bed: pendingBedDetails ? {
        _id: pendingBedDetails._id,
        bedCode: pendingBedDetails.bedCode,
        bedAmenities: checkIn.pendingUpdates.bedAmenities || []
      } : null,
      rentAmount: checkIn.pendingUpdates.rentAmount,
      securityDepositPaid: checkIn.pendingUpdates.securityDepositPaid,
      effectiveDate: checkIn.pendingUpdates.effectiveDate
    };
  }

  return response;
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

// Format floor label based on floorNo or roomNumber fallback (internal helper copy)
const getFloorLabel = (floorNo, roomNumber) => {
  if (floorNo !== undefined && floorNo !== null) {
    const num = parseInt(floorNo, 10);
    if (num === 0) return "Ground Floor";
    const suffix = num === 1 ? "st" : num === 2 ? "nd" : num === 3 ? "rd" : "th";
    return `${num}${suffix} Floor`;
  }

  const firstChar = roomNumber ? roomNumber.trim().charAt(0) : "";
  if (firstChar === "G" || firstChar === "g" || firstChar === "0") {
    return "Ground Floor";
  } else if (!isNaN(parseInt(firstChar, 10))) {
    const num = parseInt(firstChar, 10);
    const suffix = num === 1 ? "st" : num === 2 ? "nd" : num === 3 ? "rd" : "th";
    return `${num}${suffix} Floor`;
  }

  return "Ground Floor";
};

/**
 * Get aggregated rent details (rent, security deposit, expenses, leaves/discounts) by checkInId
 */
const getRentDetails = async (checkInId, user, userType) => {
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
  const normalizedUserType = String(userType || "").toLowerCase();
  
  if (normalizedUserType === "owner") {
    const ownerId = checkIn.pgBuilding?.owner?._id || checkIn.pgBuilding?.owner;
    hasAccess = ownerId && ownerId.toString() === user._id.toString();
  } else if (normalizedUserType === "manager") {
    const managerId = checkIn.pgBuilding?.manager?._id || checkIn.pgBuilding?.manager;
    hasAccess = managerId && managerId.toString() === user._id.toString();
  } else if (normalizedUserType === "admin") {
    hasAccess = true;
  } else if (normalizedUserType === "tenant") {
    hasAccess = checkIn.tenant?._id?.toString() === user._id.toString() || checkIn.tenant?.toString() === user._id.toString();
  }

  if (!hasAccess) {
    const err = new Error("Access Denied. You do not have permission to view these details.");
    err.statusCode = 403;
    throw err;
  }

  const PgBill = mongoose.model("PgBill");
  const PgPayment = mongoose.model("PgPayment");
  const PgExpense = mongoose.model("PgExpense");
  const PgLeaveRequest = mongoose.model("PgLeaveRequest");

  // Helper to format date into IST ISO string (+05:30)
  const toIST = (date) => (date ? moment(date).tz("Asia/Kolkata").toISOString(true) : null);

  // 1. Get Rent/Bill details
  const today = new Date();
  let bill = await PgBill.findOne({
    pgCheckIn: checkInId,
    rentStartDate: { $lte: today },
    rentEndDate: { $gte: today }
  });

  if (!bill) {
    bill = await PgBill.findOne({ pgCheckIn: checkInId }).sort({ rentStartDate: -1 });
  }

  const rent = bill ? {
    billId: bill._id,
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
    remainingBalance: Math.max(0, bill.totalPayable - bill.totalPaid)
  } : null;

  // 2. Get Security Deposit details
  const sdPayments = await PgPayment.find({
    pgCheckIn: checkInId,
    paymentType: "Security Deposit"
  }).sort({ paymentDate: -1 });

  const sdTotal = checkIn.pgRoom?.securityDepositPerBed || 0;
  const sdPaid = sdPayments.reduce((sum, p) => sum + p.amount, 0);
  const sdRemaining = Math.max(0, sdTotal - sdPaid);

  let sdStatus = "Pending";
  if (sdPaid >= sdTotal) {
    sdStatus = "Paid";
  } else if (sdPaid > 0) {
    sdStatus = "Partially Paid";
  }

  const securityDeposit = {
    totalExpected: sdTotal,
    totalPaid: sdPaid,
    remainingBalance: sdRemaining,
    status: sdStatus,
    payments: sdPayments
  };

  // 3. Get Expenses list
  const expenses = await PgExpense.find({ pgCheckIn: checkInId }).sort({ dateLogged: -1 });

  // 4. Get Leave/Discount list
  const leaves = await PgLeaveRequest.find({ pgCheckIn: checkInId, status: "Approved" }).sort({ startDate: -1 });
  const discounts = [];

  // Add manual discount from active/latest bill if present
  if (bill && bill.discountAmount > 0) {
    discounts.push({
      type: "Manual",
      discountAmount: bill.discountAmount,
      reason: bill.discountRemarks || "Manual discount applied by owner/manager",
      applied: true
    });
  }

  // Add leave discounts
  leaves.forEach(leave => {
    discounts.push({
      type: "Leave",
      leaveRequestId: leave._id,
      startDate: leave.startDate,
      endDate: leave.endDate,
      reason: leave.reason || "Approved leave discount",
      discountAmount: leave.leaveDiscountAmount || 0,
      applied: leave.leaveDiscountApplied || false
    });
  });

  const totalPayableWithSecurityDeposit = (rent ? rent.totalPayable : 0) + sdTotal;
  const totalRemainingWithSecurityDeposit = (rent ? rent.remainingBalance : 0) + sdRemaining;

  return {
    checkInId: checkIn._id,
    totalPayableWithSecurityDeposit,
    totalRemainingWithSecurityDeposit,
    rent,
    securityDeposit,
    expenses,
    discounts
  };
};

/**
 * Get dashboard details (building, room, bed, check-in conditions) by checkInId
 */
const getAssignedDetails = async (checkInId, user, userType) => {
  // Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(checkInId)) {
    const err = new Error("Invalid Check-In ID.");
    err.statusCode = 400;
    throw err;
  }

  // Find check-in and populate all related entities
  const PgCheckIn = mongoose.model("PgCheckIn");
  const checkIn = await PgCheckIn.findById(checkInId)
    .populate("tenant", "_id fullName phone email profilePhoto rehotraID")
    .populate({
      path: "pgBuilding",
      populate: { path: "owner manager", select: "_id fullName phone email" }
    })
    .populate("pgRoom")
    .populate("pgBed");

  if (!checkIn) {
    const err = new Error("Check-in record not found.");
    err.statusCode = 404;
    throw err;
  }

  // Verify access: owner, manager, admin, or associated tenant
  let hasAccess = false;
  const normalizedUserType = String(userType || "").toLowerCase();

  if (normalizedUserType === "owner") {
    const ownerId = checkIn.pgBuilding?.owner?._id || checkIn.pgBuilding?.owner;
    hasAccess = ownerId && ownerId.toString() === user._id.toString();
  } else if (normalizedUserType === "manager") {
    const managerId = checkIn.pgBuilding?.manager?._id || checkIn.pgBuilding?.manager;
    hasAccess = managerId && managerId.toString() === user._id.toString();
  } else if (normalizedUserType === "admin") {
    hasAccess = true;
  } else if (normalizedUserType === "tenant") {
    hasAccess = checkIn.tenant?._id?.toString() === user._id.toString() || checkIn.tenant?.toString() === user._id.toString();
  }

  if (!hasAccess) {
    const err = new Error("Access Denied. You do not have permission to view these details.");
    err.statusCode = 403;
    throw err;
  }

  const building = checkIn.pgBuilding ? {
    buildingId: checkIn.pgBuilding._id,
    name: checkIn.pgBuilding.name,
    description: checkIn.pgBuilding.description,
    buildingAddress: checkIn.pgBuilding.buildingAddress,
    buildingCity: checkIn.pgBuilding.buildingCity,
    buildingState: checkIn.pgBuilding.buildingState,
    buildingPinCode: checkIn.pgBuilding.buildingPinCode,
    buildingLocation: checkIn.pgBuilding.buildingLocation,
    genderType: checkIn.pgBuilding.genderType,
    foodAllowType: checkIn.pgBuilding.foodAllowType,
    commonAmenities: checkIn.pgBuilding.commonAmenities || [],
    rules: checkIn.pgBuilding.rules || [],
    pgImages: checkIn.pgBuilding.pgImages || [],
    caretaker: checkIn.pgBuilding.caretaker,
    mealConfig: cleanMealConfig(checkIn.pgBuilding.mealConfig),
    cleaningConfig: checkIn.pgBuilding.cleaningConfig,
    isActive: checkIn.pgBuilding.isActive
  } : null;

  const room = checkIn.pgRoom ? {
    roomId: checkIn.pgRoom._id,
    roomNumber: checkIn.pgRoom.roomNumber,
    floorNo: checkIn.pgRoom.floorNo,
    floorLabel: getFloorLabel(checkIn.pgRoom.floorNo, checkIn.pgRoom.roomNumber),
    roomType: checkIn.pgRoom.roomType,
    bathroomType: checkIn.pgRoom.bathroomType,
    sharingCapacity: checkIn.pgRoom.sharingCapacity,
    baseRentPerBed: checkIn.pgRoom.baseRentPerBed,
    securityDepositPerBed: checkIn.pgRoom.securityDepositPerBed,
    roomAmenities: checkIn.pgRoom.roomAmenities || [],
    roomImages: checkIn.pgRoom.roomImages || [],
    isOffline: checkIn.pgRoom.isOffline
  } : null;

  const bed = checkIn.pgBed ? {
    bedId: checkIn.pgBed._id,
    bedCode: checkIn.pgBed.bedCode,
    status: checkIn.pgBed.status,
    bedAmenities: checkIn.pgBed.bedAmenities || [],
    isOffline: checkIn.pgBed.isOffline
  } : null;

  const checkInDetails = {
    checkInId: checkIn._id,
    tenant: checkIn.tenant ? {
      tenantId: checkIn.tenant._id,
      fullName: checkIn.tenant.fullName,
      phone: checkIn.tenant.phone,
      email: checkIn.tenant.email,
      profilePhoto: checkIn.tenant.profilePhoto,
      rehotraID: checkIn.tenant.rehotraID
    } : null,
    checkInDate: checkIn.checkInDate,
    expectedCheckOutDate: checkIn.expectedCheckOutDate,
    rentAmount: checkIn.rentAmount,
    securityDepositPaid: checkIn.securityDepositPaid,
    rentDueDay: checkIn.rentDueDay,
    status: checkIn.status,
    addOns: checkIn.addOns,
    pendingUpdates: checkIn.pendingUpdates
  };

  return {
    building,
    room,
    bed,
    checkIn: checkInDetails
  };
};

/**
 * Get all active assigned beds list, filtered dynamically by user role scope
 */
const getAssignedBedsList = async (user, userType) => {
  const PgCheckIn = mongoose.model("PgCheckIn");
  const PgBuilding = mongoose.model("PgBuilding");

  let query = { status: "Active" };

  if (userType === "tenant") {
    query.tenant = user._id;
  } else if (userType === "owner") {
    const buildings = await PgBuilding.find({ owner: user._id }).select("_id");
    query.pgBuilding = { $in: buildings.map(b => b._id) };
  } else if (userType === "manager") {
    const buildings = await PgBuilding.find({ manager: user._id }).select("_id");
    query.pgBuilding = { $in: buildings.map(b => b._id) };
  } else if (userType === "admin") {
    // no building filter
  } else {
    const err = new Error("Unauthorized role.");
    err.statusCode = 403;
    throw err;
  }

  const checkIns = await PgCheckIn.find(query)
    .populate("tenant", "_id fullName phone email rehotraID")
    .populate("pgBuilding", "_id name")
    .populate("pgRoom", "_id roomNumber")
    .populate("pgBed", "_id bedCode")
    .sort({ createdAt: -1 });

  return checkIns.map((checkIn) => ({
    checkInId: checkIn._id,
    building: checkIn.pgBuilding ? {
      id: checkIn.pgBuilding._id,
      name: checkIn.pgBuilding.name
    } : null,
    room: checkIn.pgRoom ? {
      id: checkIn.pgRoom._id,
      roomNumber: checkIn.pgRoom.roomNumber
    } : null,
    bed: checkIn.pgBed ? {
      id: checkIn.pgBed._id,
      bedCode: checkIn.pgBed.bedCode
    } : null,
    tenant: checkIn.tenant ? {
      id: checkIn.tenant._id,
      fullName: checkIn.tenant.fullName,
      phone: checkIn.tenant.phone,
      email: checkIn.tenant.email,
      rehotraID: checkIn.tenant.rehotraID
    } : null
  }));
};

export const pgTenancyService = {
  createBookingProposal,
  confirmCheckIn,
  changeRoom,
  scheduleRoomChange,
  previewRoomChangeRent,
  applyScheduledRoomChange,
  checkoutTenant,
  directAssignBed,
  updateTenancyConditions,
  getTenancyConditions,
  getLeaveRequests,
  getRentDetails,
  getAssignedDetails,
  getAssignedBedsList
};

export default pgTenancyService;
