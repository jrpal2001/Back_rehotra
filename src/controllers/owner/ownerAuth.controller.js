import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Owner } from "../../models/users/Owner.model.js";
import Otp from "../../models/users/Otp.model.js";
import { generateSMSOtp } from "../../utils/sms/generateRandomCode.js";
import { validateVerifyOtp } from "../../validation/ownerValidatior.validation.js";
import { Manager } from "../../models/users/Manager.model.js";
import BuildingModel from "../../models/Building.model.js";
import FlatModel from "../../models/Flat.model.js";
import { User } from "../../models/users/User.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";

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


const ownerProfile = asyncHandler(async (req, res) => {
  try {
    const ownerId = req.user?._id;

    if (!ownerId) {
      return res.status(401).json(ApiResponse.error("Unauthorized access"));
    }

    // Fetch owner WITH refreshToken (do NOT exclude it)
    const owner = await Owner.findById(ownerId)
      .select(
        "fullName phone email address role religion gender dateOfBirth bankDetails rehotraID " +
        "isActive buildings managers tenants totalFlats addressProof idProof panCard profilePhoto " +
        "createdAt updatedAt refreshToken"
      )
      .lean();

    if (!owner) {
      return res.status(404).json(ApiResponse.error("Owner not found"));
    }

    // Ensure bankDetails object always exists
    owner.bankDetails = owner.bankDetails || {
      bankName: null,
      accountNumber: null,
      ifscCode: null,
      accountHolderName: null,
      upiId: null,
      signature: null,
    };

    return res.json(
      ApiResponse.success(owner, "Owner profile fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error in ownerProfile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch owner profile"));
  }
});


// const ownerProfile = asyncHandler(async (req, res) => {
//   // ✅ Get owner ID from the decoded JWT (middleware should set req.user)
//   const ownerId = req.user?._id;
//   console.log("🚀 ~ ownerId:", ownerId)

//   if (!ownerId) {
//     return res.status(401).json(ApiResponse.error("Unauthorized access"));
//   }

//   // ✅ Find owner and exclude sensitive data
//   const owner = await Owner.findById(ownerId).select("-refreshToken -__v");

//   if (!owner) {
//     return res.status(404).json(ApiResponse.error("Owner not found"));
//   }

//   res.json(ApiResponse.success(owner, "Owner profile fetched successfully"));
// });

const getRoles = asyncHandler(async (req, res) => {
  try {
    // 🔥 Get enum list directly from User model
    let roleList = User.schema.path("role").enumValues;

    // ❌ Remove "Admin" from the list
    roleList = roleList.filter((r) => r !== "Admin");

    return res.status(200).json(
      ApiResponse.success(roleList, "Role list fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error in getRoles:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch role list"));
  }
});

const getReligion = asyncHandler(async (req, res) => {
  try {
    //Extract enum values dynamically from schema
    const religionList = Owner.schema.path("religion").enumValues;

    return res.status(200).json(
      ApiResponse.success(
        religionList,
        "Religion list fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in getReligion:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch religion list"));
  }
});

const getGender = asyncHandler(async (req, res) => {
  try {
    // 🔥 extract enum values dynamically from schema
    const genderList = User.schema.path("gender").enumValues;

    return res.status(200).json(
      ApiResponse.success(genderList, "Gender list fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error in getGender:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch gender list"));
  }
});

