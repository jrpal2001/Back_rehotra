import express from "express";
import { verifyJWT } from "../../Middlewares/AdminauthMiddlewares.js";
import { validate } from "../../validation/validator.validation.js";
import { upload } from "../../Middlewares/multerMiddleware.js";
import { uploadManagerDocsToS3 } from "../../Middlewares/s3UploadMiddleware.js";
import {
  isOwner,
  isManager,
  isTenant,
  isAdmin,
  isOwnerOrManager,
  isOwnerOrManagerOrAdmin,
  isOwnerOrManagerOrTenantOrAdmin,
  processPgBuildingUploads,
  processPgRoomUploads
} from "../Middlewares/pg.middleware.js";
import {
  onboardBuilding,
  onboardRoom,
  getBuildings,
  getBuildingsMini,
  getRoomsByBuilding,
  getRoomsDetailsByBuilding,
  getBuildingFloors,
  getRoomDetails,
  getBedsByRoom,
  getBedDetails,
  createBookingProposal,
  confirmCheckIn,
  changeRoom,
  scheduleRoomChange,
  previewRoomChange,
  applyScheduledRoomChange,
  checkoutTenant,
  directAssignBed,
  updateTenancyConditions,
  getTenancyConditions,
  getLeaveRequests,
  getBookingsByBuilding,
  getActiveCheckInsByBuilding,
  updatePgBuilding,
  getBuildingDetails,
  updatePgRoom,
  createOrUpdateMenuTemplate,
  patchMenuTemplate,
  getMenuTemplate,
  updateMealOptOut,
  getMealPrepCounts,
  getMenuSchedule,
  saveMenuOverride,
  generateUpcomingCycleBills,
  logPayment,
  getMyBills,
  getMyPayments,
  getSecurityDepositDetails,
  getCurrentPgRent,
  getCheckInPayments,
  applyBillDiscount,
  createLeaveRequest,
  approveLeaveRequest,
  createExpense,
  getCheckInExpenses,
  deleteExpense,
  updateExpense,
  createComplaint,
  getComplaintsByBuilding,
  getPgTenants,
  getBuildingsForBedAssignment,
  getEmptyBedsForBedAssignment,
  logVisitorCheckIn,
  logVisitorCheckOut,
  searchPgProperties,
  deletePgBuilding,
  deletePgRoom,
  getPgDashboard,
  getPgDashboardTotalRents,
  getPgDashboardReceivedRents,
  getPgDashboardPendingRents,
  getPgDashboardLastMonthPendingRents,
  getPgDashboardOnTimeRents,
  getPgDashboardLateRents,
  getPgDashboardDiscountRents,
  getPgDashboardTotalBeds,
  getPgDashboardOccupiedBeds,
  getPgDashboardEmptyBeds,
  getEmptyBedsGroupedByRoom,
  toggleToletStatus,
  getOwnerOnlineRooms,
  getOtherOwnersOnlineBuildings,
  getOtherOwnersOnlineRooms,
  getOtherOwnersOnlineBeds,
  getTenantOnlineBuildings,
  getTenantOnlineRooms,
  getTenantOnlineBeds,
  getOwnerOnlineBuildings,
  assignPgBuildingToManager,
  unassignPgBuildingManager,
  getPgBuildingsWithManagers,
  getRentDetails,
  getAssignedDetails,
  getAssignedBedsList
} from "../controllers/pg.controllers.js";
import {
  onboardBuildingSchema,
  updatePgBuildingSchema,
  onboardRoomSchema,
  updateRoomSchema,
  createBookingProposalSchema,
  confirmCheckInSchema,
  changeRoomSchema,
  applyScheduledRoomChangeSchema,
  checkoutTenantSchema,
  directAssignBedSchema,
  updateTenancyConditionsSchema,
  menuTemplateSchema,
  patchMenuTemplateSchema,
  mealOptOutSchema,
  menuOverrideSchema,
  createLeaveRequestSchema,
  approveLeaveRequestSchema,
  logPaymentSchema,
  logExpenseSchema,
  logVisitorSchema,
  toggleToletStatusSchema,
  applyDiscountSchema,
  updateExpenseSchema,
  assignPgBuildingManagerSchema,
  unassignPgBuildingManagerSchema
} from "../validation/pg.validation.js";
import {
  getBuildingReport,
  getRoomReport,
  getBuildingTenantsReport,
  getSettlementReport,
  getTenantSelfReport,
  getTenantSelfSettlementReport,
  getBedPaymentsReport
} from "../controllers/pgReport.controller.js";

const router = express.Router();

// Apply JWT authentication to all PG routes
router.use(verifyJWT);

