import express from 'express';
import adminRoutes from './admin/admin.routes.js';
import authRoutes from './auth/user.routes.js';
import buildingRoutes from './building/building.routes.js';
import flatRoutes from './flat/flat.routes.js';
import sellRoutes from './sell/sell.routes.js';
import servicesRoutes from './services/services.routes.js';
import notification from '../firebase/notification.rouat.js';
import feedbackRoutes from './feedback.routes.js';
import settlementRoutes from './settlement/settlement.routes.js';

const router = express.Router();

// ✅ All routes below will automatically be prefixed with /admin
router.use('/admin', adminRoutes);
router.use('/auth', authRoutes);
router.use('/building', buildingRoutes);
router.use('/flat', flatRoutes);
router.use('/sell', sellRoutes);
router.use('/services', servicesRoutes);
router.use('/notifications', notification);
router.use('/feedback', feedbackRoutes);
router.use('/settlement', settlementRoutes);

export default router;
