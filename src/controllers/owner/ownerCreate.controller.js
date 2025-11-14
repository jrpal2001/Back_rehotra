import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Manager } from "../../models/users/Manager.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import rentModel from "../../models/rent.model.js";

const getIndianStates = asyncHandler(async (req, res) => {
  try {
    // 🔥 Fetch states from model enum
    const states = Manager.schema.path("state").enumValues;

    return res.status(200).json(
      ApiResponse.success(
        states,
        "Indian states list fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in getIndianStates:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch Indian states"));
  }
});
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
    rehotraID,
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
    owner: req.user._id, // Set owner from authenticated user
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
    ...(rehotraID && { rehotraID: rehotraID.trim() }),
  };

  // ✅ Attach S3 uploaded document URLs if present
  const uploads = req.s3Uploads || {};
  if (uploads.idProof?.url) {
    managerData.idProof = uploads.idProof.url;
  }
  if (uploads.addressProof?.url) {
    managerData.addressProof = uploads.addressProof.url;
  }
  if (uploads.panCard?.url) {
    managerData.panCard = uploads.panCard.url;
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

const getMaritalStatus = asyncHandler(async (req, res) => {
  try {
    const list = Tenant.schema.path("maritalStatus").enumValues;

    return res.status(200).json(
      ApiResponse.success(
        list,
        "Marital status list fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching marital status:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch marital status"));
  }
});

const getFoodPreference = asyncHandler(async (req, res) => {
  try {
    const list = Tenant.schema.path("foodPreference").enumValues;

    return res.status(200).json(
      ApiResponse.success(
        list,
        "Food preference list fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching food preference:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch food preference"));
  }
});

const getLeaseType = asyncHandler(async (req, res) => {
  try {
    const list = Tenant.schema.path("conditions.leaseType").enumValues;

    return res.status(200).json(
      ApiResponse.success(list, "Lease types fetched successfully")
    );
  } catch (error) {
    return res.status(500).json(ApiResponse.error("Failed to fetch lease types"));
  }
});

const getPaymentMode = asyncHandler(async (req, res) => {
  try {
    const list = Tenant.schema.path("conditions.paymentMode").enumValues;

    return res.status(200).json(
      ApiResponse.success(list, "Payment modes fetched successfully")
    );
  } catch (error) {
    return res.status(500).json(ApiResponse.error("Failed to fetch payment modes"));
  }
});

const getRentIncreaseType = asyncHandler(async (req, res) => {
  try {
    const list = Tenant.schema.path("conditions.rentIncreaseType").enumValues;

    return res.status(200).json(
      ApiResponse.success(list, "Rent increase types fetched successfully")
    );
  } catch (error) {
    return res.status(500).json(ApiResponse.error("Failed to fetch rent increase types"));
  }
});

const createTenant = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw new ApiError(401, "Unauthorized - Please login first");
  }

  const userRole = req.user.role;
  if (!userRole || !["Owner", "Manager", "owner", "manager"].includes(userRole)) {
    throw new ApiError(403, "Only owners or managers can create tenants");
  }

  const {
    fullName,
    phone,
    email,
    address,
    city,
    state,
    pincode,
    gender,
    dateOfBirth,
    religion,
    rentAmount,
    leaseStart,
    leaseEnd,
    rehotraID,
    building,
    flat,
    workAddress,
    owner, // ✅ Optional: manually specify owner ID
    manager, // ✅ Optional: manually specify manager ID
  } = req.validatedBody || req.body;

  if (!fullName || !phone) {
    throw new ApiError(400, "Full name and phone number are required");
  }

  const existingTenant = await Tenant.findOne({ phone });
  if (existingTenant) {
    throw new ApiError(409, "Tenant already exists with this phone number");
  }

  // ✅ Determine owner and manager - use provided IDs or auto-detect from logged-in user
  let ownerId;
  let managerId = null;
  let createdBy = {
    role: userRole,
    userId: req.user._id,
    userName: req.user.fullName,
  };

  if (owner) {
    // ✅ Manual owner ID provided
    ownerId = owner;
  } else if (userRole.toLowerCase() === "manager") {
    // ✅ Manager creating tenant - get owner from manager record
    const managerRecord = await Manager.findById(req.user._id);
    if (!managerRecord) {
      throw new ApiError(404, "Manager not found");
    }
    ownerId = managerRecord.owner;
    managerId = manager || req.user._id; // Use provided manager ID or current user
  } else {
    // ✅ Owner creating tenant
    ownerId = req.user._id;
    managerId = manager || null; // Use provided manager ID if any
  }

  const tenantData = {
    fullName: fullName.trim(),
    phone: phone.trim(),
    role: "Tenant", // ✅ Set role explicitly
    owner: ownerId, // ✅ Assign owner
    ...(managerId && { manager: managerId }), // ✅ Assign manager if provided
    ...(building && { building }),
    ...(flat && { flat }),
    ...(email && { email: email.toLowerCase().trim() }),
    ...(address && { address: address.trim() }),
    ...(city && { city: city.trim() }),
    ...(state && { state: state.trim() }),
    ...(pincode && { pincode: pincode.trim() }),
    ...(gender && { gender }),
    ...(dateOfBirth && { dateOfBirth }),
    ...(religion && { religion }),
    ...(workAddress && { workAddress: workAddress.trim() }),
    ...(rentAmount && { rentAmount }),
    ...(leaseStart && { leaseStart }),
    ...(leaseEnd && { leaseEnd }),
    ...(rehotraID && { rehotraID: rehotraID.trim() }),
  };

  // ✅ Handle file uploads (fix: check for .url, not [0].url)
  const uploads = req.s3Uploads || {};
  if (uploads.idProof?.url) tenantData.idProof = uploads.idProof.url;
  if (uploads.addressProof?.url) tenantData.addressProof = uploads.addressProof.url;
  if (uploads.panCard?.url) tenantData.panCard = uploads.panCard.url;
  if (uploads.profilePhoto?.url) tenantData.profilePhoto = uploads.profilePhoto.url;
  
  if (uploads.signature?.url) {
    tenantData.bankDetails = {
      ...(tenantData.bankDetails || {}),
      signature: uploads.signature.url,
    };
  }

  const tenant = await Tenant.create(tenantData);
  const tenantObj = tenant.toObject();
  
  // ✅ Remove sensitive and undefined fields for cleaner response
  delete tenantObj.refreshToken;
  delete tenantObj.__v;
  
  // ✅ Remove rental-specific fields that should only appear after flat assignment
  const cleanTenant = Object.fromEntries(
    Object.entries(tenantObj).filter(([_, value]) => 
      value !== undefined && value !== null && 
      !(typeof value === 'object' && Object.keys(value).length === 0)
    )
  );

  // ✅ Include creator information in response
  return res.status(201).json(
    ApiResponse.success(
      {
        tenant: cleanTenant,
        createdBy: createdBy, // ✅ Shows who created this tenant
      },
      "Tenant created successfully"
    )
  );
});

export const ownerCreateController = {
  getIndianStates,
  getMaritalStatus,
  getFoodPreference,
  getLeaseType,
  getPaymentMode,
  getRentIncreaseType,
  createManager,
  createTenant,
};