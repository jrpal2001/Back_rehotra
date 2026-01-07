import express from "express";
import { upload } from "../../Middlewares/multerMiddleware.js";
import { uploadManagerDocsToS3 } from "../../Middlewares/s3UploadMiddleware.js";
import { verifyJWT } from "../../Middlewares/AdminauthMiddlewares.js";
import { commonController } from "../../controllers/common.controller.js";


const router = express.Router();

router.get("/service-provided", commonController.getServiceProvided);
router.get("/working-days", commonController.getServiceDays);

// ✅ All service routes now require authentication
router.use(verifyJWT);

router.get("/:id", commonController.getServiceProviderById);  // Get service provider by ID

router
  .route("/")
  .post(upload.any(), uploadManagerDocsToS3, commonController.createServices)
  .get(commonController.getServices);

router
  .route("/:id")
  .patch(upload.any(), uploadManagerDocsToS3, commonController.updateServices)
  .delete(commonController.deleteServices);

export default router;
