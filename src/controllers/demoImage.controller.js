import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { DemoImage } from "../models/DemoImage.model.js";
import { putObject } from "../utils/Aws/putObject.js";
import { deleteObject } from "../utils/Aws/deletObject.js";
import path from "path";

// ============================================
//           CATEGORY-LEVEL APIS
// ============================================

/**
 * 📤 Create a category (Building or Room)
 */
const createCategory = asyncHandler(async (req, res) => {
  const { category } = req.body;

  if (!category || !["Building", "Room"].includes(category)) {
    throw new ApiError(400, "Category is required and must be 'Building' or 'Room'");
  }

  // Check if category already exists
  const existing = await DemoImage.findOne({ category });
  if (existing) {
    throw new ApiError(400, `Category '${category}' already exists`);
  }

  const demoImage = await DemoImage.create({
    category,
    subCategories: [],
  });

  return res.status(201).json(ApiResponse.success(demoImage, "Category created successfully"));
});

/**
 * 📜 Get all categories with sub categories (PUBLIC)
 */
const getAllCategories = asyncHandler(async (req, res) => {
  const { category, page = 1, limit = 10 } = req.query;
  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.max(1, Number(limit));

  const query = { isActive: true };
  if (category && ["Building", "Room"].includes(category)) {
    query.category = category;
  }

  const totalCount = await DemoImage.countDocuments(query);
  const totalPages = Math.ceil(totalCount / limitNum);

  const categories = await DemoImage.find(query)
    .skip((pageNum - 1) * limitNum)
    .limit(limitNum)
    .lean();

  // Filter out inactive sub categories, sort, and strip images (only send icon)
  for (const cat of categories) {
    cat.subCategories = (cat.subCategories || [])
      .filter((sc) => sc.isActive)
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map(({ images, ...rest }) => rest);
  }

  return res.status(200).json(ApiResponse.success(
    categories,
    "Categories fetched successfully",
    {
      totalCount,
      totalPages,
      currentPage: pageNum,
      limit: limitNum,
    }
  ));
});

/**
 * 🗑️ Delete a category
 */
const deleteCategory = asyncHandler(async (req, res) => {
  const { categoryId } = req.params;

  const category = await DemoImage.findById(categoryId);
  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  // Delete all S3 images from all sub categories
  for (const sub of category.subCategories) {
    // Delete sub category icon
    if (sub.icon && sub.icon.key) {
      await deleteObject(sub.icon.key);
    }
    // Delete sub category images
    for (const img of sub.images) {
      await deleteObject(img.key);
    }
  }

  await DemoImage.findByIdAndDelete(categoryId);

  return res.status(200).json(ApiResponse.success(null, "Category and all sub categories deleted successfully"));
});

// ============================================
//         SUB-CATEGORY-LEVEL APIS
// ============================================

/**
 * 📤 Add a sub category to a category
 * Files: icon (single), images (multiple) — via multer.any()
 */
const addSubCategory = asyncHandler(async (req, res) => {
  const { categoryId } = req.params;
  const { name, description, displayOrder } = req.body;

  if (!name) {
    throw new ApiError(400, "Sub category name is required");
  }

  const category = await DemoImage.findById(categoryId);
  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  // Upload icon if provided
  let iconData = null;
  const files = req.files || [];
  const iconFile = files.find((f) => f.fieldname === "icon");
  if (iconFile) {
    const ext = path.extname(iconFile.originalname) || ".jpg";
    const s3Key = `demo-images/${category.category.toLowerCase()}/icons/${Date.now()}${ext}`;
    const { url, key } = await putObject(iconFile, s3Key);
    iconData = { url, key };
  }

  // Upload images
  const imageFiles = files.filter((f) => f.fieldname === "images");
  const uploadedImages = [];
  for (const file of imageFiles) {
    const ext = path.extname(file.originalname) || ".jpg";
    const s3Key = `demo-images/${category.category.toLowerCase()}/${Date.now()}-${Math.random().toString(36).substring(7)}${ext}`;
    const { url, key } = await putObject(file, s3Key);
    uploadedImages.push({ url, key });
  }

  const subCategory = {
    name,
    description: description || "",
    displayOrder: displayOrder ? Number(displayOrder) : 0,
    icon: iconData || undefined,
    images: uploadedImages,
  };

  category.subCategories.push(subCategory);
  await category.save();

  // Return the newly added sub category
  const newSub = category.subCategories[category.subCategories.length - 1];

  return res.status(201).json(ApiResponse.success(newSub, "Sub category added successfully"));
});

/**
 * ✏️ Edit a sub category (update name, description, icon, add/remove images)
 */

