import mongoose from "mongoose";
import { LandSell } from "../models/landsell.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { BuildingSale } from "../models/PropertySale.model.js";
import Flat from "../models/Flat.model.js";
import Building from "../models/Building.model.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { deleteObjectByUrl } from "../utils/Aws/deletObject.js";

const parseJSON = (value) => {
  try {
    return typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return undefined;
  }
}

const landsell = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Only Owner or Tenant
    if (!user || !["Owner", "Tenant"].includes(user.role)) {
      throw new ApiError(403, "Only Owners or Tenants can list land for sale");
    }

    let data = req.body;

    // ----------- SAFE NUMERIC CONVERSION -----------
    const numericFields = [
      "propertyLength",
      "propertyWidth",
      "totalAreaSqft",
      "pricePerSqft",
      "totalPrice"
    ];

    numericFields.forEach((f) => {
      const value = data[f];

      if (value === "" || value === undefined || value === null) {
        data[f] = null;
      } else {
        const num = Number(value);
        data[f] = isNaN(num) ? null : num;
      }
    });
    // ------------------------------------------------

    // Parse Nearby Landmarks
    if (data.nearbyLandmarks) {
      try {
        data.nearbyLandmarks =
          typeof data.nearbyLandmarks === "string"
            ? JSON.parse(data.nearbyLandmarks)
            : data.nearbyLandmarks;
      } catch (err) {
        throw new ApiError(400, "Invalid nearbyLandmarks format");
      }
    }

    // Handle S3 Images
    let propertyImages = [];
    if (req.s3Uploads?.propertyImages) {
      const imgs = req.s3Uploads.propertyImages;
      propertyImages = Array.isArray(imgs)
        ? imgs.map((i) => i.url)
        : [imgs.url];
    }

    // Create DB entry
    const land = await LandSell.create({
      ...data,
      listedBy: user._id,
      listedByRole: user.role,
      propertyImages,
    });

    return res
      .status(201)
      .json(ApiResponse.success(land, "Land listed for sale successfully"));
  } catch (err) {
    console.error("❌ Land Sell Error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to list land", err.message));
  }
});

// GET ALL LANDS LISTED BY USER
const getAllLands = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    const lands = await LandSell.find({ listedBy: user._id })
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json(ApiResponse.success(lands, "All lands fetched successfully"));
  } catch (err) {
    console.error("❌ Get All Lands Error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch lands", err.message));
  }
});
//    GET SINGLE LAND
const getSingleLand = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    const land = await LandSell.findById(id);

    if (!land) {
      return res.status(404).json(ApiResponse.error("Land not found"));
    }

    return res
      .status(200)
      .json(ApiResponse.success(land, "Land fetched successfully"));
  } catch (err) {
    console.error("❌ Get Single Land Error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch land", err.message));
  }
});
// UPDATE LAND
const updateLand = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    let land = await LandSell.findById(id);

    if (!land) {
      return res.status(404).json(ApiResponse.error("Land not found"));
    }

    let updateData = req.body;

    // Convert number fields
    ["propertyLength", "propertyWidth", "totalAreaSqft", "pricePerSqft", "totalPrice"]
      .forEach((field) => {
        if (updateData[field]) updateData[field] = Number(updateData[field]);
      });

    // Parse nearbyLandmarks JSON
    if (updateData.nearbyLandmarks) {
      try {
        updateData.nearbyLandmarks = JSON.parse(updateData.nearbyLandmarks);
      } catch {
        return res.status(400).json(ApiResponse.error("Invalid nearbyLandmarks JSON format"));
      }
    }

    // Images update (same pattern as toletFlat)
    // Get existing images
    const clearImages = req.body.clearImages === true || req.body.clearImages === "true";

    if (clearImages) {
      updateData.propertyImages = [];
      for (const imgUrl of land.propertyImages || []) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
    }
    // Check for images from S3 upload middleware
    else if (req.s3Uploads?.propertyImages) {
      const imgs = req.s3Uploads.propertyImages;
      const uploadedImages = Array.isArray(imgs)
        ? imgs.map((i) => i.url)
        : [imgs.url];
      // Append new images to existing (or replace if body has propertyImages)
      if (req.body.propertyImages !== undefined) {
        const keptImages = Array.isArray(req.body.propertyImages)
          ? req.body.propertyImages.filter(img => img && img.trim())
          : (req.body.propertyImages ? [req.body.propertyImages] : []);
        updateData.propertyImages = [...keptImages, ...uploadedImages];

        const keptImagesSet = new Set(keptImages);
        for (const imgUrl of land.propertyImages || []) {
          if (imgUrl && !keptImagesSet.has(imgUrl)) {
            await deleteObjectByUrl(imgUrl);
          }
        }
      } else {
        updateData.propertyImages = uploadedImages;
        // User didn't send propertyImages body, meaning they are replacing all.
        for (const imgUrl of land.propertyImages || []) {
          if (imgUrl) await deleteObjectByUrl(imgUrl);
        }
      }
    }
    // Check if images are passed in body (as URLs array for delete/reorder)
    else if (req.body.propertyImages !== undefined) {
      if (req.body.propertyImages === "" ||
        (Array.isArray(req.body.propertyImages) && req.body.propertyImages.length === 0)) {
        updateData.propertyImages = [];
        for (const imgUrl of land.propertyImages || []) {
          if (imgUrl) await deleteObjectByUrl(imgUrl);
        }
      } else {
        const images = Array.isArray(req.body.propertyImages)
          ? req.body.propertyImages
          : [req.body.propertyImages];
        updateData.propertyImages = images.filter(img => img && img.trim());

        const keptImagesSet = new Set(updateData.propertyImages);
        for (const imgUrl of land.propertyImages || []) {
          if (imgUrl && !keptImagesSet.has(imgUrl)) {
            await deleteObjectByUrl(imgUrl);
          }
        }
      }
    }

    land = await LandSell.findByIdAndUpdate(id, updateData, {
      new: true,
    });

    return res
      .status(200)
      .json(ApiResponse.success(land, "Land updated successfully"));
  } catch (err) {
    console.error("❌ Update Land Error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update land", err.message));
  }
});
// delete Land
const deleteLand = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    const land = await LandSell.findById(id);

    if (!land) {
      return res.status(404).json(ApiResponse.error("Land not found"));
    }

    if (land.propertyImages && Array.isArray(land.propertyImages)) {
      for (const imgUrl of land.propertyImages) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
    }

    await land.deleteOne();

    return res
      .status(200)
      .json(ApiResponse.success(null, "Land deleted successfully"));
  } catch (err) {
    console.error("❌ Delete Land Error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete land", err.message));
  }
});


// CREATE — POST
const createBuildingSale = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!["Owner", "Tenant"].includes(user.role))
      throw new ApiError(403, "Only Owner or Tenant can list buildings");

    let data = req.body;

    // Parse JSON incoming from multipart/form-data
    data.floorWiseFlats = parseJSON(data.floorWiseFlats);
    data.amenities = parseJSON(data.amenities);
    data.nearbyLandmarks = parseJSON(data.nearbyLandmarks);

    // Convert numeric fields safely
    const numericFields = [
      "totalFloors",
      "expectedPrice",
      "pricePerSqft",
      "monthlyMaintenanceCharge",
      "carpetAreaSqft",
      "builtUpAreaSqft",
      "propertyLengthFt",
      "propertyWidthFt",
    ];

    numericFields.forEach((f) => {
      const value = data[f];

      // If empty, undefined, null → save as null
      if (value === "" || value === undefined || value === null) {
        data[f] = null;
      } else {
        const num = Number(value);
        data[f] = isNaN(num) ? null : num;
      }
    });

    // Handle S3 images
    let propertyImages = [];
    if (req.s3Uploads?.propertyImages) {
      const imgs = req.s3Uploads.propertyImages;
      propertyImages = Array.isArray(imgs)
        ? imgs.map((i) => i.url)
        : [imgs.url];
    }

    // Create DB entry
    const buildingSale = await BuildingSale.create({
      ...data,
      listedBy: user._id,
      listedByRole: user.role,
      propertyImages,
      ownerName: data.ownerName || null,
      ownerPhone: data.ownerPhone || null,
    });

    return res.status(201).json(
      ApiResponse.success(
        { buildingSale },
        "Building listed for sale successfully"
      )
    );
  } catch (error) {
    console.error("❌ Building Sale Error:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to list building", error.message));
  }
});


// GET ALL — GET
const getAllBuildingSales = asyncHandler(async (req, res) => {
  const user = req.user;

  const list = await BuildingSale.find({ listedBy: user._id }).sort({
    createdAt: -1,
  });

  return res
    .status(200)
    .json(ApiResponse.success(list, "Building sale list fetched"));
});

// GET SINGLE — GET
const getSingleBuildingSale = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json(ApiResponse.error("Invalid building ID"));
  }

  const record = await BuildingSale.findById(id);

  if (!record)
    return res.status(404).json(ApiResponse.error("Building not found"));

  return res
    .status(200)
    .json(ApiResponse.success(record, "Building fetched"));
});