const ownerEditProfile = asyncHandler(async (req, res) => {
  const { id } = req.params; // ✅ Get ID from URL
  const user = req.user; // ✅ Authenticated user (from JWT)

  // ✅ Step 1: Authentication check
  if (!user?._id) {
    throw new ApiError(401, "Unauthorized - Please login first");
  }

  // ✅ Step 2: Role validation
  if (user.role !== "Owner" && user.role?.toLowerCase() !== "owner") {
    throw new ApiError(403, "Access denied - Only owners can update owner profiles");
  }

  // ✅ Step 3: Ensure user can only update their own profile
  if (user._id.toString() !== id.toString()) {
    throw new ApiError(403, "Access denied - You can only update your own profile");
  }

  // ✅ Step 4: Extract and sanitize body
  const {
    fullName,
    phone,
    email,
    address,
    isActive,
    religion,
    gender,
    dateOfBirth,
    education,
    occupation,
    idProof,
    addressProof,
    panCard,
    profilePhoto,
    rehotraID,
    bankDetails,
  } = req.validatedBody || req.body;

  // ✅ Step 5: Find owner in DB
  const owner = await Owner.findById(id);
  if (!owner) {
    throw new ApiError(404, "Owner not found");
  }

  // ✅ Step 6: Check for duplicate phone number
  if (phone && phone !== owner.phone) {
    const existingOwner = await Owner.findOne({ phone });
    if (existingOwner && existingOwner._id.toString() !== id.toString()) {
      throw new ApiError(409, "Phone number already exists");
    }
  }

  // ✅ Step 7: Build update object
  const updateData = {};

  // Basic info
  if (fullName !== undefined) updateData.fullName = fullName.trim();
  if (phone !== undefined) updateData.phone = phone.trim();
  if (email !== undefined) updateData.email = email ? email.toLowerCase().trim() : email;
  if (address !== undefined) updateData.address = address ? address.trim() : address;
  if (isActive !== undefined) updateData.isActive = isActive;
  if (religion !== undefined) updateData.religion = religion || null;
  if (gender !== undefined) updateData.gender = gender || null;
  if (dateOfBirth !== undefined) updateData.dateOfBirth = dateOfBirth || null;
  if (education !== undefined) updateData.education = education ? education.trim() : education;
  if (occupation !== undefined) updateData.occupation = occupation ? occupation.trim() : occupation;

  // Identity proofs
  if (idProof !== undefined) updateData.idProof = idProof || null;
  if (addressProof !== undefined) updateData.addressProof = addressProof || null;
  if (panCard !== undefined) updateData.panCard = panCard || null;
  if (profilePhoto !== undefined) updateData.profilePhoto = profilePhoto || null;
  if (rehotraID !== undefined) updateData.rehotraID = rehotraID || null;

  // ✅ Bank details
  if (bankDetails !== undefined) {
    updateData.bankDetails = {
      ...(owner.bankDetails || {}),
      ...(bankDetails.bankName !== undefined && { bankName: bankDetails.bankName || null }),
      ...(bankDetails.accountNumber !== undefined && { accountNumber: bankDetails.accountNumber || null }),
      ...(bankDetails.ifscCode !== undefined && { ifscCode: bankDetails.ifscCode || null }),
      ...(bankDetails.accountHolderName !== undefined && { accountHolderName: bankDetails.accountHolderName || null }),
      ...(bankDetails.upiId !== undefined && { upiId: bankDetails.upiId || null }),
      ...(bankDetails.signature !== undefined && { signature: bankDetails.signature || null }),
    };
  }

  // ✅ Step 8: Handle S3 file uploads (supports nested keys)
  const uploads = req.s3Uploads || {};
  console.log("🚀 ~ req.s3Uploads:", JSON.stringify(uploads, null, 2));

  for (const [key, value] of Object.entries(uploads)) {
    // Handle nested bankDetails object (from middleware)
    if (key === "bankDetails" && typeof value === "object" && !value.url) {
      // Iterate through nested fields (e.g., signature, etc.)
      for (const [nestedKey, nestedFile] of Object.entries(value)) {
        if (nestedFile?.url) {
          updateData.bankDetails = {
            ...(owner.bankDetails || {}),
            ...(updateData.bankDetails || {}),
            [nestedKey]: nestedFile.url,
          };
        }
      }
    }
    // Handle flat signature field
    else if (key === "signature" && value?.url) {
      updateData.bankDetails = {
        ...(owner.bankDetails || {}),
        ...(updateData.bankDetails || {}),
        signature: value.url,
      };
    }
    // Handle top-level file uploads (idProof, panCard, etc.)
    else if (value?.url) {
      updateData[key] = value.url;
    }
  }

  console.log("🚀 ~ updateData.bankDetails:", JSON.stringify(updateData.bankDetails, null, 2));

  // ✅ Step 9: Save updates
  const updatedOwner = await Owner.findByIdAndUpdate(
    id,
    { $set: updateData },
    { new: true, runValidators: true }
  ).select("-refreshToken -__v");

  if (!updatedOwner) {
    throw new ApiError(404, "Owner not found");
  }

  // ✅ Step 10: Respond
  return res.json(ApiResponse.success(updatedOwner, "Owner profile updated successfully"));
});