const editSubCategory = asyncHandler(async (req, res) => {
  const { categoryId, subCategoryId } = req.params;

  const {
    name,
    description,
    displayOrder,
    isActive,
  } = req.body;

  const category = await DemoImage.findById(categoryId);

  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  const subCategory = category.subCategories.id(subCategoryId);

  if (!subCategory) {
    throw new ApiError(404, "Sub category not found");
  }

  // Update basic fields
  if (name !== undefined) subCategory.name = name;
  if (description !== undefined) subCategory.description = description;
  if (displayOrder !== undefined)
    subCategory.displayOrder = Number(displayOrder);

  if (isActive !== undefined)
    subCategory.isActive =
      isActive === true || isActive === "true";

  const files = req.files || [];

  // ===============================
  // Update Icon
  // ===============================
  const iconFile = files.find(
    (file) => file.fieldname === "icon"
  );

  if (iconFile) {
    if (subCategory.icon?.key) {
      await deleteObject(subCategory.icon.key);
    }

    const ext =
      path.extname(iconFile.originalname) || ".jpg";

    const s3Key = `demo-images/${category.category.toLowerCase()}/icons/${Date.now()}${ext}`;

    const { url, key } = await putObject(iconFile, s3Key);

    subCategory.icon = {
      url,
      key,
    };
  }

  // ===============================
  // Images
  // ===============================
  const imageFiles = files.filter(
    (file) => file.fieldname === "images"
  );

  let fileIndex = 0;

  // ===============================
  // Replace Images By Index
  // ===============================
  let replaceIndexes = req.body.replaceIndexes || [];

  if (typeof replaceIndexes === "string") {
    try {
      replaceIndexes = JSON.parse(replaceIndexes);
    } catch {
      replaceIndexes = [];
    }
  }

  if (
    Array.isArray(replaceIndexes) &&
    replaceIndexes.length > 0
  ) {
    for (const imageIndex of replaceIndexes) {
      const idx = Number(imageIndex);

      if (
        idx >= 0 &&
        idx < subCategory.images.length &&
        imageFiles[fileIndex]
      ) {
        // Delete old image
        await deleteObject(
          subCategory.images[idx].key
        );

        // Upload new image
        const file = imageFiles[fileIndex];

        const ext =
          path.extname(file.originalname) || ".jpg";

        const s3Key = `demo-images/${category.category.toLowerCase()}/${Date.now()}-${Math.random()
          .toString(36)
          .substring(7)}${ext}`;

        const { url, key } = await putObject(
          file,
          s3Key
        );

        // Replace at same index
        subCategory.images[idx] = {
          url,
          key,
        };

        fileIndex++;
      }
    }
  }

  // ===============================
  // Remove Images By Index
  // ===============================
  let removeIndexes = req.body.removeIndexes || [];

  if (typeof removeIndexes === "string") {
    try {
      removeIndexes = JSON.parse(removeIndexes);
    } catch {
      removeIndexes = [];
    }
  }

  if (
    Array.isArray(removeIndexes) &&
    removeIndexes.length > 0
  ) {
    removeIndexes
      .map(Number)
      .sort((a, b) => b - a);

    for (const idx of removeIndexes) {
      if (
        idx >= 0 &&
        idx < subCategory.images.length
      ) {
        await deleteObject(
          subCategory.images[idx].key
        );

        subCategory.images.splice(idx, 1);
      }
    }
  }

  // ===============================
  // Add Remaining Images
  // ===============================
  for (
    let i = fileIndex;
    i < imageFiles.length;
    i++
  ) {
    const file = imageFiles[i];

    const ext =
      path.extname(file.originalname) || ".jpg";

    const s3Key = `demo-images/${category.category.toLowerCase()}/${Date.now()}-${Math.random()
      .toString(36)
      .substring(7)}${ext}`;

    const { url, key } = await putObject(
      file,
      s3Key
    );

    subCategory.images.push({
      url,
      key,
    });
  }

  await category.save();

  return res.status(200).json(
    ApiResponse.success(
      subCategory,
      "Sub category updated successfully"
    )
  );
});


/**
 * 🗑️ Delete a sub category (and its S3 images + icon)
 */
const deleteSubCategory = asyncHandler(async (req, res) => {
  const { categoryId, subCategoryId } = req.params;

  const category = await DemoImage.findById(categoryId);
  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  const subCategory = category.subCategories.id(subCategoryId);
  if (!subCategory) {
    throw new ApiError(404, "Sub category not found");
  }

  // Delete icon from S3
  if (subCategory.icon && subCategory.icon.key) {
    await deleteObject(subCategory.icon.key);
  }

  // Delete all images from S3
  for (const img of subCategory.images) {
    await deleteObject(img.key);
  }

  // Remove sub category from array
  category.subCategories.pull(subCategoryId);
  await category.save();

  return res.status(200).json(ApiResponse.success(null, "Sub category deleted successfully"));
});

/**
 * 🔍 Get a single sub category with its images (PUBLIC)
 */
const getSubCategory = asyncHandler(async (req, res) => {
  const { categoryId, subCategoryId } = req.params;
  const { page = 1, limit = 20 } = req.query;

  const pageNum = Math.max(1, Number(page));
  const limitNum = Math.max(1, Number(limit));

  const category = await DemoImage.findById(categoryId).lean();

  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  const subCategory = (category.subCategories || []).find(
    (sc) => sc._id.toString() === subCategoryId
  );

  if (!subCategory) {
    throw new ApiError(404, "Sub category not found");
  }

  const allImages = subCategory.images || [];

  const totalImages = allImages.length;
  const totalPages = Math.ceil(totalImages / limitNum);
  const startIndex = (pageNum - 1) * limitNum;
  const endIndex = startIndex + limitNum;

  const paginatedImages = allImages.slice(startIndex, endIndex);

  subCategory.images = paginatedImages;

  return res.status(200).json(
    ApiResponse.success(
      {
        category: category.category,
        subCategory,
      },
      "Sub category fetched successfully",
      {
        page: pageNum,
        limit: limitNum,
        totalImages,
        totalPages,
        hasNextPage: pageNum < totalPages,
        hasPreviousPage: pageNum > 1,
      }
    )
  );
});

export {
  createCategory,
  getAllCategories,
  deleteCategory,
  addSubCategory,
  editSubCategory,
  deleteSubCategory,
  getSubCategory,
};
