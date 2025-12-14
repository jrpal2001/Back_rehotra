import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import Building from "../../models/Building.model.js";
import { uploadManagerDocsToS3 } from "../../Middlewares/s3UploadMiddleware.js";
import BuildingModel from "../../models/Building.model.js";
import { Manager } from "../../models/users/Manager.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import FlatModel from "../../models/Flat.model.js";


const createBuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // decoded from verifyJWT middleware

    // Only Owner can create buildings
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can create buildings."));
    }

    // Extract data from body
    const {
      buildingName,
      phoneNumber,
      buildingAddress,
      buildingCity,
      buildingState,
      buildingPinCode,
      buildingLocation, // <-- now OPTIONAL
      numberOfFloors,
      flatsPerFloor,
      amenities,
      electricity,
      water,
    } = req.body;

    // Parse amenities, electricity & water if JSON string (from form-data)
    let parsedAmenities = {};
    let parsedElectricity = {};
    let parsedWater = {};

    try {
      if (amenities) {
        parsedAmenities = typeof amenities === "string" ? JSON.parse(amenities) : amenities;
      }
      if (electricity) {
        parsedElectricity = typeof electricity === "string" ? JSON.parse(electricity) : electricity;
      }
      if (water) {
        parsedWater = typeof water === "string" ? JSON.parse(water) : water;
      }
    } catch (parseError) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid JSON format for amenities, electricity or water"));
    }

    // Validate required fields — buildingLocation REMOVED
    if (
      !buildingName ||
      !phoneNumber ||
      !buildingAddress ||
      !buildingCity ||
      !buildingState ||
      !buildingPinCode ||
      !numberOfFloors
    ) {
      return res
        .status(400)
        .json(ApiResponse.error("All required fields must be provided."));
    }

    // S3 Upload
    console.log("🔍 S3 Uploads:", JSON.stringify(req.s3Uploads, null, 2));

    let buildingImage = [];
    let buildingLocationImage = null;

    // Main building images - save ALL images as array
    if (req.s3Uploads?.buildingImage) {
      if (Array.isArray(req.s3Uploads.buildingImage)) {
        buildingImage = req.s3Uploads.buildingImage.map(img => img.url);
      } else {
        buildingImage = [req.s3Uploads.buildingImage.url];
      }
    }

    // Location photo (single image)
    if (req.s3Uploads?.buildingLocationImage) {
      buildingLocationImage = Array.isArray(req.s3Uploads.buildingLocationImage)
        ? req.s3Uploads.buildingLocationImage[0].url
        : req.s3Uploads.buildingLocationImage.url;
    }

    // Create building instance
    const newBuilding = new Building({
      owner: user._id,
      manager: req.body.manager || null,
      buildingName,
      phoneNumber,
      buildingImage,
      buildingLocationImage,
      buildingAddress,
      buildingCity,
      buildingState,
      buildingPinCode,
      buildingLocation: buildingLocation || null, // optional
      numberOfFloors: Number(numberOfFloors),
      flatsPerFloor: flatsPerFloor ? Number(flatsPerFloor) : 0,
      amenities: parsedAmenities,
      electricity: parsedElectricity,
      water: parsedWater,
    });

    // Save to DB
    await newBuilding.save();

    return res.status(201).json(
      ApiResponse.success(
        {
          buildingId: newBuilding._id,
          buildingName: newBuilding.buildingName,
          phoneNumber: newBuilding.phoneNumber,
          buildingImage: newBuilding.buildingImage,
          buildingLocationImage: newBuilding.buildingLocationImage,
          buildingAddress: newBuilding.buildingAddress,
          buildingCity: newBuilding.buildingCity,
          buildingState: newBuilding.buildingState,
          buildingPinCode: newBuilding.buildingPinCode,
          buildingLocation: newBuilding.buildingLocation, // now optional
          numberOfFloors: newBuilding.numberOfFloors,
          flatsPerFloor: newBuilding.flatsPerFloor,
          amenities: newBuilding.amenities,
          electricity: newBuilding.electricity,
          water: newBuilding.water,
          floors: newBuilding.floors,
          owner: newBuilding.owner,
          manager: newBuilding.manager,
          isActive: newBuilding.isActive,
          createdAt: newBuilding.createdAt,
        },
        "Building created successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error creating building:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Internal server error", error.message));
  }
});



