import pgRepository from "../repository/pg.repository.js";
import pgSetupService from "../services/pgSetup.service.js";
import pgTenancyService from "../services/pgTenancy.service.js";
import pgFoodService from "../services/pgFood.service.js";
import pgBillingService from "../services/pgBilling.service.js";
import pgDashboardService from "../services/pgDashboard.service.js";
import pgToletService from "../services/pgTolet.service.js";
import { notifyPgComplaintCreated, notifyPgBedAssigned, notifyPgTenancyConditionsUpdated, notifyPgLeaveRequestCreated, notifyPgTenantCheckedOut } from "../../services/notification.service.js";
import { generateReceiptNumber } from "../../utils/receiptGenerator.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import moment from "moment-timezone";
import mongoose from "mongoose";
import { cleanMealConfig } from "../utils/pgHelper.js";
import PgExpense from "../model/PgExpense.model.js";
import PgPayment from "../model/PgPayment.model.js";

// ==========================================
// 🏢 PG Building & Room Controllers
// ==========================================

export const onboardBuilding = asyncHandler(async (req, res) => {
  const buildingPayload = {
    ...req.body,
    owner: req.user._id
  };
  const building = await pgSetupService.onboardBuilding(buildingPayload);
  return res.status(201).json(ApiResponse.success(building, "Building onboarded successfully."));
});

export const onboardRoom = asyncHandler(async (req, res) => {
  const result = await pgSetupService.onboardRoom(req.body);
  return res.status(201).json(ApiResponse.success(result, "Room onboarded and beds generated successfully."));
});

export const getBuildings = asyncHandler(async (req, res) => {
  let buildings = [];
  if (req.userType === "owner") {
    buildings = await pgRepository.findBuildingsByOwner(req.user._id);
  } else if (req.userType === "manager") {
    buildings = await pgRepository.findBuildingsByManager(req.user._id);
  } else {
    // Admins can see all buildings or query
    buildings = await pgRepository.findBuildingsByOwner(req.query.ownerId || req.user._id);
  }
  return res.status(200).json(ApiResponse.success(buildings, "Buildings retrieved successfully."));
});

export const getBuildingsMini = asyncHandler(async (req, res) => {
  let query = {};
  if (req.userType === "owner") {
    query = { owner: req.user._id };
  } else if (req.userType === "manager") {
    query = { manager: req.user._id };
  } else if (req.userType === "admin") {
    if (req.query.ownerId) {
      query = { owner: req.query.ownerId };
    }
  } else {
    return res.status(403).json(ApiResponse.error("Access Denied: Owner or Manager role required."));
  }

  const buildings = await pgRepository.findBuildingsMini(query);
  return res.status(200).json(ApiResponse.success(buildings, "Buildings list (mini) retrieved successfully."));
});

export const getRoomsByBuilding = asyncHandler(async (req, res) => {
  const rooms = await pgRepository.findRoomsInBuilding(req.params.buildingId);
  return res.status(200).json(ApiResponse.success(rooms, "Rooms retrieved successfully."));
});

