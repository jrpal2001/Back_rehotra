import express from 'express';
import { flatController } from '../../controllers/flat/flat.controller.js';
import { verifyJWT } from '../../Middlewares/AdminauthMiddlewares.js';
import { uploadManagerDocsToS3 } from '../../Middlewares/s3UploadMiddleware.js';
import { upload } from '../../Middlewares/multerMiddleware.js';
import { commonController } from '../../controllers/common.controller.js';

const router = express.Router();

router.get("/types", flatController.getFlatTypes);

router.get("/dashboard/flats/:buildingId", flatController.getDashboardAllFlats);
// router.get('/summary/:buildingId', flatController.getFlatsSummary);

router.use(verifyJWT);


// Create or Get Flats
router
  .route("/")
  .post(upload.any(), uploadManagerDocsToS3, flatController.createFlat)
  .get(flatController.getFlat);

// ✅ Update/Delete Flat by ID
router
  .route("/:id")
  .patch(upload.any(), uploadManagerDocsToS3, flatController.updateFlat)
  .delete(flatController.deleteFlat);

router.get("/manager/dashboard/flats/:buildingId", flatController.getManagerDashboardFlats);
router.get('/getFlatsByBuilding/:buildingId', commonController.getFlatsByBuilding);
router.get('/getVacantFlats/:buildingId', commonController.getVacantFlats);
router.get('/details/:flatId', flatController.getFlatDetailsWithHistory);
router.patch("/tolet/:id", verifyJWT, upload.any(), uploadManagerDocsToS3, flatController.toletFlat);
router.get("/dashboard/tolet", verifyJWT, flatController.getdashboardtolet);
router.get("/tolet/all", flatController.getAllToletFlatsForTenant); // Tenant can view all to-let flats
router.get("/tolet/details/:flatId", flatController.getToletFlatDetailsForTenant); // ✅ NEW - Tenant can view complete flat details
router.get("/:id", verifyJWT, flatController.getFlatById);



export default router;