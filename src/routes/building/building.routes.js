import express from 'express';
import { buildingController } from '../../controllers/building/building.controller.js';
import { verifyJWT } from '../../Middlewares/AdminauthMiddlewares.js';
import { upload } from '../../Middlewares/multerMiddleware.js';
import { uploadManagerDocsToS3 } from '../../Middlewares/s3UploadMiddleware.js';

const router = express.Router();

// Building Routes
router.route("/").post(verifyJWT, upload.any(), uploadManagerDocsToS3, buildingController.createBuilding)
  .get(verifyJWT, buildingController.getBuilding);

router.get("/owner", verifyJWT, buildingController.getBuildingbyowner);
router.get("/owner/list", verifyJWT, buildingController.getOwnerBuildingsList);
router.get("/list", verifyJWT, buildingController.getSimplifiedBuildingsList);
router.get("/selectbuilding", verifyJWT, buildingController.selectbuilding);
router.get("/ownersearch", verifyJWT, buildingController.searchBuildings);
router.get("/floors/:buildingId", verifyJWT, buildingController.getBuildingFloors);
// router.get("/:buildingId/flats",verifyJWT,buildingController.getallflatbybuilding);
router.get("/flats/availabletolet", verifyJWT, buildingController.getAvailableFlatsTolet);
router.get("/flats/toletlist", verifyJWT, buildingController.getFlatsListTolet);

// Get complete building info with floor-wise flats
router.get("/detail/:buildingId", verifyJWT, buildingController.getBuildingDetailById);

router.route("/:id").patch(verifyJWT, upload.any(), uploadManagerDocsToS3, buildingController.updateBuilding)
  .delete(verifyJWT, buildingController.deleteBuilding);

export default router;
