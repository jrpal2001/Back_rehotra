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
import Rent from "../../models/rent.model.js";
import { deleteObjectByUrl } from "../../utils/Aws/deletObject.js";


// 🧹 Helper: Remove empty string fields recursively
const sanitizePayload = (obj) => {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizePayload(item)).filter(item => item !== undefined);
  }
  Object.keys(obj).forEach((key) => {
    if (obj[key] === "" || obj[key] === "null" || obj[key] === "undefined") {
      delete obj[key];
    } else if (typeof obj[key] === "object") {
      sanitizePayload(obj[key]);
    }
  });
  return obj;
};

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
      buildingOwnerName,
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
      propertyDirection,
    } = sanitizePayload(req.body);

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
      buildingOwnerName: buildingOwnerName || null,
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
      propertyDirection: propertyDirection || null,
    });

    // Save to DB
    await newBuilding.save();

    // ✅ Update Owner's buildings array
    const { Owner } = await import("../../models/users/Owner.model.js");
    await Owner.findByIdAndUpdate(user._id, {
      $addToSet: { buildings: newBuilding._id }, // Use addToSet to prevent duplicates
    });

    return res.status(201).json(
      ApiResponse.success(
        {
          buildingId: newBuilding._id,
          buildingOwnerName: newBuilding.buildingOwnerName,
          buildingName: newBuilding.buildingName,
          phoneNumber: newBuilding.phoneNumber,
          buildingImage: newBuilding.buildingImage,
          buildingLocationImage: newBuilding.buildingLocationImage,
          buildingAddress: newBuilding.buildingAddress,
          buildingCity: newBuilding.buildingCity,
          buildingState: newBuilding.buildingState,
          buildingPinCode: newBuilding.buildingPinCode,
          buildingLocation: newBuilding.buildingLocation, // now optional
          propertyDirection: newBuilding.propertyDirection,
          numberOfFloors: newBuilding.numberOfFloors, // Only numbered floors (1st, 2nd, etc.)
          totalFloorsWithBasementGround: newBuilding.floors?.length || 0, // All floors including Basement & Ground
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

    // 🏢 2.5️⃣ Handle Floor Removal (if requested) - by floor _id
    // Supports both single removeFloorId and array removeFloorIds
    const { removeFloorId, removeFloorIds, addFloor } = req.body;

    // Utility to generate floor label from floor number
    const getFloorLabel = (num) => {
      if (num === -1) return "Basement";
      if (num === 0) return "Ground Floor";
      const suffix =
        num % 10 === 1 && num !== 11
          ? "st"
          : num % 10 === 2 && num !== 12
            ? "nd"
            : num % 10 === 3 && num !== 13
              ? "rd"
              : "th";
      return `${num}${suffix} Floor`;
    };

    // ➕ Add New Floor(s) - supports single object, array, or count
    if (addFloor) {
      let floorsToAdd = typeof addFloor === 'string' ? JSON.parse(addFloor) : addFloor;

      // Handle count-based floor addition (e.g., { count: 2 } OR just a number)
      // This will auto-calculate the next sequential floor numbers
      let count = null;
      if (typeof floorsToAdd === 'number') {
        count = floorsToAdd;
        floorsToAdd = [];
      } else if (floorsToAdd.count !== undefined) {
        count = Number(floorsToAdd.count);
        floorsToAdd = [];
      }

      // If count is provided, generate floor numbers automatically
      if (count && count > 0) {
        // Find the maximum existing floor number (excluding basement -1 and ground 0)
        const existingFloorNumbers = building.floors.map(f => f.floorNumber);
        const maxFloorNumber = Math.max(...existingFloorNumbers.filter(n => n >= 0), 0);

        // Generate the next sequential floor numbers
        for (let i = 1; i <= count; i++) {
          const newFloorNumber = maxFloorNumber + i;
          floorsToAdd.push({
            floorNumber: newFloorNumber,
            floorLabel: getFloorLabel(newFloorNumber)
          });
        }
      }

      // Normalize to array for unified processing
      if (!Array.isArray(floorsToAdd)) {
        floorsToAdd = [floorsToAdd];
      }

      // Validate and prepare floors
      const existingFloorNumbers = building.floors.map(f => f.floorNumber);
      const duplicateFloors = [];
      const validFloors = [];

      for (const floor of floorsToAdd) {
        const floorNumber = floor.floorNumber;

        // Check for required floorNumber
        if (floorNumber === undefined || floorNumber === null) {
          return res.status(400).json(ApiResponse.error("Each floor must have a floorNumber"));
        }

        // Check if floor number already exists
        if (existingFloorNumbers.includes(floorNumber) || validFloors.some(f => f.floorNumber === floorNumber)) {
          duplicateFloors.push(floorNumber);
          continue;
        }

        // Auto-generate floorLabel if not provided
        validFloors.push({
          floorNumber: floorNumber,
          floorLabel: floor.floorLabel || getFloorLabel(floorNumber),
          flatsCount: 0
        });
      }

      if (duplicateFloors.length > 0 && validFloors.length === 0) {
        return res.status(400).json(ApiResponse.error(
          "Floor number(s) already exist",
          { duplicateFloors }
        ));
      }

      if (validFloors.length > 0) {
        // Only count floors with floorNumber > 0 for numberOfFloors
        // (Basement = -1 and Ground = 0 are NOT counted in numberOfFloors)
        const numberedFloorsCount = validFloors.filter(f => f.floorNumber > 0).length;

        await Building.findByIdAndUpdate(id, {
          $push: { floors: { $each: validFloors } },
          $inc: { numberOfFloors: numberedFloorsCount }
        });
      }

      const updatedBuilding = await Building.findById(id);
      const message = duplicateFloors.length > 0
        ? `${validFloors.length} floor(s) added. Skipped ${duplicateFloors.length} duplicate(s).`
        : `${validFloors.length} floor(s) added successfully`;

      return res.status(200).json(ApiResponse.success(updatedBuilding, message));
    }

    // ➖ Remove Floors (supports both single and multiple)
    // Normalize to array for unified processing
    let floorIdsToRemove = [];

    if (removeFloorIds) {
      // Handle stringified array from Flutter/mobile
      let parsedRemoveFloorIds = removeFloorIds;
      if (typeof removeFloorIds === 'string') {
        try {
          parsedRemoveFloorIds = JSON.parse(removeFloorIds);
        } catch (e) {
          // Single ID as string
          parsedRemoveFloorIds = [removeFloorIds];
        }
      }

      if (Array.isArray(parsedRemoveFloorIds)) {
        // Filter out empty strings and null values
        floorIdsToRemove = parsedRemoveFloorIds.filter(id => id && id.trim && id.trim() !== '');
      } else if (parsedRemoveFloorIds) {
        floorIdsToRemove = [parsedRemoveFloorIds];
      }
    } else if (removeFloorId) {
      floorIdsToRemove = [removeFloorId];
    }

    // Skip processing if no valid floor IDs to remove
    if (floorIdsToRemove.length > 0) {
      // Validate all floor IDs exist
      const floorsToRemove = [];
      const missingFloors = [];

      for (const floorId of floorIdsToRemove) {
        const floor = building.floors.find(f => f._id.toString() === floorId);
        if (floor) {
          floorsToRemove.push(floor);
        } else {
          missingFloors.push(floorId);
        }
      }

      if (missingFloors.length > 0) {
        return res.status(404).json(ApiResponse.error(
          "Some floors not found",
          { missingFloorIds: missingFloors }
        ));
      }

      // Get all floor numbers to remove
      const floorNumbers = floorsToRemove.map(f => f.floorNumber);

      // Find all flats on these floors
      const flatsOnFloors = await FlatModel.find({
        building: id,
        floorNumber: { $in: floorNumbers }
      }).populate("tenant", "_id fullName phone rehotraID")
        .populate("manager", "_id fullName phone");

      // Check for blockers (tenants or managers) on ALL floors first
      const blockedFloors = [];

      for (const floor of floorsToRemove) {
        const flatsOnThisFloor = flatsOnFloors.filter(f => f.floorNumber === floor.floorNumber);
        const flatsWithTenants = flatsOnThisFloor.filter(flat => flat.tenant);
        const flatsWithManagers = flatsOnThisFloor.filter(flat => flat.manager);

        if (flatsWithTenants.length > 0 || flatsWithManagers.length > 0) {
          blockedFloors.push({
            floorId: floor._id,
            floorNumber: floor.floorNumber,
            floorLabel: floor.floorLabel || `Floor ${floor.floorNumber}`,
            assignedTenants: flatsWithTenants.map(flat => ({
              flatId: flat._id,
              flatNumber: flat.flatNumber,
              tenant: {
                id: flat.tenant._id,
                name: flat.tenant.fullName,
                phone: flat.tenant.phone,
                rehotraID: flat.tenant.rehotraID
              }
            })),
            assignedManagers: flatsWithManagers.map(flat => ({
              flatId: flat._id,
              flatNumber: flat.flatNumber,
              manager: {
                id: flat.manager._id,
                name: flat.manager.fullName,
                phone: flat.manager.phone
              }
            }))
          });
        }
      }

      // If ANY floor has blockers, reject the entire operation
      if (blockedFloors.length > 0) {
        return res.status(400).json(ApiResponse.error(
          "Cannot remove floors with assigned tenants or managers. Please unassign first.",
          {
            message: "The following floors have assigned tenants or managers:",
            blockedFloorsCount: blockedFloors.length,
            totalFloorsRequested: floorIdsToRemove.length,
            blockedFloors: blockedFloors
          }
        ));
      }

      // ✅ No blockers - proceed to delete all floors
      const flatIds = flatsOnFloors.map(f => f._id);

      if (flatIds.length > 0) {
        // Delete rent records for these flats
        const Rent = mongoose.model("Rent");
        await Rent.deleteMany({ flat: { $in: flatIds } });

        // Delete all flats on these floors
        await FlatModel.deleteMany({ _id: { $in: flatIds } });

        // Remove flat references from building
        await Building.findByIdAndUpdate(id, {
          $pull: { flats: { $in: flatIds } }
        });
      }

      // Remove all floors from floors array
      // Only decrement numberOfFloors for numbered floors (floorNumber > 0)
      const numberedFloorsRemoved = floorsToRemove.filter(f => f.floorNumber > 0).length;

      await Building.findByIdAndUpdate(id, {
        $pull: { floors: { _id: { $in: floorIdsToRemove } } },
        $inc: { numberOfFloors: -numberedFloorsRemoved }
      });

      // Update building stats
      const updatedBuilding = await Building.findById(id);
      await updatedBuilding.updateFlatStats();

      return res.status(200).json(ApiResponse.success({
        removedFloors: floorsToRemove.map(f => ({
          floorId: f._id,
          floorNumber: f.floorNumber,
          floorLabel: f.floorLabel || `Floor ${f.floorNumber}`
        })),
        totalFloorsRemoved: floorsToRemove.length,
        deletedFlatsCount: flatIds.length
      }, `${floorsToRemove.length} floor(s) and associated flats removed successfully`));
    }

    // 🪣 3️⃣ Handle S3 image upload (same pattern as toletFlat)
    // Get existing building images
    let buildingImage = building.buildingImage || [];

    // Check if user wants to clear all images
    const clearImages = req.body.clearImages === true || req.body.clearImages === "true";

    if (clearImages) {
      req.body.buildingImage = [];
      for (const imgUrl of buildingImage) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
    }
    // Check for images from S3 upload middleware
    else if (req.s3Uploads && req.s3Uploads.buildingImage) {
      const uploadedImages = Array.isArray(req.s3Uploads.buildingImage)
        ? req.s3Uploads.buildingImage.map(img => img.url)
        : [req.s3Uploads.buildingImage.url];
      req.body.buildingImage = uploadedImages;
      for (const imgUrl of buildingImage) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
    }
    // Check if images are passed in body (as URLs array for delete/reorder)
    else if (req.body.buildingImage !== undefined) {
      if (req.body.buildingImage === "" ||
        (Array.isArray(req.body.buildingImage) && req.body.buildingImage.length === 0)) {
        req.body.buildingImage = [];
        for (const imgUrl of buildingImage) {
          if (imgUrl) await deleteObjectByUrl(imgUrl);
        }
      } else {
        const images = Array.isArray(req.body.buildingImage)
          ? req.body.buildingImage
          : [req.body.buildingImage];
        req.body.buildingImage = images.filter(img => img && img.trim());

        const newImagesSet = new Set(req.body.buildingImage);
        for (const imgUrl of buildingImage) {
          if (imgUrl && !newImagesSet.has(imgUrl)) {
            await deleteObjectByUrl(imgUrl);
          }
        }
      }
    }

    // Handle building location image
    if (req.s3Uploads && req.s3Uploads.buildingLocationImage) {
      req.body.buildingLocationImage = Array.isArray(req.s3Uploads.buildingLocationImage)
        ? req.s3Uploads.buildingLocationImage[0].url
        : req.s3Uploads.buildingLocationImage.url;
      if (building.buildingLocationImage) await deleteObjectByUrl(building.buildingLocationImage);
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
      "removeFloorId",
      "addFloor",
      "_id",
      "createdAt",
      "updatedAt",
    ];
    disallowedFields.forEach((field) => delete req.body[field]);

    // 🧹 4.5️⃣ Sanitize Body (remove empty strings)
    sanitizePayload(req.body);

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

    // Find building with managers populated
    const building = await Building.findById(id)
      .populate("managers", "_id fullName phone");

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Authorization check
    if (
      user.role?.toLowerCase() !== "owner" ||
      building.owner.toString() !== user._id.toString()
    ) {
      return res
        .status(403)
        .json(ApiResponse.error("You are not authorized to delete this building."));
    }

    // 🔍 Query flats directly from database to get accurate data
    const allFlats = await FlatModel.find({ building: id })
      .populate("tenant", "_id fullName phone rehotraID")
      .populate("manager", "_id fullName phone")
      .lean();

    // Check for flats with assigned tenants
    const flatsWithTenants = allFlats.filter(flat => flat.tenant);

    // Check for flats with assigned managers
    const flatsWithManagers = allFlats.filter(flat => flat.manager);

    // Check for managers assigned at building level
    const assignedManagers = building.managers || [];

    // If there are assigned managers or tenants, prevent deletion
    if (assignedManagers.length > 0 || flatsWithTenants.length > 0 || flatsWithManagers.length > 0) {
      const blockers = {
        message: "Cannot delete building. Please unassign the following first:",
        buildingManagers: assignedManagers.map(m => ({
          id: m._id,
          name: m.fullName,
          phone: m.phone
        })),
        flatsWithManagers: flatsWithManagers.map(flat => ({
          flatId: flat._id,
          flatNumber: flat.flatNumber,
          manager: {
            id: flat.manager._id,
            name: flat.manager.fullName,
            phone: flat.manager.phone
          }
        })),
        flatsWithTenants: flatsWithTenants.map(flat => ({
          flatId: flat._id,
          flatNumber: flat.flatNumber,
          tenant: {
            id: flat.tenant._id,
            name: flat.tenant.fullName,
            phone: flat.tenant.phone,
            rehotraID: flat.tenant.rehotraID
          }
        }))
      };

      return res.status(400).json(ApiResponse.error(
        "Cannot delete building with assigned managers or tenants",
        blockers
      ));
    }

    // ✅ No blockers - safe to delete

    // Delete S3 files
    if (building.buildingImage && Array.isArray(building.buildingImage)) {
      for (const imgUrl of building.buildingImage) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
    }
    if (building.buildingLocationImage) {
      await deleteObjectByUrl(building.buildingLocationImage);
    }

    // Get all flat IDs for this building
    const flatIds = allFlats.map(f => f._id);

    if (flatIds.length > 0) {
      // Delete all rent records for these flats
      const Rent = mongoose.model("Rent");
      await Rent.deleteMany({ flat: { $in: flatIds } });

      // Delete all flats
      await FlatModel.deleteMany({ _id: { $in: flatIds } });
    }

    // Delete the building
    await building.deleteOne();

    return res
      .status(200)
      .json(ApiResponse.success({
        deletedBuilding: building.buildingName,
        deletedFlatsCount: flatIds.length
      }, "Building and all associated flats deleted successfully"));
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

    // 🆕 Search Type: building (default), flat, tenant
    const searchType = (req.query.searchType || "building").toLowerCase();

    // 🏠 Helper: Normalize flatType search (1bhk, 1Bhk, 1 Bhk, 1BHK -> "1 BHK")
    const normalizeFlatTypeSearch = (searchTerm) => {
      if (!searchTerm) return searchTerm;

      // Remove all spaces and convert to uppercase
      const normalized = searchTerm.replace(/\s+/g, "").toUpperCase();

      // Match patterns like 1BHK, 2BHK, 10BHK, 1RK
      const bhkMatch = normalized.match(/^(\d+)(BHK|RK)$/i);
      if (bhkMatch) {
        const number = bhkMatch[1];
        const type = bhkMatch[2].toUpperCase();
        // Return regex that matches with or without space: "1BHK" or "1 BHK"
        return `${number}\\s*${type}`;
      }

      return searchTerm; // Return original if not a BHK/RK pattern
    };

    // Create normalized regex for flatType search
    const flatTypeSearchRegex = normalizeFlatTypeSearch(search);

    // ============================================================
    // 🏢 SEARCH TYPE: FLAT - Return flat-level details
    // ============================================================
    if (searchType === "flat" && search) {
      const flatQuery = {
        owner: user._id,
        $or: [
          { flatNumber: { $regex: search, $options: "i" } },
          { flatType: { $regex: flatTypeSearchRegex, $options: "i" } },  // Also search by flatType (1BHK, 2BHK, etc.)
          { floorLabel: { $regex: search, $options: "i" } },
        ]
      };

      const total = await FlatModel.countDocuments(flatQuery);

      const flats = await FlatModel.find(flatQuery)
        .populate("building", "buildingName buildingImage buildingAddress buildingCity propertyDirection")
        .populate("tenant", "fullName phone rehotraID profilePhoto")
        .populate({
          path: "previousTenants.tenant",
          select: "fullName phone"
        })
        .select("_id flatNumber flatType floorLabel rent usageType leaseAmount leaseMaintenanceAmount isAvailable hasVacancy tenant flatImage previousTenants createdAt")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean();

      // Get rent, lease, and assignment info for each flat with tenant
      const flatIds = flats.filter(f => f.tenant).map(f => f._id);
      const LeaseAgreementModel = mongoose.model("LeaseAgreement");
      const AssignmentModel = mongoose.model("Assignment");

      const [rentRecords, leaseRecords, assignmentRecords] = await Promise.all([
        Rent.find({ flat: { $in: flatIds } }).sort({ createdAt: -1 }).lean(),
        LeaseAgreementModel.find({ flat: { $in: flatIds }, status: { $in: ["Active", "Pending Acceptance"] } }).sort({ createdAt: -1 }).lean(),
        AssignmentModel.find({ flat: { $in: flatIds }, status: "Active" }).sort({ createdAt: -1 }).lean(),
      ]);

      // Create lookup maps
      const rentMap = new Map();
      rentRecords.forEach(rent => {
        const flatId = rent.flat?.toString();
        if (flatId && !rentMap.has(flatId)) {
          rentMap.set(flatId, rent);
        }
      });

      const leaseMap = new Map();
      leaseRecords.forEach(lease => {
        const flatId = lease.flat?.toString();
        if (flatId && !leaseMap.has(flatId)) {
          leaseMap.set(flatId, lease);
        }
      });

      const assignmentMap = new Map();
      assignmentRecords.forEach(assignment => {
        const flatId = assignment.flat?.toString();
        if (flatId && !assignmentMap.has(flatId)) {
          assignmentMap.set(flatId, assignment);
        }
      });

      const formattedFlats = flats.map(flat => {
        const flatIdStr = flat._id.toString();
        const rentInfo = rentMap.get(flatIdStr);
        const lease = leaseMap.get(flatIdStr);
        const assignment = assignmentMap.get(flatIdStr);
        const isLease = flat.usageType === "Lease";
        const lastPreviousTenant = flat.previousTenants?.length > 0
          ? flat.previousTenants[flat.previousTenants.length - 1]
          : null;

        return {
          flatId: flat._id,
          flatNumber: flat.flatNumber,
          flatType: flat.flatType,
          floorLabel: flat.floorLabel,
          rent: flat.rent || 0,
          leaseAmount: flat.leaseAmount || 0,
          leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
          usageType: flat.usageType || "Rent",
          isLease,
          isAvailable: flat.isAvailable,
          hasVacancy: flat.hasVacancy,
          flatImage: flat.flatImage || [],
          assignmentId: lease ? lease._id : (assignment ? assignment._id : null),
          assignmentStatus: lease ? lease.status : (assignment ? assignment.status : "Active"),
          // Lease Info for Lease flats
          leaseInfo: (isLease && lease) ? {
            leaseAgreementId: lease._id,
            leaseAmount: lease.leaseAmount || flat.leaseAmount || 0,
            leaseAmountPaid: lease.leaseAmountPaid || 0,
            leaseAmountRemaining: Math.max(0, (lease.leaseAmount || flat.leaseAmount || 0) - (lease.leaseAmountPaid || 0)),
            leaseMaintenanceAmount: lease.leaseMaintenanceAmount || flat.leaseMaintenanceAmount || 0,
            maintenancePaymentMode: lease.terms?.maintenancePaymentMode || null,
            status: lease.status || "Pending",
            leaseStartDate: lease.leaseStartDate || null,
            leaseEndDate: lease.leaseEndDate || null,
          } : null,
          // Rent & Payment info for Rent flats
          rentInfo: rentInfo ? {
            dueDate: rentInfo.rentDueDate || null,
            paymentStatus: rentInfo.paymentStatus || "Pending",
            totalPayable: rentInfo.totalPayable || 0,
            totalPaid: rentInfo.totalPaid || 0,
            remainingBalance: rentInfo.remainingBalance || 0,
          } : null,
          // Last tenant for empty flats
          lastTenant: lastPreviousTenant ? {
            name: lastPreviousTenant.tenant?.fullName || "",
            vacatedDate: lastPreviousTenant.moveOutDate || null,
          } : null,
          building: flat.building ? {
            buildingId: flat.building._id,
            buildingName: flat.building.buildingName,
            buildingImage: flat.building.buildingImage,
            buildingAddress: flat.building.buildingAddress,
            buildingCity: flat.building.buildingCity,
          } : null,
          tenant: flat.tenant ? {
            tenantId: flat.tenant._id,
            fullName: flat.tenant.fullName,
            phone: flat.tenant.phone,
            rehotraID: flat.tenant.rehotraID,
            profilePhoto: flat.tenant.profilePhoto,
          } : null,
        };
      });

      return res.status(200).json(
        ApiResponse.success(
          formattedFlats,
          "Flats fetched successfully",
          {
            responseType: "flats",
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            searchApplied: true,
            searchTerm: search,
            searchType: "flat",
          }
        )
      );
    }

    // ============================================================
    // 👤 SEARCH TYPE: TENANT - Return tenant-level details
    // ============================================================
    if (searchType === "tenant" && search) {
      const tenantQuery = {
        owner: user._id,
        role: "Tenant",
        isActiveTenant: true,
        $or: [
          { fullName: { $regex: search, $options: "i" } },
          { phone: { $regex: search, $options: "i" } },
          { rehotraID: { $regex: search, $options: "i" } },
        ]
      };

      const total = await Tenant.countDocuments(tenantQuery);

      const tenants = await Tenant.find(tenantQuery)
        .populate("flat", "flatNumber flatType floorLabel rent usageType leaseAmount leaseMaintenanceAmount flatImage")
        .populate("building", "buildingName buildingImage buildingAddress buildingCity propertyDirection")
        .select("_id fullName phone rehotraID profilePhoto maritalStatus rentAmount flat building createdAt")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean();

      // Get rent, lease, and assignment info for each tenant
      const tenantIds = tenants.map(t => t._id);
      const LeaseAgreementModel = mongoose.model("LeaseAgreement");
      const AssignmentModel = mongoose.model("Assignment");

      const [rentRecords, leaseRecords, assignmentRecords] = await Promise.all([
        Rent.find({ tenant: { $in: tenantIds } }).sort({ createdAt: -1 }).lean(),
        LeaseAgreementModel.find({ tenant: { $in: tenantIds }, status: { $in: ["Active", "Pending Acceptance"] } }).sort({ createdAt: -1 }).lean(),
        AssignmentModel.find({ tenant: { $in: tenantIds }, status: "Active" }).sort({ createdAt: -1 }).lean(),
      ]);

      // Create lookup maps by tenant ID
      const rentMap = new Map();
      rentRecords.forEach(rent => {
        const tenantId = rent.tenant?.toString();
        if (tenantId && !rentMap.has(tenantId)) {
          rentMap.set(tenantId, rent);
        }
      });

      const leaseMap = new Map();
      leaseRecords.forEach(lease => {
        const tenantId = lease.tenant?.toString();
        if (tenantId && !leaseMap.has(tenantId)) {
          leaseMap.set(tenantId, lease);
        }
      });

      const assignmentMap = new Map();
      assignmentRecords.forEach(assignment => {
        const tenantId = assignment.tenant?.toString();
        if (tenantId && !assignmentMap.has(tenantId)) {
          assignmentMap.set(tenantId, assignment);
        }
      });

      const formattedTenants = tenants.map(tenant => {
        const tenantIdStr = tenant._id.toString();
        const rentInfo = rentMap.get(tenantIdStr);
        const lease = leaseMap.get(tenantIdStr);
        const assignment = assignmentMap.get(tenantIdStr);
        const isLease = tenant.flat?.usageType === "Lease";

        return {
          tenantId: tenant._id,
          fullName: tenant.fullName,
          phone: tenant.phone,
          rehotraID: tenant.rehotraID,
          profilePhoto: tenant.profilePhoto,
          maritalStatus: tenant.maritalStatus,
          rentAmount: assignment?.rentAmount || tenant.rentAmount || tenant.flat?.rent || 0,
          assignmentId: lease ? lease._id : (assignment ? assignment._id : null),
          assignmentStatus: lease ? lease.status : (assignment ? assignment.status : "Active"),
          isLease,
          usageType: tenant.flat?.usageType || "Rent",
          // Lease Info for Lease Tenants
          leaseInfo: (isLease && lease) ? {
            leaseAgreementId: lease._id,
            leaseAmount: lease.leaseAmount || tenant.flat?.leaseAmount || 0,
            leaseAmountPaid: lease.leaseAmountPaid || 0,
            leaseAmountRemaining: Math.max(0, (lease.leaseAmount || tenant.flat?.leaseAmount || 0) - (lease.leaseAmountPaid || 0)),
            leaseMaintenanceAmount: lease.leaseMaintenanceAmount || tenant.flat?.leaseMaintenanceAmount || 0,
            maintenancePaymentMode: lease.terms?.maintenancePaymentMode || null,
            status: lease.status || "Pending",
            leaseStartDate: lease.leaseStartDate || null,
            leaseEndDate: lease.leaseEndDate || null,
          } : null,
          // Rent & Payment info for Rent Tenants
          rentInfo: rentInfo ? {
            dueDate: rentInfo.rentDueDate || null,
            paymentStatus: rentInfo.paymentStatus || "Pending",
            totalPayable: rentInfo.totalPayable || 0,
            totalPaid: rentInfo.totalPaid || 0,
            remainingBalance: rentInfo.remainingBalance || 0,
            rentStartDate: rentInfo.rentStartDate || null,
            rentEndDate: rentInfo.rentEndDate || null,
          } : null,
          flat: tenant.flat ? {
            flatId: tenant.flat._id,
            flatNumber: tenant.flat.flatNumber,
            flatType: tenant.flat.flatType,
            floorLabel: tenant.flat.floorLabel,
            rent: tenant.flat.rent || 0,
            leaseAmount: tenant.flat.leaseAmount || 0,
            leaseMaintenanceAmount: tenant.flat.leaseMaintenanceAmount || 0,
            usageType: tenant.flat.usageType || "Rent",
            isLease: tenant.flat.usageType === "Lease",
            flatImage: tenant.flat.flatImage || [],
          } : null,
          building: tenant.building ? {
            buildingId: tenant.building._id,
            buildingName: tenant.building.buildingName,
            buildingImage: tenant.building.buildingImage,
            buildingAddress: tenant.building.buildingAddress,
            buildingCity: tenant.building.buildingCity,
          } : null,
        };
      });

      return res.status(200).json(
        ApiResponse.success(
          formattedTenants,
          "Tenants fetched successfully",
          {
            responseType: "tenants",
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            searchApplied: true,
            searchTerm: search,
            searchType: "tenant",
          }
        )
      );
    }

    // ============================================================
    // 🏠 SEARCH TYPE: BUILDING (Default) - Original aggregation
    // ============================================================

    // 🔍 Initial match - only owner filter (search applied after lookups)
    let initialMatch = { owner: new mongoose.Types.ObjectId(user._id) };

    // ============================
    // 🔥 AGGREGATION PIPELINE
    // ============================

    const pipeline = [
      { $match: initialMatch },

      // Lookup flats for each building (needed for flat search)
      {
        $lookup: {
          from: "flats",
          localField: "_id",
          foreignField: "building",
          as: "flats"
        }
      },

      // Lookup tenants (from 'users' collection since Tenant is User discriminator)
      {
        $lookup: {
          from: "users",
          let: { buildingId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$building", "$$buildingId"] },
                role: "Tenant",
                isActiveTenant: true
              }
            }
          ],
          as: "tenants"
        }
      },

      // Apply search filter AFTER lookups (so we can search flats and tenants)
      ...(search ? [{
        $match: {
          $or: [
            // Building fields
            { buildingName: { $regex: search, $options: "i" } },
            { buildingCity: { $regex: search, $options: "i" } },
            { buildingAddress: { $regex: search, $options: "i" } },
            // Flat search
            { "flats.flatNumber": { $regex: search, $options: "i" } },
            { "flats.floorLabel": { $regex: search, $options: "i" } },  // Floor wise search
            { "flats.flatType": { $regex: flatTypeSearchRegex, $options: "i" } },    // Bedroom wise search (1BHK, 2BHK, etc.) - normalized
            // Tenant search
            { "tenants.fullName": { $regex: search, $options: "i" } },
            { "tenants.phone": { $regex: search, $options: "i" } },
            { "tenants.rehotraID": { $regex: search, $options: "i" } },
          ]
        }
      }] : []),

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

      // Add computed fields (flats and tenants already looked up above)
      {
        $addFields: {
          totalFlats: { $size: "$flats" },
          // A flat is occupied if isAvailable=false OR tenant is assigned (handles bachelor flats with hasVacancy=true)
          occupiedFlats: {
            $size: {
              $filter: {
                input: "$flats",
                as: "flat",
                cond: {
                  $or: [
                    { $eq: ["$$flat.isAvailable", false] },
                    { $ne: ["$$flat.tenant", null] }
                  ]
                }
              }
            }
          },
          // A flat is vacant only if isAvailable=true AND no tenant is assigned
          vacantFlats: {
            $size: {
              $filter: {
                input: "$flats",
                as: "flat",
                cond: {
                  $and: [
                    { $eq: ["$$flat.isAvailable", true] },
                    { $eq: ["$$flat.tenant", null] }
                  ]
                }
              }
            }
          },
          totalTenants: { $size: "$tenants" }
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
            phone: 1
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
          propertyDirection: 1,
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
          vacantFlats: 1,
          totalTenants: 1
        }
      }
    ];

    // Execute aggregation
    const buildings = await Building.aggregate(pipeline);

    // Count total with search filter (use aggregation for accurate count)
    const countPipeline = [
      { $match: initialMatch },
      { $lookup: { from: "flats", localField: "_id", foreignField: "building", as: "flats" } },
      {
        $lookup: {
          from: "users",
          let: { buildingId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$building", "$$buildingId"] }, role: "Tenant", isActiveTenant: true } }
          ],
          as: "tenants"
        }
      },
      ...(search ? [{
        $match: {
          $or: [
            { buildingName: { $regex: search, $options: "i" } },
            { buildingCity: { $regex: search, $options: "i" } },
            { buildingAddress: { $regex: search, $options: "i" } },
            { "flats.flatNumber": { $regex: search, $options: "i" } },
            { "flats.floorLabel": { $regex: search, $options: "i" } },
            { "flats.flatType": { $regex: flatTypeSearchRegex, $options: "i" } },
            { "tenants.fullName": { $regex: search, $options: "i" } },
            { "tenants.phone": { $regex: search, $options: "i" } },
            { "tenants.rehotraID": { $regex: search, $options: "i" } },
          ]
        }
      }] : []),
      { $count: "total" }
    ];
    const countResult = await Building.aggregate(countPipeline);
    const total = countResult.length > 0 ? countResult[0].total : 0;

    return res.status(200).json(
      ApiResponse.success(
        buildings,
        "Owner buildings fetched successfully",
        {
          responseType: "buildings",
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          searchApplied: Boolean(search),
          searchTerm: search || null,
          searchType: "building",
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
    const { search = "", page = 1, limit = 10, flatType, state, city, amenities } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // Valid flat types from schema
    const validFlatTypes = [
      "1RK", "1 BHK", "2 BHK", "3 BHK", "4 BHK", "5 BHK", "6 BHK", "7 BHK", "8 BHK", "9 BHK", "10 BHK",
      "BHK", "Flat", "Office", "Shop", "Stall", "Restaurant",
      "Warehouse", "Hospital", "Factory", "Company", "Showroom",
      "Garage", "Basement", "Cabin", "Villa", "Other"
    ];

    // Valid amenities from schema
    const validAmenities = [
      "gatedSecurity", "lift", "powerBackup", "carParking", "bikeParking",
      "water24x7", "cctv", "wasteDisposal", "maintenanceStaff", "solarHeater",
      "solarPanel", "rainWaterHarvesting", "kidsPlayArea", "petFriendly",
      "gym", "garden", "communityHall", "visitorParking", "hospitalNearby",
      "marketNearby", "schoolNearby"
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
      // Tenants can see all to-let listings from all owners
      const tenant = await Tenant.findById(user._id).select("_id");
      if (!tenant) {
        return res.status(404).json(ApiResponse.error("Tenant not found"));
      }
      // Don't filter by owner - show all public to-let listings
      ownerId = null;
    }

    // -----------------------------------------------
    // 1️⃣ SEARCH buildings by buildingName with filters
    // -----------------------------------------------
    const buildingQuery = {};

    // Search by building name
    if (searchTrimmed) {
      buildingQuery.buildingName = { $regex: searchTrimmed, $options: "i" };
    }

    // Only filter by owner if ownerId is set (Owner/Manager or linked Tenant)
    if (ownerId) {
      buildingQuery.owner = ownerId;
    }

    // Filter by state
    if (state && state.trim()) {
      buildingQuery.buildingState = { $regex: state.trim(), $options: "i" };
    }

    // Filter by city
    if (city && city.trim()) {
      buildingQuery.buildingCity = { $regex: city.trim(), $options: "i" };
    }

    // Filter by amenities (comma-separated, e.g., "lift,cctv,gym")
    if (amenities && amenities.trim()) {
      const amenitiesList = amenities.split(",").map(a => a.trim()).filter(a => validAmenities.includes(a));
      amenitiesList.forEach(amenity => {
        buildingQuery[`amenities.${amenity}`] = true;
      });
    }

    const matchedBuildings = await Building.find(buildingQuery)
      .select(
        "_id buildingOwnerName buildingName buildingAddress buildingCity buildingState buildingImage amenities propertyDirection createdAt updatedAt"
      )
      .lean();

    let result = [];

    if (matchedBuildings.length > 0) {
      // Fetch flats for each building
      for (const building of matchedBuildings) {
        const flatQuery = {
          building: building._id,
          isAvailable: true,
          tolet: true,  // Only show flats marked for to-let
        };
        if (flatType) {
          flatQuery.flatType = flatType;
        }

        const flats = await FlatModel.find(flatQuery)
          .select(
            "_id flatNumber flatType floorLabel isAvailable tolet toletSince rent flatImage createdAt updatedAt leaseAmount leaseMaintenanceAmount usageType"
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
            buildingOwnerName: building.buildingOwnerName || null,
            buildingName: building.buildingName,
            buildingImage: building.buildingImage || null,
            buildingAddress: building.buildingAddress,
            buildingCity: building.buildingCity,
            buildingState: building.buildingState,
            buildingCreatedAt: building.createdAt,
            buildingUpdatedAt: building.updatedAt,

            stats,
            ...f,
            leaseAmount: f.leaseAmount || 0,
            leaseMaintenanceAmount: f.leaseMaintenanceAmount || 0,
            usageType: f.usageType || "Rent",
            isLease: f.usageType === "Lease",
          });
        });
      }
    } else {
      // -----------------------------------------------
      // 2️⃣ SEARCH by flat number if no building match
      // -----------------------------------------------
      const flatQuery = {
        isAvailable: true,
        tolet: true,  // Only show flats marked for to-let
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
            "buildingOwnerName buildingName buildingImage buildingAddress buildingCity buildingState propertyDirection createdAt updatedAt",
        })
        .select("_id flatNumber flatType floorLabel isAvailable tolet toletSince rent flatImage createdAt updatedAt leaseAmount leaseMaintenanceAmount usageType")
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
          buildingOwnerName: b.buildingOwnerName || null,
          buildingName: b.buildingName,
          buildingImage: b.buildingImage || null,
          buildingAddress: b.buildingAddress,
          buildingCity: b.buildingCity,
          buildingState: b.buildingState,
          buildingCreatedAt: b.createdAt,
          buildingUpdatedAt: b.updatedAt,

          stats,
          ...f,
          leaseAmount: f.leaseAmount || 0,
          leaseMaintenanceAmount: f.leaseMaintenanceAmount || 0,
          usageType: f.usageType || "Rent",
          isLease: f.usageType === "Lease",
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

const getFlatsListTolet = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, flatType, state, city, amenities } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // Valid flat types from schema
    const validFlatTypes = [
      "1RK", "1 BHK", "2 BHK", "3 BHK", "4 BHK", "5 BHK", "6 BHK", "7 BHK", "8 BHK", "9 BHK", "10 BHK",
      "BHK", "Flat", "Office", "Shop", "Stall", "Restaurant",
      "Warehouse", "Hospital", "Factory", "Company", "Showroom",
      "Garage", "Basement", "Cabin", "Villa", "Other"
    ];

    // Valid amenities from schema
    const validAmenities = [
      "gatedSecurity", "lift", "powerBackup", "carParking", "bikeParking",
      "water24x7", "cctv", "wasteDisposal", "maintenanceStaff", "solarHeater",
      "solarPanel", "rainWaterHarvesting", "kidsPlayArea", "petFriendly",
      "gym", "garden", "communityHall", "visitorParking", "hospitalNearby",
      "marketNearby", "schoolNearby"
    ];

    // Validate flatType if provided
    if (flatType && !validFlatTypes.includes(flatType)) {
      return res.status(400).json(ApiResponse.error("Invalid flat type"));
    }

    // ✅ Only Owner can access this API
    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Access denied. Only owners can view this."));
    }

    const ownerId = user._id;

    // -----------------------------------------------
    // 1️⃣ SEARCH buildings by buildingName with filters
    // -----------------------------------------------
    const buildingQuery = {};

    // Search by building name
    if (searchTrimmed) {
      buildingQuery.buildingName = { $regex: searchTrimmed, $options: "i" };
    }

    // Only filter by owner if ownerId is set (Owner/Manager or linked Tenant)
    if (ownerId) {
      buildingQuery.owner = ownerId;
    }

    // Filter by state
    if (state && state.trim()) {
      buildingQuery.buildingState = { $regex: state.trim(), $options: "i" };
    }

    // Filter by city
    if (city && city.trim()) {
      buildingQuery.buildingCity = { $regex: city.trim(), $options: "i" };
    }

    // Filter by amenities (comma-separated, e.g., "lift,cctv,gym")
    if (amenities && amenities.trim()) {
      const amenitiesList = amenities.split(",").map(a => a.trim()).filter(a => validAmenities.includes(a));
      amenitiesList.forEach(amenity => {
        buildingQuery[`amenities.${amenity}`] = true;
      });
    }

    const matchedBuildings = await Building.find(buildingQuery)
      .select(
        "_id buildingOwnerName buildingName buildingAddress buildingCity buildingState buildingImage amenities propertyDirection createdAt updatedAt"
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
            "_id flatNumber flatType floorLabel isAvailable tolet toletSince rent flatImage createdAt updatedAt"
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
            buildingOwnerName: building.buildingOwnerName || null,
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
            "buildingOwnerName buildingName buildingImage buildingAddress buildingCity buildingState propertyDirection createdAt updatedAt",
        })
        .select("_id flatNumber flatType floorLabel isAvailable tolet toletSince rent flatImage createdAt updatedAt")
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
          buildingOwnerName: b.buildingOwnerName || null,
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

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Empty flats should NOT be filtered by date - we always show current empty flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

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
        ...(flat.flatType === "BHK" && { layoutDetails: flat.layoutDetails || null }),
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
        leaseAmount: flat.leaseAmount || 0,
        leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
        usageType: flat.usageType || "Rent",
        isLease: flat.usageType === "Lease",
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