// ==========================================
// 🏢 PG Building & Room Routes
// ==========================================
router.post("/building/onboard", isOwner, upload.any(), uploadManagerDocsToS3, processPgBuildingUploads, validate(onboardBuildingSchema), onboardBuilding);
router.post("/building/assign-manager", isOwner, validate(assignPgBuildingManagerSchema), assignPgBuildingToManager);
router.patch("/building/unassign-manager", isOwner, validate(unassignPgBuildingManagerSchema), unassignPgBuildingManager);
router.get("/owner/pg-buildings-with-managers", isOwner, getPgBuildingsWithManagers);
router.patch("/building/:buildingId", isOwnerOrManager, upload.any(), uploadManagerDocsToS3, processPgBuildingUploads, validate(updatePgBuildingSchema), updatePgBuilding);
router.get("/building/:buildingId", isOwnerOrManager, getBuildingDetails);
router.post("/room/onboard", isOwnerOrManager, upload.any(), uploadManagerDocsToS3, processPgRoomUploads, validate(onboardRoomSchema), onboardRoom);
router.patch("/room/:roomId", isOwnerOrManager, upload.any(), uploadManagerDocsToS3, processPgRoomUploads, validate(updateRoomSchema), updatePgRoom);
router.get("/room/:roomId", isOwnerOrManager, getRoomDetails);
router.get("/buildings", getBuildings);
router.get("/buildings/mini", isOwnerOrManagerOrAdmin, getBuildingsMini);
router.get("/dashboard", isOwnerOrManager, getPgDashboard);
router.get("/dashboard/beds/rents/total", isOwnerOrManager, getPgDashboardTotalRents);
router.get("/dashboard/beds/rents/received", isOwnerOrManager, getPgDashboardReceivedRents);
router.get("/dashboard/beds/rents/pending", isOwnerOrManager, getPgDashboardPendingRents);
router.get("/dashboard/beds/rents/last-month-pending", isOwnerOrManager, getPgDashboardLastMonthPendingRents);
router.get("/dashboard/beds/rents/on-time", isOwnerOrManager, getPgDashboardOnTimeRents);
router.get("/dashboard/beds/rents/late", isOwnerOrManager, getPgDashboardLateRents);
router.get("/dashboard/beds/rents/discount", isOwnerOrManager, getPgDashboardDiscountRents);
router.get("/dashboard/beds/total", isOwnerOrManager, getPgDashboardTotalBeds);
router.get("/dashboard/beds/occupied", isOwnerOrManager, getPgDashboardOccupiedBeds);
router.get("/dashboard/beds/empty", isOwnerOrManager, getPgDashboardEmptyBeds);
router.get("/properties/search", isOwnerOrManager, searchPgProperties);
router.get("/building/:buildingId/rooms", getRoomsByBuilding);
router.get("/building/:buildingId/rooms-details", isOwnerOrManager, getRoomsDetailsByBuilding);
router.get("/building/:buildingId/floors", isOwnerOrManager, getBuildingFloors);
router.get("/room/:roomId/details", isOwnerOrManager, getRoomDetails);
router.get("/room/:roomId/beds", getBedsByRoom);
router.get("/bed/:bedId/details", isOwnerOrManager, getBedDetails);
router.delete("/building/:buildingId", isOwner, deletePgBuilding);
router.delete("/room/:roomId", isOwnerOrManager, deletePgRoom);

// ==========================================
// 🏠 PG To-Let & Status Routes
// ==========================================
router.get("/tolet/empty-beds", isOwnerOrManager, getEmptyBedsGroupedByRoom);
router.patch("/tolet/status", isOwnerOrManager, validate(toggleToletStatusSchema), toggleToletStatus);
router.get("/tolet/owner/rooms", isOwnerOrManager, getOwnerOnlineRooms);
router.get("/tolet/owner/buildings", isOwnerOrManager, getOwnerOnlineBuildings);
router.get("/tolet/other-owners/buildings", isOwnerOrManager, getOtherOwnersOnlineBuildings);
router.get("/tolet/other-owners/buildings/:buildingId/rooms", isOwnerOrManager, getOtherOwnersOnlineRooms);
router.get("/tolet/other-owners/rooms/:roomId/beds", isOwnerOrManager, getOtherOwnersOnlineBeds);
router.get("/tolet/tenant/buildings", isTenant, getTenantOnlineBuildings);
router.get("/tolet/tenant/buildings/:buildingId/rooms", isTenant, getTenantOnlineRooms);
router.get("/tolet/tenant/rooms/:roomId/beds", isTenant, getTenantOnlineBeds);


// ==========================================
// 📅 Tenancy & Booking Routes
// ==========================================
// router.post("/booking/propose", isOwnerOrManager, validate(createBookingProposalSchema), createBookingProposal);
// router.post("/booking/:bookingId/confirm", isOwnerOrManager, validate(confirmCheckInSchema), confirmCheckIn);
router.post("/booking/direct-assign", isOwnerOrManager, validate(directAssignBedSchema), directAssignBed);
  router.post("/room-change", isOwnerOrManager, validate(changeRoomSchema), changeRoom);
  router.post("/room-change/schedule", isOwnerOrManager, validate(changeRoomSchema), scheduleRoomChange);
  router.post("/room-change/preview", isOwnerOrManager, validate(changeRoomSchema), previewRoomChange);
  router.post("/room-change/apply-scheduled", isOwnerOrManager, validate(applyScheduledRoomChangeSchema), applyScheduledRoomChange);
