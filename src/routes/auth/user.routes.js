import express from 'express';
import { ownerAuthController } from '../../controllers/owner/ownerAuth.controller.js';
import { managerAuthController } from '../../controllers/manager/managerAuth.controller.js';
import { tenantAuthController } from '../../controllers/tenant/tenantAuth.controller.js';
import { ownerCreateController } from '../../controllers/owner/ownerCreate.controller.js';
import { buildingController } from '../../controllers/building/building.controller.js';
import { locationController } from "../../controllers/location.controller.js";
import { locationController as stateCityController } from "../../controllers/statecity.controller.js";
import { validateOwnerRegister, validateTenantRegister, validateSendOtp, validateVerifyOtp, validateCreateManager, validateCreateTenant, validateVerifyRehotraid, validateOwnerEditProfile } from '../../validation/ownerValidatior.validation.js';
import { verifyJWT } from '../../Middlewares/AdminauthMiddlewares.js';
import { upload } from '../../Middlewares/multerMiddleware.js';
import { uploadManagerDocsToS3 } from '../../Middlewares/s3UploadMiddleware.js';
import { commonController } from '../../controllers/common.controller.js';
import { rentController } from '../../controllers/rent.controller.js';
import { reportController } from '../../controllers/report.controller.js';
import { leaseReportController } from '../../lease/leaseReport.controller.js';
import { download } from '../../controllers/download.controller.js';
import { securityDepositController } from '../../controllers/securityDeposit.controller.js';
// import { currencyController } from '../../controllers/currency.controller.js';

import { assignmentController } from '../../controllers/assignment/assignment.controller.js';
import { flatController } from '../../controllers/flat/flat.controller.js';

const router = express.Router();

// ✅ Public Routes (No authentication required)
router.post('/tenant/register', validateTenantRegister, tenantAuthController.tenantRegister);
router.post('/owner/register', validateOwnerRegister, ownerAuthController.ownerRegister);
// ✅ OTP Routes (Public - No authentication required)
router.post('/send-otp', validateSendOtp, commonController.sendOtp);
router.post('/verify-otp', validateVerifyOtp, commonController.verifyOtp);

// 🇮🇳 State & City Routes (Public - India only)
router.get('/states', stateCityController.getIndianStates);
router.get('/cities/:stateCode', stateCityController.getCitiesByState);

router.post("/verifyRehotraid", validateVerifyRehotraid, commonController.verifyRehotraid);

// ✅ Refresh Access Token (Public - uses refresh token for auth)
router.post("/refresh-token", commonController.refreshAccessToken);

// ✅ Validate Session (Public - check if refresh token is still valid)
router.post("/validate-session", commonController.validateSession);

router.get('/religion/list', ownerAuthController.getReligion);
router.get('/role/list', ownerAuthController.getRoles);
router.get('/gender/list', ownerAuthController.getGender);
router.get('/state/list', ownerCreateController.getIndianStates);
router.get('/maritalStatus/list', ownerCreateController.getMaritalStatus);
router.get('/foodPreference/list', ownerCreateController.getFoodPreference);
router.get('/familyRelations/list', ownerCreateController.getFamilyRelations);
router.get('/leaseType/list', ownerCreateController.getLeaseType);
router.get('/paymentMode/list', ownerCreateController.getPaymentMode);
router.get('/rentIncreaseType/list', ownerCreateController.getRentIncreaseType);
router.get('/owner/responsibilities', managerAuthController.getManagerResponsibilities);
router.get('/payment/list', rentController.getPaymentMethods);
router.get('/flat/inventory/:id', flatController.getFlatInventoryPublic);





// ✅ Protected Routes (Authentication required)
router.use(verifyJWT);

// 🚪 Logout (Protected)
router.post('/logout', commonController.logout);

// 🗑️ Delete own account (Protected – Owner, Manager, Tenant only)
router.delete('/account', commonController.deleteAccount);

// 🚫 Check Block Status (Protected) - Check if user is blocked/inactive
router.get('/check-block-status', commonController.checkBlockStatus);

// Owner Routes (Protected)
router.post("/createRehotraid", commonController.createRehotraid);
router.get('/owner/profile', ownerAuthController.ownerProfile);
router.get('/owner/dashboard', ownerAuthController.getOwnerDashboard)
router.post('/owner/createmanager', upload.any(), uploadManagerDocsToS3, validateCreateManager, ownerCreateController.createManager);
router.post('/owner/createtenant', upload.any(), uploadManagerDocsToS3, validateCreateTenant, ownerCreateController.createTenant);

