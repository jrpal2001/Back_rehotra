import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import { Tenant } from "../../models/users/Tenant.model.js";


// export const tenantLogin = asyncHandler(async (req, res) => {
// });

const tenantProfile = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT

    if (!user || user.role !== "Tenant") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only tenants can view this profile."));
    }

    const tenant = await Tenant.findById(user._id)
      .populate("owner", "fullName phone email")
      .populate("manager", "fullName phone email")
      .populate("building", "buildingName buildingCity buildingAddress")
      .populate("flat", "flatNumber floorLabel rentAmount securityDeposit")
      .select("-refreshToken")
      .lean();

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success("Tenant profile fetched successfully", tenant));
  } catch (error) {
    console.error("❌ Error fetching tenant profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenant profile", error.message));
  }
});

const tenantEditProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user; // Logged-in user

    // Fetch tenant to check ownership/manager link
    const tenant = await Tenant.findById(id);
    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found."));
    }

    // 🧩 ACCESS CONTROL LOGIC
    const isTenant = user.role === "Tenant" && user._id.toString() === id;
    const isOwner = user.role === "Owner" && tenant.owner?.toString() === user._id.toString();
    const isManager = user.role === "Manager" && tenant.manager?.toString() === user._id.toString();

    if (!isTenant && !isOwner && !isManager) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You are not allowed to edit this tenant."));
    }

    // ✅ Handle file uploads (profilePhoto, idProof, etc.)
    if (req.s3Uploads) {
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

      if (req.s3Uploads.bankDetails?.signature) {
        if (!req.body.bankDetails) req.body.bankDetails = {};
        req.body.bankDetails.signature = Array.isArray(req.s3Uploads.bankDetails.signature)
          ? req.s3Uploads.bankDetails.signature[0].url
          : req.s3Uploads.bankDetails.signature.url;
      }
    }

    // ✅ Family validation (if maritalStatus = Family)
    if (req.body.maritalStatus === "Family") {
      const familyDetails = req.body.familyDetails;

      if (!familyDetails || !Array.isArray(familyDetails) || familyDetails.length === 0) {
        return res
          .status(400)
          .json(ApiResponse.error("Family details are required when marital status is Family"));
      }

      // Member count validation
      if (req.body.totalMembers) {
        const expectedTotal = 1 + familyDetails.length;
        if (req.body.totalMembers !== expectedTotal) {
          return res.status(400).json(
            ApiResponse.error(
              `Total members mismatch. Expected ${expectedTotal} (1 tenant + ${familyDetails.length} family members), but got ${req.body.totalMembers}`
            )
          );
        }
      }
    }

    // ✅ Update profile
    const updatedTenant = await Tenant.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    })
      .select("-refreshToken")
      .lean();

    return res.status(200).json(
      ApiResponse.success(
        updatedTenant,
        "Tenant profile updated successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error updating tenant profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update tenant profile", error.message));
  }
});


export const tenantDeleteProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Tenant" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can delete only your profile."));
    }

    const deletedTenant = await Tenant.findByIdAndDelete(id);

    if (!deletedTenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success("Tenant profile deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting tenant profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete tenant profile", error.message));
  }
});

export const tenantAuthController = {
  // tenantLogin,
  tenantProfile,
  tenantEditProfile,
  tenantDeleteProfile
};