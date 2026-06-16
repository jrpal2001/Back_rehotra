import express from 'express';
import { adminAuthController } from '../../controllers/admin/adminAuth.controller.js';
import { adminDashboardController } from '../../controllers/admin/adminDashboard.controller.js';
import { adminMessageController } from '../../controllers/admin/adminMessage.controller.js';
import { validateAdminLogin } from '../../validation/adminValidator.validation.js';
import { verifyJWT } from '../../Middlewares/AdminauthMiddlewares.js';
import { download } from '../../controllers/download.controller.js';
import { onboardingController } from '../../controllers/onboarding.controller.js';
import { upload } from '../../Middlewares/multerMiddleware.js';
import { uploadManagerDocsToS3 } from '../../Middlewares/s3UploadMiddleware.js';

const router = express.Router();

router.post('/login', validateAdminLogin, adminAuthController.adminLogin);
router.post('/logout', adminAuthController.adminLogout);
router.post('/refresh-token', adminAuthController.refreshAdminToken);  // Refresh token route (no auth Required)
router.get("/onboarding", onboardingController.getAllOnboardingImages);


router.use(verifyJWT);  // Protect all routes below with JWT verification
router.get('/profile', adminAuthController.adminProfile);
router.patch('/profile/:id', adminAuthController.adminEditProfile);
router.get('/notifications/my', adminAuthController.getMyNotifications);
router.delete('/notifications', adminAuthController.deleteNotifications);

router.get('/dashboard', adminDashboardController.adminDashboard);
router.get('/owners', adminDashboardController.getAllOwnersForAdmin);
router.get("/managers", adminDashboardController.getAllManagersForAdmin);
router.get("/tenants", adminDashboardController.getAllTenantsForAdmin);
router.get("/service-providers", adminDashboardController.getAllServiceProviders);
router.get("/sell/properties", adminDashboardController.getAllSellPropertiesForAdmin);
router.get("/sell/details/:propertyId", adminDashboardController.getSellPropertyDetailsForAdmin);
router.get("/owner/profile/:ownerId", adminDashboardController.getOwnerProfile);
router.get("/manager/profile/:managerId", adminDashboardController.getManagerProfileForAdmin);
router.get("/tenant/profile/:tenantId", adminDashboardController.getTenantInfoById);
//building routes
router.get("/buildings/:ownerId", adminDashboardController.getOwnerBuildings);
router.get("/building/:buildingId", adminDashboardController.getBuildingDetailsForAdmin);
router.get("/manager/:managerId/buildings", adminDashboardController.getAssignedBuildingsForManager);
router.get("/manager/building/:managerId/:buildingId", adminDashboardController.getBuildingDetailsForManagerAdmin);
router.get("/tenant/flat-details/:tenantId", adminDashboardController.getTenantFlatDetailsForAdmin);
router.get("/service-provider/:id", adminDashboardController.getServiceProviderDetailsById);
router.get("/tolet-flats", adminDashboardController.getAllToletFlatsForAdmin);
router.get("/tolet-flats/:flatId", adminDashboardController.getToletFlatDetailsForAdmin);
router.get("/buildings", adminDashboardController.getAllBuildingsForAdmin);
router.get("/tolet/pg/buildings", adminDashboardController.getAdminOnlineBuildings);
router.get("/tolet/pg/buildings/:buildingId/rooms", adminDashboardController.getAdminOnlineRooms);
router.get("/tolet/pg/rooms/:roomId/beds", adminDashboardController.getAdminOnlineBeds);

// download requests
router.get("/download/requests", download.adminGetAllDownloadRequests);
router.patch("/download/request/:id", download.updateDownloadRequestStatus);
router.get("/download/request/:id", download.getDownloadRequestById);

// approve service providers
router.patch("/service-provider/verify/:id", adminDashboardController.verifyServiceProvider);
// block/unblock users
router.patch("/block-unblock/:id", adminDashboardController.blockUnblockUser);
// Data repair utilities
router.post("/repair/tenant-rent-history", adminDashboardController.repairTenantRentHistory);

// ==============================
// 📢 Admin Broadcast Messages
// ==============================
router.post("/messages/send", adminMessageController.sendBroadcastMessage);
router.get("/messages/sent", adminMessageController.getSentMessages);
router.get("/messages/scheduled", adminMessageController.getScheduledMessages);
router.patch("/messages/:id/cancel", adminMessageController.cancelScheduledMessage);
router.put("/messages/:id", adminMessageController.updateScheduledMessage);
router.get("/messages/audience-count", adminMessageController.getAudienceCount);

// ==============================
// 📸 Onboarding Images
// ==============================
router.post("/onboarding", upload.any(), uploadManagerDocsToS3, onboardingController.createOnboardingImage);

router.patch("/onboarding/:id", upload.any(), uploadManagerDocsToS3, onboardingController.updateOnboardingImage);
router.delete("/onboarding/:id", onboardingController.deleteOnboardingImage);

export default router;