/**
 * 🏢 Get Building Floors with Flats
 * Returns all floors with their flats for a building
 * Used for delete/update operations
 */
const getBuildingFloorsWithFlats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Valid building ID is required"));
    }

    // Find building
    const building = await Building.findById(buildingId).select("buildingOwnerName buildingName floors owner");
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Authorization - only owner can access
    if (building.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    // Get all flats for this building
    const flats = await FlatModel.find({ building: buildingId })
      .select("_id flatNumber flatType floorNumber tenant manager")
      .populate("tenant", "_id fullName")
      .populate("manager", "_id fullName")
      .lean();

    // Group flats by floor
    const floorsWithFlats = building.floors.map(floor => {
      const floorFlats = flats.filter(flat => flat.floorNumber === floor.floorNumber);

      return {
        _id: floor._id,
        floorNumber: floor.floorNumber,
        floorLabel: floor.floorLabel,
        flatsCount: floorFlats.length,
        flats: floorFlats.map(flat => ({
          _id: flat._id,
          flatNumber: flat.flatNumber,
          flatType: flat.flatType,
          hasTenant: !!flat.tenant,
          tenantName: flat.tenant?.fullName || null,
          hasManager: !!flat.manager,
          managerName: flat.manager?.fullName || null
        }))
      };
    });

    // Sort by floor number
    floorsWithFlats.sort((a, b) => a.floorNumber - b.floorNumber);

    return res.status(200).json(ApiResponse.success({
      buildingId: building._id,
      buildingOwnerName: building.buildingOwnerName || null,
      buildingName: building.buildingName,
      totalFloors: floorsWithFlats.length,
      totalFlats: flats.length,
      floors: floorsWithFlats
    }, "Building floors with flats fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching building floors with flats:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch data", error.message));
  }
});


