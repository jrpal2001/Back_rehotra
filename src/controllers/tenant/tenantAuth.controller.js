import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import { Tenant } from "../../models/users/Tenant.model.js";


export const tenantLogin = asyncHandler(async (req, res) => {
});

export const tenantProfile = asyncHandler(async (req, res) => {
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

export const tenantEditProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Tenant" || user._id.toString() !== id.toString()) {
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
      
      if (req.s3Uploads.aadharCard) {
        req.body.aadharCard = Array.isArray(req.s3Uploads.aadharCard) 
          ? req.s3Uploads.aadharCard[0].url 
          : req.s3Uploads.aadharCard.url;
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

    // ✅ Update tenant data
    const updatedTenant = await Tenant.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    })
      .select("-refreshToken")
      .lean();

    if (!updatedTenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success("Tenant profile updated successfully", updatedTenant));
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
  tenantLogin,
  tenantProfile,
  tenantEditProfile,
  tenantDeleteProfile
};