router.route("/owner/profile/:id").patch(upload.any(), uploadManagerDocsToS3, validateOwnerEditProfile,
    ownerAuthController.ownerEditProfile).delete(ownerAuthController.ownerDeleteProfile);
router.get('/owner/flats', ownerAuthController.gettotalflats);
router.get('/owner/flats/occupied', ownerAuthController.getOccupiedflats);
router.get('/owner/flats/empty', buildingController.getOwnerEmptyflats);
router.get('/owner/flats/rents', ownerAuthController.getTotalflatrents);
router.get('/owner/flats/rents/received', ownerAuthController.getOwnerReceivedflatrents);
router.get('/owner/flats/rents/pending', ownerAuthController.getOwnernotpaidflatrents);
router.post('/owner/assign-property', ownerAuthController.assignPropertyToManager);
router.patch("/owner/properties/unassign", ownerAuthController.unassignProperty);
router.get('/owner/getManagersByOwner', ownerAuthController.getManagersByOwner);
router.get('/owner/manager/:managerId', ownerAuthController.getManagerDetailsById);
router.patch('/owner/manager/:managerId', upload.any(), uploadManagerDocsToS3, ownerAuthController.editOwnerManager);
router.delete('/owner/manager/:managerId', ownerAuthController.deleteOwnerManager);
router.post('/owner/managers/delete', ownerAuthController.deleteOwnerManager);  // Bulk delete
router.get('/owner/assigned-flats', ownerAuthController.getassignesdflats);
router.get('/owner/buildings-with-managers', ownerAuthController.getOwnerBuildingsWithManagers);
router.get('/owner/building/:buildingId/floors-with-flats', buildingController.getBuildingFloorsWithFlats);
router.get('/owner/flats-for-manager-assignment', ownerAuthController.getFlatsForManagerAssignment);
router.post('/owner/flat/assignTenant', upload.any(), uploadManagerDocsToS3, commonController.assignTenant);
router.patch('/owner/flat/updateAssignedTenant/:assignmentId', upload.any(), uploadManagerDocsToS3, commonController.updateAssignedTenant);
router.patch('/owner/unassign/:assignmentId', commonController.unassignTenant);
router.patch('/owner/unassignRoommate/:assignmentId', commonController.unassignRoommate);
router.patch('/owner/flat/addBachelor', commonController.addBachelorToSharedFlat);
router.get('/owner/notifications', ownerAuthController.getOwnerNotificationSettings);
router.patch('/owner/notifications/toggle', ownerAuthController.toggleOwnerNotification);
router.get('/owner/my-tenants', ownerAuthController.getMyCreatedTenants);  // Get ONLY own created tenants

// 💵 Security Deposit Routes
router.get('/owner/assignment/:assignmentId/security-deposit', securityDepositController.getSecurityDepositDetails);
router.post('/owner/assignment/:assignmentId/security-deposit/payment', upload.any(), securityDepositController.addSecurityDepositPayment);

// 💰 Owner Flat Expense Routes
router.get('/owner/flat/service-types', commonController.getServiceTypes);
router.post('/owner/flat/expense', commonController.addFlatExpense);
router.get('/owner/flat/expense/:flatId', commonController.getFlatExpenses);
router.patch('/owner/flat/expense/:expenseId', commonController.updateFlatExpense);
router.delete('/owner/flat/expense/:expenseId', commonController.deleteFlatExpense);

// Manager Routes (Protected)
router.get('/manager/profile', managerAuthController.managerProfile);
router.get('/manager/dashboard', managerAuthController.getManagerDashboard)
router.get('/manager/flats', managerAuthController.getManagerTotalFlats);
router.get('/manager/flats/occupied', managerAuthController.getOccupiedmanagerflats);
router.get('/manager/flats/empty', managerAuthController.getManagerEmptyflats);
router.get('/manager/flats/rents', managerAuthController.getManagerTotalflatrents);
router.get('/manager/flats/rents/received', managerAuthController.getManagerReceivedflatrents);
router.get('/manager/flats/rents/pending', managerAuthController.getManagernotpaidflatrents);
router.route('/manager/profile/:id').patch(upload.any(), uploadManagerDocsToS3, managerAuthController.managerEditProfile).delete(managerAuthController.managerDeleteProfile);
router.post('/manager/createtenant', upload.any(), uploadManagerDocsToS3, validateCreateTenant, ownerCreateController.createTenant);
router.get("/manager/getbuilding", buildingController.getBuildingbymanager);
router.post('/manager/flat/assignTenant', upload.any(), uploadManagerDocsToS3, commonController.assignTenant);
router.patch('/manager/flat/updateAssignedTenant/:assignmentId', upload.any(), uploadManagerDocsToS3, commonController.updateAssignedTenant);
router.patch('/manager/unassign/:assignmentId', commonController.unassignTenant);
router.patch('/manager/unassignRoommate/:assignmentId', commonController.unassignRoommate);
router.patch('/manager/flat/addBachelor', commonController.addBachelorToSharedFlat);
router.get('/manager/my-tenants', ownerAuthController.getMyCreatedTenants);  // Get ONLY own created tenants