/**
 * 🏢 Get Complete Building Details By ID
 * Returns all building info with floor-wise flat organization
 * Includes: building details, amenities, managers, floor-wise flats with tenant info
 */
const getBuildingDetailById = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    // Validate building ID
    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Valid building ID is required"));
    }

    // Find building with populated fields
    const building = await Building.findById(buildingId)
      .populate("owner", "_id fullName phone email rehotraID occupation education")
      .populate("managers", "_id fullName phone email rehotraID")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Authorization check - Owner, Manager, or Tenant linked to this building can access
    let hasAccess = false;

    if (user.role === "Owner" && building.owner._id.toString() === user._id.toString()) {
      hasAccess = true;
    } else if (user.role === "Manager") {
      // Check if manager is assigned to this building
      const isAssignedManager = building.managers?.some(
        (m) => m._id.toString() === user._id.toString()
      );
      if (isAssignedManager) hasAccess = true;
    } else if (user.role === "Tenant") {
      // Check if tenant belongs to any flat in this building
      const tenantFlat = await FlatModel.findOne({
        building: buildingId,
        tenant: user._id
      });
      if (tenantFlat) hasAccess = true;
    }

    if (!hasAccess) {
      return res.status(403).json(ApiResponse.error("Access denied. You are not authorized to view this building."));
    }

    // Get all flats for this building with full details
    const flats = await FlatModel.find({ building: buildingId })
      .populate("tenant", "_id fullName phone email rehotraID profileImage")
      .populate("manager", "_id fullName phone email rehotraID")
      .lean();

    // Helper to get BHK label
    const getBhkLabel = (flat) => {
      if (flat.flatType === "1RK") return "1 RK";
      if (flat.flatType === "BHK") {
        const count = flat?.layoutDetails?.bedroomCount || 1;
        return `${count} BHK`;
      }
      return flat.flatType || "";
    };

    // Group flats by floor
    const floorWiseFlats = building.floors.map((floor) => {
      const floorFlats = flats.filter((flat) => flat.floorNumber === floor.floorNumber);

      const formattedFlats = floorFlats.map((flat) => ({
        _id: flat._id,
        flatNumber: flat.flatNumber,
        flatType: flat.flatType,
        roomType: getBhkLabel(flat),
        floorNumber: flat.floorNumber,
        floorLabel: flat.floorLabel,
        areaInSqFt: flat.areaInSqFt,
        isAvailable: flat.isAvailable,
        hasVacancy: flat.hasVacancy,
        tolet: flat.tolet,
        rent: flat.rent,
        securityDeposit: flat.securityDeposit,
        rentNegotiable: flat.rentNegotiable,
        maintenanceCharges: flat.maintenanceCharges,
        membersAllowed: flat.membersAllowed,
        flatImage: flat.flatImage,
        layoutDetails: flat.layoutDetails,
        preferences: flat.preferences,
        electricity: flat.electricity,
        water: flat.water,
        appliances: flat.appliances,
        electronnics: flat.electronnics,
        kitchenAppliances: flat.kitchenAppliances,
        entertainment: flat.entertainment,
        furnitureItems: flat.furnitureItems,
        decorations: flat.decorations,
        security: flat.security,
        other: flat.other,
        fitments: flat.fitments,
        parking: flat.parking,
        tenant: flat.tenant ? {
          _id: flat.tenant._id,
          fullName: flat.tenant.fullName,
          phone: flat.tenant.phone,
          email: flat.tenant.email,
          rehotraID: flat.tenant.rehotraID,
          profileImage: flat.tenant.profileImage
        } : null,
        manager: flat.manager ? {
          _id: flat.manager._id,
          fullName: flat.manager.fullName,
          phone: flat.manager.phone,
          email: flat.manager.email,
          rehotraID: flat.manager.rehotraID
        } : null,
        previousTenantsCount: flat.previousTenants?.length || 0,
        serviceProvidersCount: flat.serviceProviders?.length || 0,
        createdAt: flat.createdAt,
        updatedAt: flat.updatedAt
      }));

      // Calculate floor stats
      const occupiedCount = formattedFlats.filter((f) => !f.isAvailable).length;
      const vacantCount = formattedFlats.filter((f) => f.isAvailable).length;
      const toletCount = formattedFlats.filter((f) => f.tolet).length;

      return {
        _id: floor._id,
        floorNumber: floor.floorNumber,
        floorLabel: floor.floorLabel,
        flatsCount: formattedFlats.length,
        occupiedFlats: occupiedCount,
        vacantFlats: vacantCount,
        toletFlats: toletCount,
        flats: formattedFlats.sort((a, b) => {
          // Sort flats by flatNumber (numeric then alpha)
          const aNum = parseInt(a.flatNumber) || 0;
          const bNum = parseInt(b.flatNumber) || 0;
          return aNum - bNum || a.flatNumber.localeCompare(b.flatNumber);
        })
      };
    });

    // Sort floors by floor number (basement first, then ground, then upper floors)
    floorWiseFlats.sort((a, b) => a.floorNumber - b.floorNumber);

    // Calculate building-wide stats
    const totalFlatsCount = flats.length;
    const occupiedFlatsCount = flats.filter((f) => !f.isAvailable).length;
    const vacantFlatsCount = flats.filter((f) => f.isAvailable).length;
    const toletFlatsCount = flats.filter((f) => f.tolet).length;

    // Build complete response
    const response = {
      _id: building._id,
      buildingName: building.buildingName,
      buildingOwnerName: building.buildingOwnerName,
      phoneNumber: building.phoneNumber,
      buildingImage: building.buildingImage,
      buildingLocationImage: building.buildingLocationImage,
      propertyDirection: building.propertyDirection,
      propertyMode: building.propertyMode,

      // Address Info
      address: {
        buildingAddress: building.buildingAddress,
        buildingCity: building.buildingCity,
        buildingState: building.buildingState,
        buildingPinCode: building.buildingPinCode,
        buildingLocation: building.buildingLocation
      },

      // Structure Info
      structure: {
        numberOfFloors: building.numberOfFloors, // Only numbered floors (1st, 2nd, 3rd, etc.)
        totalFloorsWithBasementGround: building.floors?.length || 0, // All floors including Basement & Ground
        flatsPerFloor: building.flatsPerFloor,
      },

      // Amenities
      amenities: building.amenities,

      // Utilities
      electricity: building.electricity,
      water: building.water,

      // Owner Info
      owner: building.owner ? {
        _id: building.owner._id,
        fullName: building.owner.fullName,
        phone: building.owner.phone,
        email: building.owner.email,
        rehotraID: building.owner.rehotraID,
        occupation: building.owner.occupation || null,
        education: building.owner.education || null
      } : null,

      // Managers Info (all assigned managers)
      managers: building.managers?.map((m) => ({
        _id: m._id,
        fullName: m.fullName,
        phone: m.phone,
        email: m.email,
        rehotraID: m.rehotraID
      })) || [],

      // Stats
      stats: {
        totalFlats: totalFlatsCount,
        occupiedFlats: occupiedFlatsCount,
        vacantFlats: vacantFlatsCount,
        toletFlats: toletFlatsCount,
        occupancyRate: totalFlatsCount > 0
          ? Math.round((occupiedFlatsCount / totalFlatsCount) * 100)
          : 0
      },

      // Floor-wise flats
      floors: floorWiseFlats,

      // Timestamps
      createdAt: building.createdAt,
      updatedAt: building.updatedAt
    };

    return res.status(200).json(
      ApiResponse.success(response, "Building details fetched successfully")
    );

  } catch (error) {
    console.error("❌ Error fetching building details by ID:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch building details", error.message));
  }
});

