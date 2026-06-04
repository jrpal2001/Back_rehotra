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
  processPgBuildingUploads,
  processPgRoomUploads
} from "../Middlewares/pg.middleware.js";
import {
  onboardBuilding,
  onboardRoom,
  getBuildings,
  getRoomsByBuilding,
  getRoomsDetailsByBuilding,
  getBuildingFloors,
  getRoomDetails,
  getBedsByRoom,
  getBedDetails,
  createBookingProposal,
  confirmCheckIn,
  changeRoom,
  checkoutTenant,
  getBookingsByBuilding,
  getActiveCheckInsByBuilding,
  updatePgBuilding,
  updatePgRoom,
  createOrUpdateMenuTemplate,
  getMenuTemplate,
  updateMealOptOut,
  getMealPrepCounts,
  getMenuSchedule,
  saveMenuOverride,
  generateUpcomingCycleBills,
  logPayment,
  getMyBills,
  getMyPayments,
  createLeaveRequest,
  approveLeaveRequest,
  createExpense,
  createComplaint,
  getComplaintsByBuilding,
  logVisitorCheckIn,
  logVisitorCheckOut,
  searchPgProperties,
  deletePgBuilding,
  deletePgRoom,
  getPgDashboard
} from "../controllers/pg.controllers.js";
import {
  onboardBuildingSchema,
  updatePgBuildingSchema,
  onboardRoomSchema,
  updateRoomSchema,
  createBookingProposalSchema,
  confirmCheckInSchema,
  changeRoomSchema,
  checkoutTenantSchema,
  menuTemplateSchema,
  mealOptOutSchema,
  menuOverrideSchema,
  createLeaveRequestSchema,
  approveLeaveRequestSchema,
  logPaymentSchema,
  logExpenseSchema,
  logVisitorSchema
} from "../validation/pg.validation.js";

const router = express.Router();

// Apply JWT authentication to all PG routes
router.use(verifyJWT);

// ==========================================
// 🏢 PG Building & Room Routes
// ==========================================
router.post("/building/onboard", isOwner, upload.any(), uploadManagerDocsToS3, processPgBuildingUploads, validate(onboardBuildingSchema), onboardBuilding);
router.patch("/building/:buildingId", isOwnerOrManager, upload.any(), uploadManagerDocsToS3, processPgBuildingUploads, validate(updatePgBuildingSchema), updatePgBuilding);
router.post("/room/onboard", isOwnerOrManager, upload.any(), uploadManagerDocsToS3, processPgRoomUploads, validate(onboardRoomSchema), onboardRoom);
router.patch("/room/:roomId", isOwnerOrManager, upload.any(), uploadManagerDocsToS3, processPgRoomUploads, validate(updateRoomSchema), updatePgRoom);
router.get("/buildings", getBuildings);
router.get("/dashboard", isOwnerOrManager, getPgDashboard);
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
// 📅 Tenancy & Booking Routes
// ==========================================
router.post("/booking/propose", isOwnerOrManager, validate(createBookingProposalSchema), createBookingProposal);
router.post("/booking/:bookingId/confirm", isOwnerOrManager, validate(confirmCheckInSchema), confirmCheckIn);
router.post("/room-change", isOwnerOrManager, validate(changeRoomSchema), changeRoom);
router.post("/checkout", isOwnerOrManager, validate(checkoutTenantSchema), checkoutTenant);
router.get("/building/:buildingId/bookings", isOwnerOrManager, getBookingsByBuilding);
router.get("/building/:buildingId/active-tenants", isOwnerOrManager, getActiveCheckInsByBuilding);

// ==========================================
// 🍳 Mess & Food Routes
// ==========================================
router.post("/menu-template", isOwnerOrManager, validate(menuTemplateSchema), createOrUpdateMenuTemplate);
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

// ==========================================
// 🌴 Leave Requests Routes
// ==========================================
router.post("/leave-request", isTenant, validate(createLeaveRequestSchema), createLeaveRequest);
router.post("/leave-request/:leaveRequestId/approve", isOwnerOrManager, validate(approveLeaveRequestSchema), approveLeaveRequest);

// ==========================================
// 🔧 Expense & Complaint Routes
// ==========================================
router.post("/expense/log", isOwnerOrManager, validate(logExpenseSchema), createExpense);
router.post("/complaint/create", isTenant, createComplaint);
router.get("/building/:buildingId/complaints", isOwnerOrManager, getComplaintsByBuilding);

// ==========================================
// 👤 Visitor Logging Routes
// ==========================================
router.post("/visitor/check-in", isTenant, validate(logVisitorSchema), logVisitorCheckIn);
router.post("/visitor/:visitorId/check-out", isTenant, logVisitorCheckOut);

export default router;