// UPDATE — PATCH
const updateBuildingSale = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id))
      return res.status(400).json(ApiResponse.error("Invalid building ID"));

    let data = req.body;

    // Parse JSON fields
    data.floorWiseFlats = parseJSON(data.floorWiseFlats);
    data.amenities = parseJSON(data.amenities);
    data.nearbyLandmarks = parseJSON(data.nearbyLandmarks);

    // Convert numbers
    [
      "totalFloors",
      "expectedPrice",
      "pricePerSqft",
      "monthlyMaintenanceCharge",
      "carpetAreaSqft",
      "builtUpAreaSqft",
      "propertyLengthFt",
      "propertyWidthFt",
    ].forEach((f) => {
      if (data[f]) data[f] = Number(data[f]);
    });

    const buildingSale = await BuildingSale.findById(id);
    if (!buildingSale) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Image update (same pattern as toletFlat)
    const clearImages = req.body.clearImages === true || req.body.clearImages === "true";

    if (clearImages) {
      data.propertyImages = [];
      for (const imgUrl of buildingSale.propertyImages || []) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
    }
    // Check for images from S3 upload middleware
    else if (req.s3Uploads?.propertyImages) {
      const imgs = req.s3Uploads.propertyImages;
      const uploadedImages = Array.isArray(imgs)
        ? imgs.map((i) => i.url)
        : [imgs.url];
      
      // Append new images to existing (or replace if body has propertyImages)
      if (req.body.propertyImages !== undefined) {
        const keptImages = Array.isArray(req.body.propertyImages)
          ? req.body.propertyImages.filter(img => img && img.trim())
          : (req.body.propertyImages ? [req.body.propertyImages] : []);
        data.propertyImages = [...keptImages, ...uploadedImages];

        const keptImagesSet = new Set(keptImages);
        for (const imgUrl of buildingSale.propertyImages || []) {
          if (imgUrl && !keptImagesSet.has(imgUrl)) {
            await deleteObjectByUrl(imgUrl);
          }
        }
      } else {
        data.propertyImages = uploadedImages;
        for (const imgUrl of buildingSale.propertyImages || []) {
          if (imgUrl) await deleteObjectByUrl(imgUrl);
        }
      }
    }
    // Check if images are passed in body (as URLs array for delete/reorder)
    else if (req.body.propertyImages !== undefined) {
      if (req.body.propertyImages === "" ||
        (Array.isArray(req.body.propertyImages) && req.body.propertyImages.length === 0)) {
        data.propertyImages = [];
        for (const imgUrl of buildingSale.propertyImages || []) {
          if (imgUrl) await deleteObjectByUrl(imgUrl);
        }
      } else {
        const images = Array.isArray(req.body.propertyImages)
          ? req.body.propertyImages
          : [req.body.propertyImages];
        data.propertyImages = images.filter(img => img && img.trim());

        const keptImagesSet = new Set(data.propertyImages);
        for (const imgUrl of buildingSale.propertyImages || []) {
          if (imgUrl && !keptImagesSet.has(imgUrl)) {
            await deleteObjectByUrl(imgUrl);
          }
        }
      }
    }

    const updated = await BuildingSale.findByIdAndUpdate(id, data, {
      new: true,
    });

    return res
      .status(200)
      .json(ApiResponse.success(updated, "Building updated successfully"));
  } catch (error) {
    return res
      .status(500)
      .json(ApiResponse.error("Update failed", error.message));
  }
});

// DELETE — DELETE
const deleteBuildingSale = asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id))
    return res.status(400).json(ApiResponse.error("Invalid building ID"));

  const buildingSale = await BuildingSale.findById(id);
  if (!buildingSale) {
    return res.status(404).json(ApiResponse.error("Building not found"));
  }

  if (buildingSale.propertyImages && Array.isArray(buildingSale.propertyImages)) {
    for (const imgUrl of buildingSale.propertyImages) {
      if (imgUrl) await deleteObjectByUrl(imgUrl);
    }
  }

  await buildingSale.deleteOne();

  return res
    .status(200)
    .json(ApiResponse.success(null, "Building deleted successfully"));
});

const all = asyncHandler(async (req, res) => {
  const user = req.user;

  // Allow Owner, Tenant, Admin
  const allowedRoles = ["Owner", "Tenant", "Admin"];

  if (!user || !allowedRoles.includes(user.role)) {
    return res
      .status(403)
      .json(ApiResponse.error("Access denied. Only Owner, Tenant or Admin allowed."));
  }

  // Fetch ALL building sales from all users
  const buildingSales = await BuildingSale.find().sort({ createdAt: -1 });

  // Fetch ALL land sales from all users
  const landSales = await LandSell.find().sort({ createdAt: -1 });

  return res.status(200).json(
    ApiResponse.success(
      {
        buildingSales,
        landSales,
      },
      "All building & land sale listings fetched successfully"
    )
  );
});