const getSimplifiedBuildingsList = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user) {
      return res.status(401).json(ApiResponse.error("Unauthorized"));
    }

    const role = user.role?.toLowerCase();
    if (role !== "owner" && role !== "manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners or managers can access this route."));
    }

    let buildings = [];

    if (role === "owner") {
      buildings = await Building.find(
        { owner: user._id },
        { buildingName: 1, floors: 1, buildingLocation: 1 }
      )
        .sort({ buildingName: 1 })
        .lean();
    } else if (role === "manager") {
      const manager = await Manager.findById(user._id).lean();
      if (!manager) {
        return res.status(404).json(ApiResponse.error("Manager not found."));
      }

      // Building IDs from manager.assignedProperties + manager.managedBuildings
      const buildingIds = [
        ...(manager.assignedProperties?.map((p) => p.building).filter(Boolean) || []),
        ...(manager.managedBuildings || [])
      ].map(id => id.toString());

      // Query buildings where manager is in building.managers array OR building ID is in buildingIds list
      buildings = await Building.find(
        {
          $or: [
            { managers: user._id },
            { _id: { $in: buildingIds } }
          ]
        },
        { buildingName: 1, floors: 1, buildingLocation: 1 }
      )
        .sort({ buildingName: 1 })
        .lean();
    }

    return res.status(200).json(
      ApiResponse.success(
        buildings,
        "Buildings list fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching simplified buildings list:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch simplified buildings list", error.message));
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
  getOwnerEmptyflats,
  getBuildingFloorsWithFlats,
  getBuildingDetailById,
  getFlatsListTolet,
  getSimplifiedBuildingsList
};