export const getRoomsDetailsByBuilding = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const { search, minRent, maxRent, sharing, floor, page, limit } = req.query;
  try {
    const result = await pgSetupService.getRoomsDetailsByBuilding(
      buildingId,
      req.user,
      req.userType,
      { search, minRent, maxRent, sharing, floor, page, limit }
    );
    return res.status(200).json(
      ApiResponse.success(result.rooms, "Room details retrieved successfully.", result.pagination)
    );
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getBuildingFloors = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  try {
    const floorsData = await pgSetupService.getBuildingFloors(
      buildingId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(floorsData, "Building floors retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getRoomDetails = asyncHandler(async (req, res) => {
  const { roomId } = req.params;
  try {
    const details = await pgSetupService.getRoomDetails(
      roomId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(details, "Room details retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getBedDetails = asyncHandler(async (req, res) => {
  const { bedId } = req.params;
  try {
    const details = await pgSetupService.getBedDetails(
      bedId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(details, "Bed details retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getBedsByRoom = asyncHandler(async (req, res) => {
  const beds = await pgRepository.findBedsInRoom(req.params.roomId);
  return res.status(200).json(ApiResponse.success(beds, "Beds retrieved successfully."));
});

export const updatePgBuilding = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;

  try {
    const updatedBuilding = await pgSetupService.updateBuilding(
      buildingId,
      req.body,
      req.s3Uploads,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(updatedBuilding, "PG Building updated successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getBuildingDetails = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;

  try {
    const building = await pgSetupService.getBuildingDetails(
      buildingId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(building, "PG Building details retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const updatePgRoom = asyncHandler(async (req, res) => {
  const { roomId } = req.params;

  try {
    const updatedRoom = await pgSetupService.updateRoom(
      roomId,
      req.body,
      req.s3Uploads,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(updatedRoom, "PG Room updated successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

// ==========================================
// 📅 Tenancy & Booking Controllers
// ==========================================

export const createBookingProposal = asyncHandler(async (req, res) => {
  const booking = await pgTenancyService.createBookingProposal(req.body);
  return res.status(201).json(ApiResponse.success(booking, "Booking proposal submitted successfully."));
});

export const confirmCheckIn = asyncHandler(async (req, res) => {
  const { checkoutDate } = req.body;
  const result = await pgTenancyService.confirmCheckIn(req.params.bookingId, checkoutDate);
  return res.status(200).json(ApiResponse.success(result, "Check-in confirmed and initial payments logged."));
});

export const changeRoom = asyncHandler(async (req, res) => {
  const { checkInId, toBedId, reason } = req.body;
  const result = await pgTenancyService.changeRoom(checkInId, toBedId, reason, req.user._id);
  return res.status(200).json(ApiResponse.success(result, "Room change executed successfully."));
});

export const scheduleRoomChange = asyncHandler(async (req, res) => {
  const { checkInId, toBedId, reason, rentAmount, securityDepositPaid, bedAmenities } = req.body;
  const result = await pgTenancyService.scheduleRoomChange(
    checkInId,
    toBedId,
    reason,
    req.user._id,
    { rentAmount, securityDepositPaid, bedAmenities }
  );
  return res.status(200).json(ApiResponse.success(result, "Room change scheduled to apply at cycle end successfully."));
});

export const previewRoomChange = asyncHandler(async (req, res) => {
  const { checkInId, toBedId, rentAmount } = req.body;
  const result = await pgTenancyService.previewRoomChangeRent(checkInId, toBedId, rentAmount);
  return res.status(200).json(ApiResponse.success(result, "Room change rent preview calculated successfully."));
});

export const applyScheduledRoomChange = asyncHandler(async (req, res) => {
  const { checkInId } = req.body;
  const result = await pgTenancyService.applyScheduledRoomChange(checkInId);
  return res.status(200).json(ApiResponse.success(result, "Scheduled room change applied immediately."));
});

export const checkoutTenant = asyncHandler(async (req, res) => {
  const { checkInId, checkOutDate, deductions, remarks } = req.body;
  const result = await pgTenancyService.checkoutTenant(checkInId, checkOutDate, deductions || [], remarks || "");

  // Send push notification to the tenant
  try {
    const tenantId = result.checkIn.tenant._id || result.checkIn.tenant;
    const details = {
      buildingName: result.checkIn.pgBuilding ? result.checkIn.pgBuilding.name : "PG Building",
      roomNumber: result.checkIn.pgRoom ? result.checkIn.pgRoom.roomNumber : "N/A",
      bedCode: result.checkIn.pgBed ? result.checkIn.pgBed.bedCode : "N/A",
      refundAmount: result.checkOut ? result.checkOut.refundAmount : 0,
      checkOutDate
    };
    await notifyPgTenantCheckedOut(tenantId, details);
    console.log("✅ Checkout notification sent to tenant.");
  } catch (notifyErr) {
    console.error("❌ Failed to send checkout notification to tenant:", notifyErr.message);
  }

  return res.status(200).json(ApiResponse.success(result, "Checkout and deposit settlement completed."));
});

export const updateTenancyConditions = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;
  try {
    const updatedCheckIn = await pgTenancyService.updateTenancyConditions(
      checkInId,
      req.body,
      req.user,
      req.userType
    );

    // Send push notification to the tenant
    const tenantId = updatedCheckIn.tenant._id || updatedCheckIn.tenant;
    const buildingName = updatedCheckIn.pgBuilding ? updatedCheckIn.pgBuilding.name : "PG Building";
    const roomNumber = updatedCheckIn.pgRoom ? updatedCheckIn.pgRoom.roomNumber : "";
    const bedCode = updatedCheckIn.pgBed ? updatedCheckIn.pgBed.bedCode : "";

    const notificationRent = (updatedCheckIn.pendingUpdates && updatedCheckIn.pendingUpdates.rentAmount !== undefined && updatedCheckIn.pendingUpdates.rentAmount !== null)
      ? updatedCheckIn.pendingUpdates.rentAmount
      : updatedCheckIn.rentAmount;
    const notificationEffectiveDate = (updatedCheckIn.pendingUpdates && updatedCheckIn.pendingUpdates.effectiveDate)
      ? updatedCheckIn.pendingUpdates.effectiveDate
      : new Date();

    await notifyPgTenancyConditionsUpdated(tenantId, {
      buildingName,
      roomNumber,
      bedCode,
      rentAmount: notificationRent,
      effectiveDate: notificationEffectiveDate
    });

    const msg = req.body.immediate
      ? "Tenancy conditions updated immediately."
      : "Tenancy conditions updated and scheduled successfully.";

    return res.status(200).json(ApiResponse.success(updatedCheckIn, msg));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getTenancyConditions = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;
  try {
    const conditions = await pgTenancyService.getTenancyConditions(
      checkInId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(conditions, "Tenancy conditions retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getLeaveRequests = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;
  const { status } = req.query;
  try {
    const leaves = await pgTenancyService.getLeaveRequests(
      checkInId,
      status,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(leaves, "Leave requests retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getBookingsByBuilding = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const bookings = await pgRepository.findBookingsByBuilding(buildingId);
  return res.status(200).json(ApiResponse.success(bookings, "Bookings retrieved successfully."));
});

export const getActiveCheckInsByBuilding = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const activeTenants = await pgRepository.findActiveCheckInsInBuilding(buildingId);
  return res.status(200).json(ApiResponse.success(activeTenants, "Active tenants retrieved successfully."));
});


// ==========================================
// 🍳 Mess & Food Controllers
// ==========================================

export const createOrUpdateMenuTemplate = asyncHandler(async (req, res) => {
  let template = await pgRepository.findMenuTemplateByBuilding(req.body.pgBuilding);
  if (template) {
    template.menuItems = req.body.menuItems;
    template.markModified("menuItems");
    await pgRepository.saveDoc(template);
  } else {
    template = await pgRepository.createMenuTemplate(req.body);
  }

  let mealConfig = null;
  const building = await pgRepository.findBuildingById(req.body.pgBuilding);
  if (building) {
    if (req.body.mealConfig) {
      building.mealConfig = req.body.mealConfig;
      await pgRepository.saveDoc(building);
    }
    mealConfig = cleanMealConfig(building.mealConfig);
  }

  const responseData = {
    ...template.toObject(),
    mealConfig
  };

  return res.status(200).json(ApiResponse.success(responseData, "Menu template saved successfully."));
});

export const getMenuTemplate = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const template = await pgFoodService.getMenuTemplate(buildingId);
  const building = await pgRepository.findBuildingById(buildingId);

  const responseData = template ? template.toObject() : { pgBuilding: buildingId, menuItems: [] };
  responseData.mealConfig = building ? cleanMealConfig(building.mealConfig) : null;

  return res.status(200).json(ApiResponse.success(responseData, "Menu template retrieved successfully."));
});

export const saveMenuOverride = asyncHandler(async (req, res) => {
  const result = await pgFoodService.saveMenuOverride(req.body);
  return res.status(200).json(ApiResponse.success(result, "Menu override saved successfully."));
});

export const updateMealOptOut = asyncHandler(async (req, res) => {
  const { date, mealType, optOut, foodChoice } = req.body;
  const attendance = await pgFoodService.updateMealOptOut(req.user._id, date, mealType, optOut, foodChoice);
  return res.status(200).json(ApiResponse.success(attendance, "Meal attendance status updated successfully."));
});

export const getMealPrepCounts = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const { date } = req.query;
  const targetDate = date ? new Date(date) : new Date();
  const counts = await pgFoodService.calculateMealCounts(buildingId, targetDate);
  return res.status(200).json(ApiResponse.success(counts, "Meal prep portions count retrieved successfully."));
});

export const getMenuSchedule = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const { startDate, endDate, date, day, mealType, page } = req.query;
  try {
    const schedules = await pgFoodService.getMenuSchedule({
      buildingId,
      startDate,
      endDate,
      date,
      day,
      mealType,
      page
    });
    return res.status(200).json(ApiResponse.success(schedules, "Menu schedule retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

// ==========================================
// 💳 Billing & Payment Controllers
// ==========================================

export const generateUpcomingCycleBills = asyncHandler(async (req, res) => {
  const result = await pgBillingService.generateCycleBills();
  return res.status(200).json(ApiResponse.success(result, "Anniversary billing run completed."));
});

export const logPayment = asyncHandler(async (req, res) => {
  const { pgCheckIn, pgBill, paymentType, amount, paymentDate, paymentMode, transactionId } = req.body;

  let resolvedCheckInId = pgCheckIn;
  let bill = null;

  if (pgBill) {
    bill = await pgRepository.findBillById(pgBill);
    if (!bill) throw new Error("Bill not found");
    resolvedCheckInId = bill.pgCheckIn;
  }

  if (!resolvedCheckInId) {
    throw new Error("pgCheckIn ID is required when pgBill is not provided.");
  }

  const checkIn = await pgRepository.findCheckInById(resolvedCheckInId);
  if (!checkIn) throw new Error("Check-in record not found");

  const building = await pgRepository.findBuildingById(checkIn.pgBuilding._id);
  const ownerId = building.owner;

  let prefix = "RNT";
  if (paymentType === "Security Deposit") prefix = "SDP";
  else if (paymentType === "Expense") prefix = "EXP";

  const receiptNumber = await generateReceiptNumber(ownerId, prefix, new Date());

  if (bill) {
    bill.totalPaid += amount;
    if (bill.totalPaid >= bill.totalPayable) {
      bill.status = "Paid";
      // Mark all expenses linked to this bill as Paid
      await PgExpense.updateMany(
        { pgBill: bill._id },
        { $set: { status: "Paid" } }
      );
    } else {
      bill.status = "Partially Paid";
    }
    await pgRepository.saveDoc(bill);
  }

  const payment = await pgRepository.createPayment({
    pgCheckIn: resolvedCheckInId,
    tenant: checkIn.tenant._id,
    pgBill: pgBill || null,
    paymentType,
    amount,
    paymentDate: paymentDate || new Date(),
    paymentMode,
    transactionId: transactionId || null,
    receiptNumber
  });

  return res.status(201).json(ApiResponse.success(payment, "Payment logged successfully."));
});

export const getMyBills = asyncHandler(async (req, res) => {
  const checkIn = await pgRepository.findActiveCheckInByTenant(req.user._id);
  if (!checkIn) {
    return res.status(200).json(ApiResponse.success([], "No active check-in found for tenant."));
  }
  const bills = await pgRepository.findBillsByCheckIn(checkIn._id);
  return res.status(200).json(ApiResponse.success(bills, "Bills retrieved successfully."));
});

export const getMyPayments = asyncHandler(async (req, res) => {
  const checkIn = await pgRepository.findActiveCheckInByTenant(req.user._id);
  if (!checkIn) {
    return res.status(200).json(ApiResponse.success([], "No active check-in found for tenant."));
  }
  const payments = await pgRepository.findPaymentsByCheckIn(checkIn._id);
  return res.status(200).json(ApiResponse.success(payments, "Payments retrieved successfully."));
});

export const getSecurityDepositDetails = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;
  try {
    const details = await pgBillingService.getSecurityDepositDetails(
      checkInId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(details, "Security deposit details retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getCurrentPgRent = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;
  try {
    const rentDetails = await pgBillingService.getCurrentPgRent(
      checkInId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(rentDetails, "Current PG rent details retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getCheckInPayments = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;
  try {
    const result = await pgBillingService.getPaymentsByCheckIn(
      checkInId,
      req.query,
      req.user,
      req.userType
    );
    return res.status(200).json(
      ApiResponse.success(result.list, "Check-in payments list retrieved successfully.", result.meta)
    );
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const applyBillDiscount = asyncHandler(async (req, res) => {
  const { billId } = req.params;
  const { discountAmount, remarks } = req.body;

  const bill = await pgRepository.findBillById(billId);
  if (!bill) {
    return res.status(404).json(ApiResponse.error("Bill not found."));
  }

  // Verify access: owner or manager of the PG building
  let hasAccess = false;
  if (req.userType === "owner") {
    hasAccess = bill.pgBuilding.owner.toString() === req.user._id.toString();
  } else if (req.userType === "manager") {
    hasAccess = bill.pgBuilding.manager && bill.pgBuilding.manager.toString() === req.user._id.toString();
  } else if (req.userType === "admin") {
    hasAccess = true;
  }

  if (!hasAccess) {
    return res.status(403).json(ApiResponse.error("Access Denied. You do not own/manage this PG building."));
  }

  // Update discount details
  bill.discountAmount = discountAmount;
  bill.discountRemarks = remarks || null;

  // Recalculate totalPayable
  bill.totalPayable = Math.max(
    0,
    bill.baseRent +
      bill.foodCharges +
      bill.electricityCharges +
      bill.otherCharges +
      bill.expenseCharges +
      bill.previousBalance -
      bill.discountAmount
  );

  // Update payment status
  if (bill.totalPaid >= bill.totalPayable) {
    bill.status = "Paid";
    // Mark all expenses linked to this bill as Paid
    await PgExpense.updateMany(
      { pgBill: bill._id },
      { $set: { status: "Paid" } }
    );
  } else if (bill.totalPaid > 0) {
    bill.status = "Partially Paid";
  } else {
    bill.status = "Pending";
  }

  await pgRepository.saveDoc(bill);

  // Strip populated references from response
  const billResponse = bill.toObject();
  delete billResponse.pgBuilding;
  delete billResponse.pgRoom;
  delete billResponse.pgBed;
  delete billResponse.tenant;

  return res.status(200).json(ApiResponse.success(billResponse, "Discount applied and bill updated successfully."));
});

// ==========================================
// 🌴 Leave Requests Controllers
// ==========================================

export const createLeaveRequest = asyncHandler(async (req, res) => {
  const { startDate, endDate, reason, checkInId } = req.body;
  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn || checkIn.status !== "Active") {
    throw new Error("Active PG check-in agreement not found for the provided checkInId");
  }

  // Verify that the check-in belongs to the tenant making the request
  if (checkIn.tenant._id.toString() !== req.user._id.toString()) {
    throw new Error("You are not authorized to create a leave request for this check-in");
  }

  const start = new Date(startDate);
  const end = new Date(endDate);

  const overlap = await pgRepository.findLeavesOverlap(req.user._id, checkInId, start, end);
  if (overlap) throw new Error("Leave request dates overlap with an existing approved or pending leave");

  const leaveRequest = await pgRepository.createLeaveRequest({
    tenant: req.user._id,
    pgCheckIn: checkIn._id,
    pgBuilding: checkIn.pgBuilding._id,
    pgRoom: checkIn.pgRoom._id,
    pgBed: checkIn.pgBed._id,
    startDate: start,
    endDate: end,
    reason: reason || "",
    status: "Pending"
  });

  // Send Firebase push notifications to owner and manager
  const building = checkIn.pgBuilding;
  if (building) {
    const ownerId = building.owner;
    const managerId = building.manager;

    const details = {
      tenantName: req.user.fullName || checkIn.tenant?.fullName || "A Tenant",
      buildingName: building.name,
      roomNumber: checkIn.pgRoom?.roomNumber || "N/A",
      bedCode: checkIn.pgBed?.bedCode || "N/A",
      startDate: start,
      endDate: end,
      reason: reason || ""
    };

    try {
      await notifyPgLeaveRequestCreated(ownerId, managerId, details);
      console.log("✅ Leave request Firebase notification sent to owner/manager successfully.");
    } catch (notifErr) {
      console.error("❌ Failed to send Firebase notification for PG leave request:", notifErr.message);
    }
  }

  return res.status(201).json(ApiResponse.success(leaveRequest, "Leave request submitted successfully."));
});

export const approveLeaveRequest = asyncHandler(async (req, res) => {
  const { leaveRequestId } = req.params;
  const { action, leaveDiscountAmount, rejectionReason } = req.body;

  const leaveRequest = await pgRepository.findLeaveRequestById(leaveRequestId);
  if (!leaveRequest) throw new Error("Leave request not found");
  if (leaveRequest.status !== "Pending") throw new Error(`Leave request is already ${leaveRequest.status}`);

  // ── REJECT ──
  if (action === "reject") {
    leaveRequest.status = "Rejected";
    leaveRequest.rejectedBy = req.user._id;
    leaveRequest.rejectedAt = new Date();
    leaveRequest.rejectionReason = rejectionReason || null;

    await pgRepository.saveDoc(leaveRequest);
    return res.status(200).json(ApiResponse.success(leaveRequest, "Leave request rejected."));
  }

  // ── APPROVE ──
  leaveRequest.status = "Approved";
  leaveRequest.approvedBy = req.user._id;
  leaveRequest.approvedAt = new Date();
  leaveRequest.leaveDiscountAmount = leaveDiscountAmount || 0;

  await pgRepository.saveDoc(leaveRequest);

  // Auto-generate PgAttendance for dates as Absent & meals = false
  let curr = moment(leaveRequest.startDate).tz("Asia/Kolkata").startOf("day");
  const end = moment(leaveRequest.endDate).tz("Asia/Kolkata").startOf("day");

  while (curr.isSameOrBefore(end)) {
    let att = await pgRepository.findAttendanceByTenantAndDate(leaveRequest.tenant._id, curr.toDate());
    if (att) {
      att.status = "Absent";
      att.meals = { breakfast: false, lunch: false, snacks: false, dinner: false };
      await pgRepository.saveDoc(att);
    } else {
      await pgRepository.createAttendance({
        tenant: leaveRequest.tenant._id,
        pgBuilding: leaveRequest.pgBuilding._id,
        date: curr.toDate(),
        status: "Absent",
        meals: { breakfast: false, lunch: false, snacks: false, dinner: false },
        optOutSubmitted: true
      });
    }
    curr.add(1, "day");
  }

  return res.status(200).json(ApiResponse.success(leaveRequest, "Leave request approved and attendance auto-logged."));
});

// ==========================================
// 🔧 Expense & Complaint Controllers
// ==========================================

export const createExpense = asyncHandler(async (req, res) => {
  const { pgCheckIn, expenseType, amount, description } = req.body;

  const checkIn = await pgRepository.findCheckInById(pgCheckIn);
  if (!checkIn) {
    return res.status(404).json(ApiResponse.error("Check-in record not found."));
  }

  const expense = await pgRepository.createExpense({
    pgCheckIn,
    pgBuilding: checkIn.pgBuilding._id || checkIn.pgBuilding,
    pgRoom: checkIn.pgRoom._id || checkIn.pgRoom,
    pgBed: checkIn.pgBed._id || checkIn.pgBed,
    expenseType,
    amount,
    description,
    status: "Unpaid"
  });

  await pgBillingService.integrateNewExpense(expense._id);

  const updatedExpense = await pgRepository.findExpenseById(expense._id);

  return res.status(201).json(ApiResponse.success(updatedExpense, "Expense logged and integrated into bill."));
});

export const getCheckInExpenses = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;

  const checkIn = await pgRepository.findCheckInById(checkInId);
  if (!checkIn) {
    return res.status(404).json(ApiResponse.error("Check-in record not found."));
  }

  // Access control check: Tenant can only view their own expenses
  if (req.userType === "Tenant" && checkIn.tenant._id.toString() !== req.user._id.toString()) {
    return res.status(403).json(ApiResponse.error("Unauthorized to access expenses for this check-in."));
  }

  const tz = "Asia/Kolkata";
  const startOfCurrentMonth = moment().tz(tz).startOf("month").toDate();
  const endOfCurrentMonth = moment().tz(tz).endOf("month").toDate();
  const startOfNextMonth = moment().tz(tz).add(1, "month").startOf("month").toDate();
  const endOfNextMonth = moment().tz(tz).add(1, "month").endOf("month").toDate();

  const currentMonthExpenses = await PgExpense.find({
    pgCheckIn: checkInId,
    status: "Unpaid",
    isRecurring: { $ne: true },
    dateLogged: { $gte: startOfCurrentMonth, $lte: endOfCurrentMonth }
  }).sort({ dateLogged: -1 });

  const nextMonthExpenses = await PgExpense.find({
    pgCheckIn: checkInId,
    status: "Unpaid",
    isRecurring: { $ne: true },
    dateLogged: { $gte: startOfNextMonth, $lte: endOfNextMonth }
  }).sort({ dateLogged: -1 });

  return res.status(200).json(ApiResponse.success({
    currentMonthExpenses,
    nextMonthExpenses
  }, "Expenses retrieved successfully."));
});

export const deleteExpense = asyncHandler(async (req, res) => {
  const { expenseId } = req.params;

  const expense = await pgRepository.findExpenseById(expenseId);
  if (!expense) {
    return res.status(404).json(ApiResponse.error("Expense record not found."));
  }

  // If the expense is linked to a bill, deduct it and update the bill
  if (expense.pgBill) {
    const bill = await pgRepository.findBillById(expense.pgBill);
    if (bill) {
      if (bill.status === "Paid") {
        return res.status(400).json(ApiResponse.error("Cannot delete an expense associated with a paid bill."));
      }

      bill.expenseCharges = Math.max(0, bill.expenseCharges - expense.amount);
      bill.totalPayable = Math.max(
        0,
        bill.baseRent + bill.foodCharges + bill.electricityCharges + 
        bill.otherCharges + bill.expenseCharges + bill.previousBalance - 
        bill.discountAmount
      );
      await pgRepository.saveDoc(bill);
    }
  }

  await PgExpense.findByIdAndDelete(expenseId);

  return res.status(200).json(ApiResponse.success(null, "Expense removed successfully and bill updated."));
});

export const updateExpense = asyncHandler(async (req, res) => {
  const { expenseId } = req.params;
  const { expenseType, amount, description, isRecurring } = req.body;

  const expense = await PgExpense.findById(expenseId);
  if (!expense) {
    return res.status(404).json(ApiResponse.error("Expense record not found."));
  }

  // Access control
  const checkIn = await pgRepository.findCheckInById(expense.pgCheckIn);
  if (!checkIn) {
    return res.status(404).json(ApiResponse.error("Associated check-in not found."));
  }

  let hasAccess = false;
  if (req.userType === "owner") {
    hasAccess = checkIn.pgBuilding.owner.toString() === req.user._id.toString();
  } else if (req.userType === "manager") {
    hasAccess = checkIn.pgBuilding.manager && checkIn.pgBuilding.manager.toString() === req.user._id.toString();
  } else if (req.userType === "admin") {
    hasAccess = true;
  }

  if (!hasAccess) {
    return res.status(403).json(ApiResponse.error("Access Denied. You do not own/manage this PG building."));
  }

  // Handle isRecurring conversion validation
  if (isRecurring === true && expense.pgBill) {
    return res.status(400).json(ApiResponse.error("Cannot convert an expense linked to a bill into a recurring template."));
  }

  // If the expense is linked to a bill, calculate adjustments
  if (expense.pgBill) {
    const bill = await pgRepository.findBillById(expense.pgBill);
    if (bill) {
      if (bill.status === "Paid") {
        return res.status(400).json(ApiResponse.error("Cannot update an expense associated with a paid bill."));
      }

      if (amount !== undefined && amount !== expense.amount) {
        const amountDiff = amount - expense.amount;
        bill.expenseCharges = Math.max(0, bill.expenseCharges + amountDiff);
        bill.totalPayable = Math.max(
          0,
          bill.baseRent + bill.foodCharges + bill.electricityCharges + 
          bill.otherCharges + bill.expenseCharges + bill.previousBalance - 
          bill.discountAmount
        );

        if (bill.totalPaid >= bill.totalPayable) {
          bill.status = "Paid";
          await PgExpense.updateMany(
            { pgBill: bill._id },
            { $set: { status: "Paid" } }
          );
        } else if (bill.totalPaid > 0) {
          bill.status = "Partially Paid";
        } else {
          bill.status = "Pending";
        }

        await pgRepository.saveDoc(bill);
      }
    }
  }

  // Handle changing isRecurring from true to false: stop future billing
  if (isRecurring === false && expense.isRecurring === true) {
    expense.status = "Paid"; // Mark template as Paid so it is never billed as a one-time unpaid expense
  } else if (isRecurring === true && expense.isRecurring === false) {
    expense.status = "Unpaid";
  }

  // Update fields
  if (expenseType !== undefined) expense.expenseType = expenseType;
  if (amount !== undefined) expense.amount = amount;
  if (description !== undefined) expense.description = description;
  if (isRecurring !== undefined) expense.isRecurring = isRecurring;

  await pgRepository.saveDoc(expense);

  return res.status(200).json(ApiResponse.success(expense, "Expense updated successfully."));
});

export const createComplaint = asyncHandler(async (req, res) => {
  const requestCheckInId = req.body.pgCheckIn || req.body.checkInId;
  let checkIn;

  if (requestCheckInId) {
    checkIn = await pgRepository.findCheckInById(requestCheckInId);
    if (!checkIn) {
      return res.status(404).json(ApiResponse.error("Check-in record not found."));
    }
    if (checkIn.tenant?._id?.toString() !== req.user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access Denied. You do not own this check-in."));
    }
  } else {
    checkIn = await pgRepository.findActiveCheckInByTenant(req.user._id);
    if (checkIn) {
      checkIn = await pgRepository.findCheckInById(checkIn._id);
    }
    if (!checkIn) {
      return res.status(404).json(ApiResponse.error("Tenant has no active check-in."));
    }
  }

  const complaintPayload = {
    ...req.body,
    tenant: req.user._id,
    pgBuilding: checkIn.pgBuilding?._id,
    pgRoom: checkIn.pgRoom?._id,
    pgCheckIn: checkIn._id,
    status: "Open"
  };

  const complaint = await pgRepository.createComplaint(complaintPayload);

  // Send Firebase push notifications to owner and manager
  const building = checkIn.pgBuilding;
  if (building) {
    const ownerId = building.owner;
    const managerId = building.manager; // manager field in PgBuilding schema

    const details = {
      tenantName: req.user.fullName || checkIn.tenant?.fullName || "A Tenant",
      buildingName: building.name,
      roomNumber: checkIn.pgRoom?.roomNumber || "N/A",
      bedCode: checkIn.pgBed?.bedCode || "N/A",
      title: complaint.title,
      description: complaint.description
    };

    try {
      await notifyPgComplaintCreated(ownerId, managerId, details);
      console.log("✅ Complaint Firebase notification sent to owner/manager successfully.");
    } catch (notifErr) {
      console.error("❌ Failed to send Firebase notification for PG complaint:", notifErr.message);
    }
  }

  return res.status(201).json(ApiResponse.success(complaint, "Complaint registered successfully."));
});

export const getComplaintsByBuilding = asyncHandler(async (req, res) => {
  const complaints = await pgRepository.findComplaintsByBuilding(req.params.buildingId);
  return res.status(200).json(ApiResponse.success(complaints, "Complaints retrieved successfully."));
});

// ==========================================
// 👤 Visitor Logging Controllers
// ==========================================

export const logVisitorCheckIn = asyncHandler(async (req, res) => {
  const checkIn = await pgRepository.findActiveCheckInByTenant(req.user._id);
  if (!checkIn) throw new Error("Tenant has no active check-in");

  const visitorPayload = {
    ...req.body,
    tenant: req.user._id,
    checkInTime: new Date()
  };

  const visitor = await pgRepository.createVisitor(visitorPayload);
  return res.status(201).json(ApiResponse.success(visitor, "Visitor check-in logged successfully."));
});

export const logVisitorCheckOut = asyncHandler(async (req, res) => {
  const visitor = await pgRepository.findVisitorById(req.params.visitorId);
  if (!visitor) throw new Error("Visitor log not found");

  visitor.checkOutTime = new Date();
  await pgRepository.saveDoc(visitor);

  return res.status(200).json(ApiResponse.success(visitor, "Visitor check-out logged successfully."));
});

export const searchPgProperties = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;
  const { search, searchType, buildingId } = req.query;

  const result = await pgSetupService.searchPgProperties({
    user: req.user,
    userType: req.userType,
    search,
    searchType,
    buildingId,
    page,
    limit,
  });

  return res.status(200).json(
    ApiResponse.success(
      result.results,
      "Search results fetched successfully.",
      result.meta
    )
  );
});

export const deletePgBuilding = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const building = await pgRepository.findBuildingById(buildingId);
  if (!building) {
    return res.status(404).json(ApiResponse.error("PG Building not found."));
  }

  // Ensure owner authorization
  if (building.owner.toString() !== req.user._id.toString()) {
    return res.status(403).json(ApiResponse.error("Access denied. You do not own this PG building."));
  }

  try {
    await pgSetupService.deleteBuilding(buildingId);
    return res.status(200).json(ApiResponse.success(null, "PG Building, associated rooms, and beds deleted successfully."));
  } catch (error) {
    return res.status(400).json(ApiResponse.error(error.message));
  }
});

export const deletePgRoom = asyncHandler(async (req, res) => {
  const { roomId } = req.params;
  const room = await pgRepository.findRoomById(roomId);
  if (!room) {
    return res.status(404).json(ApiResponse.error("PG Room not found."));
  }

  // Ensure owner or manager authorization
  const building = room.pgBuilding;
  if (!building) {
    return res.status(404).json(ApiResponse.error("Building details not found for this room."));
  }

  const isOwnerOfBuilding = req.userType === "owner" && building.owner.toString() === req.user._id.toString();
  const isManagerOfBuilding = req.userType === "manager" && building.manager && building.manager.toString() === req.user._id.toString();
  if (!isOwnerOfBuilding && !isManagerOfBuilding) {
    return res.status(403).json(ApiResponse.error("Access denied. You are not authorized to delete this room."));
  }

  try {
    await pgSetupService.deleteRoom(roomId);
    return res.status(200).json(ApiResponse.success(null, "PG Room and associated beds deleted successfully."));
  } catch (error) {
    return res.status(400).json(ApiResponse.error(error.message));
  }
});

export const getPgDashboard = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardData(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result, "PG Dashboard metrics retrieved successfully."));
});

export const getPgDashboardTotalRents = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardTotalRents(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG total expected rents fetched successfully.", result.meta));
});

export const getPgDashboardReceivedRents = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardReceivedRents(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG received rents fetched successfully.", result.meta));
});

export const getPgDashboardPendingRents = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardPendingRents(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG pending rents fetched successfully.", result.meta));
});

export const getPgDashboardLastMonthPendingRents = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardLastMonthPendingRents(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG last month pending rents fetched successfully.", result.meta));
});

export const getPgDashboardOnTimeRents = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardOnTimeRents(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG on-time payments fetched successfully.", result.meta));
});

export const getPgDashboardLateRents = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardLateRents(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG late payments fetched successfully.", result.meta));
});

export const getPgDashboardDiscountRents = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardDiscountRents(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG discount rents fetched successfully.", result.meta));
});

export const getPgDashboardTotalBeds = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardTotalBeds(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG total beds fetched successfully.", result.meta));
});

export const getPgDashboardOccupiedBeds = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardOccupiedBeds(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG occupied beds fetched successfully.", result.meta));
});

export const getPgDashboardEmptyBeds = asyncHandler(async (req, res) => {
  const result = await pgDashboardService.getDashboardEmptyBeds(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result.list, "PG empty beds fetched successfully.", result.meta));
});

// ==========================================
// 🏠 PG To-Let & Status Controllers
// ==========================================

export const getEmptyBedsGroupedByRoom = asyncHandler(async (req, res) => {
  const { pgBuildingId, page, limit } = req.query;
  const result = await pgToletService.getEmptyBedsGroupedByRoom(req.user, req.userType, pgBuildingId);

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  const paginatedResult = result.slice(skip, skip + limitNum);
  const total = result.length;
  const totalPages = Math.ceil(total / limitNum);

  return res.status(200).json(
    ApiResponse.success(
      paginatedResult,
      "Empty beds grouped by room fetched successfully.",
      {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages
      }
    )
  );
});

export const toggleToletStatus = asyncHandler(async (req, res) => {
  const { targetType, targetId, isOffline } = req.body;
  const result = await pgToletService.toggleToletStatus(req.user, req.userType, targetType, targetId, isOffline);
  return res.status(200).json(ApiResponse.success(result, "To-let status updated successfully."));
});

export const getOwnerOnlineRooms = asyncHandler(async (req, res) => {
  const { pgBuildingId } = req.query;
  const result = await pgToletService.getOwnerOnlineRooms(req.user, req.userType, pgBuildingId);
  return res.status(200).json(ApiResponse.success(result, "Online rooms fetched successfully."));
});

export const getOtherOwnersOnlineBuildings = asyncHandler(async (req, res) => {
  const result = await pgToletService.getOtherOwnersOnlineBuildings(req.user, req.query);
  return res.status(200).json(ApiResponse.success(result, "Other owners' online buildings fetched successfully."));
});

export const getOtherOwnersOnlineRooms = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const result = await pgToletService.getOtherOwnersOnlineRooms(buildingId);
  return res.status(200).json(ApiResponse.success(result, "Rooms fetched successfully."));
});

export const getOtherOwnersOnlineBeds = asyncHandler(async (req, res) => {
  const { roomId } = req.params;
  const result = await pgToletService.getOtherOwnersOnlineBeds(roomId);
  return res.status(200).json(ApiResponse.success(result, "Beds fetched successfully."));
});

export const getTenantOnlineBuildings = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await pgToletService.getTenantOnlineBuildings({
    ...req.query,
    page,
    limit
  });
  return res.status(200).json(
    ApiResponse.success(result.buildings, "Online buildings fetched successfully.", result.pagination)
  );
});

export const getTenantOnlineRooms = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;

  const result = await pgToletService.getTenantOnlineRooms(buildingId, { page, limit });
  return res.status(200).json(
    ApiResponse.success(result.rooms, "Rooms fetched successfully.", result.pagination)
  );
});