// GET all properties with distance calculation and pagination
const allWithDistance = asyncHandler(async (req, res) => {
  const user = req.user;

  // Allow Owner, Tenant, Admin
  const allowedRoles = ["Owner", "Tenant", "Admin"];

  if (!user || !allowedRoles.includes(user.role)) {
    return res
      .status(403)
      .json(ApiResponse.error("Access denied. Only Owner, Tenant or Admin allowed."));
  }

  // Parse query parameters
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;
  const search = req.query.search?.trim() || "";
  const sortBy = req.query.sortBy?.trim() || "createdAt";
  const sortOrder = req.query.sortOrder === "asc" ? 1 : -1;

  // Location from query params (optional) for distance calculation
  const latitude = parseFloat(req.query.latitude) || null;
  const longitude = parseFloat(req.query.longitude) || null;

  // Common filters
  const city = req.query.city?.trim() || "";
  const state = req.query.state?.trim() || "";
  const listingType = req.query.listingType?.trim() || "All"; // "All", "Land", "Building"

  // ===== LAND SALE FILTERS =====
  const landPropertyType = req.query.landPropertyType?.trim() || "";
  const landMinPrice = parseInt(req.query.landMinPrice) || null;
  const landMaxPrice = parseInt(req.query.landMaxPrice) || null;
  const landMinArea = parseInt(req.query.landMinArea) || null;
  const landMaxArea = parseInt(req.query.landMaxArea) || null;
  const landDirection = req.query.landDirection?.trim() || "";
  const landStatus = req.query.landStatus?.trim() || "";
  const landMinLength = parseInt(req.query.landMinLength) || null;
  const landMaxLength = parseInt(req.query.landMaxLength) || null;
  const landMinWidth = parseInt(req.query.landMinWidth) || null;
  const landMaxWidth = parseInt(req.query.landMaxWidth) || null;
  const landMinPricePerSqft = parseInt(req.query.landMinPricePerSqft) || null;
  const landMaxPricePerSqft = parseInt(req.query.landMaxPricePerSqft) || null;
  const landListedByRole = req.query.landListedByRole?.trim() || "";

  // ===== BUILDING SALE FILTERS =====
  const buildingPropertyType = req.query.buildingPropertyType?.trim() || "";
  const buildingMinPrice = parseInt(req.query.buildingMinPrice) || null;
  const buildingMaxPrice = parseInt(req.query.buildingMaxPrice) || null;
  const buildingFurnishing = req.query.buildingFurnishing?.trim() || "";
  const buildingDirection = req.query.buildingDirection?.trim() || "";
  const buildingStatus = req.query.buildingStatus?.trim() || "";
  const buildingMinCarpetArea = parseInt(req.query.buildingMinCarpetArea) || null;
  const buildingMaxCarpetArea = parseInt(req.query.buildingMaxCarpetArea) || null;
  const buildingMinBuiltUpArea = parseInt(req.query.buildingMinBuiltUpArea) || null;
  const buildingMaxBuiltUpArea = parseInt(req.query.buildingMaxBuiltUpArea) || null;
  const buildingMinLength = parseInt(req.query.buildingMinLength) || null;
  const buildingMaxLength = parseInt(req.query.buildingMaxLength) || null;
  const buildingMinWidth = parseInt(req.query.buildingMinWidth) || null;
  const buildingMaxWidth = parseInt(req.query.buildingMaxWidth) || null;
  const buildingListedByRole = req.query.buildingListedByRole?.trim() || "";

  // Building Amenities filters (10 supported by PropertySale model)
  const amenityGatedSecurity = req.query.amenityGatedSecurity === "true";
  const amenityLift = req.query.amenityLift === "true";
  const amenityPowerBackup = req.query.amenityPowerBackup === "true";
  const amenityParking = req.query.amenityParking === "true";
  const amenityGarden = req.query.amenityGarden === "true";
  const amenityPlayArea = req.query.amenityPlayArea === "true";
  const amenityGym = req.query.amenityGym === "true";
  const amenitySwimmingPool = req.query.amenitySwimmingPool === "true";
  const amenityClubHouse = req.query.amenityClubHouse === "true";
  const amenitySportsFacility = req.query.amenitySportsFacility === "true";

  // Haversine formula to calculate distance in km
  const calculateDistance = (lat1, lon1, lat2, lon2) => {
    if (!lat1 || !lon1 || !lat2 || !lon2) return null;

    const toRad = (value) => (value * Math.PI) / 180;
    const R = 6371; // Earth's radius in km

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c * 100) / 100; // Round to 2 decimal places
  };

  // Parse location string "lat,lon" to coordinates
  const parseLocation = (locationStr) => {
    if (!locationStr || typeof locationStr !== "string") return null;
    const parts = locationStr.split(",").map((s) => parseFloat(s.trim()));
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return { latitude: parts[0], longitude: parts[1] };
    }
    return null;
  };

  // ===== BUILD BUILDING SALE QUERY =====
  let buildingSearchFilter = {};

  // Search filter
  if (search) {
    buildingSearchFilter.$or = [
      { buildingName: { $regex: search, $options: "i" } },
      { city: { $regex: search, $options: "i" } },
      { state: { $regex: search, $options: "i" } },
      { address: { $regex: search, $options: "i" } },
      { pinCode: { $regex: search, $options: "i" } },
      { ownerName: { $regex: search, $options: "i" } },
    ];
  }

  // Location filters
  if (city) buildingSearchFilter.city = { $regex: city, $options: "i" };
  if (state) buildingSearchFilter.state = { $regex: state, $options: "i" };

  // Property type filter
  if (buildingPropertyType) buildingSearchFilter.propertyType = buildingPropertyType;

  // Price range filter
  if (buildingMinPrice || buildingMaxPrice) {
    buildingSearchFilter.expectedPrice = {};
    if (buildingMinPrice) buildingSearchFilter.expectedPrice.$gte = buildingMinPrice;
    if (buildingMaxPrice) buildingSearchFilter.expectedPrice.$lte = buildingMaxPrice;
  }

  // Furnishing filter
  if (buildingFurnishing) buildingSearchFilter.furnishing = buildingFurnishing;

  // Direction filter
  if (buildingDirection) buildingSearchFilter.propertyDirection = buildingDirection;

  // Status filter
  if (buildingStatus) buildingSearchFilter.propertyStatus = buildingStatus;

  // Carpet area filter
  if (buildingMinCarpetArea || buildingMaxCarpetArea) {
    buildingSearchFilter.carpetAreaSqft = {};
    if (buildingMinCarpetArea) buildingSearchFilter.carpetAreaSqft.$gte = buildingMinCarpetArea;
    if (buildingMaxCarpetArea) buildingSearchFilter.carpetAreaSqft.$lte = buildingMaxCarpetArea;
  }

  // Built up area filter
  if (buildingMinBuiltUpArea || buildingMaxBuiltUpArea) {
    buildingSearchFilter.builtUpAreaSqft = {};
    if (buildingMinBuiltUpArea) buildingSearchFilter.builtUpAreaSqft.$gte = buildingMinBuiltUpArea;
    if (buildingMaxBuiltUpArea) buildingSearchFilter.builtUpAreaSqft.$lte = buildingMaxBuiltUpArea;
  }

  // Property length filter
  if (buildingMinLength || buildingMaxLength) {
    buildingSearchFilter.propertyLengthFt = {};
    if (buildingMinLength) buildingSearchFilter.propertyLengthFt.$gte = buildingMinLength;
    if (buildingMaxLength) buildingSearchFilter.propertyLengthFt.$lte = buildingMaxLength;
  }

  // Property width filter
  if (buildingMinWidth || buildingMaxWidth) {
    buildingSearchFilter.propertyWidthFt = {};
    if (buildingMinWidth) buildingSearchFilter.propertyWidthFt.$gte = buildingMinWidth;
    if (buildingMaxWidth) buildingSearchFilter.propertyWidthFt.$lte = buildingMaxWidth;
  }

  // Listed by role filter
  if (buildingListedByRole) buildingSearchFilter.listedByRole = buildingListedByRole;

  // Amenities filters (10 supported)
  if (amenityGatedSecurity) buildingSearchFilter["amenities.gatedSecurity"] = true;
  if (amenityLift) buildingSearchFilter["amenities.lift"] = true;
  if (amenityPowerBackup) buildingSearchFilter["amenities.powerBackup"] = true;
  if (amenityParking) buildingSearchFilter["amenities.parking"] = true;
  if (amenityGarden) buildingSearchFilter["amenities.garden"] = true;
  if (amenityPlayArea) buildingSearchFilter["amenities.playArea"] = true;
  if (amenityGym) buildingSearchFilter["amenities.gym"] = true;
  if (amenitySwimmingPool) buildingSearchFilter["amenities.swimmingPool"] = true;
  if (amenityClubHouse) buildingSearchFilter["amenities.clubHouse"] = true;
  if (amenitySportsFacility) buildingSearchFilter["amenities.sportsFacility"] = true;

  // ===== BUILD LAND SALE QUERY =====
  let landSearchFilter = {};

  // Search filter
  if (search) {
    landSearchFilter.$or = [
      { propertyName: { $regex: search, $options: "i" } },
      { city: { $regex: search, $options: "i" } },
      { state: { $regex: search, $options: "i" } },
      { address: { $regex: search, $options: "i" } },
      { pinCode: { $regex: search, $options: "i" } },
      { ownerName: { $regex: search, $options: "i" } },
    ];
  }

  // Location filters
  if (city) landSearchFilter.city = { $regex: city, $options: "i" };
  if (state) landSearchFilter.state = { $regex: state, $options: "i" };

  // Property type filter
  if (landPropertyType) landSearchFilter.propertyType = landPropertyType;

  // Price range filter
  if (landMinPrice || landMaxPrice) {
    landSearchFilter.totalPrice = {};
    if (landMinPrice) landSearchFilter.totalPrice.$gte = landMinPrice;
    if (landMaxPrice) landSearchFilter.totalPrice.$lte = landMaxPrice;
  }

  // Area range filter
  if (landMinArea || landMaxArea) {
    landSearchFilter.totalAreaSqft = {};
    if (landMinArea) landSearchFilter.totalAreaSqft.$gte = landMinArea;
    if (landMaxArea) landSearchFilter.totalAreaSqft.$lte = landMaxArea;
  }

  // Direction filter
  if (landDirection) landSearchFilter.propertyDirection = landDirection;

  // Status filter
  if (landStatus) landSearchFilter.propertyStatus = landStatus;

  // Property length filter
  if (landMinLength || landMaxLength) {
    landSearchFilter.propertyLength = {};
    if (landMinLength) landSearchFilter.propertyLength.$gte = landMinLength;
    if (landMaxLength) landSearchFilter.propertyLength.$lte = landMaxLength;
  }

  // Property width filter
  if (landMinWidth || landMaxWidth) {
    landSearchFilter.propertyWidth = {};
    if (landMinWidth) landSearchFilter.propertyWidth.$gte = landMinWidth;
    if (landMaxWidth) landSearchFilter.propertyWidth.$lte = landMaxWidth;
  }

  // Price per sqft filter
  if (landMinPricePerSqft || landMaxPricePerSqft) {
    landSearchFilter.pricePerSqft = {};
    if (landMinPricePerSqft) landSearchFilter.pricePerSqft.$gte = landMinPricePerSqft;
    if (landMaxPricePerSqft) landSearchFilter.pricePerSqft.$lte = landMaxPricePerSqft;
  }

  // Listed by role filter
  if (landListedByRole) landSearchFilter.listedByRole = landListedByRole;

  // ===== SORTING =====
  const sortOptions = {};
  const validSortFields = ["totalPrice", "expectedPrice", "totalAreaSqft", "createdAt", "updatedAt", "listedDate"];
  sortOptions[validSortFields.includes(sortBy) ? sortBy : "createdAt"] = sortOrder;

  // ===== DATA FETCHING =====
  let buildingSales = [];
  let landSales = [];
  let totalBuildings = 0;
  let totalLands = 0;

  // Fetch Building Sales if requested
  if (listingType === "All" || listingType === "Building") {
    [totalBuildings, buildingSales] = await Promise.all([
      BuildingSale.countDocuments(buildingSearchFilter),
      BuildingSale.find(buildingSearchFilter)
        .sort(sortOptions)
        .skip(skip)
        .limit(limit)
        .lean()
    ]);

    // Parse location and calculate distance for buildings
    buildingSales = buildingSales.map((property) => {
      const coords = parseLocation(property.location);
      let distanceKm = null;

      if (latitude && longitude && coords) {
        distanceKm = calculateDistance(latitude, longitude, coords.latitude, coords.longitude);
      }

      const createdByMe = property.listedBy?.toString() === user._id.toString();

      return {
        ...property,
        type: "Building Sale",
        distanceKm,
        createdByMe,
        // Use existing ownerName/ownerPhone fields (not a reference to Owner model)
      };
    });
  }

  // Fetch Land Sales if requested
  if (listingType === "All" || listingType === "Land") {
    [totalLands, landSales] = await Promise.all([
      LandSell.countDocuments(landSearchFilter),
      LandSell.find(landSearchFilter)
        .sort(sortOptions)
        .skip(skip)
        .limit(limit)
        .lean()
    ]);

    // Parse location and calculate distance for lands
    landSales = landSales.map((property) => {
      const coords = parseLocation(property.location);
      let distanceKm = null;

      if (latitude && longitude && coords) {
        distanceKm = calculateDistance(latitude, longitude, coords.latitude, coords.longitude);
      }

      const createdByMe = property.listedBy?.toString() === user._id.toString();

      return {
        ...property,
        type: "Land Sale",
        distanceKm,
        createdByMe,
        // Use existing ownerName/ownerPhone fields (not a reference to Owner model)
      };
    });
  }

  // ===== RESPONSE =====
  return res.status(200).json(
    ApiResponse.success(
      {
        listingType,
        totalBuildings,
        totalLands,
        buildingSales,
        landSales,
        // Combined list for convenience (optional)
        allProperties: [...buildingSales, ...landSales].sort((a, b) => {
          // Sort mixed results by createdAt desc if default sort
          if (sortBy === "createdAt") {
            return new Date(b.createdAt) - new Date(a.createdAt);
          }
          return 0;
        })
      },
      "Properties fetched successfully",
      {
        pagination: {
          page,
          limit,
          totalPages: Math.max(
            Math.ceil(totalBuildings / limit),
            Math.ceil(totalLands / limit)
          ), // Approximation for independent pagination lists
          totalItems: totalBuildings + totalLands,
        },
        appliedFilters: {
          search: search || null,
          city: city || null,
          state: state || null,
          listingType,
          sortBy,
          sortOrder: sortOrder === 1 ? "asc" : "desc",
          // Land filters
          landPropertyType: landPropertyType || null,
          landMinPrice: landMinPrice || null,
          landMaxPrice: landMaxPrice || null,
          landMinArea: landMinArea || null,
          landMaxArea: landMaxArea || null,
          landDirection: landDirection || null,
          landStatus: landStatus || null,
          landMinLength: landMinLength || null,
          landMaxLength: landMaxLength || null,
          landMinWidth: landMinWidth || null,
          landMaxWidth: landMaxWidth || null,
          landMinPricePerSqft: landMinPricePerSqft || null,
          landMaxPricePerSqft: landMaxPricePerSqft || null,
          landListedByRole: landListedByRole || null,
          // Building filters
          buildingPropertyType: buildingPropertyType || null,
          buildingMinPrice: buildingMinPrice || null,
          buildingMaxPrice: buildingMaxPrice || null,
          buildingFurnishing: buildingFurnishing || null,
          buildingDirection: buildingDirection || null,
          buildingStatus: buildingStatus || null,
          buildingMinCarpetArea: buildingMinCarpetArea || null,
          buildingMaxCarpetArea: buildingMaxCarpetArea || null,
          buildingMinBuiltUpArea: buildingMinBuiltUpArea || null,
          buildingMaxBuiltUpArea: buildingMaxBuiltUpArea || null,
          buildingMinLength: buildingMinLength || null,
          buildingMaxLength: buildingMaxLength || null,
          buildingMinWidth: buildingMinWidth || null,
          buildingMaxWidth: buildingMaxWidth || null,
          buildingListedByRole: buildingListedByRole || null,
          // Amenities filters (10 supported)
          amenityGatedSecurity: amenityGatedSecurity || null,
          amenityLift: amenityLift || null,
          amenityPowerBackup: amenityPowerBackup || null,
          amenityParking: amenityParking || null,
          amenityGarden: amenityGarden || null,
          amenityPlayArea: amenityPlayArea || null,
          amenityGym: amenityGym || null,
          amenitySwimmingPool: amenitySwimmingPool || null,
          amenityClubHouse: amenityClubHouse || null,
          amenitySportsFacility: amenitySportsFacility || null,
        }
      }
    )
  );
});

