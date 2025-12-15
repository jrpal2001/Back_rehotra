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

  // Check if buildingId is provided for building-specific download
  if (buildingId) {
    const building = await BuildingModel.findById(buildingId);

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // PER-USER TRACKING: Check if THIS user has an approved request for THIS building
    const existingApprovedRequest = await Download.findOne({
      userId: userId,
      buildingId: buildingId,
      status: "Approved",
      hasDownloaded: false, // Not yet used
    });

    if (existingApprovedRequest) {
      // User has approval - mark ALL approved requests as downloaded (in case of duplicates)
      await Download.updateMany(
        {
          userId: userId,
          buildingId: buildingId,
          status: "Approved",
          hasDownloaded: false,
        },
        { $set: { hasDownloaded: true } }
      );

      return res.status(200).json(
        ApiResponse.success(
          {
            canDownload: true,
            buildingId: building._id,
            buildingName: building.buildingName,
            requestId: existingApprovedRequest._id,
          },
          "You have approval to download. Downloading now..."
        )
      );
    }

    // Check if user already has a pending request
    const existingPendingRequest = await Download.findOne({
      userId: userId,
      buildingId: buildingId,
      status: "Pending",
    });

    if (existingPendingRequest) {
      return res.status(400).json(
        ApiResponse.error("You already have a pending download request for this building.")
      );
    }

    // Check if user has a denied request - show message once, then delete
    const existingDeniedRequest = await Download.findOne({
      userId: userId,
      buildingId: buildingId,
      status: "Denied",
    }).sort({ updatedAt: -1 }); // Get most recent denial

    if (existingDeniedRequest) {
      const denialMessage = existingDeniedRequest.adminNote || "Please contact admin for more details.";

      // Delete the denied request so user can submit new one on NEXT hit
      await Download.deleteOne({ _id: existingDeniedRequest._id });

      // Show denial message (user will need to hit again to create new request)
      return res.status(403).json(
        ApiResponse.error(
          `Download request was denied. ${denialMessage}. You can now submit a new request.`
        )
      );
    }

    // No approval yet - Create new request for admin
    const request = await Download.create({
      userId,
      userName,
      userRole: user.role,
      userProfilePhoto: userInfo.profilePhoto || null,
      userRehotraID: userInfo.rehotraID || null,
      buildingId,
      buildingName,
    });

    return res
      .status(201)
      .json(ApiResponse.success(request, "Download request submitted to admin for approval"));
  }

  // No buildingId provided - general download request
  const request = await Download.create({
    userId,
    userName,
    userRole: user.role,
    userProfilePhoto: userInfo.profilePhoto || null,
    userRehotraID: userInfo.rehotraID || null,
    buildingId: null,
    buildingName: null,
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

  let notificationTitle = "";
  let notificationBody = "";

  if (action === "approve") {
    request.status = "Approved";
    request.reviewedBy = admin._id;

    // User's Download record status = "Approved" enables their download

    notificationTitle = "Download Request Approved ✅";
    notificationBody = request.buildingName
      ? `Your download request for "${request.buildingName}" has been approved. You can now download.`
      : "Your download request has been approved. You can now download.";

  } else if (action === "deny") {
    request.status = "Denied";
    request.adminNote = adminNote || "Request denied by admin";
    request.reviewedBy = admin._id;

    notificationTitle = "Download Request Denied ❌";
    notificationBody = request.buildingName
      ? `Your download request for "${request.buildingName}" has been denied. ${adminNote || ""}`
      : `Your download request has been denied. ${adminNote || ""}`;

  } else {
    return res.status(400).json(ApiResponse.error("Invalid action"));
  }

  await request.save();

  // Send notification to user
  try {
    const { sendNotificationToUser } = await import("../services/notification.service.js");
    const Notification = (await import("../firebase/notification.model.js")).default;

    // Save notification to DB using existing schema fields
    await Notification.create({
      title: notificationTitle,
      body: notificationBody,
      user: [request.userId], // Use user array with single userId
      groupName: "download_request",
    });

    // Send push notification
    await sendNotificationToUser(
      request.userId,
      notificationTitle,
      notificationBody,
      {
        type: "download_request",
        requestId: request._id.toString(),
        status: request.status,
      }
    );

    console.log(`✅ Notification sent to user ${request.userId} for download request ${action}`);
  } catch (notifError) {
    console.error("❌ Failed to send notification:", notifError.message);
    // Don't fail the request, just log the error
  }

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