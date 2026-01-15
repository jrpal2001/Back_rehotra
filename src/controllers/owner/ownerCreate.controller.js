import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Manager } from "../../models/users/Manager.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import rentModel from "../../models/rent.model.js";
import { Rehotraid } from "../../models/users/Rehotraid.model.js";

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
  // 🔍 DEBUG: Log at function entry to confirm request is reaching this code
  console.log("🚀 createManager called");
  console.log("📁 req.files:", JSON.stringify(req.files?.map(f => ({ fieldname: f.fieldname, originalname: f.originalname })) || [], null, 2));
  console.log("📤 req.s3Uploads keys:", Object.keys(req.s3Uploads || {}));

  // ✅ Check if user is authenticated
  if (!req.user) {
    throw new ApiError(401, "Unauthorized - Please login first");
  }

  // ✅ Check if user is an owner
  const userRole = req.user.role;
  if (!userRole || (userRole !== "Owner" && userRole.toLowerCase() !== "owner")) {
    throw new ApiError(403, "Only owners can create managers");
  }

  // ✅ Extract validated fields
  let {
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
    // rehotraID, - now generated from aadharCard + role
    bankDetails,
    aadharCard,
    role,
    profilePhoto, // Optional - can also come via file upload
  } = req.validatedBody || req.body;

  const user = req.user;

  // ✅ Mandatory fields
  if (!fullName || !phone) {
    throw new ApiError(400, "Full name and phone number are required");
  }

  // ✅ Validate aadharCard and role are provided
  if (!aadharCard || !role) {
    throw new ApiError(400, "Aadhar card and role are required");
  }

  // ✅ Normalize role
  const roleMap = { owner: "Owner", manager: "Manager", tenant: "Tenant" };
  const mappedRole = roleMap[role.toLowerCase()];
  if (!mappedRole) {
    throw new ApiError(400, "Invalid role. Must be Owner, Manager, or Tenant");
  }

  // ✅ Check if Aadhaar + Role already exists
  let rehotraID;
  const existingRehotra = await Rehotraid.findOne({
    aaddharCard: aadharCard,
    role: mappedRole,
  });

  if (existingRehotra) {
    // Use existing rehotraID
    rehotraID = existingRehotra.rehotraidId;
  } else {
    // Generate new Rehotra ID
    const totalUsers = await Rehotraid.countDocuments();
    const last4 = aadharCard.slice(-4);
    rehotraID = `${last4}R${mappedRole[0]}${String(totalUsers + 1).padStart(3, "0")}`;

    // Save new record
    await Rehotraid.create({
      rehotraidId: rehotraID,
      role: mappedRole,
      aaddharCard: aadharCard,
      createdBy: user._id,
    });
  }

  // ✅ Check if this rehotraID is already used by another manager
  const existingManagerWithRehotraID = await Manager.findOne({ rehotraID });
  if (existingManagerWithRehotraID) {
    throw new ApiError(409, "Rehotra ID already exists for another manager");
  }

  // ✅ Parse bankDetails from form-data (handles bracket notation like bankDetails[bankName])
  if (!bankDetails || typeof bankDetails !== "object") {
    // Check if bracket notation fields exist in body
    const body = req.validatedBody || req.body;
    const bankDetailsFromBrackets = {};
    const bankDetailKeys = ["bankName", "accountNumber", "ifscCode", "accountHolderName", "upiId"];

    for (const key of bankDetailKeys) {
      const bracketKey = `bankDetails[${key}]`;
      if (body[bracketKey]) {
        bankDetailsFromBrackets[key] = body[bracketKey];
      }
    }

    if (Object.keys(bankDetailsFromBrackets).length > 0) {
      bankDetails = bankDetailsFromBrackets;
    }
  }

  // ✅ Parse bankDetails if it comes as JSON string
  if (typeof bankDetails === "string") {
    try {
      bankDetails = JSON.parse(bankDetails);
    } catch (e) {
      throw new ApiError(400, "Invalid bankDetails format. It must be valid JSON.");
    }
  }

  // ✅ Check duplicate manager phone
  const existingManager = await Manager.findOne({ phone });
  if (existingManager) {
    throw new ApiError(409, "Manager already exists with this phone number");
  }

  // ✅ Prepare manager body
  const managerData = {
    fullName: fullName.trim(),
    phone: phone.trim(),
    owner: req.user._id,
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
    ...(bankDetails && { bankDetails }),
    ...(profilePhoto && { profilePhoto }), // Optional - can be URL or file upload
  };

  // ==============================
  //  📤  FIXED: Attach S3 file URLs
  // ==============================
  const uploads = req.s3Uploads || {};

  // 🔍 Debug: Log all S3 uploads to see what's being received
  console.log("📤 S3 Uploads received:", JSON.stringify(uploads, null, 2));

  if (uploads.idProof?.url) {
    managerData.idProof = uploads.idProof.url;
  }
  if (uploads.addressProof?.url) {
    managerData.addressProof = uploads.addressProof.url;
  }
  if (uploads.panCard?.url) {
    managerData.panCard = uploads.panCard.url;
  }
  if (uploads.profilePhoto?.url) {
    managerData.profilePhoto = uploads.profilePhoto.url;
    console.log("✅ profilePhoto URL set:", uploads.profilePhoto.url);
  } else {
    console.log("⚠️ profilePhoto NOT found in uploads");
  }

  // Handle bankDetails[signature] file upload - merge with text fields
  if (uploads.bankDetails?.signature?.url) {
    managerData.bankDetails = {
      ...(managerData.bankDetails || {}),
      signature: uploads.bankDetails.signature.url,
    };
  }

  // ==============================
  //  📌 Create Manager
  // ==============================
  const manager = await Manager.create(managerData);

  // ✅ Update Owner's managers array
  const { Owner } = await import("../../models/users/Owner.model.js");
  await Owner.findByIdAndUpdate(req.user._id, {
    $addToSet: { managers: manager._id }, // Use addToSet to prevent duplicates
  });

  // Remove sensitive fields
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

    return res
      .status(200)
      .json(
        ApiResponse.success(list, "Food preference list fetched successfully")
      );
  } catch (error) {
    console.error("❌ Error in getFoodPreference:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch food preference list"));
  }
});

