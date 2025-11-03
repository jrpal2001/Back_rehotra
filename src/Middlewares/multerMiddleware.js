import multer from "multer";
import sharp from "sharp";
import fs from "fs";
import path from "path";

// ====== 1️⃣ Setup upload directory ======
const uploadPath = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath);

// ====== 2️⃣ Multer memory storage ======
const storage = multer.memoryStorage();

// ====== 3️⃣ Allowed file types ======
const allowedTypes = [
  "image/jpeg",
  "image/png",
  "image/jpg",
  "application/pdf",
];

// ====== 4️⃣ File filter for security ======
const fileFilter = (req, file, cb) => {
  if (allowedTypes.includes(file.mimetype)) cb(null, true);
  else cb(new Error("Invalid file type. Only JPG, PNG, and PDF are allowed."), false);
};

// ====== 5️⃣ Multer configuration ======
export const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB max
  fileFilter,
});

// ====== 6️⃣ Compression middleware (ONLY for images) ======
export const compressAndSave = async (req, res, next) => {
  try {
    if (!req.file) return next(); // no file uploaded

    const isImage = req.file.mimetype.startsWith("image/");
    const ext = isImage ? ".jpeg" : path.extname(req.file.originalname);
    const filename = `file-${Date.now()}${ext}`;
    const filePath = path.join(uploadPath, filename);

    if (isImage) {
      // 🧠 Compress + resize only images
      await sharp(req.file.buffer)
        .resize({ width: 1080, withoutEnlargement: true })
        .jpeg({ quality: 70 })
        .toFile(filePath);
    } else {
      // 🚫 No compression for non-images — save directly
      fs.writeFileSync(filePath, req.file.buffer);
    }

    // ✅ Attach file info to request
    req.file.filename = filename;
    req.file.path = filePath;

    next();
  } catch (error) {
    console.error("File upload error:", error);
    next(error);
  }
};
