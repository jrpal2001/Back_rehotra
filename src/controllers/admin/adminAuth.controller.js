import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import Admin from "../../models/admin/Admin.js";
import bcrypt from "bcrypt";

// ✅ Admin Login Controller
 const adminLogin = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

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

  // 4️⃣ Save refresh token in DB
  admin.refreshToken = refreshToken;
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

export const adminAuthController = {
  adminLogin,
  adminProfile,
  adminEditProfile,
};