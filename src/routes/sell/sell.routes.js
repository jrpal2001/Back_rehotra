import express from 'express';
import { upload } from '../../Middlewares/multerMiddleware.js';
import { uploadManagerDocsToS3 } from '../../Middlewares/s3UploadMiddleware.js';
import { verifyJWT } from '../../Middlewares/AdminauthMiddlewares.js';
import { sell } from '../../controllers/sell.controller.js';

const router = express.Router();

router.get("/property-types", sell.getPropertyTypes);
router.get("/property-directions", sell.getPropertyDirections);
router.get("/landmark-types", sell.getNearbyLandmarkTypes);
router.get("/landmark-units", sell.getNearbyDistanceUnits);
router.get("/getFurnishingTypes", sell.getFurnishingTypes);
router.get("/property", sell.getProperty);


// sell land



router.post("/land/sell", verifyJWT, upload.any(), uploadManagerDocsToS3, sell.landsell);
// Get all lands listed by logged-in user (Owner or Tenant)
router.get("/land/list", verifyJWT, sell.getAllLands);
// Get a single land by ID
router.get(
  "/land/:id", verifyJWT, sell.getSingleLand);
// Update land by ID
router.patch("/land/:id", verifyJWT, upload.any(), uploadManagerDocsToS3, sell.updateLand);
// Delete land by ID
router.delete("/land/:id", verifyJWT, sell.deleteLand);



// sell building/flat
// CREATE Building Sale
router.post("/property/sell", verifyJWT, upload.any(), uploadManagerDocsToS3, sell.createBuildingSale);

// GET all buildings listed by logged-in user
router.get("/property/list", verifyJWT, sell.getAllBuildingSales);

// GET single building
router.get("/property/:id", verifyJWT, sell.getSingleBuildingSale);

// UPDATE building - PATCH
router.patch("/property/:id", verifyJWT, upload.any(), uploadManagerDocsToS3, sell.updateBuildingSale);

// DELETE building
router.delete("/property/:id", verifyJWT, sell.deleteBuildingSale);

router.get("/all", verifyJWT, sell.all);

// GET all with distance calculation and Pagination
router.get("/all-nearby", verifyJWT, sell.allWithDistance);

router.get(
  "/details/:id", verifyJWT, sell.getPropertyById);

// GET my listed properties (buildings & lands)
router.get("/my-listings", verifyJWT, sell.getMyListedProperties);

// GET all properties for Owner (ToLet from other owners + All Building/Land Sales)
router.get("/all-for-owner", verifyJWT, sell.getAllPropertiesForOwner);


export default router;