// const createBuilding = asyncHandler(async (req, res) => {
//   try {
//     const user = req.user; // ✅ decoded from verifyJWT middleware

//     // 🧩 Only Owner can create buildings
//     if (!user || user.role !== "Owner") {
//       return res
//         .status(403)
//         .json(ApiResponse.error("Access denied. Only owners can create buildings."));
//     }

//     // 🧠 Extract data from body
//     const {
//       buildingName,
//       phoneNumber,
//       buildingAddress,
//       buildingCity,
//       buildingState,
//       buildingPinCode,
//       buildingLocation,
//       numberOfFloors,
//       flatsPerFloor,
//       amenities,
//       utilities,
//     } = req.body;

//     // 🧩 Parse amenities and utilities if they're JSON strings (from form-data)
//     let parsedAmenities = {};
//     let parsedUtilities = {};

//     try {
//       if (amenities) {
//         parsedAmenities = typeof amenities === 'string' ? JSON.parse(amenities) : amenities;
//       }
//       if (utilities) {
//         parsedUtilities = typeof utilities === 'string' ? JSON.parse(utilities) : utilities;
//       }
//     } catch (parseError) {
//       return res
//         .status(400)
//         .json(ApiResponse.error("Invalid JSON format for amenities or utilities"));
//     }

//     // ✅ Validate required fields
//     if (
//       !buildingName ||
//       !phoneNumber ||
//       !buildingAddress ||
//       !buildingCity ||
//       !buildingState ||
//       !buildingPinCode ||
//       !buildingLocation ||
//       !numberOfFloors
//     ) {
//       return res
//         .status(400)
//         .json(ApiResponse.error("All required fields must be provided."));
//     }

//     // 📸 Handle S3 upload if exists
//     console.log("🔍 S3 Uploads:", JSON.stringify(req.s3Uploads, null, 2));
//     console.log("🔍 Files:", req.files);

//     let buildingImage = null;
//     if (req.s3Uploads && req.s3Uploads.buildingImage) {
//       buildingImage = Array.isArray(req.s3Uploads.buildingImage)
//         ? req.s3Uploads.buildingImage[0].url
//         : req.s3Uploads.buildingImage.url;
//       console.log("✅ Building image URL:", buildingImage);
//     } else {
//       console.log("❌ No buildingImage found in req.s3Uploads");
//     }

//     // 🏗️ Create Building instance
//     const newBuilding = new Building({
//       owner: user._id,
//       manager: req.body.manager || null,
//       buildingName,
//       phoneNumber,
//       buildingImage,
//       buildingAddress,
//       buildingCity,
//       buildingState,
//       buildingPinCode,
//       buildingLocation,
//       numberOfFloors: Number(numberOfFloors),
//       flatsPerFloor: flatsPerFloor ? Number(flatsPerFloor) : 0,
//       amenities: parsedAmenities,
//       utilities: parsedUtilities,
//     });

//     // 🚀 Save to DB (triggers pre('save') hook → auto floors generation)
//     await newBuilding.save();

//     // 🧾 Success response with complete building details
//     return res.status(201).json(
//       ApiResponse.success({
//         buildingId: newBuilding._id,
//         buildingName: newBuilding.buildingName,
//         phoneNumber: newBuilding.phoneNumber,
//         buildingImage: newBuilding.buildingImage,
//         buildingAddress: newBuilding.buildingAddress,
//         buildingCity: newBuilding.buildingCity,
//         buildingState: newBuilding.buildingState,
//         buildingPinCode: newBuilding.buildingPinCode,
//         buildingLocation: newBuilding.buildingLocation,
//         numberOfFloors: newBuilding.numberOfFloors,
//         flatsPerFloor: newBuilding.flatsPerFloor,
//         amenities: newBuilding.amenities,
//         utilities: newBuilding.utilities,
//         floors: newBuilding.floors,
//         owner: newBuilding.owner,
//         manager: newBuilding.manager,
//         isActive: newBuilding.isActive,
//         createdAt: newBuilding.createdAt,
//       }, "Building created successfully")
//     );
//   } catch (error) {
//     console.error("❌ Error creating building:", error);
//     return res
//       .status(500)
//       .json(ApiResponse.error("Internal server error", error.message));
//   }
// });


const getBuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    let filter = {};
    if (user.role?.toLowerCase() === "owner") {
      filter.owner = user._id;
    } else if (user.role?.toLowerCase() === "manager") {
      filter.managers = user._id; // MongoDB matches if array contains this value
    } else {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners or managers can view buildings."));
    }

    const buildings = await Building.find(filter)
      .populate("owner", "fullName phone")
      .populate("manager", "fullName phone");

    return res
      .status(200)
      .json(ApiResponse.success("Buildings fetched successfully", buildings));
  } catch (error) {
    console.error("❌ Error fetching buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Internal server error", error.message));
  }
});

const updateBuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    // 🔍 1️⃣ Check if building exists
    const building = await Building.findById(id);
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found."));
    }

    // 🧩 2️⃣ Authorization: only Owner (who created) or assigned Manager can update
    const isOwner =
      user.role?.toLowerCase() === "owner" &&
      building.owner.toString() === user._id.toString();

    const isManager =
      user.role?.toLowerCase() === "manager" &&
      building.managers?.some(m => m.toString() === user._id.toString());

    if (!isOwner && !isManager) {
      return res
        .status(403)
        .json(ApiResponse.error("You are not authorized to update this building."));
    }

    // 🪣 3️⃣ Handle new S3 image upload if provided
    if (req.s3Uploads && req.s3Uploads.buildingImage) {
      req.body.buildingImage = Array.isArray(req.s3Uploads.buildingImage)
        ? req.s3Uploads.buildingImage[0].url
        : req.s3Uploads.buildingImage.url;
    }

    // 🧩 Parse amenities, electricity and water if they're JSON strings (from form-data)
    if (req.body.amenities && typeof req.body.amenities === 'string') {
      try {
        req.body.amenities = JSON.parse(req.body.amenities);
      } catch (parseError) {
        return res
          .status(400)
          .json(ApiResponse.error("Invalid JSON format for amenities"));
      }
    }

    if (req.body.electricity && typeof req.body.electricity === 'string') {
      try {
        req.body.electricity = JSON.parse(req.body.electricity);
      } catch (parseError) {
        return res
          .status(400)
          .json(ApiResponse.error("Invalid JSON format for electricity"));
      }
    }

    if (req.body.water && typeof req.body.water === 'string') {
      try {
        req.body.water = JSON.parse(req.body.water);
      } catch (parseError) {
        return res
          .status(400)
          .json(ApiResponse.error("Invalid JSON format for water"));
      }
    }

    // 🧹 4️⃣ Disallow updating immutable fields
    const disallowedFields = [
      "owner",
      "flats",
      "tenants",
      "totalFlats",
      "occupiedFlats",
      "vacantFlats",
      "floors",
      "_id",
      "createdAt",
      "updatedAt",
    ];
    disallowedFields.forEach((field) => delete req.body[field]);

    // 🛠️ 5️⃣ Perform update
    const updatedBuilding = await Building.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    });

    // ✅ 6️⃣ Success response
    return res
      .status(200)
      .json(ApiResponse.success(updatedBuilding, "Building updated successfully"));
  } catch (error) {
    console.error("❌ Error updating building:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Internal server error", error.message));
  }
});

const searchBuildings = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Only Owners can access this
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can search buildings."));
    }

    const { keyword = "" } = req.query;
    const searchRegex = new RegExp(keyword, "i");

    // Fetch all matching buildings for this owner
    const buildings = await Building.find({
      owner: user._id,
      buildingName: { $regex: searchRegex }
    })
      .populate("manager", "fullName phone email gender")
      .populate("flats", "_id flatNumber floorNumber floorLabel flatType rent isAvailable tenant")
      .sort({ createdAt: -1 })
      .lean(); // <-- returns plain JSON (best for sending)

    if (!buildings.length) {
      return res
        .status(404)
        .json(ApiResponse.error("No buildings found matching the search."));
    }

    // send everything directly — NO formatting needed
    return res
      .status(200)
      .json(ApiResponse.success(buildings, "Building search successful"));
  } catch (error) {
    console.error("❌ Error searching buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to search buildings", error.message));
  }
});



const deleteBuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    const building = await Building.findById(id);
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    if (
      user.role?.toLowerCase() !== "owner" ||
      building.owner.toString() !== user._id.toString()
    ) {
      return res
        .status(403)
        .json(ApiResponse.error("You are not authorized to delete this building."));
    }

    await building.deleteOne();

    return res
      .status(200)
      .json(ApiResponse.success("Building deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting building:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Internal server error", error.message));
  }
});