// Shared building flats lookup (keep after specific /owner /manager routes)
router.get("/:buildingId/flats", verifyJWT, ownerAuthController.getallflatbybuilding);

// 💰 Manager Flat Expense Routes
router.get('/manager/flat/service-types', commonController.getServiceTypes);
router.post('/manager/flat/expense', commonController.addFlatExpense);
router.get('/manager/flat/expense/:flatId', commonController.getFlatExpenses);
router.patch('/manager/flat/expense/:expenseId', commonController.updateFlatExpense);
router.delete('/manager/flat/expense/:expenseId', commonController.deleteFlatExpense);

router.get('/tenant/profile', tenantAuthController.tenantProfile);
router.get('/tenant/profile/:assignmentId', tenantAuthController.tenantProfile);
router.route('/tenant/profile/:id').patch(upload.any(), uploadManagerDocsToS3, tenantAuthController.tenantEditProfile).delete(tenantAuthController.tenantDeleteProfile);
router.get("/get-tenants", ownerAuthController.gettenantsbyowner);

// 🆕 Assignment Routes
router.get('/tenant/assignments', assignmentController.getMyAssignments);  // Tenant: list all assignments (Switch Flat)

// 🆕 View Requests
router.get('/owner/assignment/change-requests', assignmentController.getOwnerRequests);
router.get('/manager/assignment/change-requests', assignmentController.getOwnerRequests);
router.get('/tenant/assignment/change-requests', assignmentController.getTenantRequests);

router.get('/tenant/assignment/:assignmentId', assignmentController.getAssignmentById);  // Tenant: assignment detail

// 🆕 Assignment Acceptance Flow (Tenant)
router.post('/tenant/assignment/:assignmentId/accept', assignmentController.acceptAssignment);  // Tenant: accept assignment
router.post('/tenant/assignment/:assignmentId/reject', assignmentController.rejectAssignment);  // Tenant: reject assignment

// 🆕 Pending Update View & Response
router.get('/owner/assignment/:assignmentId/pending-update', assignmentController.getOwnerPendingUpdate);  // Owner: view pending update details
router.get('/manager/assignment/:assignmentId/pending-update', assignmentController.getOwnerPendingUpdate);  // Manager: view pending update details
router.get('/tenant/assignment/:assignmentId/pending-update', assignmentController.getPendingUpdate);  // Tenant: view pending update details
router.post('/tenant/assignment/:assignmentId/respond-update', assignmentController.tenantRespondToUpdate);  // Tenant: accept/reject update

// 🆕 Assignment Requests Lists (For Dashboard/Approval Views)
router.get('/tenant/assignment-requests', assignmentController.getTenantPendingRequests); // View all pending for tenant
router.get('/owner/assignment-requests', assignmentController.getOwnerManagerAssignmentRequests); // View all pending for owner
router.get('/manager/assignment-requests', assignmentController.getOwnerManagerAssignmentRequests); // View all pending for manager

// 🆕 Eligible Tenants for Roommate Assignment
router.get('/owner/assignment/:assignmentId/eligible-tenants', assignmentController.getEligibleTenantsForAssignment);
router.get('/manager/assignment/:assignmentId/eligible-tenants', assignmentController.getEligibleTenantsForAssignment);

router.get("/tenant/flat/current", tenantAuthController.getTenantCurrentFlat);
router.post("/tenant/message/send", tenantAuthController.sendMessageToOwnerAndManager);
router.get("/tenant/:id", commonController.getTenantById);

// 🆕 Reassignment (Lease Renewal) Proposal (Owner/Manager)
router.post('/owner/assignment/:assignmentId/propose-reassignment', upload.any(), uploadManagerDocsToS3, assignmentController.proposeReassignment);
router.post('/manager/assignment/:assignmentId/propose-reassignment', upload.any(), uploadManagerDocsToS3, assignmentController.proposeReassignment);

