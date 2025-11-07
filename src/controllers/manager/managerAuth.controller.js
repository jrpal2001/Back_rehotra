import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";


const managerLogin = asyncHandler(async (req, res) => {
});
const managerProfile = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT

    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view this profile."));
    }

    const manager = await Manager.findById(user._id)
      .populate("owner", "fullName phone email")
      .populate("managedBuildings", "buildingName buildingCity totalFlats")
      .populate("managedFlats", "flatNumber floorLabel isAvailable")
      .select("-refreshToken")
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success("Manager profile fetched successfully", manager));
  } catch (error) {
    console.error("❌ Error fetching manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager profile", error.message));
  }
});

//
// ✏️ 2️⃣ Edit Manager Profile (by ID)
//
const managerEditProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Manager" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can edit only your profile."));
    }

    // ✅ Handle file uploads (optional)
    if (req.s3Uploads && req.s3Uploads.profilePhoto?.length) {
      req.body.profilePhoto = req.s3Uploads.profilePhoto[0].url;
    }

    // ✅ Update manager data
    const updatedManager = await Manager.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    })
      .select("-refreshToken")
      .lean();

    if (!updatedManager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success("Manager profile updated successfully", updatedManager));
  } catch (error) {
    console.error("❌ Error updating manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update manager profile", error.message));
  }
});

//
// 🗑️ 3️⃣ Delete Manager Profile (by ID)
//
const managerDeleteProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Manager" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can delete only your profile."));
    }

    const deletedManager = await Manager.findByIdAndDelete(id);

    if (!deletedManager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success("Manager profile deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete manager profile", error.message));
  }
});

export const managerAuthController = {
  managerLogin,
  managerProfile,
  managerEditProfile,
  managerDeleteProfile,
};