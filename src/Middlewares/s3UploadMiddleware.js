import path from "path";
import { putObject } from "../utils/Aws/putObject.js";

// Generic uploader: uploads ALL files present in req.files
// Supports both shapes produced by multer:
//  - upload.fields(): req.files is an object: { fieldName: [file, ...] }
//  - upload.any():    req.files is an array:  [file, ...]
export const uploadManagerDocsToS3 = async (req, res, next) => {
  try {
    const uploads = {};

    // Helper to process one file
    const processFile = async (file, fieldName) => {
      const ext = path.extname(file.originalname) || "";
      const safeField = (fieldName || file.fieldname || "file").replace(/[^a-zA-Z0-9-_]/g, "_");
      const time = Date.now();
      const key = `users/manager/${safeField}-${time}${ext}`;
      const { url, key: savedKey } = await putObject(file, key);
      const uploaded = { url, key: savedKey, contentType: file.mimetype };
      if (!uploads[safeField]) uploads[safeField] = [];
      uploads[safeField].push(uploaded);
    };

    if (Array.isArray(req.files)) {
      // upload.any()
      for (const file of req.files) {
        await processFile(file, file.fieldname);
      }
    } else if (req.files && typeof req.files === "object") {
      // upload.fields()
      for (const [fieldName, fileArray] of Object.entries(req.files)) {
        if (!Array.isArray(fileArray)) continue;
        for (const file of fileArray) {
          await processFile(file, fieldName);
        }
      }
    }

    req.s3Uploads = uploads;
    return next();
  } catch (err) {
    return next(err);
  }
};