const ownerDeleteProfile = asyncHandler(async (req, res) => {
});

const getallflatbybuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Allow owner, manager, admin
    if (!user || !["owner", "manager", "admin"].includes(user.role?.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    const { buildingId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Invalid Building ID"));
    }

    // Fetch building floors
    const building = await BuildingModel.findById(buildingId);
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Fetch all flats for this building
    const flats = await FlatModel.find({ building: buildingId }).sort({ floorNumber: 1 });

    // Group by floor
    const grouped = building.floors.map((floor) => {
      return {
        floorNumber: floor.floorNumber,
        floorLabel: floor.floorLabel,
        flats: flats
          .filter((f) => f.floorNumber === floor.floorNumber)
          .map((f) => ({
            flatId: f._id,
            flatNumber: f.flatNumber,
            isAvailable: f.isAvailable,
          })),
      };
    });

    return res
      .status(200)
      .json(
        ApiResponse.success(
          { floors: grouped },
          "Flats fetched floor-wise successfully"
        )
      );

  } catch (error) {
    console.error("❌ Error:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});


const assignPropertyToManager = asyncHandler(async (req, res) => {
  try {
    const owner = req.user;
    const { managerId, buildingId, flatIds, responsibilities } = req.body;

    // 🧩 Validate required fields
    if (!managerId || !buildingId || !flatIds?.length) {
      return res
        .status(400)
        .json(ApiResponse.error("managerId, buildingId, and flatIds are required."));
    }

    // 🔍 1. Verify Manager belongs to this Owner
    const manager = await Manager.findOne({ _id: managerId, owner: owner._id });
    if (!manager) {
      return res
        .status(403)
        .json(ApiResponse.error("Invalid or unauthorized manager."));
    }

    // 🔍 2. Verify Building belongs to this Owner
    const building = await BuildingModel.findOne({ _id: buildingId, owner: owner._id });
    if (!building) {
      return res
        .status(403)
        .json(ApiResponse.error("Building not found or not owned by you."));
    }

    // 🚫 3. Check for flats already assigned to other managers
    const flatsWithDifferentManager = await FlatModel.find({
      _id: { $in: flatIds },
      owner: owner._id,
      building: buildingId,
      manager: { $nin: [null, managerId] },
    }).populate("manager", "fullName");

    if (flatsWithDifferentManager.length > 0) {
      const conflictFlats = flatsWithDifferentManager.map((f) => ({
        flatNumber: f.flatNumber,
        currentManager: f.manager?.fullName || "Unknown",
      }));

      return res.status(400).json(
        ApiResponse.error(
          "Some flats are already assigned to another manager. Please unassign them first.",
          { conflictFlats }
        )
      );
    }

    // ✅ 4. Assign only the selected flats to the manager
    const updatedFlats = await FlatModel.updateMany(
      {
        _id: { $in: flatIds },
        owner: owner._id,
        building: buildingId,
      },
      { $set: { manager: managerId } }
    );

    // ✅ 5. Update Manager's managedFlats and managedBuildings (without forcing full building)
    const flatSet = new Set([
      ...manager.managedFlats.map((f) => f.toString()),
      ...flatIds.map((id) => id.toString()),
    ]);
    manager.managedFlats = Array.from(flatSet);

    // Add building reference only if manager doesn’t already have any flat there
    const hasFlatsInBuilding = await FlatModel.exists({
      manager: managerId,
      building: buildingId,
    });
    if (hasFlatsInBuilding && !manager.managedBuildings.includes(buildingId)) {
      manager.managedBuildings.push(buildingId);
    }

    if (responsibilities) manager.responsibilities = responsibilities;
    await manager.save();

    // ⚠️ 6. DO NOT set building.manager globally (we skip linking a single manager to the whole building)
    // This allows different flats to belong to different managers inside the same building

    return res.status(200).json(
      ApiResponse.success("Flats assigned successfully to manager", {
        managerId,
        buildingId,
        assignedFlats: flatIds,
        updatedFlatsCount: updatedFlats.modifiedCount,
      })
    );
  } catch (error) {
    console.error("❌ Error assigning property:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to assign property", error.message));
  }
});

const unassignProperty = asyncHandler(async (req, res) => {
  try {
    const owner = req.user;
    const { managerId, buildingId, flatIds } = req.body;

    // ✅ 1. Validate input
    if (!managerId || !buildingId || !flatIds?.length) {
      return res
        .status(400)
        .json(ApiResponse.error("managerId, buildingId, and flatIds are required."));
    }

    // ✅ 2. Verify manager belongs to this owner
    const manager = await Manager.findOne({
      _id: managerId,
      owner: owner._id,
    });

    if (!manager) {
      return res
        .status(403)
        .json(ApiResponse.error("Invalid or unauthorized manager."));
    }

    // ✅ 3. Verify building belongs to this owner
    const building = await BuildingModel.findOne({
      _id: buildingId,
      owner: owner._id,
    });

    if (!building) {
      return res
        .status(403)
        .json(ApiResponse.error("Building not found or not owned by you."));
    }

    // ✅ 4. Unassign manager from selected flats
    const updatedFlats = await FlatModel.updateMany(
      {
        _id: { $in: flatIds },
        owner: owner._id,
        manager: managerId,
      },
      { $set: { manager: null } }
    );

    // ✅ 5. Remove these flats from manager’s managedFlats
    manager.managedFlats = manager.managedFlats.filter(
      (flatId) => !flatIds.includes(flatId.toString())
    );

    // ✅ 6. If manager no longer manages any flat from this building, remove building from manager
    const remainingFlatsInBuilding = await FlatModel.countDocuments({
      building: buildingId,
      manager: managerId,
    });

    if (remainingFlatsInBuilding === 0) {
      manager.managedBuildings = manager.managedBuildings.filter(
        (b) => b.toString() !== buildingId.toString()
      );
    }

    await manager.save();

    // ✅ 7. If building.manager matches this manager and now no flats are managed, reset it
    if (building.manager?.toString() === managerId.toString() && remainingFlatsInBuilding === 0) {
      building.manager = null;
      await building.save();
    }

    // ✅ 8. Success Response
    return res.status(200).json(
      ApiResponse.success("Manager unassigned successfully", {
        managerId,
        buildingId,
        unassignedFlatsCount: updatedFlats.modifiedCount,
      })
    );
  } catch (error) {
    console.error("❌ Error unassigning manager:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to unassign manager", error.message));
  }
});

const getManagersByOwner = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view managers."));
    }

    const managers = await Manager.find({ owner: user._id })
      .select("_id fullName rehotraID phone isActive")
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json(
        ApiResponse.success(
          managers,                        // ✅ data
          "Managers fetched successfully"  // ✅ message
        )
      );
  } catch (error) {
    console.error("❌ Error fetching managers:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch managers", error.message));
  }
});