const getBuildingbyowner = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Only Owner can access this route
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view their buildings."));
    }

    // Pagination
    let page = parseInt(req.query.page) || 1;
    let limit = parseInt(req.query.limit) || 10;
    let skip = (page - 1) * limit;

    // Search
    const search = req.query.search ? req.query.search.trim() : "";

    // 🔍 Match conditions
    let matchStage = { owner: new mongoose.Types.ObjectId(user._id) };

    if (search) {
      matchStage.$or = [
        { buildingName: { $regex: search, $options: "i" } },
        { buildingCity: { $regex: search, $options: "i" } },
        { buildingAddress: { $regex: search, $options: "i" } }
      ];
    }

    // ============================
    // 🔥 AGGREGATION PIPELINE
    // ============================

    const pipeline = [
      { $match: matchStage },

      // Populate manager basic info
      {
        $lookup: {
          from: "users",
          localField: "manager",
          foreignField: "_id",
          as: "manager",
        }
      },
      {
        $unwind: {
          path: "$manager",
          preserveNullAndEmptyArrays: true
        }
      },

      // Count flats for each building
      {
        $lookup: {
          from: "flats",
          localField: "_id",
          foreignField: "building",
          as: "flats"
        }
      },

      // Count tenants
      {
        $lookup: {
          from: "tenants",
          localField: "_id",
          foreignField: "building",
          as: "tenants"
        }
      },

      // Add computed fields
      {
        $addFields: {
          totalFlats: { $size: "$flats" },
          occupiedFlats: {
            $size: {
              $filter: {
                input: "$flats",
                as: "f",
                cond: {
                  $or: [
                    { $eq: ["$$f.isAvailable", false] },
                    { $ne: ["$$f.tenant", null] }
                  ]
                }
              }
            }
          },
          vacantFlats: {
            $size: {
              $filter: {
                input: "$flats",
                as: "f",
                cond: {
                  $and: [
                    { $eq: ["$$f.isAvailable", true] },
                    { $eq: ["$$f.tenant", null] }
                  ]
                }
              }
            }
          }
        }
      },

      { $sort: { createdAt: -1 } },

      // Pagination
      { $skip: skip },
      { $limit: limit },

      // Final projection
      {
        $project: {
          _id: 1,
          owner: 1,
          manager: {
            _id: 1,
            fullName: 1,
            phone: 1,
            email: 1,
            gender: 1,
            role: 1
          },
          buildingName: 1,
          phoneNumber: 1,
          buildingImage: 1,
          buildingLocationImage: 1,
          buildingAddress: 1,
          buildingCity: 1,
          buildingState: 1,
          buildingPinCode: 1,
          buildingLocation: 1,
          numberOfFloors: 1,
          flatsPerFloor: 1,
          floors: 1,
          amenities: 1,
          electricity: 1,
          water: 1,
          createdAt: 1,
          updatedAt: 1,
          totalFlats: 1,
          occupiedFlats: 1,
          vacantFlats: 1
        }
      }
    ];

    // Execute aggregation
    const buildings = await Building.aggregate(pipeline);

    // Count total documents separately for pagination
    const total = await Building.countDocuments(matchStage);

    return res.status(200).json(
      ApiResponse.success(
        buildings,
        "Owner buildings fetched successfully",
        {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        }
      )
    );

  } catch (error) {
    console.error("❌ Error fetching owner buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch owner buildings", error.message));
  }
});


