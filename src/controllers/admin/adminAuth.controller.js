import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import Admin from "../../models/admin/Admin.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import Notification from "../../firebase/notification.model.js";

// ✅ Admin Login Controller
const adminLogin = asyncHandler(async (req, res) => {
  const { email, password, fcmToken } = req.body;

  // 1️⃣ Find admin by email
  const admin = await Admin.findOne({ email });
  if (!admin) {
    throw new ApiError(404, "Admin not found with this email");
  }

  // 2️⃣ Check password
  const isMatch = await bcrypt.compare(password, admin.password);
  if (!isMatch) {
    throw new ApiError(401, "Invalid credentials");
  }

  // 3️⃣ Generate tokens
  const accessToken = admin.generateAccessToken();
  const refreshToken = admin.generateRefreshToken();

  // 4️⃣ Save refresh token & fcm token in DB
  admin.refreshToken = refreshToken;
  if (fcmToken) {
    admin.fcmToken = fcmToken; // ✅ Replace old FCM token with new one
  }
  await admin.save();

  // 5️⃣ Set cookies (optional, safer for JWT handling)
  res.cookie("accessToken", accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "Strict",
    maxAge: 2 * 24 * 60 * 60 * 1000, // 2 days
  });

  res.cookie("refreshToken", refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "Strict",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });

  // 6️⃣ Return response
  return res.status(200).json(
    ApiResponse.success(
      {
        admin: {
          id: admin._id,
          name: admin.name,
          email: admin.email,
          phone: admin.phone,
        },
        tokens: { accessToken, refreshToken },
      },
      "Admin logged in successfully"
    )
  );
});

const adminLogout = asyncHandler(async (req, res) => {
  try {
    // 1️⃣ Extract token manually (no middleware)
    const authHeader = req.header("Authorization");
    const cookieToken = req.cookies?.accessToken;
    const token = cookieToken || (authHeader?.startsWith("Bearer ") ? authHeader.split(" ")[1] : null);

    let adminId = null;

    // 2️⃣ Try to decode token (even if expired)
    if (token) {
      try {
        const decoded = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
        adminId = decoded._id;
      } catch (err) {
        // Token might be expired - try to decode without verification
        try {
          const decoded = jwt.decode(token);
          adminId = decoded?._id;
        } catch (decodeErr) {
          console.log("⚠️ Could not decode token:", decodeErr.message);
        }
      }
    }

    // 3️⃣ If we have adminId, clear refresh token and fcmToken from DB
    if (adminId) {
      const admin = await Admin.findById(adminId);
      if (admin) {
        admin.refreshToken = null;
        admin.fcmToken = null; // ✅ Clear FCM token on logout
        await admin.save();
      }
    }

    // 4️⃣ Always clear cookies (even if token is invalid)
    res.clearCookie("accessToken", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "Strict",
    });

    res.clearCookie("refreshToken", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "Strict",
    });

    // 5️⃣ Return success response
    return res
      .status(200)
      .json(ApiResponse.success({}, "Admin logged out successfully"));
  } catch (error) {
    console.error("❌ Error in adminLogout:", error);
    return res.status(500).json(ApiResponse.error("Logout failed", error.message));
  }
});

// ✅ Admin Refresh Token Controller
const refreshAdminToken = asyncHandler(async (req, res) => {
  try {
    // 1️⃣ Get refresh token from body, cookies, or header
    const incomingRefreshToken =
      req.body?.refreshToken ||
      req.cookies?.refreshToken ||
      req.header("x-refresh-token");

    if (!incomingRefreshToken) {
      return res.status(401).json(ApiResponse.error("Refresh token missing"));
    }

    // 2️⃣ Verify refresh token
    let decoded;
    try {
      decoded = jwt.verify(incomingRefreshToken, process.env.REFRESH_TOKEN_SECRET);
    } catch (err) {
      return res.status(401).json(
        ApiResponse.error("Invalid or expired refresh token. Please login again.")
      );
    }

    // 3️⃣ Check if it's an admin token
    if (decoded.userType !== "admin") {
      return res.status(401).json(ApiResponse.error("Invalid token type"));
    }

    // 4️⃣ Find admin and verify refresh token matches
    const admin = await Admin.findById(decoded._id);
    if (!admin) {
      return res.status(401).json(ApiResponse.error("Admin not found"));
    }

    if (admin.refreshToken !== incomingRefreshToken) {
      return res.status(401).json(
        ApiResponse.error("Refresh token has been revoked. Please login again.")
      );
    }

    // 5️⃣ Generate new tokens
    const newAccessToken = admin.generateAccessToken();
    const newRefreshToken = admin.generateRefreshToken();

    // 6️⃣ Update refresh token in DB
    admin.refreshToken = newRefreshToken;
    await admin.save();

    // 7️⃣ Set cookies
    res.cookie("accessToken", newAccessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "Strict",
      maxAge: 2 * 24 * 60 * 60 * 1000, // 2 days
    });

    res.cookie("refreshToken", newRefreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "Strict",
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    console.log(`✅ Admin access token refreshed for: ${admin.email}`);

    // 8️⃣ Return new tokens
    return res.status(200).json(
      ApiResponse.success(
        {
          tokens: {
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
          },
        },
        "Admin access token refreshed successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in refreshAdminToken:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to refresh access token", error.message)
    );
  }
});