const gettenantsbyowner = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user) {
      return res
        .status(401)
        .json(ApiResponse.error("Unauthorized access"));
    }

    const role = user.role?.toLowerCase();
    if (!["owner", "manager", "admin"].includes(role)) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    // 📌 Pagination Input
    let page = parseInt(req.query.page) || 1;
    let limit = parseInt(req.query.limit) || 10;
    let skip = (page - 1) * limit;

    let query = { isActiveTenant: false }; // fetch only inactive tenants

    // ---------------------------------------------------------
    //  ADMIN → all inactive tenants
    // ---------------------------------------------------------
    if (role === "admin") {

      const total = await Tenant.countDocuments(query);

      const tenants = await Tenant.find(query)
        .select("_id fullName phone religion rehotraID isActiveTenant owner manager flat building createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit);

      return res.status(200).json(
        ApiResponse.success(
          tenants,
          "Tenants fetched successfully",
          {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          }
        )
      );
    }

    // ---------------------------------------------------------
    //  OWNER → inactive tenants belonging to the owner
    // ---------------------------------------------------------
    if (role === "owner") {
      query.owner = user._id;

      const total = await Tenant.countDocuments(query);

      const tenants = await Tenant.find(query)
        .select("_id fullName phone religion rehotraID isActiveTenant flat building createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit);

      return res.status(200).json(
        ApiResponse.success(
          tenants,
          "Tenants fetched successfully",
          {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          }
        )
      );
    }

    // ---------------------------------------------------------
    //  MANAGER → inactive tenants under SAME OWNER
    // ---------------------------------------------------------
    if (role === "manager") {
      const managerRecord = await Manager.findById(user._id).select("owner");

      if (!managerRecord) {
        return res
          .status(403)
          .json(ApiResponse.error("Manager record not found"));
      }

      query.owner = managerRecord.owner;

      const total = await Tenant.countDocuments(query);

      const tenants = await Tenant.find(query)
        .select("_id fullName phone religion rehotraID isActiveTenant flat building createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit);

      return res.status(200).json(
        ApiResponse.success(
          tenants,
          "Tenants fetched successfully",
          {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          }
        )
      );
    }

  } catch (error) {
    console.error("❌ Error fetching tenants:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});


// const gettenantsbyowner = asyncHandler(async (req, res) => {
//   try {
//     const user = req.user;

//     if (!user) {
//       return res
//         .status(401)
//         .json(ApiResponse.error("Unauthorized access"));
//     }

//     const role = user.role?.toLowerCase();

//     // Allowed only → Owner, Manager, Admin
//     if (!["owner", "manager", "admin"].includes(role)) {
//       return res
//         .status(403)
//         .json(ApiResponse.error("Access denied"));
//     }

//     let tenants = [];

//     // ---------------------------------------------------------
//     // 1️⃣ ADMIN → Gets all tenants (only inactive)
//     // ---------------------------------------------------------
//     if (role === "admin") {
//       tenants = await Tenant.find({ isActiveTenant: false })
//         .select("_id fullName phone isActiveTenant owner manager flat building createdAt")
//         .populate("flat", "flatNumber floorNumber")
//         .populate("building", "buildingName")
//         .sort({ createdAt: -1 });

//       return res
//         .status(200)
//         .json(ApiResponse.success("Tenants fetched successfully", tenants));
//     }

//     // ---------------------------------------------------------
//     // 2️⃣ OWNER → tenants where owner = user._id (inactive only)
//     // ---------------------------------------------------------
//     if (role === "owner") {
//       tenants = await Tenant.find({
//         owner: user._id,
//         isActiveTenant: false,
//       })
//         .select("_id fullName phone isActiveTenant flat building createdAt")
//         .populate("flat", "flatNumber floorNumber")
//         .populate("building", "buildingName")
//         .sort({ createdAt: -1 });

//       return res
//         .status(200)
//         .json(ApiResponse.success("Tenants fetched successfully", tenants));
//     }

//     // ---------------------------------------------------------
//     // 3️⃣ MANAGER → Should see all tenants under the SAME OWNER
//     // manager.owner is known from Manager model
//     // ---------------------------------------------------------
//     if (role === "manager") {
//       const managerRecord = await Manager.findById(user._id).select("owner");

//       if (!managerRecord) {
//         return res
//           .status(403)
//           .json(ApiResponse.error("Manager record not found"));
//       }

//       const ownerId = managerRecord.owner;

//       tenants = await Tenant.find({
//         owner: ownerId,
//         isActiveTenant: false,
//       })
//         .select("_id fullName phone isActiveTenant flat building createdAt")
//         .populate("flat", "flatNumber floorNumber")
//         .populate("building", "buildingName")
//         .sort({ createdAt: -1 });

//       return res
//         .status(200)
//         .json(ApiResponse.success("Tenants fetched successfully", tenants));
//     }
//   } catch (error) {
//     console.error("❌ Error fetching tenants:", error);
//     return res
//       .status(500)
//       .json(ApiResponse.error("Failed to fetch tenants", error.message));
//   }
// });


export const ownerAuthController = {
  ownerRegister,
  ownerProfile,
  getReligion,
  getRoles,
  getGender,
  ownerEditProfile,
  ownerDeleteProfile,
  assignPropertyToManager,
  getManagersByOwner,
  unassignProperty,
  getallflatbybuilding,
  gettenantsbyowner,

};