import express from 'express';
import { ownerAuthController } from '../../controllers/owner/ownerAuth.controller.js';
import { managerAuthController } from '../../controllers/manager/managerAuth.controller.js';
import { tenantAuthController } from '../../controllers/tenant/tenantAuth.controller.js';
import { ownerCreateController } from '../../controllers/owner/ownerCreate.controller.js';
import { validateOwnerRegister, validateSendOtp, validateVerifyOtp } from '../../validation/ownerValidatior.validation.js';


const router = express.Router();
// Owner Routes
// router.post('/owner/login', ownerAuthController.ownerLogin);
router.post('/owner/register', validateOwnerRegister , ownerAuthController.ownerRegister);
router.post('/owner/send-otp', validateSendOtp,ownerAuthController.sendOtp);
router.post('/owner/verify-otp', validateVerifyOtp, ownerAuthController.verifyOtp);
router.get('/owner/profile', ownerAuthController.ownerProfile);
router.get('/owner/createmanager', ownerCreateController.createManager);
// router.get('/owner/createtenant', ownerCreateController.createTenant);
router.route('/owner/profile/:id').patch(ownerAuthController.ownerEditProfile).delete(ownerAuthController.ownerDeleteProfile);

// Manager Routes
router.post('/manager/login', managerAuthController.managerLogin);
router.get('/manager/profile', managerAuthController.managerProfile);
router.route('/manager/profile/:id').patch(managerAuthController.managerEditProfile).delete(managerAuthController.managerDeleteProfile);

// Tenant Routes
router.post('/tenant/login', tenantAuthController.tenantLogin);
router.get('/tenant/profile', tenantAuthController.tenantProfile);
router.route('/tenant/profile/:id').patch(tenantAuthController.tenantEditProfile).delete(tenantAuthController.tenantDeleteProfile);


export default router;