const getBuildingbymanager = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only Managers can access this."));
    }

    const manager = await Manager.findById(user._id).lean();
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    // ⭐ Pagination
    let { page = 1, limit = 10, search = "" } = req.query;
    page = parseInt(page);
    limit = parseInt(limit);
    const skip = (page - 1) * limit;

    search = search.trim().toLowerCase();

    // ⭐ Building IDs from assignedProperties + managedBuildings
    const buildingIds = manager.assignedProperties
      ?.map((p) => p.building)
      .filter(Boolean) || [];

    const mergedBuildingIds = [
      ...new Set([
        ...buildingIds.map((id) => id.toString()),
        ...(manager.managedBuildings || []).map((id) => id.toString()),
      ]),
    ];

    if (!mergedBuildingIds.length) {
      return res.status(200).json({
        success: true,
        message: "No buildings assigned yet.",
        data: [],
        meta: {
          page,
          limit,
          total: 0,
          totalPages: 0
        }
      });
    }

    // ⭐ Search filter for buildings
    const searchFilter = search
      ? {
        $or: [
          { buildingName: { $regex: search, $options: "i" } },
          { buildingCity: { $regex: search, $options: "i" } },
          { buildingPinCode: { $regex: search, $options: "i" } }
        ],
      }
      : {};

    // ⭐ Count buildings
    const totalBuildings = await BuildingModel.countDocuments({
      _id: { $in: mergedBuildingIds },
      ...searchFilter,
    });

    // ⭐ Fetch paginated buildings
    const buildings = await BuildingModel.find({
      _id: { $in: mergedBuildingIds },
      ...searchFilter,
    })
      .populate("owner", "fullName phone")
      .skip(skip)
      .limit(limit)
      .lean();

    // ⭐ Search filter for flats
    const flatSearchFilter = search
      ? {
        $or: [
          { flatNumber: { $regex: search, $options: "i" } },
          { floorLabel: { $regex: search, $options: "i" } },
        ],
      }
      : {};

    // ⭐ Attach assigned flats
    const buildingsWithFlats = await Promise.all(
      buildings.map(async (building) => {
        const assignedProp = manager.assignedProperties?.find(
          (p) => p.building?.toString() === building._id.toString()
        );

        const assignedFlatIds = assignedProp?.flats || [];

        const flats = await FlatModel.find({
          _id: { $in: assignedFlatIds },
          building: building._id,
          ...flatSearchFilter,
        })
          .select("flatNumber floorLabel isAvailable rent securityDeposit")
          .lean();

        const occupiedFlats = flats.filter((flat) => flat.isAvailable === false);
        const totalAssignedFlats = flats.length;
        const vacantFlats = totalAssignedFlats - occupiedFlats.length;

        return {
          ...building,
          totalFlats: totalAssignedFlats,
          occupiedFlats: occupiedFlats.length,
          vacantFlats: Math.max(vacantFlats, 0),
          flats,
        };
      })
    );

    // ⭐ Success (pagination → meta)
    return res.status(200).json({
      success: true,
      message: "Assigned buildings fetched successfully",
      data: {
        managerId: manager._id,
        managerName: manager.fullName,
        assignedBuildingsCount: totalBuildings,
        buildings: buildingsWithFlats,
      },
      meta: {
        page,
        limit,
        total: totalBuildings,
        totalPages: Math.ceil(totalBuildings / limit),
      },
    });

  } catch (error) {
    console.error("❌ Error fetching buildings by manager:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch assigned buildings", error.message));
  }
});


const selectbuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 🔐 Only Owner can access
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view buildings."));
    }

    // 🔍 Fetch buildings of this owner (only minimal fields)
    const buildings = await Building.find(
      { owner: user._id },
      { buildingName: 1, numberOfFloors: 1 } // Select only required fields
    ).sort({ createdAt: -1 });

    if (!buildings.length) {
      return res
        .status(404)
        .json(ApiResponse.error("No buildings found for this owner."));
    }

    // 🧾 Format correct response
    const formatted = buildings.map((b) => ({
      buildingId: b._id,
      buildingName: b.buildingName,
      numberOfFloors: b.numberOfFloors,
    }));

    return res.status(200).json(
      ApiResponse.success(
        { buildings: formatted },
        "Owner building list fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch buildings", error.message));
  }
});

const getBuildingFloors = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role?.toLowerCase() !== "owner") {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    let { buildingId } = req.params;

    // SAFE CHECK
    if (!buildingId) {
      return res.status(400).json(ApiResponse.error("Building ID is required"));
    }

    buildingId = buildingId.toString().trim();

    if (!mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Invalid building ID"));
    }

    const building = await Building.findById(buildingId);

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    const floors = building.floors.map(f => ({
      floorNumber: f.floorNumber,
      floorLabel: f.floorLabel
    }));

    return res.status(200).json(
      ApiResponse.success(
        { floors },
        "Floors fetched successfully"
      )
    );

  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch floors", error.message));
  }
});