// 🆕 Condition Update Handshake (Step 1: Permission)
router.post('/owner/assignment/:assignmentId/change-request', assignmentController.createChangeRequest);
router.post('/manager/assignment/:assignmentId/change-request', assignmentController.createChangeRequest);
router.patch('/tenant/assignment/:assignmentId/respond-permission', assignmentController.respondToChangeRequest);

// 🆕 Condition Update Proposal (Owner/Manager) — replaces old direct-update
router.patch('/owner/assignment/:assignmentId/conditions', upload.any(), uploadManagerDocsToS3, assignmentController.proposeConditionUpdate);
router.patch('/manager/assignment/:assignmentId/conditions', upload.any(), uploadManagerDocsToS3, assignmentController.proposeConditionUpdate);

// 🆕 Upload Agreement File
router.patch('/owner/assignment/:assignmentId/agreement', upload.any(), uploadManagerDocsToS3, assignmentController.uploadAgreement);
router.patch('/manager/assignment/:assignmentId/agreement', upload.any(), uploadManagerDocsToS3, assignmentController.uploadAgreement);


// 🏠 Ensure Current Rent
router.post("/ensure/:tenantId", rentController.ensureCurrentRentHttp);                           // Legacy
router.post("/ensure/assignment/:assignmentId", rentController.ensureCurrentRentHttp);           // 🆕 Assignment-only

// 💰 Add Payment
router.post("/payment/:tenantId", rentController.addPayment);                                     // Legacy
router.post("/payment/assignment/:assignmentId", rentController.addPayment);                     // 🆕 Assignment-only
router.post("/rent/backdated-payment/assignment/:assignmentId", rentController.recordBackdatedPayment); // 📅 Backdated (Strict)
router.post("/rent/apply-discount/:rentId", rentController.applyDiscount);

// 🔁 Generate Next Month Rent
router.post("/generate-next/:tenantId", rentController.generateNextMonthRent);                   // Legacy
router.post("/generate-next/assignment/:assignmentId", rentController.generateNextMonthRent);    // 🆕 Assignment-only

// 📅 Get Current Rent
router.get("/current/:tenantId", rentController.getCurrentRent);                                  // Legacy
router.get("/current/assignment/:assignmentId", rentController.getCurrentRent);                   // 🆕 Assignment-only

// 📅 Backdate: Generate rent for a specific month (body: { month, year } or { date: "YYYY-MM-DD" })
router.post("/rent/generate-by-month/:tenantId", rentController.generateRentByMonth);            // Legacy
router.post("/rent/generate-by-month/assignment/:assignmentId", rentController.generateRentByMonth); // 🆕 Assignment-only

// 📋 List rents by tenant (optional query: fromYear, fromMonth, toYear, toMonth)
router.get("/rent/list-by-tenant/:tenantId", rentController.listRentsByTenant);                   // Legacy
router.get("/rent/list-by-assignment/:assignmentId", rentController.listRentsByTenant);           // 🆕 Assignment-only

// 🧪 Test: Trigger Pending Rent Reminder (for testing)
router.get("/test/trigger-rent-reminder", rentController.triggerPendingRentReminder);

// 📋 Get Shared Flat Rent History (for bachelor roommates)
router.get("/rent/shared-flat-history/:tenantId", rentController.getSharedFlatRentHistory);       // Legacy
router.get("/rent/shared-flat-history/assignment/:assignmentId", rentController.getSharedFlatRentHistory); // 🆕 Assignment-only

// ==============================
// 📍 LOCATION & NEARBY SERVICE PROVIDER ROUTES
// ==============================

// 📍 User Location Management (All Users - Owner, Tenant, Manager)
router.post("/location/update", locationController.updateUserLocation);
router.get("/location/me", locationController.getUserLocation);

// 🗺️ Nearby Service Providers
router.post("/services/nearby", locationController.getNearbyServiceProviders);
router.get("/services/nearby/profile", locationController.getNearbyServiceProvidersFromProfile);

// Currency Converter
// router.post("/convert", verifyJWT, currencyController.convert);


