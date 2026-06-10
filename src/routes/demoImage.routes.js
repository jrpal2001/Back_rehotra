import express from "express";
import { verifyJWT } from "../Middlewares/AdminauthMiddlewares.js";
import { upload } from "../Middlewares/multerMiddleware.js";
import {
  createCategory,
  getAllCategories,
  deleteCategory,
  addSubCategory,
  editSubCategory,
  deleteSubCategory,
  getSubCategory,
} from "../controllers/demoImage.controller.js";

const router = express.Router();

// 🌐 Public routes (no auth)
router.get("/", getAllCategories);
router.get("/:categoryId/sub/:subCategoryId", getSubCategory);

// 🔒 Protected routes (auth required)
// Category
router.post("/", verifyJWT, createCategory);
router.delete("/:categoryId", verifyJWT, deleteCategory);

// Sub Category
router.post("/:categoryId/sub", verifyJWT, upload.any(), addSubCategory);
router.patch("/:categoryId/sub/:subCategoryId", verifyJWT, upload.any(), editSubCategory);
router.delete("/:categoryId/sub/:subCategoryId", verifyJWT, deleteSubCategory);

export default router;
