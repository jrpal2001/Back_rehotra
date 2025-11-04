import express from 'express';
import { adminAuthController } from '../../controllers/admin/adminAuth.controller.js';
import { adminDashboardController } from '../../controllers/admin/adminDashboard.controller.js';
import { validateAdminLogin } from '../../validation/adminValidator.validation.js';
import {verifyJWT} from '../../Middlewares/AdminauthMiddlewares.js';

const router = express.Router();

router.post('/login', validateAdminLogin, adminAuthController.adminLogin);

router.use(verifyJWT);  // Protect all routes below with JWT verification

router.get('/profile', adminAuthController.adminProfile);
router.patch('/profile/:id', adminAuthController.adminEditProfile);

router.get('/dashboard', adminDashboardController.adminDashboard);
///building routes can be added here later


export default router;
