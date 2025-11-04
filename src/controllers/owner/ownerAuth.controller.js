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
  const { id } = req.params;
  const updateData = req.body;

  const updatedOwner = await Owner.findByIdAndUpdate(id, updateData, {
    new: true, // return updated document
    runValidators: true, // apply schema validation
  });

  if (!updatedOwner) {
    return res.status(404).json(ApiResponse.error("Owner not found"));
  }

  res.json(ApiResponse.success("Profile updated successfully", updatedOwner));
});
const ownerDeleteProfile = asyncHandler(async (req, res) => {
});


export const ownerAuthController = {
  ownerRegister,
  ownerProfile,
  ownerEditProfile,
  ownerDeleteProfile
};