const adminProfile = asyncHandler(async (req, res) => {
  // 1️⃣ Ensure the user is an admin
  if (req.userType !== "admin") {
    throw new ApiError(403, "Access denied — only admin can access this route");
  }

  // 2️⃣ Find admin details
  const admin = await Admin.findById(req.user._id).select("-password -refreshToken");
  console.log("🚀 ~ admin:", admin)
  if (!admin) {
    throw new ApiError(404, "Admin profile not found");
  }

  // 3️⃣ Send success response
  return res
    .status(200)
    .json(ApiResponse.success(admin, "Admin profile fetched successfully"));
});
const adminEditProfile = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { name, email, phone, password } = req.body;

  // 1️⃣ Find admin by ID
  const admin = await Admin.findById(id);
  if (!admin) {
    throw new ApiError(404, "Admin not found");
  }

  // 2️⃣ Update allowed fields
  if (name) admin.name = name;
  if (email) admin.email = email;
  if (phone) admin.phone = phone;

  // 3️⃣ If password is provided, hash it before saving
  if (password) {
    const salt = await bcrypt.genSalt(10);
    admin.password = await bcrypt.hash(password, salt);
  }

  // 4️⃣ Save updated admin data
  await admin.save();

  // 5️⃣ Return updated info (no tokens here)
  return res.status(200).json(
    ApiResponse.success(
      {
        admin: {
          id: admin._id,
          name: admin.name,
          email: admin.email,
          phone: admin.phone,
        },
      },
      "Admin profile updated successfully"
    )
  );
});

/**
 * 🔔 GET /admin/notifications/my
 * Get notifications for the logged-in admin
 */
const getMyNotifications = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const skip = (Number(page) - 1) * Number(limit);

  // Find notifications where this admin's ID is in the user array
  const [notifications, total] = await Promise.all([
    Notification.find({ user: req.user._id })
      .sort({ NotificationTime: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    Notification.countDocuments({ user: req.user._id }),
  ]);

  return res.status(200).json(
    ApiResponse.success(
      notifications,
      "Notifications fetched successfully",
      {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      }
    )
  );
});

/**
 * 🗑️ DELETE /admin/notifications
 * Delete one or multiple notifications
 */
const deleteNotifications = asyncHandler(async (req, res) => {
  const { notificationId, notificationIds } = req.body;

  if (!notificationId && (!notificationIds || !Array.isArray(notificationIds) || notificationIds.length === 0)) {
    throw new ApiError(400, "Please provide notificationId or notificationIds array");
  }

  const idsToDelete = notificationId ? [notificationId] : notificationIds;

  // Security: Only delete notifications that belong to this admin
  const result = await Notification.deleteMany({
    _id: { $in: idsToDelete },
    user: req.user._id, // Ensure ownership
  });

  if (result.deletedCount === 0) {
    throw new ApiError(404, "No matching notifications found to delete");
  }

  return res.status(200).json(
    ApiResponse.success(
      { deletedCount: result.deletedCount },
      `${result.deletedCount} notification(s) deleted successfully`
    )
  );
});

export const adminAuthController = {
  adminLogin,
  adminProfile,
  adminEditProfile,
  getMyNotifications,
  deleteNotifications,
  adminLogout,
  refreshAdminToken,
};