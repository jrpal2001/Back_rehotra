import mongoose from "mongoose";
import { LandSell } from "../models/landsell.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { BuildingSale } from "../models/PropertySale.model.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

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
    }
    // Check for images from S3 upload middleware (add new images)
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
      } else {
        updateData.propertyImages = uploadedImages;
      }
    }
    // Check if images are passed in body (as URLs array for delete/reorder)
    else if (req.body.propertyImages !== undefined) {
      if (req.body.propertyImages === "" ||
        (Array.isArray(req.body.propertyImages) && req.body.propertyImages.length === 0)) {
        updateData.propertyImages = [];
      } else {
        const images = Array.isArray(req.body.propertyImages)
          ? req.body.propertyImages
          : [req.body.propertyImages];
        updateData.propertyImages = images.filter(img => img && img.trim());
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

    // Image update (same pattern as toletFlat)
    const clearImages = req.body.clearImages === true || req.body.clearImages === "true";

    if (clearImages) {
      data.propertyImages = [];
    }
    // Check for images from S3 upload middleware (add new images)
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
      } else {
        data.propertyImages = uploadedImages;
      }
    }
    // Check if images are passed in body (as URLs array for delete/reorder)
    else if (req.body.propertyImages !== undefined) {
      if (req.body.propertyImages === "" ||
        (Array.isArray(req.body.propertyImages) && req.body.propertyImages.length === 0)) {
        data.propertyImages = [];
      } else {
        const images = Array.isArray(req.body.propertyImages)
          ? req.body.propertyImages
          : [req.body.propertyImages];
        data.propertyImages = images.filter(img => img && img.trim());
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

  await BuildingSale.findByIdAndDelete(id);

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

  // Location from query params (optional)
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

  // Build search filter for buildings
  const buildingSearchFilter = search
    ? {
      $or: [
        { buildingName: { $regex: search, $options: "i" } },
        { city: { $regex: search, $options: "i" } },
        { state: { $regex: search, $options: "i" } },
        { address: { $regex: search, $options: "i" } },
        { pinCode: { $regex: search, $options: "i" } },
      ],
    }
    : {};

  // Build search filter for lands
  const landSearchFilter = search
    ? {
      $or: [
        { propertyName: { $regex: search, $options: "i" } },
        { city: { $regex: search, $options: "i" } },
        { state: { $regex: search, $options: "i" } },
        { address: { $regex: search, $options: "i" } },
        { pinCode: { $regex: search, $options: "i" } },
      ],
    }
    : {};

  // Count total documents (with search filter)
  const totalBuildings = await BuildingSale.countDocuments(buildingSearchFilter);
  const totalLands = await LandSell.countDocuments(landSearchFilter);

  // Fetch paginated building sales
  const buildingSalesRaw = await BuildingSale.find(buildingSearchFilter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  // Fetch paginated land sales
  const landSalesRaw = await LandSell.find(landSearchFilter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  // Add distance to building sales
  const buildingSales = buildingSalesRaw.map((property) => {
    const coords = parseLocation(property.location);
    let distanceKm = null;

    if (latitude && longitude && coords) {
      distanceKm = calculateDistance(
        latitude,
        longitude,
        coords.latitude,
        coords.longitude
      );
    }

    return {
      ...property,
      distanceKm,
    };
  });

  // Add distance to land sales
  const landSales = landSalesRaw.map((property) => {
    const coords = parseLocation(property.location);
    let distanceKm = null;

    if (latitude && longitude && coords) {
      distanceKm = calculateDistance(
        latitude,
        longitude,
        coords.latitude,
        coords.longitude
      );
    }

    return {
      ...property,
      distanceKm,
    };
  });

  return res.status(200).json(
    ApiResponse.success(
      {
        buildingSales,
        landSales,
      },
      "All building & land sale listings fetched successfully",
      {
        page,
        limit,
        totalBuildings,
        totalLands,
        totalBuildingPages: Math.ceil(totalBuildings / limit),
        totalLandPages: Math.ceil(totalLands / limit),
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
};