import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Manager } from "../../models/users/Manager.model.js";

const createManager = asyncHandler(async (req, res) => {
  // ✅ Check if user is authenticated
  if (!req.user) {
    throw new ApiError(401, "Unauthorized - Please login first");
  }

  // ✅ Check if user is an owner
  // mongoose discriminator sets role field to "Owner", "Manager", or "Tenant" (capitalized)
  const userRole = req.user.role;
  
  if (!userRole || (userRole !== "Owner" && userRole.toLowerCase() !== "owner")) {
    throw new ApiError(403, "Only owners can create managers");
  }

  // ✅ Get validated data from request
  const {
    fullName,
    phone,
    email,
    education,
    occupation,
    address,
    city,
    state,
    pincode,
    gender,
    dateOfBirth,
    religion,
  } = req.validatedBody || req.body;

  // ✅ Validate required fields
  if (!fullName || !phone) {
    throw new ApiError(400, "Full name and phone number are required");
  }

  // ✅ Check if manager already exists with this phone number
  const existingManager = await Manager.findOne({ phone });
  if (existingManager) {
    throw new ApiError(409, "Manager already exists with this phone number");
  }

  // ✅ Create new manager
  const managerData = {
    fullName: fullName.trim(),
    phone: phone.trim(),
    ...(email && { email: email.toLowerCase().trim() }),
    ...(education && { education: education.trim() }),
    ...(occupation && { occupation: occupation.trim() }),
    ...(address && { address: address.trim() }),
    ...(city && { city: city.trim() }),
    ...(state && { state: state.trim() }),
    ...(pincode && { pincode: pincode.trim() }),
    ...(gender && { gender }),
    ...(dateOfBirth && { dateOfBirth }),
    ...(religion && { religion }),
  };

  // ✅ Attach S3 uploaded document URLs if present
  const uploads = req.s3Uploads || {};
  if (uploads.idProof?.url) {
    managerData.idProof = uploads.idProof.url;
  }
  if (uploads.addressProof?.url) {
    managerData.addressProof = uploads.addressProof.url;
  }
  if (uploads.pancaCard?.url) {
    managerData.pancaCard = uploads.pancaCard.url;
  }
  if (uploads.signature?.url) {
    managerData.bankDetails = {
      ...(managerData.bankDetails || {}),
      signature: uploads.signature.url,
    };
  }

  const manager = await Manager.create(managerData);

  // ✅ Remove sensitive data before sending response
  const cleanManager = manager.toObject();
  delete cleanManager.refreshToken;

  return res
    .status(201)
    .json(ApiResponse.success(cleanManager, "Manager created successfully"));
});

export const ownerCreateController = {
  createManager,
  // createTenant,
};