const getAvailableFlatsTolet = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, flatType } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // Valid flat types from schema
    const validFlatTypes = [
      "1RK", "BHK", "Flat", "Office", "Shop", "Stall", "Restaurant",
      "Warehouse", "Hospital", "Factory", "Company", "Showroom",
      "Garage", "Basement", "Cabin", "Villa", "Other"
    ];

    // Validate flatType if provided
    if (flatType && !validFlatTypes.includes(flatType)) {
      return res.status(400).json(ApiResponse.error("Invalid flat type"));
    }

    if (!user || !["Owner", "Manager", "Tenant"].includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    let ownerId = null;

    // Manager → get linked owner
    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager)
        return res.status(404).json(ApiResponse.error("Manager not found"));
      ownerId = manager.owner;
    } else if (user.role === "Owner") {
      ownerId = user._id;
    } else if (user.role === "Tenant") {
      const tenant = await Tenant.findById(user._id).select("owner");
      if (!tenant) {
        return res.status(404).json(ApiResponse.error("Tenant not found"));
      }
      if (!tenant.owner) {
        return res.status(400).json(ApiResponse.error("Tenant is not linked to any owner"));
      }
      ownerId = tenant.owner;
    }

    // -----------------------------------------------
    // 1️⃣ SEARCH buildings by buildingName
    // -----------------------------------------------
    const buildingQuery = {
      buildingName: { $regex: searchTrimmed, $options: "i" },
    };

    if (ownerId) {
      buildingQuery.owner = ownerId;
    }

    const matchedBuildings = await Building.find(buildingQuery)
      .select(
        "_id buildingName buildingAddress buildingCity buildingState buildingImage createdAt updatedAt"
      )
      .lean();

    let result = [];

    if (matchedBuildings.length > 0) {
      // Fetch flats for each building
      for (const building of matchedBuildings) {
        const flatQuery = {
          building: building._id,
          isAvailable: true,
        };
        if (flatType) {
          flatQuery.flatType = flatType;
        }

        const flats = await FlatModel.find(flatQuery)
          .select(
            "_id flatNumber flatType floorLabel isAvailable tolet createdAt updatedAt"
          )
          .sort({ updatedAt: -1 }) // 🔥 Sort by RECENT UPDATE
          .lean();

        // Building wise stats
        const stats = {
          totalToletTrue: await FlatModel.countDocuments({
            building: building._id,
            tolet: true,
          }),
          totalToletFalse: await FlatModel.countDocuments({
            building: building._id,
            tolet: false,
          }),
        };

        flats.forEach((f) => {
          result.push({
            buildingId: building._id,
            buildingName: building.buildingName,
            buildingImage: building.buildingImage || null,
            buildingAddress: building.buildingAddress,
            buildingCity: building.buildingCity,
            buildingState: building.buildingState,
            buildingCreatedAt: building.createdAt,
            buildingUpdatedAt: building.updatedAt,

            stats,
            ...f,
          });
        });
      }
    } else {
      // -----------------------------------------------
      // 2️⃣ SEARCH by flat number if no building match
      // -----------------------------------------------
      const flatQuery = {
        isAvailable: true,
        flatNumber: { $regex: searchTrimmed, $options: "i" },
      };

      if (ownerId) {
        flatQuery.owner = ownerId;
      }

      if (flatType) {
        flatQuery.flatType = flatType;
      }

      const flats = await FlatModel.find(flatQuery)
        .populate({
          path: "building",
          select:
            "buildingName buildingImage buildingAddress buildingCity buildingState createdAt updatedAt",
        })
        .select("_id flatNumber flatType floorLabel isAvailable tolet createdAt updatedAt")
        .sort({ updatedAt: -1 }) // 🔥 Sort by RECENT UPDATE
        .lean();

      for (const f of flats) {
        const b = f.building;

        const stats = {
          totalToletTrue: await FlatModel.countDocuments({
            building: b._id,
            tolet: true,
          }),
          totalToletFalse: await FlatModel.countDocuments({
            building: b._id,
            tolet: false,
          }),
        };

        result.push({
          buildingId: b._id,
          buildingName: b.buildingName,
          buildingImage: b.buildingImage || null,
          buildingAddress: b.buildingAddress,
          buildingCity: b.buildingCity,
          buildingState: b.buildingState,
          buildingCreatedAt: b.createdAt,
          buildingUpdatedAt: b.updatedAt,

          stats,
          ...f,
        });
      }
    }

    // -----------------------------------------------
    // Pagination
    // -----------------------------------------------
    const total = result.length;
    const totalPages = Math.ceil(total / perPage);

    // Sort again globally by latest updated flat
    result.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

    const paginated = result.slice(
      (currentPage - 1) * perPage,
      currentPage * perPage
    );

    return res.status(200).json(
      ApiResponse.success(
        paginated,
        paginated.length
          ? "Available flats fetched successfully"
          : "No matching flats found",
        {
          page: currentPage,
          limit: perPage,
          total,
          totalPages,
        }
      )
    );
  } catch (error) {
    console.error("❌ Error in getAvailableFlatsTolet:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const getOwnerBuildingsList = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Only Owner can access
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view their buildings."));
    }

    // Pagination
    let page = parseInt(req.query.page) || 1;
    let limit = parseInt(req.query.limit) || 10;
    let skip = (page - 1) * limit;

    // Match only by owner (Search Removed)
    let matchStage = { owner: new mongoose.Types.ObjectId(user._id) };

    // ============================
    // 🔥 AGGREGATION PIPELINE
    // ============================

    const pipeline = [
      { $match: matchStage },

      // Join owner info to get Rehotra ID
      {
        $lookup: {
          from: "users",
          localField: "owner",
          foreignField: "_id",
          as: "ownerInfo"
        }
      },
      {
        $unwind: {
          path: "$ownerInfo",
          preserveNullAndEmptyArrays: true
        }
      },

      // Sort newest first
      { $sort: { createdAt: -1 } },

      // Pagination
      { $skip: skip },
      { $limit: limit },

      // Final projection (only required fields)
      {
        $project: {
          _id: 1,                               // building id
          buildingName: 1,                      // building name
          ownerId: "$ownerInfo._id",            // owner id
          ownerRehotraID: "$ownerInfo.rehotraID" // Rehotra ID
        }
      }
    ];

    const buildings = await Building.aggregate(pipeline);

    // Count total documents
    const total = await Building.countDocuments(matchStage);

    return res.status(200).json(
      ApiResponse.success(
        buildings,
        "Owner building list fetched successfully",
        {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        }
      )
    );

  } catch (error) {
    console.error("❌ Error fetching simplified owner buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch buildings", error.message));
  }
});

const getOwnerEmptyflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view empty flats"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { owner: user._id, isAvailable: true };

    // Add month/year filter if provided
    if (month && year) {
      const selectedMonth = parseInt(month, 10);
      const selectedYear = parseInt(year, 10);
      const startDate = new Date(selectedYear, selectedMonth - 1, 1);
      const endDate = new Date(selectedYear, selectedMonth, 0, 23, 59, 59, 999);
      filter.updatedAt = { $gte: startDate, $lte: endDate };
    } else if (year) {
      const selectedYear = parseInt(year, 10);
      const startDate = new Date(selectedYear, 0, 1);
      const endDate = new Date(selectedYear, 11, 31, 23, 59, 59, 999);
      filter.updatedAt = { $gte: startDate, $lte: endDate };
    }
    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await Building.find({
        owner: user._id,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      orConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      filter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(filter);

    const flats = await FlatModel.find(filter)
      .populate({
        path: "building",
        select: "_id buildingName floors",
      })
      .populate({
        path: "manager",
        select: "_id fullName",
      })
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    // Helper to get BHK label
    const getBhkLabel = (flat) => {
      if (flat.flatType === "1RK") return "1 RK";
      if (flat.flatType === "BHK") {
        const count = flat?.layoutDetails?.bedroomCount || 1;
        return `${count} BHK`;
      }
      return flat.flatType || "";
    };

    const list = flats.map((flat) => {
      const floorMeta = flat.building?.floors?.find(
        (floor) => floor.floorNumber === flat.floorNumber
      );

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: getBhkLabel(flat),
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat.floorLabel),
        floorId: floorMeta?._id || "",
        building: {
          buildingId: flat.building?._id || "",
          buildingName: safe(flat.building?.buildingName),
        },
        manager: {
          managerId: flat.manager?._id || "",
          managerName: safe(flat.manager?.fullName),
        },
        status: "Vacant",
        tolet: Boolean(flat.tolet),
        rent: safe(flat.rent, 0),
        createdAt: flat.createdAt,
        updatedAt: flat.updatedAt,
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Owner empty flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching owner empty flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch owner empty flats", error.message));
  }
});





export const buildingController = {
  createBuilding,
  getBuilding,
  searchBuildings,
  updateBuilding,
  deleteBuilding,
  getBuildingbyowner,
  getBuildingbymanager,
  selectbuilding,
  getBuildingFloors,
  getAvailableFlatsTolet,
  getOwnerBuildingsList,
  getOwnerEmptyflats
};