// reports routes
router.get("/report/buildings", reportController.getbuildings);
router.get("/report/tenants/:buildingId", reportController.getalltenants);
router.get("/report/all-buildings-tenants", reportController.getAllBuildingsTenants);  // NEW: All buildings tenants
router.get("/report/security-deposits/:buildingId", reportController.getsecurityDeposit);
router.get("/report/all-buildings-security-deposits", reportController.getAllBuildingsSecurityDeposit);  // NEW: All buildings security deposit
router.get("/report/building-rent-dashboard", reportController.buildingrentdashboard);
router.get("/report/rent-details/:buildingId", reportController.rentdetails);
router.get("/report/all-buildings-rent-details", reportController.allBuildingsRentDetails);  // NEW: All buildings rent
router.get("/report/manager/buildings", reportController.managerbuildings);
router.get("/report/manager/buildings-list", reportController.managerbuildingslist);
router.get("/report/manager/tenants/:buildingId", reportController.managertenants);
router.get("/report/manager/all-buildings-tenants", reportController.getManagerAllBuildingsTenants);  // NEW: Manager all buildings tenants
router.get("/report/manager/rent-dashboard", reportController.managerrentdashboard);
router.get("/report/manager/rent-details/:buildingId", reportController.managertenantsrentdetails);
router.get("/report/manager/all-buildings-rent-details", reportController.managerAllBuildingsRentDetails);  // NEW: Manager all buildings rent
router.get("/report/tenant/rent-details", reportController.tenantsrentdetails);
router.get("/report/tenant/rent-details/assignment/:assignmentId", reportController.tenantReportByAssignment); // NEW: Tenant report by assignment
router.get("/report/tenant/agreement", reportController.tenantagreement);
router.get("/report/tenant/agreement/assignment/:assignmentId", reportController.tenantAgreementByAssignment); // NEW: Tenant agreement by assignment
router.get("/report/settlement/assignment/:assignmentId", reportController.getSettlementReportByAssignment); // NEW: Settlement report by assignment
router.get("/report/settlement/flat/:flatId", reportController.getFlatSettlementHistory); // NEW: Flat settlement history
router.get("/report/settlement/building/:buildingId", reportController.getBuildingSettlementHistory); // NEW: Building settlement history

// Owner lease reports
router.get("/report/lease/buildings", leaseReportController.getLeaseBuildings);
router.get("/report/lease/tenants/:buildingId", leaseReportController.getAllLeaseTenants);
router.get("/report/lease/all-buildings-tenants", leaseReportController.getAllBuildingsLeaseTenants);
router.get("/report/lease/amount-details/:buildingId", leaseReportController.getLeaseAmountDetails);
router.get("/report/lease/all-buildings-amount-details", leaseReportController.getAllBuildingsLeaseAmountDetails);
router.get("/report/lease/building-dashboard", leaseReportController.buildingLeaseDashboard);
router.get("/report/lease/details/:buildingId", leaseReportController.leaseDetails);
router.get("/report/lease/all-buildings-details", leaseReportController.allBuildingsLeaseDetails);

// Manager lease reports
router.get("/report/lease/manager/buildings", leaseReportController.managerLeaseBuildings);
router.get("/report/lease/manager/tenants/:buildingId", leaseReportController.managerLeaseTenants);
router.get("/report/lease/manager/all-buildings-tenants", leaseReportController.getManagerAllBuildingsLeaseTenants);
router.get("/report/lease/manager/dashboard", leaseReportController.managerLeaseDashboard);
router.get("/report/lease/manager/details/:buildingId", leaseReportController.managerLeaseDetails);
router.get("/report/lease/manager/all-buildings-details", leaseReportController.managerAllBuildingsLeaseDetails);

// Tenant lease report
router.get("/report/lease/tenant/details", leaseReportController.tenantLeaseDetails);

router.get("/my-service-providers", commonController.getMyServiceProviders);  // Owner/Manager/Tenant: created service providers

router.get("/owner/late-payments", ownerAuthController.getLatePayments);
router.get("/manager/late-payments", ownerAuthController.getLatePayments);
router.get("/owner/discount-flats", ownerAuthController.getDiscountFlats);
router.get("/manager/discount-flats", ownerAuthController.getDiscountFlats);
router.get("/owner/on-time-payments", ownerAuthController.getOnTimePayments);
router.get("/manager/on-time-payments", ownerAuthController.getOnTimePayments);
router.get("/owner/last-month-balance", ownerAuthController.getLastMonthBalance);
router.get("/manager/last-month-balance", ownerAuthController.getLastMonthBalance);

// download requests
router.post("/download/request", download.createDownloadRequest);
router.get("/download/myrequests", download.getMyDownloadRequests);
router.get("/download/request/:id", download.getDownloadRequestById);



export default router;