const getPropertyTypes = asyncHandler(async (req, res) => {
  const propertyTypes =
    BuildingSale.schema.path("floorWiseFlats").schema.path("flatType").enumValues;

  return res
    .status(200)
    .json(
      ApiResponse.success(
        { propertyTypes },
        "Property types fetched successfully"
      )
    );
});

const getPropertyDirections = asyncHandler(async (req, res) => {
  const directions = BuildingSale.schema.path("propertyDirection").enumValues;

  return res.status(200).json(
    ApiResponse.success(
      { directions },
      "Property directions fetched successfully"
    )
  );
});

const getNearbyLandmarkTypes = asyncHandler(async (req, res) => {
  const typesEnum =
    BuildingSale.schema.obj.nearbyLandmarks[0].type.enum;

  return res.status(200).json(
    ApiResponse.success(
      { types: typesEnum },
      "Nearby landmark types fetched successfully"
    )
  );
});

const getNearbyDistanceUnits = asyncHandler(async (req, res) => {
  const unitsEnum =
    BuildingSale.schema.obj.nearbyLandmarks[0].distanceUnit.enum;

  return res.status(200).json(
    ApiResponse.success(
      { units: unitsEnum },
      "Nearby landmark distance units fetched successfully"
    )
  );
});

const getFurnishingTypes = asyncHandler(async (req, res) => {
  const furnishingEnum = BuildingSale.schema.obj.furnishing.enum;

  return res.status(200).json(
    ApiResponse.success(
      { furnishing: furnishingEnum },
      "Furnishing types fetched successfully"
    )
  );
});

const getProperty = asyncHandler(async (req, res) => {
  // Fetch unique propertyType values
  const types = LandSell.schema.path("propertyType").enumValues;

  return res.status(200).json({
    success: true,
    message: "Property types fetched successfully",
    data: types,
  });
});

const getPropertyById = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    // Validate Mongo ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json(ApiResponse.error("Invalid property ID"));
    }

    // Get user location from query params (optional)
    const latitude = parseFloat(req.query.latitude) || null;
    const longitude = parseFloat(req.query.longitude) || null;

    // Haversine formula to calculate distance in km
    const calculateDistance = (lat1, lon1, lat2, lon2) => {
      if (!lat1 || !lon1 || !lat2 || !lon2) return null;

      const toRad = (value) => (value * Math.PI) / 180;
      const R = 6371; // Earth's radius in km

      const dLat = toRad(lat2 - lat1);
      const dLon = toRad(lon2 - lon1);

      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);

      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return Math.round(R * c * 100) / 100; // Round to 2 decimal places
    };

    // Parse location string "lat,lon" to coordinates
    const parseLocation = (locationStr) => {
      if (!locationStr || typeof locationStr !== "string") return null;
      const parts = locationStr.split(",").map((s) => parseFloat(s.trim()));
      if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        return { latitude: parts[0], longitude: parts[1] };
      }
      return null;
    };

    // 🔍 Try to find as LandSell
    let property = await LandSell.findById(id);

    if (property) {
      const propertyObj = property.toObject();
      const coords = parseLocation(propertyObj.location);
      let distanceKm = null;

      if (latitude && longitude && coords) {
        distanceKm = calculateDistance(
          latitude,
          longitude,
          coords.latitude,
          coords.longitude
        );
      }

      return res.status(200).json(
        ApiResponse.success(
          {
            ...propertyObj,
            type: "land",
            distanceKm,
          },
          "Land details fetched successfully"
        )
      );
    }

    // 🔍 Try to find as BuildingSale
    property = await BuildingSale.findById(id);

    if (property) {
      const propertyObj = property.toObject();
      const coords = parseLocation(propertyObj.location);
      let distanceKm = null;

      if (latitude && longitude && coords) {
        distanceKm = calculateDistance(
          latitude,
          longitude,
          coords.latitude,
          coords.longitude
        );
      }

      return res.status(200).json(
        ApiResponse.success(
          {
            ...propertyObj,
            type: "building",
            distanceKm,
          },
          "Building sale details fetched successfully"
        )
      );
    }

    // ❌ If no property found
    return res
      .status(404)
      .json(ApiResponse.error("Property not found with this ID"));
  } catch (error) {
    console.error("❌ Error fetching property:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch property", error.message));
  }
});



// const getPropertyById = asyncHandler(async (req, res) => {
//   try {
//     const { id } = req.params;

//     // Validate Mongo ID
//     if (!mongoose.Types.ObjectId.isValid(id)) {
//       return res.status(400).json(ApiResponse.error("Invalid property ID"));
//     }

//     // Try to find as LandSell
//     let property = await LandSell.findById(id);

//     if (property) {
//       return res
//         .status(200)
//         .json(ApiResponse.success(property, "Land details fetched successfully"));
//     }

//     // Try to find as BuildingSale
//     property = await BuildingSale.findById(id);

//     if (property) {
//       return res
//         .status(200)
//         .json(
//           ApiResponse.success(property, "Building sale details fetched successfully")
//         );
//     }

//     // If neither model has the ID
//     return res
//       .status(404)
//       .json(ApiResponse.error("Property not found with this ID"));
//   } catch (error) {
//     console.error("❌ Error fetching property:", error);
//     return res
//       .status(500)
//       .json(ApiResponse.error("Failed to fetch property", error.message));
//   }
// });


