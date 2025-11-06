import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Owner } from "../../models/users/Owner.model.js";
import Otp from "../../models/users/Otp.model.js";
import { generateSMSOtp } from "../../utils/sms/generateRandomCode.js";
import { validateVerifyOtp } from "../../validation/ownerValidatior.validation.js";

 const ownerRegister = asyncHandler(async (req, res) => {
  const { fullName, phone } = req.body;
  console.log("🚀 ~ body:", req.body)


  // ✅ Check if owner already exists
  const existingOwner = await Owner.findOne({ phone });
  console.log("🚀 ~ existingOwner:", existingOwner)
  if (existingOwner) {
    throw new ApiError(409, "Owner already registered with this phone number");
  }

  console.log("🚀 ~ phone:", phone)
  // ✅ Create new owner
  const owner = await Owner.create({
    fullName,
    phone,
  });
  console.log("🚀 ~ owner:", owner)

  return res
    .status(201)
    .json(ApiResponse.success(owner, "Owner registered successfully"));
});


export const ownerProfile = asyncHandler(async (req, res) => {
  // ✅ Get owner ID from the decoded JWT (middleware should set req.user)
  const ownerId = req.user?._id;
  console.log("🚀 ~ ownerId:", ownerId)

  if (!ownerId) {
    return res.status(401).json(ApiResponse.error("Unauthorized access"));
  }

  // ✅ Find owner and exclude sensitive data
  const owner = await Owner.findById(ownerId).select("-refreshToken -__v");

  if (!owner) {
    return res.status(404).json(ApiResponse.error("Owner not found"));
  }

  res.json(ApiResponse.success(owner, "Owner profile fetched successfully"));
});


export const ownerEditProfile = asyncHandler(async (req, res) => {
  // ✅ Get owner ID from authenticated user (more secure than params)
  const ownerId = req.user?._id;

  if (!ownerId) {
    throw new ApiError(401, "Unauthorized - Please login first");
  }

  // ✅ Ensure user is an owner
  if (req.user.role !== "Owner" && req.user.role?.toLowerCase() !== "owner") {
    throw new ApiError(403, "Access denied - Only owners can update owner profiles");
  }

  // ✅ Get validated data from request
  const {
    fullName,
    phone,
    email,
    address,
    isActive,
    religion,
    gender,
    dateOfBirth,
    education,
    occupation,
    idProof,
    addressProof,
    panCard,
    aadharCard,
    profilePhoto,
    rehotraID,
    bankDetails,
  } = req.validatedBody || req.body;

  // ✅ Find the owner
  const owner = await Owner.findById(ownerId);
  if (!owner) {
    throw new ApiError(404, "Owner not found");
  }

  // ✅ Check if phone number is being updated and if it's already taken
  if (phone && phone !== owner.phone) {
    const existingOwner = await Owner.findOne({ phone });
    if (existingOwner && existingOwner._id.toString() !== ownerId.toString()) {
      throw new ApiError(409, "Phone number already exists");
    }
  }

  // ✅ Build update object with only provided fields
  const updateData = {};

  // Basic fields
  if (fullName !== undefined) updateData.fullName = fullName.trim();
  if (phone !== undefined) updateData.phone = phone.trim();
  if (email !== undefined) updateData.email = email ? email.toLowerCase().trim() : email;
  if (address !== undefined) updateData.address = address ? address.trim() : address;
  if (isActive !== undefined) updateData.isActive = isActive;
  if (religion !== undefined) updateData.religion = religion || null;
  if (gender !== undefined) updateData.gender = gender || null;
  if (dateOfBirth !== undefined) updateData.dateOfBirth = dateOfBirth || null;
  if (education !== undefined) updateData.education = education ? education.trim() : education;
  if (occupation !== undefined) updateData.occupation = occupation ? occupation.trim() : occupation;
  
  // Identity proofs
  if (idProof !== undefined) updateData.idProof = idProof || null;
  if (addressProof !== undefined) updateData.addressProof = addressProof || null;
  if (panCard !== undefined) updateData.panCard = panCard || null;
  if (aadharCard !== undefined) updateData.aadharCard = aadharCard || null;
  if (profilePhoto !== undefined) updateData.profilePhoto = profilePhoto || null;
  if (rehotraID !== undefined) updateData.rehotraID = rehotraID || null;

  // ✅ Handle nested bankDetails object
  if (bankDetails !== undefined) {
    updateData.bankDetails = {
      ...(owner.bankDetails || {}),
      ...(bankDetails.bankName !== undefined && { bankName: bankDetails.bankName || null }),
      ...(bankDetails.accountNumber !== undefined && { accountNumber: bankDetails.accountNumber || null }),
      ...(bankDetails.ifscCode !== undefined && { ifscCode: bankDetails.ifscCode || null }),
      ...(bankDetails.accountHolderName !== undefined && { accountHolderName: bankDetails.accountHolderName || null }),
      ...(bankDetails.upiId !== undefined && { upiId: bankDetails.upiId || null }),
      ...(bankDetails.qrCode !== undefined && { qrCode: bankDetails.qrCode || null }),
      ...(bankDetails.signature !== undefined && { signature: bankDetails.signature || null }),
    };
  }

  // ✅ Handle S3 uploaded files if present
  const uploads = req.s3Uploads || {};
  if (uploads.idProof?.url) updateData.idProof = uploads.idProof.url;
  if (uploads.addressProof?.url) updateData.addressProof = uploads.addressProof.url;
  if (uploads.pancaCard?.url) updateData.panCard = uploads.pancaCard.url;
  if (uploads.profilePhoto?.url) updateData.profilePhoto = uploads.profilePhoto.url;
  if (uploads.signature?.url) {
    updateData.bankDetails = {
      ...(updateData.bankDetails || owner.bankDetails || {}),
      signature: uploads.signature.url,
    };
  }

  // ✅ Update the owner
  const updatedOwner = await Owner.findByIdAndUpdate(
    ownerId,
    { $set: updateData },
    {
      new: true, // return updated document
      runValidators: true, // apply schema validation
    }
  ).select("-refreshToken -__v");

  if (!updatedOwner) {
    throw new ApiError(404, "Owner not found");
  }

  return res.json(
    ApiResponse.success(updatedOwner, "Owner profile updated successfully")
  );
});
const ownerDeleteProfile = asyncHandler(async (req, res) => {
});


export const ownerAuthController = {
  ownerRegister,
  ownerProfile,
  ownerEditProfile,
  ownerDeleteProfile
};