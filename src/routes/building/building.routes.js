import express from 'express';
import { buildingController } from '../../controllers/building/building.controller.js';

const router = express.Router();

// Building Routes
router.route('/').post(buildingController.createBuilding).get(buildingController.getBuilding);
router.route('/:id').patch(buildingController.updateBuilding).delete(buildingController.deleteBuilding);

export default router;
