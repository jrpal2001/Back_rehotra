import express from 'express';
import { flatController } from '../../controllers/flat/flat.controller.js';

const router = express.Router();

// Flat Routes
router.route('/').post(flatController.createFlat).get(flatController.getFlat);
router.route('/:id').patch(flatController.updateFlat).delete(flatController.deleteFlat);

export default router;