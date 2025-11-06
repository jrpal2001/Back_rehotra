import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import Building from "../../models/Building.model.js";
import { uploadManagerDocsToS3 } from "../../Middlewares/s3UploadMiddleware.js";


const createBuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // decoded from verifyJWT middleware

    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can create buildings."));
    }

    const {
      buildingName,
      phoneNumber,
      buildingAddress,
      buildingCity,
      buildingState,
      buildingPinCode,
      buildingLocation,
      numberOfFloors,
      amenities,
      utilities,
    } = req.body;

    // 🧠 Validate basic fields
    if (
      !buildingName ||
      !phoneNumber ||
      !buildingAddress ||
      !buildingCity ||
      !buildingState ||
      !buildingPinCode ||
      !buildingLocation ||
      !numberOfFloors
    ) {
      return res
        .status(400)
        .json(ApiResponse.error("All required fields must be provided."));
    }

    // 📸 If image uploaded to S3
    let buildingImage = null;
    if (req.s3Uploads && req.s3Uploads.buildingImage?.length) {
      buildingImage = req.s3Uploads.buildingImage[0].url;
    }

    // 🏗️ Create building
    const newBuilding = await Building.create({
      owner: user._id,
      manager: req.body.manager || null,
      buildingName,
      phoneNumber,
      buildingImage,
      buildingAddress,
      buildingCity,
      buildingState,
      buildingPinCode,
      buildingLocation,
      numberOfFloors,
      amenities: amenities || {},
      utilities: utilities || {},
    });

    // 🧾 Response
    return res
      .status(201)
      .json(ApiResponse.success("Building created successfully", newBuilding));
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
      filter.manager = user._id;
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

    const building = await Building.findById(id);
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // 🧩 Only Owner who created it or assigned Manager can update
    if (
      user.role?.toLowerCase() !== "owner" ||
      building.owner.toString() !== user._id.toString()
    ) {
      return res
        .status(403)
        .json(ApiResponse.error("You are not authorized to update this building."));
    }

    // 📸 Handle new image if uploaded
    if (req.s3Uploads && req.s3Uploads.buildingImage?.length) {
      req.body.buildingImage = req.s3Uploads.buildingImage[0].url;
    }

    const updatedBuilding = await Building.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    });

    return res
      .status(200)
      .json(ApiResponse.success("Building updated successfully", updatedBuilding));
  } catch (error) {
    console.error("❌ Error updating building:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Internal server error", error.message));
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

export const buildingController = {
  createBuilding,
  getBuilding,
  updateBuilding,
  deleteBuilding
};