const getFamilyRelations = asyncHandler(async (req, res) => {
  try {
    // Get family relations from Tenant schema
    const relations = Tenant.schema.path("familyDetails.0.relation").enumValues;

    return res
      .status(200)
      .json(
        ApiResponse.success(relations, "Family relations list fetched successfully")
      );
  } catch (error) {
    console.error("❌ Error in getFamilyRelations:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch family relations list"));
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

  // Merge validated body with raw body so that extra fields coming from
  // multipart/form-data (like familyDetails JSON) are still available.
  const mergedBody = { ...(req.body || {}), ...(req.validatedBody || {}) };

  let {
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
    rentAmount,
    leaseStart,
    leaseEnd,
    // rehotraID,
    building,
    flat,
    workAddress,
    maritalStatus,
    familyDetails,
    totalMembers,
    owner,
    manager,
    bankDetails,
    aadharCard,
    role
  } = mergedBody;

  const user = req.user;

  // ✅ Validate aadharCard and role are provided
  if (!aadharCard || !role) {
    throw new ApiError(400, "Aadhar card and role are required");
  }

  // ✅ Normalize role
  const roleMap = { owner: "Owner", manager: "Manager", tenant: "Tenant" };
  const mappedRole = roleMap[role.toLowerCase()];
  if (!mappedRole) {
    throw new ApiError(400, "Invalid role. Must be Owner, Manager, or Tenant");
  }

  // ✅ Check if Aadhaar + Role already exists
  let rehotraID;
  const existingRehotra = await Rehotraid.findOne({
    aaddharCard: aadharCard,
    role: mappedRole,
  });

  if (existingRehotra) {
    // Use existing rehotraID
    rehotraID = existingRehotra.rehotraidId;
  } else {
    // Generate new Rehotra ID
    const totalUsers = await Rehotraid.countDocuments();
    const last4 = aadharCard.slice(-4);
    rehotraID = `${last4}R${mappedRole[0]}${String(totalUsers + 1).padStart(3, "0")}`;

    // Save new record
    await Rehotraid.create({
      rehotraidId: rehotraID,
      role: mappedRole,
      aaddharCard: aadharCard,
      createdBy: user._id,
    });
  }

  // ✅ Check if this rehotraID is already used by another tenant
  const existingTenantWithRehotraID = await Tenant.findOne({ rehotraID });
  if (existingTenantWithRehotraID) {
    throw new ApiError(409, "Rehotra ID already exists for another tenant");
  }


  // If familyDetails comes as a JSON string from form-data, parse it
  if (typeof familyDetails === "string") {
    try {
      familyDetails = JSON.parse(familyDetails);
    } catch (e) {
      throw new ApiError(400, "Invalid familyDetails format. It must be valid JSON.");
    }
  }

  // ✅ Parse bankDetails from form-data (handles bracket notation like bankDetails[bankName])
  if (!bankDetails || typeof bankDetails !== "object") {
    const bankDetailsFromBrackets = {};
    const bankDetailKeys = ["bankName", "accountNumber", "ifscCode", "accountHolderName", "upiId"];

    for (const key of bankDetailKeys) {
      const bracketKey = `bankDetails[${key}]`;
      if (mergedBody[bracketKey]) {
        bankDetailsFromBrackets[key] = mergedBody[bracketKey];
      }
    }

    if (Object.keys(bankDetailsFromBrackets).length > 0) {
      bankDetails = bankDetailsFromBrackets;
    }
  }

  // If bankDetails comes as a JSON string from form-data, parse it
  if (typeof bankDetails === "string") {
    try {
      bankDetails = JSON.parse(bankDetails);
    } catch (e) {
      throw new ApiError(400, "Invalid bankDetails format. It must be valid JSON.");
    }
  }

  // Ensure totalMembers is numeric if it comes as a string from form-data
  if (typeof totalMembers === "string") {
    const parsedTotal = Number(totalMembers);
    totalMembers = Number.isNaN(parsedTotal) ? undefined : parsedTotal;
  }


  if (!fullName || !phone) {
    throw new ApiError(400, "Full name and phone number are required");
  }

  // ✅ Validate familyDetails if maritalStatus is "Family"
  if (maritalStatus === "Family") {
    if (!familyDetails || !Array.isArray(familyDetails) || familyDetails.length === 0) {
      throw new ApiError(400, "Family details are required when marital status is Family");
    }

    // Validate totalMembers = 1 (tenant) + family members
    const expectedTotalMembers = 1 + familyDetails.length;
    if (totalMembers && totalMembers !== expectedTotalMembers) {
      throw new ApiError(
        400,
        `Total members mismatch. Expected ${expectedTotalMembers} (1 tenant + ${familyDetails.length} family members), but got ${totalMembers}`
      );
    }
  }

  const existingTenant = await Tenant.findOne({ phone });
  if (existingTenant) {
    throw new ApiError(409, "Tenant already exists with this phone number");
  }

  // ✅ Check duplicate rehotraID
  if (rehotraID) {
    const existingRehotraID = await Tenant.findOne({ rehotraID: rehotraID.trim() });
    if (existingRehotraID) {
      throw new ApiError(409, "Rehotra ID already exists for another tenant");
    }
  }

  // Determine owner/manager
  let ownerId;
  let managerId = null;

  const createdBy = {
    role: userRole,
    userId: req.user._id,
    userName: req.user.fullName,
  };

  if (owner) {
    ownerId = owner;
  } else if (userRole.toLowerCase() === "manager") {
    const managerRecord = await Manager.findById(req.user._id);
    if (!managerRecord) throw new ApiError(404, "Manager not found");

    ownerId = managerRecord.owner;
    managerId = manager || req.user._id;
  } else {
    ownerId = req.user._id;
    managerId = manager || null;
  }

  // Build tenant object
  const tenantData = {
    fullName: fullName.trim(),
    phone: phone.trim(),
    role: "Tenant",
    owner: ownerId,
    ...(managerId && { manager: managerId }),
    ...(building && { building }),
    ...(flat && { flat }),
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
    ...(workAddress && { workAddress: workAddress.trim() }),
    ...(rentAmount && { rentAmount }),
    ...(leaseStart && { leaseStart }),
    ...(leaseEnd && { leaseEnd }),
    ...(rehotraID && { rehotraID: rehotraID.trim() }),
    ...(maritalStatus && { maritalStatus }),
    // Only save familyDetails if maritalStatus is "Family"
    ...(maritalStatus === "Family" && familyDetails && { familyDetails }),
    // For bachelors, totalMembers should be 1; for Family, use provided value
    ...(maritalStatus === "Bachelor"
      ? { totalMembers: 1 }
      : (totalMembers && { totalMembers })),
    ...(bankDetails && { bankDetails }),
    // 📝 Track who created this tenant
    createdBy: req.user._id,
    createdByRole: userRole === "Owner" || userRole === "owner" ? "Owner" : "Manager",
  };

  // File uploads
  const uploads = req.s3Uploads || {};
  if (uploads.idProof?.url) tenantData.idProof = uploads.idProof.url;
  if (uploads.addressProof?.url) tenantData.addressProof = uploads.addressProof.url;
  if (uploads.panCard?.url) tenantData.panCard = uploads.panCard.url;
  if (uploads.profilePhoto?.url) tenantData.profilePhoto = uploads.profilePhoto.url;

  // Handle bankDetails[signature] file upload - merge with text fields
  if (uploads.bankDetails?.signature?.url) {
    tenantData.bankDetails = {
      ...(tenantData.bankDetails || {}),
      signature: uploads.bankDetails.signature.url,
    };
  }

  // ✅ Handle family photo uploads for createTenant
  // Field names like: familyDetails[0][familyPhoto], familyDetails[1][familyPhoto]
  if (tenantData.familyDetails && Array.isArray(tenantData.familyDetails)) {
    // Check for indexed family photo uploads in s3Uploads
    if (uploads.familyDetails && typeof uploads.familyDetails === "object") {
      for (const indexKey of Object.keys(uploads.familyDetails)) {
        const index = parseInt(indexKey, 10);
        if (!isNaN(index) && tenantData.familyDetails[index]) {
          const familyPhotoUpload = uploads.familyDetails[indexKey]?.familyPhoto;
          if (familyPhotoUpload) {
            const photoUrl = Array.isArray(familyPhotoUpload)
              ? familyPhotoUpload[0]?.url
              : familyPhotoUpload?.url;
            if (photoUrl) {
              tenantData.familyDetails[index].familyPhoto = photoUrl;
            }
          }
        }
      }
    }
  }

  // Create tenant
  const tenant = await Tenant.create(tenantData);

  // ✅ Update Owner's tenants array
  const { Owner } = await import("../../models/users/Owner.model.js");
  await Owner.findByIdAndUpdate(ownerId, {
    $addToSet: { tenants: tenant._id }, // Use addToSet to prevent duplicates
  });

  const tenantObj = tenant.toObject();

  // Clean only sensitive fields
  delete tenantObj.refreshToken;
  delete tenantObj.__v;

  return res.status(201).json(
    ApiResponse.success(
      {
        tenant: tenantObj,
        createdBy,
      },
      "Tenant created successfully"
    )
  );
});

export const ownerCreateController = {
  getIndianStates,
  getMaritalStatus,
  getFoodPreference,
  getFamilyRelations,
  getLeaseType,
  getPaymentMode,
  getRentIncreaseType,
  createManager,
  createTenant,
};