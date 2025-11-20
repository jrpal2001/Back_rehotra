import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import { Manager } from "../../models/users/Manager.model.js";


// const managerLogin = asyncHandler(async (req, res) => {
// });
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
      .populate({
        path: "assignedProperties.building",
        select: "buildingName buildingCity buildingAddress totalFlats"
      })
      .populate({
        path: "assignedProperties.flats",
        select: "flatNumber floorLabel isAvailable"
      })
      .select("-refreshToken")
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    return res.status(200).json(
      ApiResponse.success(
        manager,  // ✅ correct data
        "Manager profile fetched successfully" // ✅ correct message
      )
    );
  } catch (error) {
    console.error("❌ Error fetching manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager profile", error.message));
  }
});



//Edit Manager Profile (by ID)

const managerEditProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Manager" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can edit only your profile."));
    }

    // ✅ Handle file uploads (all document types)
    if (req.s3Uploads) {
      // Handle direct file fields
      if (req.s3Uploads.profilePhoto) {
        req.body.profilePhoto = Array.isArray(req.s3Uploads.profilePhoto) 
          ? req.s3Uploads.profilePhoto[0].url 
          : req.s3Uploads.profilePhoto.url;
      }
      
      if (req.s3Uploads.panCard) {
        req.body.panCard = Array.isArray(req.s3Uploads.panCard) 
          ? req.s3Uploads.panCard[0].url 
          : req.s3Uploads.panCard.url;
      }
      
      if (req.s3Uploads.idProof) {
        req.body.idProof = Array.isArray(req.s3Uploads.idProof) 
          ? req.s3Uploads.idProof[0].url 
          : req.s3Uploads.idProof.url;
      }
      
      if (req.s3Uploads.addressProof) {
        req.body.addressProof = Array.isArray(req.s3Uploads.addressProof) 
          ? req.s3Uploads.addressProof[0].url 
          : req.s3Uploads.addressProof.url;
      }

      // Handle nested bankDetails.signature
      if (req.s3Uploads.bankDetails?.signature) {
        if (!req.body.bankDetails) req.body.bankDetails = {};
        req.body.bankDetails.signature = Array.isArray(req.s3Uploads.bankDetails.signature)
          ? req.s3Uploads.bankDetails.signature[0].url
          : req.s3Uploads.bankDetails.signature.url;
      }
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

const getManagerResponsibilities = asyncHandler(async (req, res) => {
  const responsibilities =
    Object.keys(Manager.schema.obj.responsibilities);

  return res.status(200).json(
    ApiResponse.success(
      { responsibilities },
      "Responsibilities fetched successfully"
    )
  );
});




export const managerAuthController = {
  // managerLogin,
  managerProfile,
  managerEditProfile,
  managerDeleteProfile,
  getManagerResponsibilities,
};