router.post("/checkout", isOwnerOrManager, validate(checkoutTenantSchema), checkoutTenant);
router.patch("/booking/:checkInId/conditions", isOwnerOrManager, validate(updateTenancyConditionsSchema), updateTenancyConditions);
router.get("/booking/assigned-beds", getAssignedBedsList);
router.get("/booking/:checkInId/conditions", isOwnerOrManagerOrTenantOrAdmin, getTenancyConditions);
router.get("/booking/:checkInId/rent-details", getRentDetails);
router.get("/booking/:checkInId/assigned-details", getAssignedDetails);

// router.get("/building/:buildingId/bookings", isOwnerOrManager, getBookingsByBuilding);
router.get("/building/:buildingId/active-tenants", isOwnerOrManager, getActiveCheckInsByBuilding);
router.get("/tenants", isOwnerOrManagerOrAdmin, getPgTenants);
router.get("/assign-bed/buildings", isOwnerOrManager, getBuildingsForBedAssignment);
router.get("/assign-bed/building/:buildingId/empty-beds", isOwnerOrManager, getEmptyBedsForBedAssignment);

// ==========================================
// 🍳 Mess & Food Routes
// ==========================================
router.post("/menu-template", isOwnerOrManager, validate(menuTemplateSchema), createOrUpdateMenuTemplate);
router.patch("/menu-template/:buildingId", isOwnerOrManager, validate(patchMenuTemplateSchema), patchMenuTemplate);
router.get("/building/:buildingId/menu-template", getMenuTemplate);
router.post("/menu-override", isOwnerOrManager, validate(menuOverrideSchema), saveMenuOverride);
router.post("/meal-optout", isTenant, validate(mealOptOutSchema), updateMealOptOut);
router.get("/building/:buildingId/meal-prep-counts", isOwnerOrManager, getMealPrepCounts);
router.get("/building/:buildingId/menu-schedule", getMenuSchedule);

// ==========================================
// 💳 Billing & Payment Routes
// ==========================================
router.post("/billing/generate-cycle-bills", isOwnerOrManagerOrAdmin, generateUpcomingCycleBills);
router.post("/payment/log", isOwnerOrManager, validate(logPaymentSchema), logPayment);
router.get("/my/bills", isTenant, getMyBills);
router.get("/my/payments", isTenant, getMyPayments);
router.patch("/bill/:billId/discount", isOwnerOrManager, validate(applyDiscountSchema), applyBillDiscount);
router.get("/booking/:checkInId/security-deposit", getSecurityDepositDetails);
router.get("/booking/:checkInId/current-rent", getCurrentPgRent);
router.get("/booking/:checkInId/payments", isOwnerOrManagerOrTenantOrAdmin, getCheckInPayments);

// ==========================================
// 🌴 Leave Requests Routes
// ==========================================
router.post("/leave-request", isTenant, validate(createLeaveRequestSchema), createLeaveRequest);
router.get("/booking/:checkInId/leave-requests", getLeaveRequests);
router.post("/leave-request/:leaveRequestId", isOwnerOrManager, validate(approveLeaveRequestSchema), approveLeaveRequest);

// ==========================================
// 🔧 Expense & Complaint Routes
// ==========================================
router.post("/expense/log", isOwnerOrManager, validate(logExpenseSchema), createExpense);
router.get("/booking/:checkInId/expenses", getCheckInExpenses);
router.delete("/expense/:expenseId", isOwnerOrManager, deleteExpense);
router.patch("/expense/:expenseId", isOwnerOrManager, validate(updateExpenseSchema), updateExpense);
router.post("/complaint/create", isTenant, createComplaint);
router.get("/building/:buildingId/complaints", isOwnerOrManager, getComplaintsByBuilding);

// ==========================================
// 👤 Visitor Logging Routes
// ==========================================
router.post("/visitor/check-in", isTenant, validate(logVisitorSchema), logVisitorCheckIn);
router.post("/visitor/:visitorId/check-out", isTenant, logVisitorCheckOut);

// ==========================================
// 📊 PG Financial & Occupancy Report Routes
// ==========================================
router.get("/report/building/:buildingId", isOwnerOrManagerOrAdmin, getBuildingReport);
router.get("/report/room/:roomId", isOwnerOrManager, getRoomReport);
router.get("/report/bed/:bedId/payments", isOwnerOrManagerOrAdmin, getBedPaymentsReport);
router.get("/report/building/:buildingId/tenants", isOwnerOrManager, getBuildingTenantsReport);
router.get("/report/settlements", isOwnerOrManager, getSettlementReport);
router.get("/report/tenant/me", isTenant, getTenantSelfReport);
router.get("/report/tenant/me/settlements", isTenant, getTenantSelfSettlementReport);

export default router;
