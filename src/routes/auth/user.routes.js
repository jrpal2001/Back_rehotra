import express from 'express';
import { ownerAuthController } from '../../controllers/owner/ownerAuth.controller.js';
import { managerAuthController } from '../../controllers/manager/managerAuth.controller.js';
import { tenantAuthController } from '../../controllers/tenant/tenantAuth.controller.js';
import { ownerCreateController } from '../../controllers/owner/ownerCreate.controller.js';
import { buildingController } from '../../controllers/building/building.controller.js';
import { validateOwnerRegister, validateSendOtp, validateVerifyOtp, validateCreateManager, validateCreateTenant, validateVerifyRehotraid, validateOwnerEditProfile } from '../../validation/ownerValidatior.validation.js';
import { verifyJWT } from '../../Middlewares/AdminauthMiddlewares.js';
import { upload } from '../../Middlewares/multerMiddleware.js';
import { uploadManagerDocsToS3 } from '../../Middlewares/s3UploadMiddleware.js';
import { commonController } from '../../controllers/common.controller.js';
import { rentController } from '../../controllers/rent.controller.js';


const router = express.Router();

// ✅ Public Routes (No authentication required)
router.post('/owner/register', validateOwnerRegister , ownerAuthController.ownerRegister);
// ✅ OTP Routes (Public - No authentication required)
router.post('/send-otp', validateSendOtp, commonController.sendOtp);
router.post('/verify-otp', validateVerifyOtp, commonController.verifyOtp);

router.post("/verifyRehotraid", validateVerifyRehotraid, commonController.verifyRehotraid);


// ✅ Protected Routes (Authentication required)
router.use(verifyJWT); 

// Owner Routes (Protected)
router.post("/createRehotraid", commonController.createRehotraid);
router.get('/owner/profile', ownerAuthController.ownerProfile);
router.post('/owner/createmanager',upload.any(),uploadManagerDocsToS3,validateCreateManager,ownerCreateController.createManager);
router.post('/owner/createtenant',upload.any(),uploadManagerDocsToS3,validateCreateTenant,ownerCreateController.createTenant);

router.route("/owner/profile/:id").patch(upload.any(), uploadManagerDocsToS3, validateOwnerEditProfile,
    ownerAuthController.ownerEditProfile ).delete(ownerAuthController.ownerDeleteProfile);

router.post('/owner/assign-property', ownerAuthController.assignPropertyToManager);
router.patch("/owner/properties/unassign",ownerAuthController.unassignProperty);
router.get('/owner/getManagersByOwner', ownerAuthController.getManagersByOwner);
router.post('/owner/flat/assignTenant', commonController.assignTenant);

// Manager Routes (Protected)
router.get('/manager/profile', managerAuthController.managerProfile);
router.route('/manager/profile/:id').patch(upload.any(),uploadManagerDocsToS3,managerAuthController.managerEditProfile).delete(managerAuthController.managerDeleteProfile);
router.post('/manager/createtenant',upload.any(),uploadManagerDocsToS3,validateCreateTenant,ownerCreateController.createTenant);
router.get("/manager/getbuilding", buildingController.getBuildingbymanager);
router.post('/manager/flat/assignTenant', commonController.assignTenant);

// Tenant Routes (Protected)
router.get('/tenant/profile', tenantAuthController.tenantProfile);
router.route('/tenant/profile/:id').patch(upload.any(),uploadManagerDocsToS3,tenantAuthController.tenantEditProfile).delete(tenantAuthController.tenantDeleteProfile);

// rent routes
// 🏠 Ensure Current Rent
router.post("/ensure/:tenantId", rentController.ensureCurrentRentHttp);

// 💰 Add Payment
router.post("/payment/:tenantId", rentController.addPayment);

// 🔁 Generate Next Month Rent
router.post("/generate-next/:tenantId", rentController.generateNextMonthRent);

// 📅 Get Current Rent
router.get("/current/:tenantId", rentController.getCurrentRent);



export default router;
