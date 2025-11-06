import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import Flat from "../../models/Flat.model.js";
import Building from "../../models/Building.model.js";

const createFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT

    // ✅ Step 1: Only Owner can create flats
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can create flats."));
    }

    const {
      building, floorNumber, flatNumber, flatType, layoutDetails,
      areaInSqFt, rent, securityDeposit, rentNegotiable,
      maintenanceCharges, membersAllowed, preferences, electricity,
      water, appliances, kitchenAppliances, furnitureItems,
      entertainment, decorations, securityItems, otherItems
    } = req.body;

    // ✅ Step 2: Validate required fields
    if (!building || !flatNumber || !floorNumber || !flatType || !areaInSqFt || !rent || !securityDeposit) {
      return res
        .status(400)
        .json(ApiResponse.error("Required fields missing. Please check flat details."));
    }

    // ✅ Step 3: Verify building exists
    const buildingRecord = await Building.findById(building);
    if (!buildingRecord) {
      return res
        .status(404)
        .json(ApiResponse.error("Building not found."));
    }

    // ✅ Step 4: Handle Flat image from S3 (if uploaded)
    let flatImage = null;
    if (req.s3Uploads && req.s3Uploads.flatImage?.length) {
      flatImage = req.s3Uploads.flatImage[0].url;
    }

    // ✅ Step 5: Create Flat
    const newFlat = await Flat.create({
      building,
      owner: user._id,
      manager: req.body.manager || buildingRecord.manager || null,
      floorNumber,
      flatNumber,
      flatType,
      layoutDetails: flatType === "BHK" ? layoutDetails : undefined,
      areaInSqFt,
      rent,
      securityDeposit,
      rentNegotiable: rentNegotiable === "true" || rentNegotiable === true,
      maintenanceCharges: maintenanceCharges || 0,
      membersAllowed: membersAllowed || 1,
      preferences,
      electricity,
      water,
      appliances,
      kitchenAppliances,
      furnitureItems,
      entertainment,
      decorations,
      securityItems,
      otherItems,
      flatImage,
    });

    // ✅ Step 6: Link Flat with Building
    buildingRecord.flats.push(newFlat._id);
    await buildingRecord.save();

    // ✅ Step 7: Auto update building stats
    await buildingRecord.updateFlatStats();

    // ✅ Step 8: Return success response
    return res
      .status(201)
      .json(ApiResponse.success("Flat created successfully", newFlat));

  } catch (error) {
    console.error("❌ Error creating flat:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to create flat", error.message));
  }
});

const getFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // ✅ Only Owner or Manager can view flats
    if (!["owner", "manager"].includes(user.role?.toLowerCase())) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners or managers can view flats."));
    }

    const query = {};
    if (user.role.toLowerCase() === "owner") query.owner = user._id;
    if (user.role.toLowerCase() === "manager") query.manager = user._id;

    const flats = await Flat.find(query)
      .populate("building", "buildingName buildingAddress buildingCity")
      .populate("tenant", "fullName phone")
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json(ApiResponse.success("Flats fetched successfully", flats));
  } catch (error) {
    console.error("❌ Error fetching flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});
const updateFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    // ✅ Verify flat exists
    const flat = await Flat.findById(id);
    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // ✅ Authorization — only owner who created it can edit
    if (flat.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. You cannot update this flat."));
    }

    // ✅ Handle image update if new one uploaded
    let flatImage = flat.flatImage;
    if (req.s3Uploads && req.s3Uploads.flatImage?.length) {
      flatImage = req.s3Uploads.flatImage[0].url;
    }

    // ✅ Update data
    const updatedData = {
      ...req.body,
      flatImage,
    };

    const updatedFlat = await Flat.findByIdAndUpdate(id, updatedData, {
      new: true,
      runValidators: true,
    });

    return res
      .status(200)
      .json(ApiResponse.success("Flat updated successfully", updatedFlat));
  } catch (error) {
    console.error("❌ Error updating flat:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update flat", error.message));
  }
});
const deleteFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    const flat = await Flat.findById(id);
    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // ✅ Authorization
    if (flat.owner.toString() !== user._id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You cannot delete this flat."));
    }

    // ✅ Remove reference from building
    await Building.findByIdAndUpdate(flat.building, {
      $pull: { flats: flat._id },
    });

    // ✅ Delete the flat
    await flat.deleteOne();

    return res
      .status(200)
      .json(ApiResponse.success("Flat deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting flat:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete flat", error.message));
  }
});

export const flatController = {
  createFlat,
  getFlat,
  updateFlat,
  deleteFlat
};