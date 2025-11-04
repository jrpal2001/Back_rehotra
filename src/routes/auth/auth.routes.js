import express from 'express';
import { ownerAuthController } from '../../controllers/owner/ownerAuth.controller.js';
import { managerAuthController } from '../../controllers/manager/managerAuth.controller.js';
import { tenantAuthController } from '../../controllers/tenant/tenantAuth.controller.js';
import { ownerCreateController } from '../../controllers/owner/ownerCreate.controller.js';
import { validateOwnerRegister, validateSendOtp, validateVerifyOtp, validateCreateManager } from '../../validation/ownerValidatior.validation.js';
import { verifyJWT } from '../../Middlewares/AdminauthMiddlewares.js';
import { upload } from '../../Middlewares/multerMiddleware.js';
import { uploadManagerDocsToS3 } from '../../Middlewares/s3UploadMiddleware.js';
import { commonController } from '../../controllers/common.controller.js';


const router = express.Router();

// ✅ Common OTP Routes (Public - No authentication required)
router.post('/send-otp', validateSendOtp, commonController.sendOtp);
router.post('/verify-otp', validateVerifyOtp, commonController.verifyOtp);

// ✅ Role-specific OTP Routes (Public - No authentication required)
router.post('/owner/send-otp', validateSendOtp, commonController.sendOtp);
router.post('/owner/verify-otp', validateVerifyOtp, commonController.verifyOtp);
router.post('/manager/send-otp', validateSendOtp, commonController.sendOtp);
router.post('/manager/verify-otp', validateVerifyOtp, commonController.verifyOtp);
router.post('/tenant/send-otp', validateSendOtp, commonController.sendOtp);
router.post('/tenant/verify-otp', validateVerifyOtp, commonController.verifyOtp);

// ✅ Public Routes (No authentication required)
// Owner Routes (Public)
// router.post('/owner/login', ownerAuthController.ownerLogin);
router.post('/owner/register', validateOwnerRegister , ownerAuthController.ownerRegister);

// Manager Routes (Public)
router.post('/manager/login', managerAuthController.managerLogin);

// Tenant Routes (Public)
router.post('/tenant/login', tenantAuthController.tenantLogin);

// ✅ Protected Routes (Authentication required)
router.use(verifyJWT); 

// Owner Routes (Protected)
router.get('/owner/profile', ownerAuthController.ownerProfile);
router.post(
  '/owner/createmanager',
  upload.any(), // accept any file fields
  uploadManagerDocsToS3,
  validateCreateManager,
  ownerCreateController.createManager
);
// router.get('/owner/createtenant', ownerCreateController.createTenant);
router.route('/owner/profile/:id').patch(ownerAuthController.ownerEditProfile).delete(ownerAuthController.ownerDeleteProfile);

// Manager Routes (Protected)
router.get('/manager/profile', managerAuthController.managerProfile);
router.route('/manager/profile/:id').patch(managerAuthController.managerEditProfile).delete(managerAuthController.managerDeleteProfile);

// Tenant Routes (Protected)
router.get('/tenant/profile', tenantAuthController.tenantProfile);
router.route('/tenant/profile/:id').patch(tenantAuthController.tenantEditProfile).delete(tenantAuthController.tenantDeleteProfile);


export default router;
