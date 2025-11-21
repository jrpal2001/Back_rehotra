import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import Services from "../../models/Services.js";
import { User } from "../../models/users/User.model.js";

export const adminDashboard = asyncHandler(async (req, res) => {
});

const verifyServiceProvider = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { isVerified } = req.body; // expected: true/false

  // Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid service ID");
  }

  // Validate input
  if (typeof isVerified !== "boolean") {
    throw new ApiError(400, "isVerified must be true or false");
  }

  // Find and update
  const updatedService = await Services.findByIdAndUpdate(
    id,
    { isVerified },
    { new: true }
  );

  if (!updatedService) {
    throw new ApiError(404, "Service provider not found");
  }

  return res.status(200).json(
    ApiResponse.success(
      `Service provider has been ${isVerified ? "verified" : "unverified"} successfully`,
      updatedService
    )
  );
});

const blockUnblockUser = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { isBlocked } = req.body; // expected true or false

  // Validate ID
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid user ID");
  }

  // Validate input
  if (typeof isBlocked !== "boolean") {
    throw new ApiError(400, "isBlocked must be true or false");
  }

  const updatedUser = await User.findByIdAndUpdate(
    id,
    { isBlocked },
    { new: true }
  );

  if (!updatedUser) {
    throw new ApiError(404, "User not found");
  }

  return res.status(200).json(
    ApiResponse.success(
      `User has been ${isBlocked ? "blocked" : "unblocked"} successfully`,
      updatedUser
    )
  );
});

export const adminDashboardController = {
  adminDashboard,
  verifyServiceProvider,
  blockUnblockUser,

};