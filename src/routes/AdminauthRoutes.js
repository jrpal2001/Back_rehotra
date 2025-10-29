import { Router } from 'express';
import { loginAdmin } from '../controllers/AdminControllers.js';

export const router = Router();

// Admin Login Route
router.route('/login').post(loginAdmin);