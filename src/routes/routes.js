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
import visitRequestRoutes from './visitRequest.routes.js';
import leaseRoutes from '../lease/lease.routes.js';
import pgRoutes from '../pg/routes/pg.routes.js';
import demoImageRoutes from './demoImage.routes.js';
import locationRoutes from './location.routes.js';

const router = express.Router();

// ✅ Mount all versioned API routes
router.use('/auth', authRoutes);
router.use('/admin', adminRoutes);
router.use('/building', buildingRoutes);
router.use('/flat', flatRoutes);
router.use('/sell', sellRoutes);
router.use('/services', servicesRoutes);
router.use('/notifications', notification);
router.use('/feedback', feedbackRoutes);
router.use('/settlement', settlementRoutes);
router.use('/visit-request', visitRequestRoutes);
router.use('/lease', leaseRoutes);
router.use('/pg', pgRoutes);
router.use('/demo-images', demoImageRoutes);
router.use('/location', locationRoutes);

export default router;