export const getTenantOnlineBeds = asyncHandler(async (req, res) => {
  const { roomId } = req.params;
  const result = await pgToletService.getTenantOnlineBeds(roomId);
  return res.status(200).json(ApiResponse.success(result, "Beds fetched successfully."));
});

export const getOwnerOnlineBuildings = asyncHandler(async (req, res) => {
  const result = await pgToletService.getOwnerOnlineBuildings(req.user, req.userType, req.query);
  return res.status(200).json(ApiResponse.success(result, "Owner's online buildings fetched successfully."));
});

export const getPgTenants = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, search, buildingId } = req.query;
  const pageNum = parseInt(page) || 1;
  const limitNum = parseInt(limit) || 10;
  const skip = (pageNum - 1) * limitNum;

  const Assignment = mongoose.model("Assignment");
  const Tenant = mongoose.model("Tenant");
  const Building = mongoose.model("Building");
  const PgCheckIn = mongoose.model("PgCheckIn");

  // 1. Resolve PG buildings owned/managed by the user
  let pgBuildingIds = [];
  let ownerId = null;

  if (req.userType === "owner") {
    ownerId = req.user._id;
  } else if (req.userType === "manager") {
    const managerObj = await mongoose.model("Manager").findById(req.user._id).select("owner").lean();
    ownerId = managerObj?.owner;
  }

  if (req.userType === "owner") {
    const buildings = await pgRepository.findBuildingsByOwner(req.user._id);
    pgBuildingIds = buildings.map(b => b._id);
  } else if (req.userType === "manager") {
    const buildings = await pgRepository.findBuildingsByManager(req.user._id);
    pgBuildingIds = buildings.map(b => b._id);
  }

  // 2. Resolve regular buildings owned/managed by the user
  let flatBuildingIds = [];
  if (req.userType === "owner") {
    const buildings = await Building.find({ owner: req.user._id }).select("_id").lean();
    flatBuildingIds = buildings.map(b => b._id);
  } else if (req.userType === "manager") {
    const buildings = await Building.find({ managers: req.user._id }).select("_id").lean();
    flatBuildingIds = buildings.map(b => b._id);
  }

  // 3. Build a set of all tenant IDs associated with the user
  const tenantIdsSet = new Set();

  if (req.userType !== "admin") {
    // A. Tenants from PG check-ins
    const pgCheckInQuery = {};
    if (pgBuildingIds.length > 0) {
      pgCheckInQuery.pgBuilding = { $in: pgBuildingIds };
    } else {
      pgCheckInQuery._id = null;
    }
    const pgTenantIds = await pgRepository.findTenantIdsByCheckInQuery(pgCheckInQuery);
    pgTenantIds.forEach(id => tenantIdsSet.add(id.toString()));

    // B. Tenants from Flat Assignments
    const assignmentQuery = {};
    if (flatBuildingIds.length > 0) {
      assignmentQuery.building = { $in: flatBuildingIds };
    } else {
      if (req.userType === "owner") {
        assignmentQuery.owner = req.user._id;
      } else if (req.userType === "manager") {
        assignmentQuery.manager = req.user._id;
      }
    }
    const flatTenantIds = await Assignment.find(assignmentQuery).distinct("tenant");
    flatTenantIds.forEach(id => tenantIdsSet.add(id.toString()));

    // C. Direct Tenant fields
    const directQueryConditions = [];
    directQueryConditions.push({ createdBy: req.user._id });
    if (req.userType === "owner") {
      directQueryConditions.push({ owner: req.user._id });
    } else if (req.userType === "manager") {
      directQueryConditions.push({ manager: req.user._id });
      if (ownerId) {
        directQueryConditions.push({ owner: ownerId });
      }
    }

    const directTenantIds = await Tenant.find({ $or: directQueryConditions }).distinct("_id");
    directTenantIds.forEach(id => tenantIdsSet.add(id.toString()));
  }

  // 4. Construct the main query for Tenant
  let tenantQuery = {};
  if (req.userType !== "admin") {
    tenantQuery._id = { $in: Array.from(tenantIdsSet) };
  }

  // 5. Apply Building ID filtering if requested
  if (buildingId) {
    if (req.userType !== "admin") {
      const isPgBuilding = pgBuildingIds.some(id => id.toString() === buildingId.toString());
      const isFlatBuilding = flatBuildingIds.some(id => id.toString() === buildingId.toString());
      if (!isPgBuilding && !isFlatBuilding) {
        return res.status(403).json(ApiResponse.error("Access Denied. You do not own/manage this building."));
      }
    }
    // Get tenant IDs associated specifically with this building
    const pgBuildingTenants = await PgCheckIn.find({ pgBuilding: buildingId }).distinct("tenant");
    const flatBuildingTenants = await Assignment.find({ building: buildingId }).distinct("tenant");
    const buildingTenantIds = new Set([
      ...pgBuildingTenants.map(id => id.toString()),
      ...flatBuildingTenants.map(id => id.toString())
    ]);

    if (req.userType !== "admin") {
      const intersectedIds = Array.from(buildingTenantIds).filter(id => tenantIdsSet.has(id));
      tenantQuery._id = { $in: intersectedIds };
    } else {
      tenantQuery._id = { $in: Array.from(buildingTenantIds) };
    }
  }

  // 6. Apply search filters (fullName, phone, rehotraID)
  if (search) {
    const searchRegex = new RegExp(search, "i");
    tenantQuery.$or = [
      { fullName: searchRegex },
      { phone: searchRegex },
      { rehotraID: searchRegex }
    ];
  }

  const { tenants, total } = await pgRepository.findTenantsPaginated(tenantQuery, skip, limitNum);

  return res.status(200).json(ApiResponse.success({
    tenants,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum)
    }
  }, "Tenants retrieved successfully."));
});

