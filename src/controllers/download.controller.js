import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { generateSMSOtp } from "../utils/sms/generateRandomCode.js";
import { ApiError } from "../utils/ApiError.js";
import Otp from "../models/users/Otp.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { validateVerifyOtp } from "../validation/ownerValidatior.validation.js";
import { Rehotraid } from "../models/users/Rehotraid.model.js";
import { User } from "../models/users/User.model.js";
import Service from "../models/Services.js";
import FlatModel from "../models/Flat.model.js";
import BuildingModel from "../models/Building.model.js";
import Rent from "../models/rent.model.js";
import FlatExpense from "../models/flatExpense.model.js";
import { Download } from "../models/download.model.js";



const createDownloadRequest = asyncHandler(async (req, res) => {
  const user = req.user;
  const { userId, userName, buildingId, buildingName } = req.body;

  if (!user || !["Owner", "Manager", "Tenant"].includes(user.role)) {
    return res.status(403).json(ApiResponse.error("Access denied"));
  }

  if (!userId || !userName) {
    return res.status(400).json(ApiResponse.error("userId and userName are required"));
  }

  // Fetch full user info
  const userInfo = await User.findById(userId).select("profilePhoto rehotraID");

  if (!userInfo) {
    return res.status(404).json(ApiResponse.error("User not found"));
  }

  const request = await Download.create({
    userId,
    userName,
    userRole: user.role,

    // ADD these two
    userProfilePhoto: userInfo.profilePhoto || null,
    userRehotraID: userInfo.rehotraID || null,

    buildingId,
    buildingName,
  });

  return res
    .status(201)
    .json(ApiResponse.success(request, "Download request submitted successfully"));
});


const adminGetAllDownloadRequests = asyncHandler(async (req, res) => {
  const admin = req.user;

  if (req.userType !== "admin") {
    return res.status(403).json(ApiResponse.error("Access denied"));
  }

  const { search, status, page = 1, limit = 10 } = req.query;

  const filter = {};
  if (status) filter.status = status;
  if (search) {
    filter.$or = [
      { userName: { $regex: search, $options: "i" } },
      { buildingName: { $regex: search, $options: "i" } },
      { userRehotraID: { $regex: search, $options: "i" } },
    ];
  }

  const total = await Download.countDocuments(filter);
  const requests = await Download.find(filter)
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(parseInt(limit));

  return res.status(200).json(
    ApiResponse.success(
      requests,
      "Requests fetched successfully",
      {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / limit),
      }
    )
  );
});


const updateDownloadRequestStatus = asyncHandler(async (req, res) => {
  const admin = req.user;
  const { id } = req.params;
  const { action, adminNote } = req.body;

  if (req.userType !== "admin") {
    return res.status(403).json(ApiResponse.error("Access denied"));
  }

  const request = await Download.findById(id);
  if (!request) {
    return res.status(404).json(ApiResponse.error("Request not found"));
  }

  if (action === "approve") {
    request.status = "Approved";
    request.reviewedBy = admin._id;
  } else if (action === "deny") {
    request.status = "Denied";
    request.adminNote = adminNote || "Request denied by admin";
    request.reviewedBy = admin._id;
  } else {
    return res.status(400).json(ApiResponse.error("Invalid action"));
  }

  await request.save();

  return res
    .status(200)
    .json(ApiResponse.success(request, `Request ${action}d successfully`));
});


const getMyDownloadRequests = asyncHandler(async (req, res) => {
  const user = req.user;

  const requests = await Download.find({ userId: user._id }).sort({ createdAt: -1 });

  return res
    .status(200)
    .json(ApiResponse.success(requests, "Fetched successfully"));
});


const getDownloadRequestById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const user = req.user;        // Owner/Manager/Tenant/Admin document
  const userType = req.userType; // "admin" | "owner" | "manager" | "tenant"

  const request = await Download.findById(id);
  if (!request) {
    return res.status(404).json(ApiResponse.error("Request not found"));
  }

  // ✅ ADMIN CAN VIEW ANY REQUEST
  if (userType === "admin") {
    return res
      .status(200)
      .json(ApiResponse.success(request, "Request fetched successfully"));
  }

  // ✅ NORMAL USER CAN VIEW ONLY THEIR OWN REQUEST
  if (request.userId.toString() !== user._id.toString()) {
    return res.status(403).json(ApiResponse.error("Access denied"));
  }

  return res
    .status(200)
    .json(ApiResponse.success(request, "Request fetched successfully"));
});





export const download = {
    createDownloadRequest,
    adminGetAllDownloadRequests,
    updateDownloadRequestStatus,
    getMyDownloadRequests,
    getDownloadRequestById,

};