/**
 * 🏠 GET MY LISTED PROPERTIES (Buildings & Land for Sale) login user
 */
const getMyListedProperties = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || !["Owner", "Manager", "Tenant"].includes(user.role)) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied."));
    }

    // Pagination
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    // Search filter
    const search = req.query.search ? req.query.search.trim() : "";
    const propertyType = req.query.propertyType || null; // building or land
    const status = req.query.status || null; // Available, Under Offer, Sold

    // Build building query
    const buildingQuery = { listedBy: user._id };
    const landQuery = { listedBy: user._id };

    if (search) {
      buildingQuery.$or = [
        { buildingName: { $regex: search, $options: "i" } },
        { city: { $regex: search, $options: "i" } },
        { address: { $regex: search, $options: "i" } },
      ];
      landQuery.$or = [
        { propertyName: { $regex: search, $options: "i" } },
        { city: { $regex: search, $options: "i" } },
        { address: { $regex: search, $options: "i" } },
      ];
    }

    if (status) {
      buildingQuery.propertyStatus = status;
      landQuery.propertyStatus = status;
    }

    // Get counts
    const totalBuildings = propertyType === "land" ? 0 : await BuildingSale.countDocuments(buildingQuery);
    const totalLands = propertyType === "building" ? 0 : await LandSell.countDocuments(landQuery);

    // Fetch building sales
    const buildingSales = propertyType === "land" ? [] : await BuildingSale.find(buildingQuery)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    // Fetch land sales
    const landSales = propertyType === "building" ? [] : await LandSell.find(landQuery)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    // Format building sales
    const formattedBuildings = buildingSales.map(building => ({
      _id: building._id,
      type: "building",
      propertyName: building.buildingName,
      propertyType: building.propertyType,
      expectedPrice: building.expectedPrice,
      pricePerSqft: building.pricePerSqft,
      totalFloors: building.totalFloors,
      address: building.address,
      city: building.city,
      state: building.state,
      pinCode: building.pinCode,
      location: building.location,
      furnishing: building.furnishing,
      amenities: building.amenities,
      propertyImages: building.propertyImages || [],
      propertyStatus: building.propertyStatus,
      listedDate: building.listedDate,
      lastUpdated: building.lastUpdated,
      createdAt: building.createdAt,
      // ✅ NEW FIELDS ADDED (not changing existing ones)
      monthlyMaintenanceCharge: building.monthlyMaintenanceCharge || null,
      floorWiseFlats: building.floorWiseFlats || [],
      carpetAreaSqft: building.carpetAreaSqft || null,
      builtUpAreaSqft: building.builtUpAreaSqft || null,
      propertyLengthFt: building.propertyLengthFt || null,
      propertyWidthFt: building.propertyWidthFt || null,
      propertyDirection: building.propertyDirection || null,
      nearbyLandmarks: building.nearbyLandmarks || [],
      additionalDetails: building.additionalDetails || "",
      ownerName: building.ownerName || "",
      ownerPhone: building.ownerPhone || "",
    }));

    // Format land sales
    const formattedLands = landSales.map(land => ({
      _id: land._id,
      type: "land",
      propertyName: land.propertyName,
      propertyType: land.propertyType,
      totalPrice: land.totalPrice,
      pricePerSqft: land.pricePerSqft,
      totalAreaSqft: land.totalAreaSqft,
      propertyLength: land.propertyLength,
      propertyWidth: land.propertyWidth,
      address: land.address,
      city: land.city,
      state: land.state,
      pinCode: land.pinCode,
      location: land.location,
      propertyDirection: land.propertyDirection,
      propertyImages: land.propertyImages || [],
      propertyStatus: land.propertyStatus,
      listedDate: land.listedDate,
      lastUpdated: land.lastUpdated,
      createdAt: land.createdAt,
      // ✅ NEW FIELDS ADDED (not changing existing ones)
      nearbyLandmarks: land.nearbyLandmarks || [],
      additionalDetails: land.additionalDetails || "",
      ownerName: land.ownerName || "",
      ownerPhone: land.ownerPhone || "",
    }));

    return res.status(200).json(
      ApiResponse.success(
        {
          summary: {
            totalBuildings,
            totalLands,
            totalProperties: totalBuildings + totalLands,
          },
          buildings: formattedBuildings,
          lands: formattedLands,
        },
        "Your listed properties retrieved successfully",
        {
          pagination: {
            page,
            limit,
            totalBuildings,
            totalLands,
            totalBuildingPages: Math.ceil(totalBuildings / limit),
            totalLandPages: Math.ceil(totalLands / limit),
          },
        }
      )
    );

  } catch (error) {
    console.error("❌ Error fetching my listed properties:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch listed properties", error.message));
  }
});

/**
 * @desc    Get all properties for Owner (ToLet from other owners + All Building/Land Sales)
 * @route   GET /api/sell/all-for-owner
 * @access  Owner
 * 
 * Query Params:
 * - Common: search, page, limit, latitude, longitude, city, state, sortBy, sortOrder
 * - ToLet: flatType, minRent, maxRent, ownerName, managerName
 * - Land: landPropertyType, landMinPrice, landMaxPrice, landMinArea, landMaxArea, landDirection, landStatus
 * - Building: buildingPropertyType, buildingMinPrice, buildingMaxPrice, buildingFurnishing, buildingDirection, buildingStatus
 */