export const getBuildingsForBedAssignment = asyncHandler(async (req, res) => {
  let buildings = [];
  if (req.userType === "owner") {
    buildings = await pgRepository.findBuildingsByOwner(req.user._id);
  } else if (req.userType === "manager") {
    buildings = await pgRepository.findBuildingsByManager(req.user._id);
  } else {
    buildings = await pgRepository.findBuildingsByOwner(req.query.ownerId || req.user._id);
  }

  const list = buildings.map(b => ({
    _id: b._id,
    name: b.name,
    buildingCity: b.buildingCity,
    buildingAddress: b.buildingAddress,
    totalFloors: b.totalFloors
  }));
  return res.status(200).json(ApiResponse.success(list, "Buildings retrieved successfully for bed assignment."));
});

export const getEmptyBedsForBedAssignment = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;

  // Verify ownership/management access
  let buildingIds = [];
  if (req.userType === "owner") {
    const buildings = await pgRepository.findBuildingsByOwner(req.user._id);
    buildingIds = buildings.map(b => b._id.toString());
  } else if (req.userType === "manager") {
    const buildings = await pgRepository.findBuildingsByManager(req.user._id);
    buildingIds = buildings.map(b => b._id.toString());
  }

  if (req.userType !== "admin" && !buildingIds.includes(buildingId.toString())) {
    return res.status(403).json(ApiResponse.error("Access Denied. You do not own/manage this building."));
  }

  const result = await pgToletService.getEmptyBedsGroupedByRoom(req.user, req.userType, buildingId);
  return res.status(200).json(ApiResponse.success(result, "Empty beds grouped by room retrieved successfully."));
});

