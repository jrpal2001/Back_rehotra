import express from 'express';
import { upload } from '../../Middlewares/multerMiddleware.js';
// import { sell } from '../../controllers/sell.controller.js';
import { uploadManagerDocsToS3 } from '../../Middlewares/s3UploadMiddleware.js';
import { verifyJWT } from '../../Middlewares/AdminauthMiddlewares.js';
import { sell } from '../../controllers/sell.controller.js';

const router = express.Router();


router.post("/land/sell",verifyJWT,upload.any(),uploadManagerDocsToS3,sell.landsell);

export default router;