const getAllPropertiesForOwner = asyncHandler(async (req, res) => {
  const user = req.user;

  // Only allow Owner
  if (!user || user.role !== "Owner") {
    return res
      .status(403)
      .json(ApiResponse.error("Access denied. Only Owners can access this."));
  }

  // ===== PARSE COMMON QUERY PARAMETERS =====
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;
  const search = req.query.search?.trim() || "";
  const city = req.query.city?.trim() || "";
  const state = req.query.state?.trim() || "";
  const sortBy = req.query.sortBy || "createdAt";
  const sortOrder = req.query.sortOrder === "asc" ? 1 : -1;

  // Location from query params (optional)
  const latitude = parseFloat(req.query.latitude) || null;
  const longitude = parseFloat(req.query.longitude) || null;

  // ===== TOLET FLAT FILTERS =====
  const flatType = req.query.flatType?.trim() || "";
  const minRent = parseInt(req.query.minRent) || null;
  const maxRent = parseInt(req.query.maxRent) || null;
  const ownerName = req.query.ownerName?.trim() || "";
  const managerName = req.query.managerName?.trim() || "";

  // Preferences filters
  const preferenceVegetarian = req.query.preferenceVegetarian === "true";
  const preferenceNonVegetarian = req.query.preferenceNonVegetarian === "true";
  const preferenceVegan = req.query.preferenceVegan === "true";
  const preferenceBachelor = req.query.preferenceBachelor === "true";
  const preferenceFamily = req.query.preferenceFamily === "true";

  // Building Amenities filters (all 21)
  const amenityGatedSecurity = req.query.amenityGatedSecurity === "true";
  const amenityLift = req.query.amenityLift === "true";
  const amenityPowerBackup = req.query.amenityPowerBackup === "true";
  const amenityCarParking = req.query.amenityCarParking === "true";
  const amenityBikeParking = req.query.amenityBikeParking === "true";
  const amenityWater24x7 = req.query.amenityWater24x7 === "true";
  const amenityCCTV = req.query.amenityCCTV === "true";
  const amenityWasteDisposal = req.query.amenityWasteDisposal === "true";
  const amenityMaintenanceStaff = req.query.amenityMaintenanceStaff === "true";
  const amenitySolarHeater = req.query.amenitySolarHeater === "true";
  const amenitySolarPanel = req.query.amenitySolarPanel === "true";
  const amenityRainWaterHarvesting = req.query.amenityRainWaterHarvesting === "true";
  const amenityKidsPlayArea = req.query.amenityKidsPlayArea === "true";
  const amenityPetFriendly = req.query.amenityPetFriendly === "true";
  const amenityGym = req.query.amenityGym === "true";
  const amenityGarden = req.query.amenityGarden === "true";
  const amenityCommunityHall = req.query.amenityCommunityHall === "true";
  const amenityVisitorParking = req.query.amenityVisitorParking === "true";
  const amenityHospitalNearby = req.query.amenityHospitalNearby === "true";
  const amenityMarketNearby = req.query.amenityMarketNearby === "true";
  const amenitySchoolNearby = req.query.amenitySchoolNearby === "true";

  // ===== LAND SALE FILTERS =====
  const landPropertyType = req.query.landPropertyType?.trim() || "";
  const landMinPrice = parseInt(req.query.landMinPrice) || null;
  const landMaxPrice = parseInt(req.query.landMaxPrice) || null;
  const landMinArea = parseInt(req.query.landMinArea) || null;
  const landMaxArea = parseInt(req.query.landMaxArea) || null;
  const landDirection = req.query.landDirection?.trim() || "";
  const landStatus = req.query.landStatus?.trim() || "";
  // Additional land filters
  const landMinLength = parseInt(req.query.landMinLength) || null;
  const landMaxLength = parseInt(req.query.landMaxLength) || null;
  const landMinWidth = parseInt(req.query.landMinWidth) || null;
  const landMaxWidth = parseInt(req.query.landMaxWidth) || null;
  const landMinPricePerSqft = parseInt(req.query.landMinPricePerSqft) || null;
  const landMaxPricePerSqft = parseInt(req.query.landMaxPricePerSqft) || null;
  const landListedByRole = req.query.landListedByRole?.trim() || "";

  // ===== BUILDING SALE  FILTERS =====
  const buildingPropertyType = req.query.buildingPropertyType?.trim() || "";
  const buildingMinPrice = parseInt(req.query.buildingMinPrice) || null;
  const buildingMaxPrice = parseInt(req.query.buildingMaxPrice) || null;
  const buildingFurnishing = req.query.buildingFurnishing?.trim() || "";
  const buildingDirection = req.query.buildingDirection?.trim() || "";
  const buildingStatus = req.query.buildingStatus?.trim() || "";
  // Additional building filters
  const buildingMinCarpetArea = parseInt(req.query.buildingMinCarpetArea) || null;
  const buildingMaxCarpetArea = parseInt(req.query.buildingMaxCarpetArea) || null;
  const buildingMinBuiltUpArea = parseInt(req.query.buildingMinBuiltUpArea) || null;
  const buildingMaxBuiltUpArea = parseInt(req.query.buildingMaxBuiltUpArea) || null;
  const buildingMinLength = parseInt(req.query.buildingMinLength) || null;
  const buildingMaxLength = parseInt(req.query.buildingMaxLength) || null;
  const buildingMinWidth = parseInt(req.query.buildingMinWidth) || null;
  const buildingMaxWidth = parseInt(req.query.buildingMaxWidth) || null;
  const buildingListedByRole = req.query.buildingListedByRole?.trim() || "";

  // ===== HELPER FUNCTIONS =====
  // Haversine formula to calculate distance in km
  const calculateDistance = (lat1, lon1, lat2, lon2) => {
    if (!lat1 || !lon1 || !lat2 || !lon2) return null;

    const toRad = (value) => (value * Math.PI) / 180;
    const R = 6371; // Earth's radius in km

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c * 100) / 100;
  };

  // Parse location string "lat,lon" to coordinates
  const parseLocation = (locationStr) => {
    if (!locationStr || typeof locationStr !== "string") return null;
    const parts = locationStr.split(",").map((s) => parseFloat(s.trim()));
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return { latitude: parts[0], longitude: parts[1] };
    }
    return null;
  };

  // Normalize flatType (like getAllToletFlatsForTenant)
  const normalizeFlatType = (type) => {
    if (!type) return null;
    const normalized = type.trim().toUpperCase().replace(/\s+/g, "");
    const match = normalized.match(/^(\d+)\s*(BHK|RK)$/i);
    if (match) {
      return match[2].toUpperCase() === "RK" ? `${match[1]}RK` : `${match[1]} BHK`;
    }
    const directMatches = {
      "1RK": "1RK", "BHK": "BHK", "FLAT": "Flat", "OFFICE": "Office",
      "SHOP": "Shop", "STALL": "Stall", "RESTAURANT": "Restaurant",
      "WAREHOUSE": "Warehouse", "HOSPITAL": "Hospital", "FACTORY": "Factory",
      "COMPANY": "Company", "SHOWROOM": "Showroom", "GARAGE": "Garage",
      "BASEMENT": "Basement", "CABIN": "Cabin", "VILLA": "Villa", "OTHER": "Other"
    };
    return directMatches[normalized] || type.trim();
  };

  // Extract bedroom count from flatType (e.g., "2 BHK" -> 2)
  const extractBedroomCount = (type) => {
    if (!type) return null;
    const match = type.trim().match(/^(\d+)\s*bhk$/i);
    return match ? parseInt(match[1]) : null;
  };

  // ===== BUILD TOLET FLAT QUERY =====
  // Get buildings NOT owned by logged-in user
  let buildingQuery = { owner: { $ne: user._id } };

  // Add city/state filter to building query
  if (city) buildingQuery.buildingCity = { $regex: city, $options: "i" };
  if (state) buildingQuery.buildingState = { $regex: state, $options: "i" };

  // Search owner by name
  if (ownerName) {
    const ownerResults = await Owner.find({
      fullName: { $regex: ownerName, $options: "i" }
    }).select("_id").lean();
    if (ownerResults.length) {
      buildingQuery.owner = { $ne: user._id, $in: ownerResults.map(o => o._id) };
    }
  }

  // Search for buildings matching search term
  if (search) {
    buildingQuery.$or = [
      { buildingName: { $regex: search, $options: "i" } },
      { buildingCity: { $regex: search, $options: "i" } },
      { buildingState: { $regex: search, $options: "i" } },
      { buildingAddress: { $regex: search, $options: "i" } },
    ];
  }

  // Amenities filters for buildings (all 21)
  if (amenityGatedSecurity) buildingQuery["amenities.gatedSecurity"] = true;
  if (amenityLift) buildingQuery["amenities.lift"] = true;
  if (amenityPowerBackup) buildingQuery["amenities.powerBackup"] = true;
  if (amenityCarParking) buildingQuery["amenities.carParking"] = true;
  if (amenityBikeParking) buildingQuery["amenities.bikeParking"] = true;
  if (amenityWater24x7) buildingQuery["amenities.water24x7"] = true;
  if (amenityCCTV) buildingQuery["amenities.cctv"] = true;
  if (amenityWasteDisposal) buildingQuery["amenities.wasteDisposal"] = true;
  if (amenityMaintenanceStaff) buildingQuery["amenities.maintenanceStaff"] = true;
  if (amenitySolarHeater) buildingQuery["amenities.solarHeater"] = true;
  if (amenitySolarPanel) buildingQuery["amenities.solarPanel"] = true;
  if (amenityRainWaterHarvesting) buildingQuery["amenities.rainWaterHarvesting"] = true;
  if (amenityKidsPlayArea) buildingQuery["amenities.kidsPlayArea"] = true;
  if (amenityPetFriendly) buildingQuery["amenities.petFriendly"] = true;
  if (amenityGym) buildingQuery["amenities.gym"] = true;
  if (amenityGarden) buildingQuery["amenities.garden"] = true;
  if (amenityCommunityHall) buildingQuery["amenities.communityHall"] = true;
  if (amenityVisitorParking) buildingQuery["amenities.visitorParking"] = true;
  if (amenityHospitalNearby) buildingQuery["amenities.hospitalNearby"] = true;
  if (amenityMarketNearby) buildingQuery["amenities.marketNearby"] = true;
  if (amenitySchoolNearby) buildingQuery["amenities.schoolNearby"] = true;

  const otherOwnerBuildings = await Building.find(buildingQuery).select("_id").lean();
  const otherBuildingIds = otherOwnerBuildings.map(b => b._id);

  // Build tolet flat query
  let toletFlatQuery = {
    isAvailable: true,
    tolet: true,
    building: { $in: otherBuildingIds }
  };

  // Flat type filter with bedroom count matching
  if (flatType) {
    const normalizedType = normalizeFlatType(flatType);
    const bedroomCount = extractBedroomCount(flatType);

    if (bedroomCount) {
      // For BHK types: match exact flatType OR match 'BHK' with matching bedroomCount
      toletFlatQuery.$or = [
        { flatType: normalizedType },
        { flatType: "BHK", "layoutDetails.bedroomCount": bedroomCount }
      ];
    } else if (normalizedType) {
      toletFlatQuery.flatType = normalizedType;
    }
  }

  // Rent range filter
  if (minRent || maxRent) {
    toletFlatQuery.rent = {};
    if (minRent) toletFlatQuery.rent.$gte = minRent;
    if (maxRent) toletFlatQuery.rent.$lte = maxRent;
  }

  // Manager filter
  if (managerName) {
    const managerResults = await Manager.find({
      fullName: { $regex: managerName, $options: "i" }
    }).select("_id").lean();
    if (managerResults.length) {
      toletFlatQuery.manager = { $in: managerResults.map(m => m._id) };
    }
  }

  // Preferences filters (flat level)
  if (preferenceVegetarian) toletFlatQuery["preferences.food.vegetarian"] = true;
  if (preferenceNonVegetarian) toletFlatQuery["preferences.food.nonVegetarian"] = true;
  if (preferenceVegan) toletFlatQuery["preferences.food.vegan"] = true;
  if (preferenceBachelor) toletFlatQuery["preferences.maritalStatus.Bachelor"] = true;
  if (preferenceFamily) toletFlatQuery["preferences.maritalStatus.Family"] = true;

  // ===== BUILD LAND SALE QUERY =====
  let landSearchFilter = {};

  // Search filter
  if (search) {
    landSearchFilter.$or = [
      { propertyName: { $regex: search, $options: "i" } },
      { city: { $regex: search, $options: "i" } },
      { state: { $regex: search, $options: "i" } },
      { address: { $regex: search, $options: "i" } },
      { pinCode: { $regex: search, $options: "i" } },
      { ownerName: { $regex: search, $options: "i" } },
    ];
  }

  // Location filters
  if (city) landSearchFilter.city = { $regex: city, $options: "i" };
  if (state) landSearchFilter.state = { $regex: state, $options: "i" };

  // Property type filter
  if (landPropertyType) landSearchFilter.propertyType = landPropertyType;

  // Price range filter
  if (landMinPrice || landMaxPrice) {
    landSearchFilter.totalPrice = {};
    if (landMinPrice) landSearchFilter.totalPrice.$gte = landMinPrice;
    if (landMaxPrice) landSearchFilter.totalPrice.$lte = landMaxPrice;
  }

  // Area range filter
  if (landMinArea || landMaxArea) {
    landSearchFilter.totalAreaSqft = {};
    if (landMinArea) landSearchFilter.totalAreaSqft.$gte = landMinArea;
    if (landMaxArea) landSearchFilter.totalAreaSqft.$lte = landMaxArea;
  }

  // Direction filter
  if (landDirection) landSearchFilter.propertyDirection = landDirection;

  // Status filter
  if (landStatus) landSearchFilter.propertyStatus = landStatus;

  // Property length filter
  if (landMinLength || landMaxLength) {
    landSearchFilter.propertyLength = {};
    if (landMinLength) landSearchFilter.propertyLength.$gte = landMinLength;
    if (landMaxLength) landSearchFilter.propertyLength.$lte = landMaxLength;
  }

  // Property width filter
  if (landMinWidth || landMaxWidth) {
    landSearchFilter.propertyWidth = {};
    if (landMinWidth) landSearchFilter.propertyWidth.$gte = landMinWidth;
    if (landMaxWidth) landSearchFilter.propertyWidth.$lte = landMaxWidth;
  }

  // Price per sqft filter
  if (landMinPricePerSqft || landMaxPricePerSqft) {
    landSearchFilter.pricePerSqft = {};
    if (landMinPricePerSqft) landSearchFilter.pricePerSqft.$gte = landMinPricePerSqft;
    if (landMaxPricePerSqft) landSearchFilter.pricePerSqft.$lte = landMaxPricePerSqft;
  }

  // Listed by role filter
  if (landListedByRole) landSearchFilter.listedByRole = landListedByRole;

  // ===== BUILD BUILDING SALE QUERY =====
  let buildingSearchFilter = {};

  // Search filter
  if (search) {
    buildingSearchFilter.$or = [
      { buildingName: { $regex: search, $options: "i" } },
      { city: { $regex: search, $options: "i" } },
      { state: { $regex: search, $options: "i" } },
      { address: { $regex: search, $options: "i" } },
      { pinCode: { $regex: search, $options: "i" } },
      { ownerName: { $regex: search, $options: "i" } },
    ];
  }

  // Location filters
  if (city) buildingSearchFilter.city = { $regex: city, $options: "i" };
  if (state) buildingSearchFilter.state = { $regex: state, $options: "i" };

  // Property type filter
  if (buildingPropertyType) buildingSearchFilter.propertyType = buildingPropertyType;

  // Price range filter
  if (buildingMinPrice || buildingMaxPrice) {
    buildingSearchFilter.expectedPrice = {};
    if (buildingMinPrice) buildingSearchFilter.expectedPrice.$gte = buildingMinPrice;
    if (buildingMaxPrice) buildingSearchFilter.expectedPrice.$lte = buildingMaxPrice;
  }

  // Furnishing filter
  if (buildingFurnishing) buildingSearchFilter.furnishing = buildingFurnishing;

  // Direction filter
  if (buildingDirection) buildingSearchFilter.propertyDirection = buildingDirection;

  // Status filter
  if (buildingStatus) buildingSearchFilter.propertyStatus = buildingStatus;

  // Carpet area filter
  if (buildingMinCarpetArea || buildingMaxCarpetArea) {
    buildingSearchFilter.carpetAreaSqft = {};
    if (buildingMinCarpetArea) buildingSearchFilter.carpetAreaSqft.$gte = buildingMinCarpetArea;
    if (buildingMaxCarpetArea) buildingSearchFilter.carpetAreaSqft.$lte = buildingMaxCarpetArea;
  }

  // Built up area filter
  if (buildingMinBuiltUpArea || buildingMaxBuiltUpArea) {
    buildingSearchFilter.builtUpAreaSqft = {};
    if (buildingMinBuiltUpArea) buildingSearchFilter.builtUpAreaSqft.$gte = buildingMinBuiltUpArea;
    if (buildingMaxBuiltUpArea) buildingSearchFilter.builtUpAreaSqft.$lte = buildingMaxBuiltUpArea;
  }

  // Property length filter
  if (buildingMinLength || buildingMaxLength) {
    buildingSearchFilter.propertyLengthFt = {};
    if (buildingMinLength) buildingSearchFilter.propertyLengthFt.$gte = buildingMinLength;
    if (buildingMaxLength) buildingSearchFilter.propertyLengthFt.$lte = buildingMaxLength;
  }

  // Property width filter
  if (buildingMinWidth || buildingMaxWidth) {
    buildingSearchFilter.propertyWidthFt = {};
    if (buildingMinWidth) buildingSearchFilter.propertyWidthFt.$gte = buildingMinWidth;
    if (buildingMaxWidth) buildingSearchFilter.propertyWidthFt.$lte = buildingMaxWidth;
  }

  // Listed by role filter
  if (buildingListedByRole) buildingSearchFilter.listedByRole = buildingListedByRole;

  // ===== SORTING =====
  const toletSortOptions = {};
  const validToletSortFields = ["rent", "areaInSqFt", "toletSince", "updatedAt", "createdAt"];
  toletSortOptions[validToletSortFields.includes(sortBy) ? sortBy : "toletSince"] = sortOrder;

  const saleSortOptions = {};
  const validSaleSortFields = ["totalPrice", "expectedPrice", "totalAreaSqft", "createdAt", "updatedAt", "listedDate"];
  saleSortOptions[validSaleSortFields.includes(sortBy) ? sortBy : "createdAt"] = sortOrder;

  // ===== COUNT TOTALS =====
  const [totalToletFlats, totalBuildings, totalLands] = await Promise.all([
    Flat.countDocuments(toletFlatQuery),
    BuildingSale.countDocuments(buildingSearchFilter),
    LandSell.countDocuments(landSearchFilter)
  ]);

  // ===== FETCH DATA =====
  const [toletFlatsRaw, buildingSalesRaw, landSalesRaw] = await Promise.all([
    // ToLet flats from OTHER owners
    Flat.find(toletFlatQuery)
      .populate({
        path: "building",
        select: "buildingName buildingImage buildingAddress buildingCity buildingState buildingPinCode buildingLocation propertyDirection amenities owner managers",
        populate: [
          { path: "owner", select: "fullName phone email rehotraID profilePhoto" },
          { path: "managers", select: "fullName phone email rehotraID profilePhoto" }
        ]
      })
      .populate("owner", "fullName phone email rehotraID profilePhoto")
      .populate("manager", "fullName phone email rehotraID profilePhoto")
      .select("flatNumber flatType floorLabel floorNumber rent securityDeposit maintenanceCharges membersAllowed areaInSqFt layoutDetails flatImage preferences toletSince rentNegotiable createdAt updatedAt manager leaseAmount leaseMaintenanceAmount usageType")
      .sort(toletSortOptions)
      .skip(skip)
      .limit(limit)
      .lean(),

    // Building sales (ALL)
    BuildingSale.find(buildingSearchFilter)
      .sort(saleSortOptions)
      .skip(skip)
      .limit(limit)
      .lean(),

    // Land sales (ALL)
    LandSell.find(landSearchFilter)
      .sort(saleSortOptions)
      .skip(skip)
      .limit(limit)
      .lean()
  ]);

  // ===== FORMAT TOLET FLATS (like getAllToletFlatsForTenant) =====
  const toletFlats = toletFlatsRaw.map(flat => {
    // Calculate distance from building location
    let distanceKm = null;
    if (latitude && longitude && flat.building?.buildingLocation) {
      const coords = parseLocation(flat.building.buildingLocation);
      if (coords) {
        distanceKm = calculateDistance(latitude, longitude, coords.latitude, coords.longitude);
      }
    }

    const flatOwnerId = flat.building?.owner?._id || flat.owner?._id;
    const createdByMe = flatOwnerId?.toString() === user._id.toString();

    return {
      flatId: flat._id,
      type: "toletFlat",
      flatNumber: flat.flatNumber,
      flatType: flat.flatType,
      floorLabel: flat.floorLabel,
      floorNumber: flat.floorNumber,
      rent: flat.rent,
      leaseAmount: flat.leaseAmount || 0,
      leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
      usageType: flat.usageType || "Rent",
      isLease: flat.usageType === "Lease",
      securityDeposit: flat.securityDeposit,
      maintenanceCharges: flat.maintenanceCharges || 0,
      totalMonthlyAmount: (flat.rent || 0) + (flat.maintenanceCharges || 0),
      rentNegotiable: flat.rentNegotiable || false,
      membersAllowed: flat.membersAllowed || 1,
      areaInSqFt: flat.areaInSqFt,
      layoutDetails: flat.layoutDetails,
      flatImages: flat.flatImage || [],
      preferences: flat.preferences || {},
      toletSince: flat.toletSince,
      createdAt: flat.createdAt,
      updatedAt: flat.updatedAt,
      // Building
      buildingId: flat.building?._id,
      buildingName: flat.building?.buildingName,
      buildingImage: flat.building?.buildingImage,
      buildingAddress: flat.building?.buildingAddress,
      buildingCity: flat.building?.buildingCity,
      buildingState: flat.building?.buildingState,
      buildingPinCode: flat.building?.buildingPinCode,
      propertyDirection: flat.building?.propertyDirection,
      buildingAmenities: flat.building?.amenities || {},
      // Owner (other owner)
      ownerId: flatOwnerId,
      ownerName: flat.building?.owner?.fullName || flat.owner?.fullName,
      ownerPhone: flat.building?.owner?.phone || flat.owner?.phone,
      ownerEmail: flat.building?.owner?.email || flat.owner?.email,
      ownerRehotraID: flat.building?.owner?.rehotraID || flat.owner?.rehotraID,
      ownerProfilePhoto: flat.building?.owner?.profilePhoto || flat.owner?.profilePhoto || "",
      // Manager
      managerId: flat.manager?._id || flat.building?.managers?.[0]?._id || null,
      managerName: flat.manager?.fullName || flat.building?.managers?.[0]?.fullName || "",
      managerPhone: flat.manager?.phone || flat.building?.managers?.[0]?.phone || "",
      managerEmail: flat.manager?.email || flat.building?.managers?.[0]?.email || "",
      managerRehotraID: flat.manager?.rehotraID || flat.building?.managers?.[0]?.rehotraID || "",
      managerProfilePhoto: flat.manager?.profilePhoto || flat.building?.managers?.[0]?.profilePhoto || "",
      // Distance
      distanceKm,
      createdByMe,
    };
  });

  // ===== ADD DISTANCE AND createdByMe TO BUILDING SALES =====
  const buildingSales = buildingSalesRaw.map((property) => {
    const coords = parseLocation(property.location);
    let distanceKm = null;

    if (latitude && longitude && coords) {
      distanceKm = calculateDistance(latitude, longitude, coords.latitude, coords.longitude);
    }

    const createdByMe = property.listedBy?.toString() === user._id.toString();

    return {
      ...property,
      type: "buildingSale",
      distanceKm,
      createdByMe,
    };
  });

  // ===== ADD DISTANCE AND createdByMe TO LAND SALES =====
  const landSales = landSalesRaw.map((property) => {
    const coords = parseLocation(property.location);
    let distanceKm = null;

    if (latitude && longitude && coords) {
      distanceKm = calculateDistance(latitude, longitude, coords.latitude, coords.longitude);
    }

    const createdByMe = property.listedBy?.toString() === user._id.toString();

    return {
      ...property,
      type: "landSale",
      distanceKm,
      createdByMe,
    };
  });

  // Helper to sort by distanceKm ascending (nulls last)
  const byDistance = (a, b) => {
    if (a.distanceKm === null && b.distanceKm === null) return 0;
    if (a.distanceKm === null) return 1;
    if (b.distanceKm === null) return -1;
    return a.distanceKm - b.distanceKm;
  };

  // ===== SORT EACH ARRAY BY DISTANCE (nearest first) =====
  toletFlats.sort(byDistance);
  buildingSales.sort(byDistance);
  landSales.sort(byDistance);

  // ===== COMBINED ARRAY: owner's own Building/Land Sales first (sorted by createdAt newest first), then others by distance =====
  const myProperties = [...buildingSales, ...landSales].filter(p => p.createdByMe);
  // Sort owner's own listings by createdAt descending (newest first)
  myProperties.sort((a, b) => {
    const dateA = a.createdAt ? new Date(a.createdAt) : new Date(0);
    const dateB = b.createdAt ? new Date(b.createdAt) : new Date(0);
    return dateB - dateA;
  });

  const otherProperties = [
    ...toletFlats,
    ...buildingSales.filter(p => !p.createdByMe),
    ...landSales.filter(p => !p.createdByMe),
  ];
  otherProperties.sort(byDistance);

  const all = [...myProperties, ...otherProperties];

  return res.status(200).json(
    ApiResponse.success(
      {
        toletFlats,
        buildingSales,
        landSales,
        all,
      },
      "All properties fetched successfully",
      {
        page,
        limit,
        totalToletFlats,
        totalBuildings,
        totalLands,
        totalToletPages: Math.ceil(totalToletFlats / limit),
        totalBuildingPages: Math.ceil(totalBuildings / limit),
        totalLandPages: Math.ceil(totalLands / limit),
        appliedFilters: {
          search: search || null,
          city: city || null,
          state: state || null,
          sortBy,
          sortOrder: sortOrder === 1 ? "asc" : "desc",
          // ToLet filters
          flatType: flatType || null,
          minRent: minRent || null,
          maxRent: maxRent || null,
          ownerName: ownerName || null,
          managerName: managerName || null,
          // Preferences filters
          preferenceVegetarian: preferenceVegetarian || null,
          preferenceNonVegetarian: preferenceNonVegetarian || null,
          preferenceVegan: preferenceVegan || null,
          preferenceBachelor: preferenceBachelor || null,
          preferenceFamily: preferenceFamily || null,
          // Amenities filters (all 21)
          amenityGatedSecurity: amenityGatedSecurity || null,
          amenityLift: amenityLift || null,
          amenityPowerBackup: amenityPowerBackup || null,
          amenityCarParking: amenityCarParking || null,
          amenityBikeParking: amenityBikeParking || null,
          amenityWater24x7: amenityWater24x7 || null,
          amenityCCTV: amenityCCTV || null,
          amenityWasteDisposal: amenityWasteDisposal || null,
          amenityMaintenanceStaff: amenityMaintenanceStaff || null,
          amenitySolarHeater: amenitySolarHeater || null,
          amenitySolarPanel: amenitySolarPanel || null,
          amenityRainWaterHarvesting: amenityRainWaterHarvesting || null,
          amenityKidsPlayArea: amenityKidsPlayArea || null,
          amenityPetFriendly: amenityPetFriendly || null,
          amenityGym: amenityGym || null,
          amenityGarden: amenityGarden || null,
          amenityCommunityHall: amenityCommunityHall || null,
          amenityVisitorParking: amenityVisitorParking || null,
          amenityHospitalNearby: amenityHospitalNearby || null,
          amenityMarketNearby: amenityMarketNearby || null,
          amenitySchoolNearby: amenitySchoolNearby || null,
          // Land filters
          landPropertyType: landPropertyType || null,
          landMinPrice: landMinPrice || null,
          landMaxPrice: landMaxPrice || null,
          landMinArea: landMinArea || null,
          landMaxArea: landMaxArea || null,
          landDirection: landDirection || null,
          landStatus: landStatus || null,
          landMinLength: landMinLength || null,
          landMaxLength: landMaxLength || null,
          landMinWidth: landMinWidth || null,
          landMaxWidth: landMaxWidth || null,
          landMinPricePerSqft: landMinPricePerSqft || null,
          landMaxPricePerSqft: landMaxPricePerSqft || null,
          landListedByRole: landListedByRole || null,
          // Building filters
          buildingPropertyType: buildingPropertyType || null,
          buildingMinPrice: buildingMinPrice || null,
          buildingMaxPrice: buildingMaxPrice || null,
          buildingFurnishing: buildingFurnishing || null,
          buildingDirection: buildingDirection || null,
          buildingStatus: buildingStatus || null,
          buildingMinCarpetArea: buildingMinCarpetArea || null,
          buildingMaxCarpetArea: buildingMaxCarpetArea || null,
          buildingMinBuiltUpArea: buildingMinBuiltUpArea || null,
          buildingMaxBuiltUpArea: buildingMaxBuiltUpArea || null,
          buildingMinLength: buildingMinLength || null,
          buildingMaxLength: buildingMaxLength || null,
          buildingMinWidth: buildingMinWidth || null,
          buildingMaxWidth: buildingMaxWidth || null,
          buildingListedByRole: buildingListedByRole || null,
        }
      }
    )
  );
});

export const sell = {
  landsell,
  getAllLands,
  getSingleLand,
  updateLand,
  deleteLand,
  createBuildingSale,
  getAllBuildingSales,
  getSingleBuildingSale,
  updateBuildingSale,
  deleteBuildingSale,
  all,
  allWithDistance,
  getPropertyTypes,
  getPropertyDirections,
  getNearbyLandmarkTypes,
  getNearbyDistanceUnits,
  getFurnishingTypes,
  getProperty,
  getPropertyById,
  getMyListedProperties,
  getAllPropertiesForOwner,
};