export const directAssignBed = asyncHandler(async (req, res) => {
  const { tenant, pgBed, rentAmount, securityDepositPaid, checkInDate, expectedCheckOutDate, bedAmenities, rentDueDay } = req.body;

  // 1. Fetch bed to verify ownership
  const bed = await pgRepository.findBedById(pgBed);
  if (!bed) {
    return res.status(404).json(ApiResponse.error("Target bed not found."));
  }

  // 2. Verify ownership/management access
  let hasAccess = false;
  if (req.userType === "owner") {
    hasAccess = bed.pgBuilding.owner.toString() === req.user._id.toString();
  } else if (req.userType === "manager") {
    hasAccess = bed.pgBuilding.manager && bed.pgBuilding.manager.toString() === req.user._id.toString();
  } else if (req.userType === "admin") {
    hasAccess = true;
  }

  if (!hasAccess) {
    return res.status(403).json(ApiResponse.error("Access Denied. You do not own/manage this PG building."));
  }

  // 3. Call service to execute check-in
  const result = await pgTenancyService.directAssignBed({
    tenant,
    pgBed,
    rentAmount,
    securityDepositPaid,
    checkInDate: new Date(checkInDate),
    expectedCheckOutDate: expectedCheckOutDate ? new Date(expectedCheckOutDate) : null,
    bedAmenities,
    rentDueDay
  });


  // 4. Send notification to the tenant
  try {
    const tenantDetails = {
      buildingName: result.building.name,
      roomNumber: bed.pgRoom?.roomNumber || "N/A",
      bedCode: bed.bedCode,
      rentAmount,
      securityDepositPaid
    };
    await notifyPgBedAssigned(tenant, tenantDetails);
    console.log("✅ Direct Bed assignment notification sent to tenant.");
  } catch (notifyErr) {
    console.error("❌ Failed to send push notification to tenant:", notifyErr.message);
  }

  return res.status(200).json(ApiResponse.success(result, "Bed directly assigned to tenant and initial bill generated successfully."));
});

