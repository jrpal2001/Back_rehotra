// // middlewares/verifyAdminJWT.js
// import jwt from 'jsonwebtoken';
// import { ApiError } from '../utils/ApiError.js';
// import { asyncHandler } from '../utils/asyncHandler.js';
// import Admin from '../models/Admin.js';

// export const verifyAdminJWT = asyncHandler(async (req, _, next) => {
//   const token =
//     req.cookies?.accessToken || req.header('Authorization')?.replace('Bearer ', '');

//   if (!token) {
//     return new ApiError(401, 'Unauthorized request — No token provided');
//   }

//   const decodedToken = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
//   const admin = await Admin.findById(decodedToken?._id).select('-refreshToken');

//   if (!admin) {
//     return new ApiError(401, 'Invalid or expired access token');
//   }

//   req.admin = admin;
//   next();
// });


import jwt from "jsonwebtoken";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import Admin from "../models/admin/Admin.js";
import {Owner} from "../models/users/Owner.model.js";
import {Manager} from "../models/users/Manager.model.js";
import {Tenant} from "../models/users/Tenant.model.js";

/**
 * ✅ Universal JWT verification middleware
 * Works for Admin, Owner, Manager, Tenant
 */
export const verifyJWT = asyncHandler(async (req, res, next) => {
  // 1️⃣ Extract token from cookies or headers
  const token =
    req.cookies?.accessToken || req.header("Authorization")?.replace("Bearer ", "");
  console.log("🚀 ~ token:", token)

  if (!token) {
    throw new ApiError(401, "Unauthorized — No token provided");
  }

  // 2️⃣ Verify token
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
  } catch (err) {
    throw new ApiError(401, "Invalid or expired access token");
  }

  // 3️⃣ Identify user role (from token payload)
  // Admin tokens use 'userType', User model tokens use 'role'
  const { _id, userType, role } = decoded;
  const roleType = userType || role; // Support both token formats

  let user;
  switch (roleType?.toLowerCase()) {
    case "admin":
      user = await Admin.findById(_id).select("-refreshToken");
      break;
    case "owner":
      user = await Owner.findById(_id).select("-refreshToken");
      break;
    case "manager":
      user = await Manager.findById(_id).select("-refreshToken");
      break;
    case "tenant":
      user = await Tenant.findById(_id).select("-refreshToken");
      break;
    default:
      throw new ApiError(403, "Invalid user type in token");
  }

  if (!user) {
    throw new ApiError(401, "User not found or token invalid");
  }

  // 4️⃣ Attach authenticated user to request
  req.user = user;
  req.userType = roleType?.toLowerCase() || user.role?.toLowerCase();

  next();
});
