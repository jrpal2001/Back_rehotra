import path from "path";
import { putObject } from "../utils/Aws/putObject.js";

/**
 * 📤 Generic uploader: uploads all files from req.files to S3.
 * Handles both multer.any() and multer.fields().
 * Automatically normalizes nested fields (like bankDetails.signature → req.s3Uploads.bankDetails.signature)
 */
export const uploadManagerDocsToS3 = async (req, res, next) => {
  try {
    const uploads = {};

    // Helper to safely set nested paths like bankDetails.signature
    const setNestedUpload = (obj, fieldPath, value) => {
      const parts = fieldPath.split(".");
      let current = obj;

      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!current[part]) current[part] = {};
        current = current[part];
      }

      const last = parts[parts.length - 1];

      // ✅ If multiple files uploaded for same field, convert to array
      if (current[last]) {
        if (Array.isArray(current[last])) {
          current[last].push(value);
        } else {
          current[last] = [current[last], value];
        }
      } else {
        current[last] = value;
      }
    };

    // Helper to process one file
    const processFile = async (file, fieldName) => {
      console.log(`📤 Processing file: ${fieldName} - ${file.originalname}`);
      const ext = path.extname(file.originalname) || "";
      const time = Date.now();
      const safeField = (fieldName || file.fieldname || "file")
        .replace(/\./g, "_") // ✅ safer S3 key
        .replace(/[^a-zA-Z0-9-_]/g, "_");

      const s3Key = `users/manager/${safeField}-${time}${ext}`;
      console.log(`🔑 S3 Key: ${s3Key}`);
      const { url, key: savedKey } = await putObject(file, s3Key);
      console.log(`✅ Uploaded to S3: ${url}`);
      const uploaded = { url, key: savedKey, contentType: file.mimetype };

      // ✅ Store into nested structure (supports "bankDetails.signature")
      setNestedUpload(uploads, fieldName, uploaded);
    };

    // Handle both multer.any() (array) and multer.fields() (object)
    if (Array.isArray(req.files)) {
      for (const file of req.files) {
        await processFile(file, file.fieldname);
      }
    } else if (req.files && typeof req.files === "object") {
      for (const [fieldName, fileArray] of Object.entries(req.files)) {
        if (!Array.isArray(fileArray)) continue;
        for (const file of fileArray) {
          await processFile(file, fieldName);
        }
      }
    }

    req.s3Uploads = uploads;
    next();
  } catch (err) {
    console.error("S3 Upload Error:", err);
    next(err);
  }
};