export const assignPgBuildingToManager = asyncHandler(async (req, res) => {
  const { buildingId, managerId } = req.body;
  try {
    const result = await pgSetupService.assignPgBuildingToManager(
      buildingId,
      managerId,
      req.user._id
    );
    return res.status(200).json(ApiResponse.success(result, "Manager assigned successfully to PG building."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const unassignPgBuildingManager = asyncHandler(async (req, res) => {
  const { buildingId } = req.body;
  try {
    const result = await pgSetupService.unassignPgBuildingManager(
      buildingId,
      req.user._id
    );
    return res.status(200).json(ApiResponse.success(result, "Manager unassigned successfully from PG building."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getPgBuildingsWithManagers = asyncHandler(async (req, res) => {
  try {
    const result = await pgSetupService.getPgBuildingsWithManagers(req.user._id);
    return res.status(200).json(ApiResponse.success(result, "PG buildings with managers retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getRentDetails = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;
  try {
    const result = await pgTenancyService.getRentDetails(
      checkInId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(result, "Rent details retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getAssignedDetails = asyncHandler(async (req, res) => {
  const { checkInId } = req.params;
  try {
    const result = await pgTenancyService.getAssignedDetails(
      checkInId,
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(result, "Assigned details retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const getAssignedBedsList = asyncHandler(async (req, res) => {
  try {
    const result = await pgTenancyService.getAssignedBedsList(
      req.user,
      req.userType
    );
    return res.status(200).json(ApiResponse.success(result, "Assigned beds list retrieved successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});

export const patchMenuTemplate = asyncHandler(async (req, res) => {
  try {
    const result = await pgFoodService.patchMenuTemplate({
      buildingId: req.params.buildingId,
      body: req.body,
      user: req.user,
      userType: req.userType
    });
    return res.status(200).json(ApiResponse.success(result, "Menu template patched successfully."));
  } catch (err) {
    const status = err.statusCode || 400;
    return res.status(status).json(ApiResponse.error(err.message));
  }
});


