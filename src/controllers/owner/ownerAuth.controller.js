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
import Rent from "../../models/rent.model.js";
import Payment from "../../models/payment.model.js";
import { NotificationSetting, NOTIFICATION_KEYS } from "../../models/notification.model.js";
import {
  calculatePaymentDeadline,
  isPaymentLate,
  isPaymentOnTime,
  calculateDaysLate,
  isDeadlinePassed
} from "../../utils/rentUtils.js";


// Helper: map 1-12 → month name used in Rent.month
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const ensureOwnerNotificationSettings = async (ownerId) => {
  const existing = await NotificationSetting.findOne({ owner: ownerId });
  if (existing) return existing;

  return NotificationSetting.create({ owner: ownerId, user: ownerId });
};

const getOwnerDashboard = asyncHandler(async (req, res) => {
  const authUser = req.user;

  if (!authUser || authUser.role !== "Owner") {
    throw new ApiError(403, "Only owners can access this dashboard");
  }

  const ownerId = authUser._id;

  // =========================
  // 1️⃣ Handle month & year
  // =========================
  let { month, year } = req.query;
  const now = new Date();

  const yearInt = year ? parseInt(year, 10) : now.getFullYear();

  let monthName;

  if (!month) {
    monthName = MONTH_NAMES[now.getMonth()];
  } else {
    const monthNum = parseInt(month, 10);

    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthName = MONTH_NAMES[monthNum - 1];
    } else {
      const m = month.toString().toLowerCase();
      monthName =
        MONTH_NAMES.find((n) => n.toLowerCase() === m) ||
        MONTH_NAMES[now.getMonth()];
    }
  }

  // =========================
  // 2️⃣ Flat stats (filtered by period)
  // =========================
  // Calculate the end of the requested month to filter flats that existed by that time
  const monthIndex = MONTH_NAMES.indexOf(monthName);
  const periodEndDate = new Date(yearInt, monthIndex + 1, 0, 23, 59, 59, 999); // Last day of requested month

  const flats = await FlatModel.find({
    owner: ownerId,
    createdAt: { $lte: periodEndDate } // Only flats created before or during the requested period
  }).select("_id isAvailable createdAt");

  const totalFlats = flats.length;
  const occupiedFlats = flats.filter((f) => !f.isAvailable).length;
  const emptyFlats = totalFlats - occupiedFlats;

  const occupancyPercent =
    totalFlats > 0 ? Math.round((occupiedFlats / totalFlats) * 100) : 0;

  // Get IDs of currently occupied flats
  const occupiedFlatIds = flats.filter((f) => !f.isAvailable).map((f) => f._id);
  const allFlatIds = flats.map((f) => f._id);

  // =========================
  // 3️⃣ Rent stats (current month)
  // =========================
  // Fetch ALL rents for this month (for received/payment stats)
  const allMonthlyRents = await Rent.find({
    owner: ownerId,
    month: monthName,
    year: yearInt,
    flat: { $in: allFlatIds },
    $or: [
      { status: "Active" },
      { status: { $exists: false } },
    ],
  }).select(
    "flat totalPayable totalPaid remainingBalance rentDueDate lastPaymentDate paymentStatus status expenses tenant"
  ).populate("tenant", "conditions");

  // Active rents only (for Remaining Rent calculation)
  const activeRents = allMonthlyRents.filter(
    (r) => r.status === "Active" || !r.status
  );

  // Total rent includes ALL rents (Active + Cancelled) to show full month activity
  const currentMonthTotalRent = allMonthlyRents.reduce((sum, r) => {
    const paymentMode = r.tenant?.conditions?.paymentMode || "Postpaid";
    const isDue = new Date() >= new Date(r.rentDueDate);
    const amount = (paymentMode === "Postpaid" && !isDue) ? (r.expenses || 0) : (r.totalPayable || 0);
    return sum + amount;
  }, 0);

  // Received rent is from ALL rents (including cancelled with payments)
  const currentMonthReceivedRent = allMonthlyRents.reduce(
    (sum, r) => sum + (r.totalPaid || 0),
    0
  );

  // Remaining rent is from Active rents only (what's still owed)
  const currentMonthRemainingRent = activeRents.reduce((sum, r) => {
    const paymentMode = r.tenant?.conditions?.paymentMode || "Postpaid";
    const isDue = new Date() >= new Date(r.rentDueDate);
    const remaining = (paymentMode === "Postpaid" && !isDue)
      ? Math.max(0, (r.expenses || 0) - (r.totalPaid || 0))
      : (r.remainingBalance || 0);
    return sum + remaining;
  }, 0);

  // Count UNIQUE flats for each category (not rent records)
  const uniqueFlatIds = [...new Set(allMonthlyRents.map(r => r.flat?.toString()))];
  const totalRentFlats = uniqueFlatIds.length; // Unique flats with rent entries (all)

  // Received flats from ALL rents (including cancelled with payments)
  const receivedFlatIds = [...new Set(
    allMonthlyRents.filter(r => r.totalPaid > 0).map(r => r.flat?.toString())
  )];
  const receivedRentFlats = receivedFlatIds.length;

  const remainingFlatIds = [...new Set(
    activeRents.filter(r => (r.remainingBalance || 0) > 0).map(r => r.flat?.toString())
  )];
  const remainingRentFlats = remainingFlatIds.length;

  const receivedPercent =
    currentMonthTotalRent > 0
      ? Math.min(100, Math.round((currentMonthReceivedRent / currentMonthTotalRent) * 100))
      : 0;

  const remainingPercent =
    currentMonthTotalRent > 0
      ? Math.round((currentMonthRemainingRent / currentMonthTotalRent) * 100)
      : 0;

  // =========================
  // 3.1️⃣ Last month remaining rent + %
  // =========================
  let lastMonthDate = new Date(yearInt, MONTH_NAMES.indexOf(monthName), 1);
  lastMonthDate.setMonth(lastMonthDate.getMonth() - 1);

  const lastMonthName = MONTH_NAMES[lastMonthDate.getMonth()];
  const lastMonthYear = lastMonthDate.getFullYear();

  const lastMonthRents = await Rent.find({
    owner: ownerId,
    month: lastMonthName,
    year: lastMonthYear,
    // flat: { $in: occupiedFlatIds }, // REMOVED: Should include ALL rents for last month, not just currently occupied ones
    $or: [
      { status: "Active" },
      { status: { $exists: false } },
    ],
  }).select("flat remainingBalance totalPayable status");

  const lastMonthRemainingRent = lastMonthRents.reduce(
    (sum, r) => sum + (r.remainingBalance || 0),
    0
  );

  const lastMonthTotalRent = lastMonthRents.reduce(
    (sum, r) => sum + (r.totalPayable || 0),
    0
  );

  // Count UNIQUE flats with remaining balance from last month
  const lastMonthRemainingFlatIds = [...new Set(
    lastMonthRents.filter(r => (r.remainingBalance || 0) > 0).map(r => r.flat?.toString())
  )];
  const lastMonthRemainingFlats = lastMonthRemainingFlatIds.length;

  const lastMonthPercent =
    lastMonthTotalRent > 0
      ? Math.round((lastMonthRemainingRent / lastMonthTotalRent) * 100)
      : 0;

  // =========================
  // 4️⃣ On-time vs Late payments (count UNIQUE FLATS, not rent records)
  // Using proper deadline based on payment mode:
  // - Prepaid: Must pay within rent period (by rentEndDate)
  // - Postpaid: Can pay within next month's cycle (by next period's rentEndDate)
  // =========================
  const onTimeFlatIds = new Set();
  const lateFlatIds = new Set();
  let onTimeAmount = 0;
  let lateAmount = 0;

  const paidRents = allMonthlyRents.filter((r) => r.totalPaid > 0 && r.lastPaymentDate);

  paidRents.forEach((r) => {
    const flatIdStr = r.flat?.toString();
    const paymentMode = r.tenant?.conditions?.paymentMode || "Postpaid";

    if (isPaymentOnTime(r, paymentMode)) {
      onTimeFlatIds.add(flatIdStr);
      onTimeAmount += r.totalPaid || 0;
    } else {
      lateFlatIds.add(flatIdStr);
      lateAmount += r.totalPaid || 0;
    }
  });

  // Count unique flats, not rent records
  const onTimeCount = onTimeFlatIds.size;
  const lateCount = lateFlatIds.size;

  const totalPaidRentsCount = onTimeCount + lateCount;

  const onTimePercent =
    totalPaidRentsCount > 0
      ? Math.round((onTimeCount / totalPaidRentsCount) * 100)
      : 0;

  const latePercent =
    totalPaidRentsCount > 0
      ? Math.round((lateCount / totalPaidRentsCount) * 100)
      : 0;

  // =========================
  // 5️⃣ Final Dashboard Response
  // =========================
  const dashboard = {
    period: {
      month: monthName,
      year: yearInt,
    },

    flats: {
      totalFlats,
      occupiedFlats,
      emptyFlats,
      occupancyPercent,
    },

    rent: {
      currentMonthTotalRent: {
        amount: currentMonthTotalRent,
        percent: currentMonthTotalRent > 0 ? 100 : 0,
        flats: totalRentFlats,
      },
      currentMonthReceivedRent: {
        amount: currentMonthReceivedRent,
        percent: receivedPercent,
        flats: receivedRentFlats,
      },
      currentMonthRemainingRent: {
        amount: currentMonthRemainingRent,
        percent: remainingPercent,
        flats: remainingRentFlats,
      },
      lastMonthRemainingRent: {
        amount: lastMonthRemainingRent,
        percent: lastMonthPercent,
        flats: lastMonthRemainingFlats,
      },
    },

    payments: {
      onTime: {
        count: onTimeCount,
        amount: onTimeAmount,
        percent: onTimePercent,
        flats: onTimeCount, // Same as count since each rent entry is for one flat
      },
      late: {
        count: lateCount,
        amount: lateAmount,
        percent: latePercent,
        flats: lateCount, // Same as count since each rent entry is for one flat
      },
    },
  };

  return res.json(
    ApiResponse.success(dashboard, "Owner dashboard fetched successfully")
  );
});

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
        "occupation education createdAt updatedAt refreshToken"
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
//   try {
//     const ownerId = req.user?._id;

//     if (!ownerId) {
//       return res.status(401).json(ApiResponse.error("Unauthorized access"));
//     }

//     // Fetch all owner data from MongoDB (exclude only sensitive fields)
//     const owner = await Owner.findById(ownerId)
//       .select("-token -__v")
//       .lean();

//     if (!owner) {
//       return res.status(404).json(ApiResponse.error("Owner not found"));
//     }

//     // Ensure bankDetails object always exists
//     owner.bankDetails = owner.bankDetails || {
//       bankName: null,
//       accountNumber: null,
//       ifscCode: null,
//       accountHolderName: null,
//       upiId: null,
//       signature: null,
//     };

//     return res.json(
//       ApiResponse.success(owner, "Owner profile fetched successfully")
//     );
//   } catch (error) {
//     console.error("❌ Error in ownerProfile:", error);
//     return res
//       .status(500)
//       .json(ApiResponse.error("Failed to fetch owner profile"));
//   }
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

    // Fetch only flats that are NOT assigned to a manager
    const flats = await FlatModel.find({
      building: buildingId,
      $or: [
        { manager: null },
        { manager: { $exists: false } }
      ]
    }).sort({ floorNumber: 1 });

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
// const getallflatbybuilding = asyncHandler(async (req, res) => {
//   try {
//     const user = req.user;

//     // Allow owner, manager, admin
//     if (!user || !["owner", "manager", "admin"].includes(user.role?.toLowerCase())) {
//       return res.status(403).json(ApiResponse.error("Access denied"));
//     }

//     const { buildingId } = req.params;

//     if (!mongoose.Types.ObjectId.isValid(buildingId)) {
//       return res.status(400).json(ApiResponse.error("Invalid Building ID"));
//     }

//     // Fetch building floors
//     const building = await BuildingModel.findById(buildingId);
//     if (!building) {
//       return res.status(404).json(ApiResponse.error("Building not found"));
//     }

//     // Fetch all flats for this building
//     const flats = await FlatModel.find({ building: buildingId }).sort({ floorNumber: 1 });

//     // Group by floor
//     const grouped = building.floors.map((floor) => {
//       return {
//         floorNumber: floor.floorNumber,
//         floorLabel: floor.floorLabel,
//         flats: flats
//           .filter((f) => f.floorNumber === floor.floorNumber)
//           .map((f) => ({
//             flatId: f._id,
//             flatNumber: f.flatNumber,
//             isAvailable: f.isAvailable,
//           })),
//       };
//     });

//     return res
//       .status(200)
//       .json(
//         ApiResponse.success(
//           { floors: grouped },
//           "Flats fetched floor-wise successfully"
//         )
//       );

//   } catch (error) {
//     console.error("❌ Error:", error);
//     return res.status(500).json(ApiResponse.error("Failed to fetch flats", error.message));
//   }
// });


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

    // 🚫 3. Check if flats already assigned to a manager
    const flatsWithManager = await FlatModel.find({
      _id: { $in: flatIds },
      owner: owner._id,
      building: buildingId,
      manager: { $ne: null },
    }).populate("manager", "fullName");

    if (flatsWithManager.length > 0) {
      // Separate flats assigned to different manager vs same manager
      const flatsWithDifferentManager = flatsWithManager.filter(
        (f) => f.manager._id.toString() !== managerId.toString()
      );
      const flatsAlreadyAssignedToSameManager = flatsWithManager.filter(
        (f) => f.manager._id.toString() === managerId.toString()
      );

      // If any flats are assigned to a different manager, block the operation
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

      // If all flats are already assigned to the same manager, inform the user
      if (flatsAlreadyAssignedToSameManager.length === flatIds.length) {
        return res.status(400).json(
          ApiResponse.error(
            "All selected flats are already assigned to this manager.",
            {
              alreadyAssignedFlats: flatsAlreadyAssignedToSameManager.map((f) => ({
                flatNumber: f.flatNumber,
                manager: f.manager?.fullName || "Unknown",
              })),
            }
          )
        );
      }

      // If some flats are already assigned to the same manager, warn but continue
      if (flatsAlreadyAssignedToSameManager.length > 0) {
        console.log(
          `⚠️ ${flatsAlreadyAssignedToSameManager.length} flat(s) already assigned to this manager, skipping them.`
        );
      }
    }

    // ✅ 4. Assign flats to manager
    const updatedFlats = await FlatModel.updateMany(
      {
        _id: { $in: flatIds },
        owner: owner._id,
        building: buildingId,
      },
      { $set: { manager: managerId } }
    );

    // ✅ 5. Update manager's flat list
    const flatSet = new Set([
      ...manager.managedFlats.map((f) => f.toString()),
      ...flatIds.map((id) => id.toString()),
    ]);
    manager.managedFlats = Array.from(flatSet);

    // Add building if manager has any flat inside this building
    const hasFlatsInBuilding = await FlatModel.exists({
      manager: managerId,
      building: buildingId,
    });
    if (hasFlatsInBuilding && !manager.managedBuildings.includes(buildingId)) {
      manager.managedBuildings.push(buildingId);
    }

    // ✅ Update assignedProperties array
    const existingPropertyIndex = manager.assignedProperties.findIndex(
      (prop) => prop.building?.toString() === buildingId.toString()
    );

    if (existingPropertyIndex >= 0) {
      // Building already exists, merge flats
      const existingFlats = manager.assignedProperties[existingPropertyIndex].flats.map(f => f.toString());
      const mergedFlats = [...new Set([...existingFlats, ...flatIds.map(id => id.toString())])];
      manager.assignedProperties[existingPropertyIndex].flats = mergedFlats;
    } else {
      // New building assignment
      manager.assignedProperties.push({
        building: buildingId,
        flats: flatIds,
      });
    }

    if (responsibilities) {
      manager.responsibilities = responsibilities;
    }

    await manager.save();

    // ✅ 6. Update building.managers array (add manager if not already present)
    const newManagerId = managerId.toString();
    const isManagerInBuilding = building.managers?.some(m => m.toString() === newManagerId);

    if (!isManagerInBuilding) {
      if (!building.managers) building.managers = [];
      building.managers.push(managerId);
      await building.save();
    }

    // Verify the update by fetching the building again
    const verifyBuilding = await BuildingModel.findById(buildingId).select('managers buildingName').lean();

    // 🎯 Final Correct Response Format
    return res.status(200).json(
      ApiResponse.success(
        {
          managerId,
          buildingId,
          assignedFlats: flatIds,
          updatedFlatsCount: updatedFlats.matchedCount, // Use matchedCount instead of modifiedCount
          modifiedCount: updatedFlats.modifiedCount, // How many were actually updated
          buildingManagerUpdated: verifyBuilding.managers?.some(m => m.toString() === newManagerId),
        },
        "Flats assigned successfully to manager"
      )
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
    const { managerId, buildingId, flatIds, responsibilities } = req.body;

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

      // Remove from assignedProperties as well
      manager.assignedProperties = manager.assignedProperties.filter(
        (prop) => prop.building?.toString() !== buildingId.toString()
      );
    } else {
      // Remove only the unassigned flats from assignedProperties
      const propertyIndex = manager.assignedProperties.findIndex(
        (prop) => prop.building?.toString() === buildingId.toString()
      );

      if (propertyIndex >= 0) {
        manager.assignedProperties[propertyIndex].flats = manager.assignedProperties[propertyIndex].flats.filter(
          (flatId) => !flatIds.includes(flatId.toString())
        );

        // ✅ FIX: If manager has no assigned flats left for this building, remove building entirely
        if (manager.assignedProperties[propertyIndex].flats.length === 0) {
          manager.assignedProperties.splice(propertyIndex, 1);

          manager.managedBuildings = manager.managedBuildings.filter(
            (b) => b.toString() !== buildingId.toString()
          );

          // Force remove manager from building managers list
          building.managers = building.managers?.filter(m => m.toString() !== managerId.toString()) || [];
          await building.save();
        }
      }
    }

    // ✅ Update responsibilities if provided
    if (responsibilities) {
      manager.responsibilities = responsibilities;
    }

    await manager.save();

    // ✅ 7. If manager has no more flats in this building, remove from managers array
    if (remainingFlatsInBuilding === 0) {
      building.managers = building.managers?.filter(m => m.toString() !== managerId.toString()) || [];
      await building.save();
    }

    // ✅ 8. Success Response
    return res.status(200).json(
      ApiResponse.success(
        {
          managerId,
          buildingId,
          unassignedFlatsCount: updatedFlats.modifiedCount,
        },
        "Manager unassigned successfully"
      )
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
      .select("_id fullName rehotraID phone isActive profilePhoto")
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

    // 📌 Pagination & Search Input
    let page = parseInt(req.query.page) || 1;
    let limit = parseInt(req.query.limit) || 10;
    let skip = (page - 1) * limit;
    const search = req.query.search?.trim() || "";

    let query = { isActiveTenant: false }; // only inactive tenants

    // ---------------------------------------------------------
    //  ADMIN → all inactive tenants
    // ---------------------------------------------------------
    if (role === "admin") {
      // Add search filter - search by name, religion, gender, rehotraID
      if (search) {
        query.$or = [
          { fullName: { $regex: search, $options: "i" } },
          { religion: { $regex: search, $options: "i" } },
          { gender: { $regex: search, $options: "i" } },
          { rehotraID: { $regex: search, $options: "i" } },
        ];
      }

      const total = await Tenant.countDocuments(query);

      const tenants = await Tenant.find(query)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant education occupation owner manager flat building createdAt")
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
    //  OWNER → show own/manager-created tenants first, then ALL unassigned
    // ---------------------------------------------------------
    if (role === "owner") {
      // Get owner's managers
      const ownerManagers = await Manager.find({ owner: user._id }).select("_id");
      const managerIds = ownerManagers.map(m => m._id);

      // Search filter for both queries
      const searchFilter = search ? {
        $or: [
          { fullName: { $regex: search, $options: "i" } },
          { religion: { $regex: search, $options: "i" } },
          { gender: { $regex: search, $options: "i" } },
          { rehotraID: { $regex: search, $options: "i" } },
        ]
      } : {};

      // Query 1: Tenants created by owner OR their managers (PRIORITY)
      const priorityQuery = {
        isActiveTenant: false,
        $or: [
          { createdBy: user._id },
          { createdBy: { $in: managerIds } },
        ],
        ...searchFilter,
      };

      // Query 2: ALL other unassigned tenants (not created by owner/managers)
      const otherQuery = {
        isActiveTenant: false,
        createdBy: { $nin: [user._id, ...managerIds] },
        ...searchFilter,
      };

      // Get counts
      const priorityCount = await Tenant.countDocuments(priorityQuery);
      const otherCount = await Tenant.countDocuments(otherQuery);
      const total = priorityCount + otherCount;

      // Fetch priority tenants (own/manager created)
      const priorityTenants = await Tenant.find(priorityQuery)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .lean();

      // Fetch other unassigned tenants
      const otherTenants = await Tenant.find(otherQuery)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .lean();

      // Merge: priority first, then others
      const allTenants = [...priorityTenants, ...otherTenants];

      // ✅ Deduplicate by _id to prevent duplicate tenants
      const seen = new Set();
      const uniqueTenants = allTenants.filter(tenant => {
        const id = tenant._id.toString();
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });

      // Apply pagination to deduplicated result
      const paginatedTenants = uniqueTenants.slice(skip, skip + limit);

      return res.status(200).json(
        ApiResponse.success(
          paginatedTenants,
          "Tenants fetched successfully",
          {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            priorityCount,  // How many are own/manager-created
            otherCount,     // How many are from other owners
          }
        )
      );
    }

    // ---------------------------------------------------------
    //  MANAGER → show own-created first, then owner's, then ALL unassigned
    // ---------------------------------------------------------
    if (role === "manager") {
      const managerRecord = await Manager.findById(user._id).select("owner");

      if (!managerRecord) {
        return res
          .status(403)
          .json(ApiResponse.error("Manager record not found"));
      }

      const ownerId = managerRecord.owner;

      // Search filter for all queries
      const searchFilter = search ? {
        $or: [
          { fullName: { $regex: search, $options: "i" } },
          { religion: { $regex: search, $options: "i" } },
          { gender: { $regex: search, $options: "i" } },
          { rehotraID: { $regex: search, $options: "i" } },
        ]
      } : {};

      // Query 1: Tenants created by this manager (HIGHEST PRIORITY)
      const myTenantsQuery = {
        isActiveTenant: false,
        createdBy: user._id,
        ...searchFilter,
      };

      // Query 2: ALL other unassigned tenants
      const otherQuery = {
        isActiveTenant: false,
        createdBy: { $ne: user._id },
        ...searchFilter,
      };

      // Get counts
      const myCount = await Tenant.countDocuments(myTenantsQuery);
      const otherCount = await Tenant.countDocuments(otherQuery);
      const total = myCount + otherCount;

      // Fetch manager's own created tenants
      const myTenants = await Tenant.find(myTenantsQuery)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .lean();

      // Fetch all other unassigned tenants
      const otherTenants = await Tenant.find(otherQuery)
        .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
        .populate("flat", "flatNumber floorNumber")
        .populate("building", "buildingName")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .lean();

      // Merge: own first, then others
      const allTenants = [...myTenants, ...otherTenants];

      // ✅ Deduplicate by _id to prevent duplicate tenants
      const seen = new Set();
      const uniqueTenants = allTenants.filter(tenant => {
        const id = tenant._id.toString();
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });

      // Apply pagination to deduplicated result
      const paginatedTenants = uniqueTenants.slice(skip, skip + limit);

      return res.status(200).json(
        ApiResponse.success(
          paginatedTenants,
          "Tenants fetched successfully",
          {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            myCreatedCount: myCount,
            otherCount,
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

/**
 * 📋 GET MY CREATED TENANTS (Only show tenants created by owner/manager)
 * - Owner,manager: Shows tenants created by owner OR their managers (no other unassigned)
 * Supports: search, pagination
 */
const getMyCreatedTenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const role = req.userType || user.role;

    if (!["owner", "manager"].includes(role.toLowerCase())) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only Owner or Manager can access."));
    }

    // Pagination
    let { page = 1, limit = 10, search = "" } = req.query;
    page = parseInt(page);
    limit = parseInt(limit);
    const skip = (page - 1) * limit;
    search = search.trim();

    // Search filter
    const searchFilter = search ? {
      $or: [
        { fullName: { $regex: search, $options: "i" } },
        { phone: { $regex: search, $options: "i" } },
        { rehotraID: { $regex: search, $options: "i" } },
        { religion: { $regex: search, $options: "i" } },
      ]
    } : {};

    let query = {};

    // ---------------------------------------------------------
    //  OWNER → show tenants created by owner OR their managers OR linked to owner
    // ---------------------------------------------------------
    if (role.toLowerCase() === "owner") {
      // Get owner's managers
      const ownerManagers = await Manager.find({ owner: user._id }).select("_id");
      const managerIds = ownerManagers.map(m => m._id);

      query = {
        $or: [
          { createdBy: user._id },
          { createdBy: { $in: managerIds } },
          { owner: user._id },  // ✅ Fallback: tenants linked to this owner
        ],
        ...searchFilter,
      };
    }

    // ---------------------------------------------------------
    //  MANAGER → show tenants created by manager OR their owner OR linked to owner
    // ---------------------------------------------------------
    if (role.toLowerCase() === "manager") {
      const managerRecord = await Manager.findById(user._id).select("owner");
      const ownerId = managerRecord?.owner;

      query = {
        $or: [
          { createdBy: user._id },          // Manager's own created
          ...(ownerId ? [{ createdBy: ownerId }] : []),  // Owner's created
          ...(ownerId ? [{ owner: ownerId }] : []),      // ✅ Fallback: tenants linked to owner
        ],
        ...searchFilter,
      };
    }

    // ✅ Only show unassigned tenants (exclude already assigned)
    query.isActiveTenant = false;
    // ✅ Exclude tenants who were assigned as Roommates (they should be assigned via addBachelorToSharedFlat)
    // query.tenantType = { $ne: "Roommate" };  // Not needed after unassignTenant fix

    // Get total count
    const total = await Tenant.countDocuments(query);

    // Fetch tenants
    const tenants = await Tenant.find(query)
      .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType education occupation flat building createdBy createdByRole createdAt")
      .populate("flat", "flatNumber floorNumber")
      .populate("building", "buildingName")
      .populate("createdBy", "fullName phone role")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    return res.status(200).json(
      ApiResponse.success(
        tenants,
        "My created tenants fetched successfully",
        {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          searchApplied: Boolean(search),
        }
      )
    );

  } catch (error) {
    console.error("❌ Error fetching my created tenants:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});

const getOwnerNotificationSettings = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      throw new ApiError(403, "Only owners can access notification settings");
    }

    const settings = await ensureOwnerNotificationSettings(user._id);

    return res
      .status(200)
      .json(
        ApiResponse.success(
          settings,
          "Notification settings fetched successfully"
        )
      );
  } catch (error) {
    console.error("❌ Error fetching notification settings:", error);
    return res
      .status(error.statusCode || 500)
      .json(ApiResponse.error(error.message || "Failed to fetch notifications"));
  }
});

const toggleOwnerNotification = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { key, enabled, updates } = req.body;

    if (!user || user.role !== "Owner") {
      throw new ApiError(403, "Only owners can update notification settings");
    }

    let updatePayload = {};

    if (updates && typeof updates === "object" && !Array.isArray(updates)) {
      updatePayload = updates;
    } else if (key !== undefined) {
      updatePayload = { [key]: enabled };
    }

    const updateEntries = Object.entries(updatePayload);

    if (!updateEntries.length) {
      throw new ApiError(400, "Provide at least one notification key to update");
    }

    const invalidEntries = updateEntries.filter(
      ([notificationKey, value]) =>
        !NOTIFICATION_KEYS.includes(notificationKey) || typeof value !== "boolean"
    );

    if (invalidEntries.length) {
      const invalidKeys = invalidEntries.map(([k]) => k).join(", ");
      throw new ApiError(400, `Invalid notification keys or values: ${invalidKeys}`);
    }

    const updatedSettings = await NotificationSetting.findOneAndUpdate(
      { owner: user._id },
      {
        $set: updatePayload,
        $setOnInsert: { owner: user._id, user: user._id },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    return res
      .status(200)
      .json(
        ApiResponse.success(
          updatedSettings,
          "Notification settings updated successfully"
        )
      );
  } catch (error) {
    console.error("❌ Error toggling notification setting:", error);
    return res
      .status(error.statusCode || 500)
      .json(ApiResponse.error(error.message || "Failed to update notification"));
  }
});

const getassignesdflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { managerId, buildingId } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view assigned flats"));
    }

    if (!managerId || !buildingId) {
      return res
        .status(400)
        .json(ApiResponse.error("managerId and buildingId are required"));
    }

    if (!mongoose.Types.ObjectId.isValid(managerId) || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Invalid managerId or buildingId"));
    }

    const manager = await Manager.findOne({ _id: managerId, owner: user._id })
      .select("_id fullName phone rehotraID")
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found or not linked to you"));
    }

    const building = await BuildingModel.findOne({ _id: buildingId, owner: user._id })
      .select("_id buildingName floors")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found or not owned by you"));
    }

    const assignedFlats = await FlatModel.find({
      building: buildingId,
      owner: user._id,
      manager: managerId,
    })
      .select("_id flatNumber floorNumber floorLabel building manager")
      .lean();

    const floorMeta = {};
    building.floors?.forEach((floor) => {
      floorMeta[floor.floorNumber] = {
        floorId: floor._id,
        floorNumber: floor.floorNumber,
        floorLabel: floor.floorLabel,
      };
    });

    const grouped = {};

    assignedFlats.forEach((flat) => {
      const floorNumber = typeof flat.floorNumber === "number" ? flat.floorNumber : 0;
      if (!grouped[floorNumber]) {
        const meta = floorMeta[floorNumber] || {
          floorId: null,
          floorNumber,
          floorLabel: flat.floorLabel || `Floor ${floorNumber}`,
        };

        grouped[floorNumber] = {
          ...meta,
          flats: [],
        };
      }

      grouped[floorNumber].flats.push({
        flatId: flat._id,
        flatNumber: flat.flatNumber,
        buildingId: flat.building?.toString(),
        managerId: flat.manager?.toString(),
      });
    });

    const floors = Object.values(grouped).sort((a, b) => a.floorNumber - b.floorNumber);

    return res.status(200).json(
      ApiResponse.success(
        {
          building: {
            buildingId: building._id,
            buildingName: building.buildingName,
          },
          manager: {
            managerId: manager._id,
            name: manager.fullName,
            phone: manager.phone || null,
            rehotraID: manager.rehotraID || null,
          },
          totalAssignedFlats: assignedFlats.length,
          floors,
        },
        floors.length
          ? "Assigned flats fetched successfully"
          : "No flats assigned to this manager for the selected building"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching assigned flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch assigned flats", error.message));
  }
});

const gettotalflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view their flats"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { owner: user._id };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Flats should NOT be filtered by date - we always show all flats owned by the user
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: user._id,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      orConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      filter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(filter);

    const flats = await FlatModel.find(filter)
      .populate({
        path: "building",
        select: "_id buildingName",
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    const tenantIds = flats
      .filter((flat) => flat.tenant)
      .map((flat) => flat.tenant._id);

    let rentMap = new Map();
    if (tenantIds.length) {
      const rentRecords = await Rent.find({ tenant: { $in: tenantIds } })
        .sort({ createdAt: -1 })
        .select("tenant flat rentDueDate totalPayable totalPaid remainingBalance paymentStatus month year rentStartDate")
        .lean();

      rentRecords.forEach((record) => {
        if (!rentMap.has(record.tenant.toString())) {
          rentMap.set(record.tenant.toString(), record);
        }
      });
    }

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    const list = flats.map((flat) => {
      const isOccupied = Boolean(flat.tenant) && !flat.isAvailable;

      const tenantInfo = isOccupied
        ? {
          tenantId: flat.tenant?._id || "",
          tenantName: safe(flat.tenant?.fullName),
          rentDueDate: safe(
            rentMap.get(flat.tenant?._id?.toString() || "")?.rentDueDate,
            ""
          ),
          assignedDate: flat.tenant?.conditions?.moveInDate || flat.tenant?.leaseStart || rentMap.get(flat.tenant?._id?.toString())?.rentStartDate || null,
          unassignedDate: null,
          status: "Active"
        }
        : {
          tenantId: "",
          tenantName: "",
          rentDueDate: "",
          assignedDate: null,
          unassignedDate: null,
          status: "Inactive"
        };

      const buildingInfo = flat.building
        ? {
          buildingId: flat.building._id,
          buildingName: safe(flat.building.buildingName),
        }
        : {
          buildingId: "",
          buildingName: "",
        };

      // Get rent info for this flat
      const rentInfo = rentMap.get(flat.tenant?._id?.toString() || "");

      // Rent details object (only for occupied flats with rent records)
      const rentDetails = isOccupied && rentInfo
        ? {
          totalPayable: rentInfo.totalPayable || 0,
          totalPaid: rentInfo.totalPaid || 0,
          remainingBalance: rentInfo.remainingBalance || 0,
          paymentStatus: rentInfo.paymentStatus || "Pending",
          month: rentInfo.month || "",
          year: rentInfo.year || "",
          rentDueDate: rentInfo.rentDueDate || "",
        }
        : {
          totalPayable: 0,
          totalPaid: 0,
          remainingBalance: 0,
          paymentStatus: "",
          month: "",
          year: "",
          rentDueDate: "",
        };

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: safe(flat.flatType),
        ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
        status: isOccupied ? "Occupied" : "Vacant",
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(flat.floorLabel),
        building: buildingInfo,
        tenant: tenantInfo,
        rent: rentDetails,
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching total flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const getOccupiedflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view occupied flats"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { owner: user._id, isAvailable: false };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Occupied flats should NOT be filtered by date - we always show current occupied flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: user._id,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      const tenantMatches = await Tenant.find({
        owner: user._id,
        fullName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const tenantIds = tenantMatches.map((t) => t._id);
      if (tenantIds.length) {
        orConditions.push({ tenant: { $in: tenantIds } });
      }

      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      orConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      filter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(filter);

    const flats = await FlatModel.find(filter)
      .populate({
        path: "building",
        select: "_id buildingName floors",
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart",
      })
      .populate({
        path: "manager",
        select: "_id fullName",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    const flatIds = flats.map((flat) => flat._id);

    const rentRecords = await Rent.find({ flat: { $in: flatIds } })
      .sort({ createdAt: -1 })
      .select("flat rentDueDate totalPayable paymentStatus")
      .lean();

    const rentMap = new Map();
    rentRecords.forEach((record) => {
      const flatId = record.flat?.toString();
      if (flatId && !rentMap.has(flatId)) {
        rentMap.set(flatId, record);
      }
    });

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    const list = flats.map((flat) => {
      const rentInfo = rentMap.get(flat._id.toString());
      const floorMeta = flat.building?.floors?.find(
        (floor) => floor.floorNumber === flat.floorNumber
      );

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: safe(flat.flatType),
        ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat.floorLabel),
        floorId: floorMeta?._id || "",
        building: {
          buildingId: flat.building?._id || "",
          buildingName: safe(flat.building?.buildingName),
        },
        tenant: {
          tenantId: flat.tenant?._id || "",
          tenantName: safe(flat.tenant?.fullName),
        },
        manager: {
          managerId: flat.manager?._id || "",
          managerName: safe(flat.manager?.fullName),
        },
        rent: {
          dueDate: safe(rentInfo?.rentDueDate),
          amount: safe(rentInfo?.totalPayable, 0),
          paymentStatus: safe(rentInfo?.paymentStatus),
        },
        assignedDate: flat.tenant?.conditions?.moveInDate || flat.tenant?.leaseStart || rentInfo?.rentStartDate || null,
        unassignedDate: null, // Occupied flats don't have unassigned date
        status: "Active",     // Always active for occupied flats
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Occupied flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching occupied flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch occupied flats", error.message));
  }
});

const getTotalflatrents = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view flat rents"));
    }

    // Default to current month/year if not provided
    const now = new Date();
    const selectedMonth = month ? parseInt(month, 10) : now.getMonth() + 1; // 1-12
    const selectedYear = year ? parseInt(year, 10) : now.getFullYear();
    const monthName = MONTH_NAMES[selectedMonth - 1];

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    // Build rent filter - query rent records first (includes Active + Cancelled)
    const rentFilter = {
      owner: user._id,
      month: monthName,
      year: selectedYear,
      $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ],
    };

    // For search, get matching flat/building/tenant IDs
    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: user._id,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const tenantMatches = await Tenant.find({
        owner: user._id,
        fullName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const flatMatches = await FlatModel.find({
        owner: user._id,
        $or: [
          { building: { $in: buildingMatches.map((b) => b._id) } },
          { tenant: { $in: tenantMatches.map((t) => t._id) } },
          { flatNumber: { $regex: searchTrimmed, $options: "i" } },
          { flatType: { $regex: searchTrimmed, $options: "i" } },
        ],
      })
        .select("_id")
        .lean();

      rentFilter.flat = { $in: flatMatches.map((f) => f._id) };
    }

    const total = await Rent.countDocuments(rentFilter);

    // First, get all rent records without pagination to deduplicate
    const allRentRecords = await Rent.find(rentFilter)
      .populate({
        path: "flat",
        select: "_id flatNumber flatType floorNumber floorLabel layoutDetails building manager",
        populate: [
          { path: "building", select: "_id buildingName floors" },
          { path: "manager", select: "_id fullName" },
        ],
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart",
      })
      .sort({ createdAt: -1 })
      .lean();

    // ✅ Deduplicate by flat+tenant combination - keep only the latest (first due to sort) rent record
    const uniqueRentMap = new Map();
    allRentRecords.forEach((rent) => {
      const flatId = rent.flat?._id?.toString() || rent.flat?.toString() || "";
      const tenantId = rent.tenant?._id?.toString() || rent.tenant?.toString() || "";
      const uniqueKey = `${flatId}_${tenantId}`;

      if (!uniqueRentMap.has(uniqueKey)) {
        uniqueRentMap.set(uniqueKey, rent);
      }
    });

    const uniqueRentRecords = Array.from(uniqueRentMap.values());

    // ✅ Update total count to reflect deduplicated count
    const deduplicatedTotal = uniqueRentRecords.length;

    // Apply pagination on deduplicated records
    const rentRecords = uniqueRentRecords.slice(skip, skip + perPage);

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    // Helper to get BHK label
    const getBhkLabel = (flat) => {
      if (!flat) return "";
      if (flat.flatType === "1RK") return "1 RK";
      if (flat.flatType === "BHK") {
        const count = flat?.layoutDetails?.bedroomCount || 1;
        return `${count} BHK`;
      }
      return flat.flatType || "";
    };

    const list = rentRecords.map((rent) => {
      const flat = rent.flat;
      const floorMeta = flat?.building?.floors?.find(
        (floor) => floor.floorNumber === flat?.floorNumber
      );

      // Determine display status for cancelled rents
      const rentStatus = rent.status === "Cancelled" ? "Closed" : rent.status || "Active";

      // Get assigned/unassigned dates
      const assignedDate = rent.tenant?.conditions?.moveInDate || rent.tenant?.leaseStart || rent.rentStartDate || null;
      const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;

      // Apply Postpaid Hiding Logic - REMOVED per request to always show full amount
      // const paymentMode = rent.tenant?.conditions?.paymentMode || "Postpaid";
      // const isDue = new Date() >= new Date(rent.rentDueDate);
      // const showTotalPayable = (paymentMode === "Postpaid" && !isDue) ? (rent.expenses || 0) : (rent.totalPayable || 0);
      // const showRemainingBalance = (paymentMode === "Postpaid" && !isDue) ? Math.max(0, (rent.expenses || 0) - (rent.totalPaid || 0)) : (rent.remainingBalance || 0);

      const showTotalPayable = rent.totalPayable || 0;
      const showRemainingBalance = rent.remainingBalance || 0;

      return {
        flatId: flat?._id || "",
        flatNumber: safe(flat?.flatNumber),
        roomType: getBhkLabel(flat),
        ...(flat?.flatType === "BHK" && { layoutDetails: flat.layoutDetails || null }),
        floorNumber: safe(flat?.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat?.floorLabel),
        building: {
          buildingId: flat?.building?._id || "",
          buildingName: safe(flat?.building?.buildingName),
        },
        tenant: {
          tenantId: rent.tenant?._id || "",
          tenantName: safe(rent.tenant?.fullName),
        },
        manager: {
          managerId: flat?.manager?._id || "",
          managerName: safe(flat?.manager?.fullName),
        },
        rent: {
          totalPayable: showTotalPayable,
          totalPaid: rent.totalPaid || 0,
          remainingBalance: showRemainingBalance,
          paymentStatus: rent.paymentStatus || "No Record",
          dueDate: rent.rentDueDate || null,
        },
        assignedDate: assignedDate,
        unassignedDate: unassignedDate,
        status: rentStatus, // "Active" or "Closed"
        isPaid: rent.paymentStatus === "Paid",
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, `Flat rents for ${monthName} ${selectedYear} fetched successfully`, {
        page: currentPage,
        limit: perPage,
        total: deduplicatedTotal,
        totalPages: Math.ceil(deduplicatedTotal / perPage),
        selectedMonth: monthName,
        selectedYear,
      })
    );
  } catch (error) {
    console.error("❌ Error fetching flat rents:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flat rents", error.message));
  }
});

const getOwnerReceivedflatrents = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view received rents"));
    }

    // Default to current month/year if not provided
    const now = new Date();
    const selectedMonth = month ? parseInt(month, 10) : now.getMonth() + 1; // 1-12
    const selectedYear = year ? parseInt(year, 10) : now.getFullYear();
    const monthName = MONTH_NAMES[selectedMonth - 1];

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    // Build rent filter - only rents with payments received
    const rentFilter = {
      owner: user._id,
      month: monthName,
      year: selectedYear,
      totalPaid: { $gt: 0 },
      $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ],
    };

    // Get rent records first to filter by received payments
    let rentQuery = Rent.find(rentFilter);

    // For search, we need to get matching flat/tenant IDs first
    let flatIdsFromSearch = null;
    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: user._id,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const tenantMatches = await Tenant.find({
        owner: user._id,
        fullName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const flatMatches = await FlatModel.find({
        owner: user._id,
        $or: [
          { building: { $in: buildingMatches.map((b) => b._id) } },
          { tenant: { $in: tenantMatches.map((t) => t._id) } },
          { flatNumber: { $regex: searchTrimmed, $options: "i" } },
          { flatType: { $regex: searchTrimmed, $options: "i" } },
        ],
      })
        .select("_id")
        .lean();

      flatIdsFromSearch = flatMatches.map((f) => f._id);
      rentFilter.flat = { $in: flatIdsFromSearch };
    }

    // First, get all rent records without pagination to deduplicate
    const allRentRecords = await Rent.find(rentFilter)
      .populate({
        path: "flat",
        select: "_id flatNumber flatType floorNumber floorLabel layoutDetails",
        populate: {
          path: "building",
          select: "_id buildingName floors",
        },
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart",
      })
      .populate({
        path: "manager",
        select: "_id fullName",
      })
      .sort({ createdAt: -1 })
      .lean();

    // ✅ Deduplicate by flat+tenant combination - keep only the latest rent record
    const uniqueRentMap = new Map();
    allRentRecords.forEach((rent) => {
      const flatId = rent.flat?._id?.toString() || rent.flat?.toString() || "";
      const tenantId = rent.tenant?._id?.toString() || rent.tenant?.toString() || "";
      const uniqueKey = `${flatId}_${tenantId}`;

      if (!uniqueRentMap.has(uniqueKey)) {
        uniqueRentMap.set(uniqueKey, rent);
      }
    });

    const uniqueRentRecords = Array.from(uniqueRentMap.values());

    // ✅ Update total count to reflect deduplicated count
    const deduplicatedTotal = uniqueRentRecords.length;

    // Sort by lastPaymentDate for display and apply pagination
    uniqueRentRecords.sort((a, b) => new Date(b.lastPaymentDate || 0) - new Date(a.lastPaymentDate || 0));
    const rentRecords = uniqueRentRecords.slice(skip, skip + perPage);

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    // Helper to get BHK label
    const getBhkLabel = (flat) => {
      if (!flat) return "";
      if (flat.flatType === "1RK") return "1 RK";
      if (flat.flatType === "BHK") {
        const count = flat?.layoutDetails?.bedroomCount || 1;
        return `${count} BHK`;
      }
      return flat.flatType || "";
    };

    const list = rentRecords.map((rent) => {
      const flat = rent.flat;
      const floorMeta = flat?.building?.floors?.find(
        (floor) => floor.floorNumber === flat?.floorNumber
      );

      // Get assigned/unassigned dates
      const assignedDate = rent.tenant?.conditions?.moveInDate || rent.tenant?.leaseStart || rent.rentStartDate || null;
      const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;
      const rentStatus = rent.status === "Cancelled" ? "Closed" : rent.status || "Active";

      return {
        flatId: flat?._id || "",
        flatNumber: safe(flat?.flatNumber),
        roomType: getBhkLabel(flat),
        ...(flat?.flatType === "BHK" && { layoutDetails: flat?.layoutDetails || null }),
        floorNumber: safe(flat?.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat?.floorLabel),
        building: {
          buildingId: flat?.building?._id || "",
          buildingName: safe(flat?.building?.buildingName),
        },
        tenant: {
          tenantId: rent.tenant?._id || "",
          tenantName: safe(rent.tenant?.fullName),
        },
        manager: {
          managerId: rent.manager?._id || "",
          managerName: safe(rent.manager?.fullName),
        },
        rent: {
          totalPayable: rent.totalPayable || 0,
          totalPaid: rent.totalPaid || 0,
          remainingBalance: rent.remainingBalance || 0,
          paymentStatus: rent.paymentStatus || "Pending",
          dueDate: rent.rentDueDate || null,
          lastPaymentDate: rent.lastPaymentDate || null,
        },
        assignedDate: assignedDate,
        unassignedDate: unassignedDate,
        status: rentStatus,
        receivedAmount: rent.totalPaid || 0,
        isPaid: rent.paymentStatus === "Paid",
      };
    });

    // Calculate total received amount from DEDUPLICATED records
    const totalReceived = uniqueRentRecords.reduce((sum, r) => sum + (r.totalPaid || 0), 0);

    return res.status(200).json(
      ApiResponse.success(list, `Received rents for ${monthName} ${selectedYear} fetched successfully`, {
        page: currentPage,
        limit: perPage,
        total: deduplicatedTotal,
        totalPages: Math.ceil(deduplicatedTotal / perPage),
        selectedMonth: monthName,
        selectedYear,
        totalReceivedAmount: totalReceived,
      })
    );
  } catch (error) {
    console.error("❌ Error fetching received rents:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch received rents", error.message));
  }
});

const getOwnernotpaidflatrents = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view unpaid rents"));
    }

    // Default to current month/year if not provided
    const now = new Date();
    const selectedMonth = month ? parseInt(month, 10) : now.getMonth() + 1; // 1-12
    const selectedYear = year ? parseInt(year, 10) : now.getFullYear();
    const monthName = MONTH_NAMES[selectedMonth - 1];

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    // Get currently occupied flats for this owner
    const occupiedFlats = await FlatModel.find({
      owner: user._id,
      isAvailable: false,
    }).select("_id").lean();
    const occupiedFlatIds = occupiedFlats.map(f => f._id);

    // Build rent filter - only rents with remaining balance (not fully paid)
    const rentFilter = {
      owner: user._id,
      month: monthName,
      year: selectedYear,
      flat: { $in: occupiedFlatIds }, // Only occupied flats
      $or: [
        { paymentStatus: "Pending" },
        { paymentStatus: "Partially Paid" },
        { paymentStatus: "Overdue" },
        { remainingBalance: { $gt: 0 } },
      ],
    };

    // Add status filter for active rents only
    rentFilter.$and = [
      {
        $or: [
          { status: "Active" },
          { status: { $exists: false } },
        ],
      },
    ];

    // For search, we need to get matching flat/tenant IDs first
    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: user._id,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const tenantMatches = await Tenant.find({
        owner: user._id,
        fullName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const flatMatches = await FlatModel.find({
        owner: user._id,
        _id: { $in: occupiedFlatIds }, // Only search in occupied flats
        $or: [
          { building: { $in: buildingMatches.map((b) => b._id) } },
          { tenant: { $in: tenantMatches.map((t) => t._id) } },
          { flatNumber: { $regex: searchTrimmed, $options: "i" } },
          { flatType: { $regex: searchTrimmed, $options: "i" } },
        ],
      })
        .select("_id")
        .lean();

      rentFilter.flat = { $in: flatMatches.map((f) => f._id) };
    }

    // First, get all rent records without pagination to deduplicate
    const allRentRecords = await Rent.find(rentFilter)
      .populate({
        path: "flat",
        select: "_id flatNumber flatType floorNumber floorLabel layoutDetails",
        populate: {
          path: "building",
          select: "_id buildingName floors",
        },
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart",
      })
      .populate({
        path: "manager",
        select: "_id fullName",
      })
      .sort({ createdAt: -1 })
      .lean();

    // ✅ Deduplicate by flat+tenant combination - keep only the latest rent record
    const uniqueRentMap = new Map();
    allRentRecords.forEach((rent) => {
      const flatId = rent.flat?._id?.toString() || rent.flat?.toString() || "";
      const tenantId = rent.tenant?._id?.toString() || rent.tenant?.toString() || "";
      const uniqueKey = `${flatId}_${tenantId}`;

      if (!uniqueRentMap.has(uniqueKey)) {
        uniqueRentMap.set(uniqueKey, rent);
      }
    });

    const uniqueRentRecords = Array.from(uniqueRentMap.values());

    // ✅ Calculate total pending from DEDUPLICATED records only
    const totalPending = uniqueRentRecords.reduce((sum, r) => sum + (r.remainingBalance || 0), 0);

    // ✅ Update total count to reflect deduplicated count
    const deduplicatedTotal = uniqueRentRecords.length;

    // Sort by rentDueDate for display and apply pagination
    uniqueRentRecords.sort((a, b) => new Date(a.rentDueDate) - new Date(b.rentDueDate));
    const rentRecords = uniqueRentRecords.slice(skip, skip + perPage);

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    // Helper to get BHK label
    const getBhkLabel = (flat) => {
      if (!flat) return "";
      if (flat.flatType === "1RK") return "1 RK";
      if (flat.flatType === "BHK") {
        const count = flat?.layoutDetails?.bedroomCount || 1;
        return `${count} BHK`;
      }
      return flat.flatType || "";
    };

    const list = rentRecords.map((rent) => {
      const flat = rent.flat;
      const floorMeta = flat?.building?.floors?.find(
        (floor) => floor.floorNumber === flat?.floorNumber
      );

      // Get assigned/unassigned dates
      const assignedDate = rent.tenant?.conditions?.moveInDate || rent.tenant?.leaseStart || rent.rentStartDate || null;
      const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;
      const rentStatus = rent.status === "Cancelled" ? "Closed" : rent.status || "Active";

      return {
        flatId: flat?._id || "",
        flatNumber: safe(flat?.flatNumber),
        roomType: getBhkLabel(flat),
        ...(flat?.flatType === "BHK" && { layoutDetails: flat?.layoutDetails || null }),
        floorNumber: safe(flat?.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat?.floorLabel),
        building: {
          buildingId: flat?.building?._id || "",
          buildingName: safe(flat?.building?.buildingName),
        },
        tenant: {
          tenantId: rent.tenant?._id || "",
          tenantName: safe(rent.tenant?.fullName),
        },
        manager: {
          managerId: rent.manager?._id || "",
          managerName: safe(rent.manager?.fullName),
        },
        rent: {
          totalPayable: rent.totalPayable || 0,
          totalPaid: rent.totalPaid || 0,
          remainingBalance: rent.remainingBalance || 0,
          paymentStatus: rent.paymentStatus || "Pending",
          dueDate: rent.rentDueDate || null,
          lastPaymentDate: rent.lastPaymentDate || null,
        },
        assignedDate: assignedDate,
        unassignedDate: unassignedDate,
        status: rentStatus,
        balanceAmount: rent.remainingBalance || 0,
        isPaid: false,
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, `Unpaid rents for ${monthName} ${selectedYear} fetched successfully`, {
        page: currentPage,
        limit: perPage,
        total: deduplicatedTotal,
        totalPages: Math.ceil(deduplicatedTotal / perPage),
        selectedMonth: monthName,
        selectedYear,
        totalPendingAmount: totalPending,
      })
    );
  } catch (error) {
    console.error("❌ Error fetching unpaid rents:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch unpaid rents", error.message));
  }
});

/**
 * 🏢 Get Owner's Buildings with Managers
 * Returns only building id/name and manager id/name
 */
const getOwnerBuildingsWithManagers = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can access this"));
    }

    const buildings = await BuildingModel.find({ owner: user._id })
      .select("_id buildingName managers")
      .populate("managers", "_id fullName")
      .lean();

    const result = buildings.map(building => ({
      buildingId: building._id,
      buildingName: building.buildingName,
      managers: (building.managers || []).map(m => ({
        managerId: m._id,
        managerName: m.fullName,
      })),
    }));

    return res.status(200).json(
      ApiResponse.success(result, "Buildings with managers fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error fetching buildings with managers:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch buildings", error.message));
  }
});

/**
 * 🏠 Get Flats for Manager Assignment
 * Shows: 1) Flats assigned to this manager  2) Flats not assigned to ANY manager
 * Used for assign/unassign flow in Flutter mobile app
 */
const getFlatsForManagerAssignment = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can access this"));
    }

    const { buildingId, managerId } = req.query;

    if (!buildingId || !managerId) {
      return res.status(400).json(ApiResponse.error("buildingId and managerId are required"));
    }

    if (!mongoose.Types.ObjectId.isValid(buildingId) || !mongoose.Types.ObjectId.isValid(managerId)) {
      return res.status(400).json(ApiResponse.error("Invalid buildingId or managerId"));
    }

    // Verify building belongs to owner
    const building = await BuildingModel.findOne({ _id: buildingId, owner: user._id });
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found or not owned by you"));
    }

    // Verify manager belongs to owner
    const manager = await Manager.findOne({ _id: managerId, owner: user._id });
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found or not linked to you"));
    }

    // Get all flats in this building
    const allFlats = await FlatModel.find({ building: buildingId, owner: user._id })
      .select("_id flatNumber floorNumber floorLabel isAvailable manager")
      .lean();

    // Separate: assigned to this manager vs unassigned (no manager)
    const assignedToManager = [];
    const unassignedFlats = [];

    allFlats.forEach(flat => {
      const flatInfo = {
        flatId: flat._id,
        flatNumber: flat.flatNumber,
        floorNumber: flat.floorNumber,
        floorLabel: flat.floorLabel || `Floor ${flat.floorNumber}`,
        isOccupied: !flat.isAvailable,
      };

      if (flat.manager?.toString() === managerId) {
        // Assigned to this manager
        assignedToManager.push({ ...flatInfo, isAssigned: true });
      } else if (!flat.manager) {
        // Not assigned to any manager - available for assignment
        unassignedFlats.push({ ...flatInfo, isAssigned: false });
      }
      // Flats assigned to OTHER managers are not shown
    });

    return res.status(200).json(
      ApiResponse.success(
        {
          buildingId,
          buildingName: building.buildingName,
          managerId,
          managerName: manager.fullName,
          responsibilities: manager.responsibilities || {},
          assignedFlats: assignedToManager,
          unassignedFlats: unassignedFlats,
          summary: {
            assignedCount: assignedToManager.length,
            unassignedCount: unassignedFlats.length,
          }
        },
        "Flats for manager assignment fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching flats for assignment:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

// Get late/overdue payments for owner's or manager's flats
// Definition: Payments that were made AFTER the due date (lastPaymentDate > rentDueDate)
const getLatePayments = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Allow Owner and Manager
    if (!user || !["Owner", "Manager"].includes(user.role)) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners and managers can view late payments"));
    }

    // Query parameters
    const { buildingId } = req.query;
    let { month, year } = req.query;
    const now = new Date();

    const yearInt = year ? parseInt(year, 10) : now.getFullYear();

    let monthName;
    if (!month) {
      monthName = MONTH_NAMES[now.getMonth()];
    } else {
      const monthNum = parseInt(month, 10);
      if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
        monthName = MONTH_NAMES[monthNum - 1];
      } else {
        const m = month.toString().toLowerCase();
        monthName = MONTH_NAMES.find((n) => n.toLowerCase() === m) || MONTH_NAMES[now.getMonth()];
      }
    }

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, parseInt(req.query.limit) || 10);
    const skip = (page - 1) * limit;

    // Build filter - payments that have been paid
    const rentFilter = {
      month: monthName,
      year: yearInt,
      totalPaid: { $gt: 0 },
      lastPaymentDate: { $exists: true, $ne: null },
      $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ],
    };

    // Role-based filtering
    if (user.role === "Owner") {
      rentFilter.owner = user._id;
    } else if (user.role === "Manager") {
      // ✅ Robust Manager Logic
      const managerDoc = await Manager.findById(user._id)
        .select("assignedProperties managedBuildings owner")
        .lean();

      if (!managerDoc) {
        return res.status(404).json(ApiResponse.error("Manager profile not found"));
      }

      // 1. Get explicitly managed buildings
      const managedBuildingIds = (managerDoc.managedBuildings || []).map(id => id.toString());

      // 2. Get assigned properties
      const assignedFlatMap = new Set();
      const assignedBuildingMap = new Set();

      (managerDoc.assignedProperties || []).forEach(p => {
        if (p.building) {
          assignedBuildingMap.add(p.building.toString());
          (p.flats || []).forEach(f => assignedFlatMap.add(f.toString()));
        }
      });

      const specificFlatIds = [...assignedFlatMap];

      // Construct precise filter
      if (!rentFilter.$or) rentFilter.$or = [];

      rentFilter.$or.push({
        $or: [
          { building: { $in: managedBuildingIds } }, // Full building access
          { flat: { $in: specificFlatIds } }         // Specific flat access
        ]
      });

      // Security check: ensure rents belong to the owner this manager works for
      rentFilter.owner = managerDoc.owner;
    }

    // Optional building filter
    if (buildingId && mongoose.Types.ObjectId.isValid(buildingId)) {
      rentFilter.building = buildingId;
    }

    // Fetch all rents matching filter
    const allRents = await Rent.find(rentFilter)
      .populate("tenant", "fullName phone rehotraID profilePhoto conditions leaseStart")
      .populate("flat", "flatNumber floorLabel rent flatType layoutDetails")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .populate("manager", "fullName phone rehotraID")
      .populate("owner", "fullName phone rehotraID")
      .lean();

    // Filter only LATE payments based on payment mode deadline
    // Prepaid: Must pay within rent period (by rentEndDate)
    // Postpaid: Can pay within next month's cycle (by next period's rentEndDate)
    const latePayments = allRents.filter(r => {
      if (!r.lastPaymentDate || !r.rentEndDate) return false;
      const paymentMode = r.tenant?.conditions?.paymentMode || "Postpaid";
      return isPaymentLate(r, paymentMode);
    });

    const totalRecords = latePayments.length;
    const paginatedPayments = latePayments.slice(skip, skip + limit);

    // Calculate summary statistics
    const totalLateAmount = latePayments.reduce((sum, r) => sum + (r.totalPaid || 0), 0);
    const totalBaseRent = latePayments.reduce((sum, r) => sum + (r.totalPayable || 0), 0);

    // Note: calculateDaysLate is now imported from rentUtils.js


    // Format response
    const payments = paginatedPayments.map((rent) => {
      const assignedDate = rent.tenant?.conditions?.moveInDate || rent.tenant?.leaseStart || rent.rentStartDate || null;
      const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;
      const rentStatus = rent.status === "Cancelled" ? "Closed" : rent.status || "Active";
      const paymentMode = rent.tenant?.conditions?.paymentMode || "Postpaid";
      const deadline = calculatePaymentDeadline(rent, paymentMode);

      return {
        rentId: rent._id,
        month: rent.month,
        year: rent.year,
        tenant: {
          id: rent.tenant?._id,
          name: rent.tenant?.fullName || "Unknown",
          phone: rent.tenant?.phone || null,
          rehotraID: rent.tenant?.rehotraID || null,
          profilePhoto: rent.tenant?.profilePhoto || null,
        },
        flat: {
          id: rent.flat?._id,
          flatNumber: rent.flat?.flatNumber || "Unknown",
          floorLabel: rent.flat?.floorLabel || null,
          roomType: rent.flat?.flatType || null,
          ...(rent.flat?.flatType?.includes("BHK") && { layoutDetails: rent.flat?.layoutDetails || null }),
        },
        building: {
          id: rent.building?._id,
          name: rent.building?.buildingName || "Unknown",
          city: rent.building?.buildingCity || null,
          address: rent.building?.buildingAddress || null,
        },
        owner: rent.owner ? {
          id: rent.owner._id,
          name: rent.owner.fullName,
          phone: rent.owner.phone,
        } : null,
        manager: rent.manager ? {
          id: rent.manager._id,
          name: rent.manager.fullName,
          phone: rent.manager.phone,
        } : null,
        baseRent: rent.baseRent,
        expenses: rent.expenses || 0,
        totalPayable: rent.totalPayable,
        totalPaid: rent.totalPaid,
        remainingBalance: rent.remainingBalance,
        paymentStatus: rent.paymentStatus,
        paymentMode: paymentMode,
        dueDate: rent.rentDueDate,
        paymentDeadline: deadline,
        paidDate: rent.lastPaymentDate,
        daysLate: calculateDaysLate(rent, paymentMode),
        assignedDate: assignedDate,
        unassignedDate: unassignedDate,
        status: rentStatus,
      };
    });

    return res.status(200).json(
      ApiResponse.success(
        {
          period: { month: monthName, year: yearInt },
          summary: {
            totalLatePayments: totalRecords,
            totalLateAmount,
            totalBaseRent,
          },
          payments,
        },
        "Late payments fetched successfully",
        {
          pagination: {
            page,
            limit,
            totalPages: Math.ceil(totalRecords / limit),
            totalItems: totalRecords,
          },
        }
      )
    );
  } catch (error) {
    console.error("❌ Error fetching late payments:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch late payments", error.message));
  }
});

// Get On-Time Payments for owner/manager
const getOnTimePayments = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Allow Owner and Manager
    if (!user || !["Owner", "Manager"].includes(user.role)) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners and managers can view on-time payments"));
    }

    // Query parameters
    const { buildingId } = req.query;
    let { month, year } = req.query;
    const now = new Date();

    const yearInt = year ? parseInt(year, 10) : now.getFullYear();

    let monthName;
    if (!month) {
      monthName = MONTH_NAMES[now.getMonth()];
    } else {
      const monthNum = parseInt(month, 10);
      if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
        monthName = MONTH_NAMES[monthNum - 1];
      } else {
        const m = month.toString().toLowerCase();
        monthName = MONTH_NAMES.find((n) => n.toLowerCase() === m) || MONTH_NAMES[now.getMonth()];
      }
    }

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, parseInt(req.query.limit) || 10);
    const skip = (page - 1) * limit;

    // Build filter
    const rentFilter = {
      month: monthName,
      year: yearInt,
      totalPaid: { $gt: 0 },
      lastPaymentDate: { $exists: true, $ne: null },
      $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ],
    };

    // Role-based filtering
    if (user.role === "Owner") {
      rentFilter.owner = user._id;
    } else if (user.role === "Manager") {
      // ✅ Robust Manager Logic
      const managerDoc = await Manager.findById(user._id)
        .select("assignedProperties managedBuildings owner")
        .lean();

      if (!managerDoc) {
        return res.status(404).json(ApiResponse.error("Manager profile not found"));
      }

      // 1. Get explicitly managed buildings
      const managedBuildingIds = (managerDoc.managedBuildings || []).map(id => id.toString());

      // 2. Get assigned properties
      const assignedFlatMap = new Set();
      const assignedBuildingMap = new Set();

      (managerDoc.assignedProperties || []).forEach(p => {
        if (p.building) {
          assignedBuildingMap.add(p.building.toString());
          (p.flats || []).forEach(f => assignedFlatMap.add(f.toString()));
        }
      });

      const specificFlatIds = [...assignedFlatMap];

      // Construct precise filter
      if (!rentFilter.$or) rentFilter.$or = [];

      rentFilter.$or.push({
        $or: [
          { building: { $in: managedBuildingIds } }, // Full building access
          { flat: { $in: specificFlatIds } }         // Specific flat access
        ]
      });

      // Security check: ensure rents belong to the owner this manager works for
      rentFilter.owner = managerDoc.owner;
    }

    if (buildingId && mongoose.Types.ObjectId.isValid(buildingId)) {
      rentFilter.building = buildingId;
    }

    // Find rents where payment was on time (lastPaymentDate <= rentDueDate)
    const allRents = await Rent.find(rentFilter)
      .populate("tenant", "fullName phone rehotraID profilePhoto conditions leaseStart")
      .populate("flat", "flatNumber floorLabel flatType layoutDetails")
      .populate("building", "buildingName")
      .lean();

    // Filter only ON-TIME payments based on payment mode deadline
    // Prepaid: Must pay within rent period (by rentEndDate)
    // Postpaid: Can pay within next month's cycle (by next period's rentEndDate)
    const onTimeRents = allRents.filter(r => {
      if (!r.lastPaymentDate || !r.rentEndDate) return false;
      const paymentMode = r.tenant?.conditions?.paymentMode || "Postpaid";
      return isPaymentOnTime(r, paymentMode);
    });

    const totalRecords = onTimeRents.length;
    const paginatedRents = onTimeRents.slice(skip, skip + limit);

    // Summary
    const totalOnTimeAmount = onTimeRents.reduce((sum, r) => sum + (r.totalPaid || 0), 0);

    // Format response
    const payments = paginatedRents.map((rent) => {
      const assignedDate = rent.tenant?.conditions?.moveInDate || rent.tenant?.leaseStart || rent.rentStartDate || null;
      const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;
      const rentStatus = rent.status === "Cancelled" ? "Closed" : rent.status || "Active";
      const paymentMode = rent.tenant?.conditions?.paymentMode || "Postpaid";
      const deadline = calculatePaymentDeadline(rent, paymentMode);

      return {
        rentId: rent._id,
        month: rent.month,
        year: rent.year,
        tenant: {
          id: rent.tenant?._id,
          name: rent.tenant?.fullName || "Unknown",
          phone: rent.tenant?.phone || null,
          rehotraID: rent.tenant?.rehotraID || null,
          profilePhoto: rent.tenant?.profilePhoto || null,
        },
        flat: {
          id: rent.flat?._id,
          flatNumber: rent.flat?.flatNumber || "Unknown",
          floorLabel: rent.flat?.floorLabel || null,
          roomType: rent.flat?.flatType || null,
          ...(rent.flat?.flatType?.includes("BHK") && { layoutDetails: rent.flat?.layoutDetails || null }),
        },
        building: {
          id: rent.building?._id,
          name: rent.building?.buildingName || "Unknown",
        },
        totalPayable: rent.totalPayable,
        totalPaid: rent.totalPaid,
        paidDate: rent.lastPaymentDate,
        dueDate: rent.rentDueDate,
        paymentDeadline: deadline,
        paymentMode: paymentMode,
        paymentStatus: rent.paymentStatus,
        assignedDate: assignedDate,
        unassignedDate: unassignedDate,
        status: rentStatus,
      };
    });

    return res.status(200).json(
      ApiResponse.success(
        {
          period: { month: monthName, year: yearInt },
          summary: {
            totalOnTimePayments: totalRecords,
            totalOnTimeAmount,
          },
          payments,
        },
        "On-time payments fetched successfully",
        {
          pagination: {
            page,
            limit,
            totalPages: Math.ceil(totalRecords / limit),
            totalItems: totalRecords,
          },
        }
      )
    );
  } catch (error) {
    console.error("❌ Error fetching on-time payments:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch on-time payments", error.message));
  }
});

// Get Last Month Balance for owner/manager
const getLastMonthBalance = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // Allow Owner and Manager
    if (!user || !["Owner", "Manager"].includes(user.role)) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners and managers can view last month balance"));
    }

    // Query parameters
    const { buildingId } = req.query;
    let { month, year } = req.query;
    const now = new Date();

    const yearInt = year ? parseInt(year, 10) : now.getFullYear();

    let monthName;
    if (!month) {
      monthName = MONTH_NAMES[now.getMonth()];
    } else {
      const monthNum = parseInt(month, 10);
      if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
        monthName = MONTH_NAMES[monthNum - 1];
      } else {
        const m = month.toString().toLowerCase();
        monthName = MONTH_NAMES.find((n) => n.toLowerCase() === m) || MONTH_NAMES[now.getMonth()];
      }
    }

    // Calculate last month
    const monthIndex = MONTH_NAMES.indexOf(monthName);
    let lastMonthDate = new Date(yearInt, monthIndex, 1);
    lastMonthDate.setMonth(lastMonthDate.getMonth() - 1);

    const lastMonthName = MONTH_NAMES[lastMonthDate.getMonth()];
    const lastMonthYear = lastMonthDate.getFullYear();

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, parseInt(req.query.limit) || 10);
    const skip = (page - 1) * limit;

    // Build filter for last month - tenants who have PAID or have REMAINING BALANCE (active rents)
    const rentFilter = {
      month: lastMonthName,
      year: lastMonthYear,
      // totalPaid: { $gt: 0 }, // REMOVED: Should include unpaid rents too if they have balance
      $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ],
    };

    // Role-based filtering
    if (user.role === "Owner") {
      rentFilter.owner = user._id;
    } else if (user.role === "Manager") {
      // ✅ Robust Manager Logic: Discover assigned buildings/flats
      const managerDoc = await Manager.findById(user._id)
        .select("assignedProperties managedBuildings owner")
        .lean();

      if (!managerDoc) {
        return res.status(404).json(ApiResponse.error("Manager profile not found"));
      }

      // 1. Get explicitly managed buildings (full access)
      const managedBuildingIds = (managerDoc.managedBuildings || []).map(id => id.toString());

      // 2. Get assigned properties (partial access)
      const assignedFlatMap = new Set();
      const assignedBuildingMap = new Set(); // Buildings where manager has AT LEAST one flat assigned

      (managerDoc.assignedProperties || []).forEach(p => {
        if (p.building) {
          assignedBuildingMap.add(p.building.toString());
          (p.flats || []).forEach(f => assignedFlatMap.add(f.toString()));
        }
      });

      // Combine all relevant building IDs
      const allBuildingIds = [...new Set([...managedBuildingIds, ...assignedBuildingMap])];
      const specificFlatIds = [...assignedFlatMap];

      // Construct precise filter
      // If manager handles WHOLE building -> match buildingId
      // If manager handles ONLY specific flats -> match flatId
      // We use $or condition to catch both cases
      rentFilter.$or.push({
        $or: [
          { building: { $in: managedBuildingIds } }, // Full building access
          { flat: { $in: specificFlatIds } }         // Specific flat access
        ]
      });

      // Ensure we only look at rents for the owner this manager works for (security check)
      rentFilter.owner = managerDoc.owner;
    }

    if (buildingId && mongoose.Types.ObjectId.isValid(buildingId)) {
      rentFilter.building = buildingId;
    }

    // Count total
    const totalRecords = await Rent.countDocuments(rentFilter);

    // Fetch rents where tenants have paid
    const rents = await Rent.find(rentFilter)
      .populate("tenant", "fullName phone rehotraID profilePhoto conditions leaseStart")
      .populate("flat", "flatNumber floorLabel flatType layoutDetails")
      .populate("building", "buildingName")
      .sort({ totalPaid: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    // Summary
    const allRents = await Rent.find(rentFilter).lean();
    const totalLastMonthPaid = allRents.reduce((sum, r) => sum + (r.totalPaid || 0), 0);
    const totalLastMonthRent = allRents.reduce((sum, r) => sum + (r.totalPayable || 0), 0);
    const paidTenantsCount = allRents.filter(r => (r.totalPaid || 0) > 0).length;

    // Format response - handle missing tenant info
    const payments = await Promise.all(rents.map(async (rent) => {
      // If tenant is missing from rent, try to get from flat's current tenant
      let tenantInfo = rent.tenant;
      if (!tenantInfo && rent.flat?._id) {
        const flat = await FlatModel.findById(rent.flat._id).populate("tenant", "fullName phone rehotraID profilePhoto conditions leaseStart").lean();
        tenantInfo = flat?.tenant;
      }

      // Get assigned/unassigned dates
      const assignedDate = tenantInfo?.conditions?.moveInDate || tenantInfo?.leaseStart || rent.rentStartDate || null;
      const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;
      const rentStatus = rent.status === "Cancelled" ? "Closed" : rent.status || "Active";

      return {
        rentId: rent._id,
        month: rent.month,
        year: rent.year,
        tenant: {
          id: tenantInfo?._id || null,
          name: tenantInfo?.fullName || "Unknown",
          phone: tenantInfo?.phone || null,
          rehotraID: tenantInfo?.rehotraID || null,
          profilePhoto: tenantInfo?.profilePhoto || null,
        },
        flat: {
          id: rent.flat?._id,
          flatNumber: rent.flat?.flatNumber || "Unknown",
          floorLabel: rent.flat?.floorLabel || null,
          roomType: rent.flat?.flatType || null,
          ...(rent.flat?.flatType?.includes("BHK") && { layoutDetails: rent.flat?.layoutDetails || null }),
        },
        building: {
          id: rent.building?._id,
          name: rent.building?.buildingName || "Unknown",
        },
        totalPayable: rent.totalPayable,
        totalPaid: rent.totalPaid,
        remainingBalance: rent.remainingBalance,
        paymentStatus: rent.paymentStatus,
        paidDate: rent.lastPaymentDate || null,
        assignedDate: assignedDate,
        unassignedDate: unassignedDate,
        status: rentStatus,
      };
    }));

    return res.status(200).json(
      ApiResponse.success(
        {
          period: { month: lastMonthName, year: lastMonthYear },
          summary: {
            totalTenantsBilled: totalRecords,
            totalTenantsPaid: paidTenantsCount,
            totalLastMonthPaid,
            totalLastMonthRent,
            paidPercent: totalLastMonthRent > 0
              ? Math.round((totalLastMonthPaid / totalLastMonthRent) * 100)
              : 0,
          },
          payments,
        },
        "Last month payments fetched successfully",
        {
          pagination: {
            page,
            limit,
            totalPages: Math.ceil(totalRecords / limit),
            totalItems: totalRecords,
          },
        }
      )
    );
  } catch (error) {
    console.error("❌ Error fetching last month balance:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch last month balance", error.message));
  }
});

/**
 * 👤 Get Manager Details by ID (for Owner)
 * Returns full manager profile with assigned properties
 */
const getManagerDetailsById = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { managerId } = req.params;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can view manager details"));
    }

    if (!mongoose.Types.ObjectId.isValid(managerId)) {
      return res.status(400).json(ApiResponse.error("Invalid manager ID"));
    }

    const manager = await Manager.findOne({ _id: managerId, owner: user._id })
      .populate("managedBuildings", "buildingName buildingAddress buildingCity propertyDirection")
      .populate("managedFlats", "flatNumber floorLabel building")
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found or not linked to you"));
    }

    // Format response
    const response = {
      managerId: manager._id,
      fullName: manager.fullName || "",
      phone: manager.phone || "",
      email: manager.email || "",
      rehotraID: manager.rehotraID || "",
      profilePhoto: manager.profilePhoto || "",
      dateOfBirth: manager.dateOfBirth || "",
      gender: manager.gender || "",
      religion: manager.religion || "",
      education: manager.education || "",
      occupation: manager.occupation || "",
      address: manager.address || "",
      city: manager.city || "",
      state: manager.state || "",
      pincode: manager.pincode || "",
      isActive: manager.isActive ?? true,
      responsibilities: manager.responsibilities || {},
      buildingCount: manager.buildingCount || 0,
      flatCount: manager.flatCount || 0,
      tenantCount: manager.tenantCount || 0,
      assignedBuildings: manager.managedBuildings?.map(b => ({
        buildingId: b._id,
        buildingName: b.buildingName,
        address: b.buildingAddress,
        city: b.buildingCity,
      })) || [],
      assignedFlats: manager.managedFlats?.map(f => ({
        flatId: f._id,
        flatNumber: f.flatNumber,
        floorLabel: f.floorLabel,
      })) || [],
      bankDetails: manager.bankDetails || {},
      idProof: manager.idProof || "",
      addressProof: manager.addressProof || "",
      panCard: manager.panCard || "",
      createdAt: manager.createdAt,
      updatedAt: manager.updatedAt,
    };

    return res.status(200).json(
      ApiResponse.success(response, "Manager details fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error fetching manager details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch manager details", error.message));
  }
});

/**
 * ✏️ Edit Manager (for Owner)
 * Update manager profile fields and responsibilities
 */
const editOwnerManager = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { managerId } = req.params;
    const updates = req.body;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can edit managers"));
    }

    if (!mongoose.Types.ObjectId.isValid(managerId)) {
      return res.status(400).json(ApiResponse.error("Invalid manager ID"));
    }

    // Verify manager belongs to this owner
    const manager = await Manager.findOne({ _id: managerId, owner: user._id });
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found or not linked to you"));
    }

    // Allowed fields to update (everything EXCEPT rehotraID)
    const allowedTextFields = [
      "fullName", "phone", "email", "education", "occupation",
      "address", "city", "state", "pincode", "isActive",
      "religion", "gender", "dateOfBirth"
    ];

    const updateData = {};

    // 1️⃣ Handle text fields from body
    for (const field of allowedTextFields) {
      if (updates[field] !== undefined && updates[field] !== "") {
        updateData[field] = updates[field];
      }
    }

    // 2️⃣ Handle responsibilities object
    if (updates.responsibilities) {
      try {
        const responsibilities = typeof updates.responsibilities === "string"
          ? JSON.parse(updates.responsibilities)
          : updates.responsibilities;
        updateData.responsibilities = responsibilities;
      } catch (e) {
        console.error("Failed to parse responsibilities:", e);
      }
    }

    // 3️⃣ Handle bankDetails object
    if (updates.bankDetails) {
      try {
        const bankDetails = typeof updates.bankDetails === "string"
          ? JSON.parse(updates.bankDetails)
          : updates.bankDetails;
        updateData.bankDetails = bankDetails;
      } catch (e) {
        console.error("Failed to parse bankDetails:", e);
      }
    }

    // 4️⃣ Handle file uploads from S3 middleware
    if (req.body.profilePhoto) {
      updateData.profilePhoto = req.body.profilePhoto;
    }
    if (req.body.idProof) {
      updateData.idProof = req.body.idProof;
    }
    if (req.body.addressProof) {
      updateData.addressProof = req.body.addressProof;
    }
    if (req.body.panCard) {
      updateData.panCard = req.body.panCard;
    }
    // Handle signature for bank details
    if (req.body.signature) {
      updateData["bankDetails.signature"] = req.body.signature;
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json(ApiResponse.error("No valid fields to update"));
    }

    console.log("📝 Updating manager with data:", updateData);

    const updatedManager = await Manager.findByIdAndUpdate(
      managerId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).select("_id fullName phone email rehotraID isActive responsibilities profilePhoto idProof addressProof panCard bankDetails");

    if (!updatedManager) {
      return res.status(404).json(ApiResponse.error("Manager update failed - not found"));
    }

    return res.status(200).json(
      ApiResponse.success(updatedManager, "Manager updated successfully")
    );
  } catch (error) {
    console.error("❌ Error updating manager:", error);
    return res.status(500).json(ApiResponse.error("Failed to update manager", error.message));
  }
});

/**
 * 🗑️ Delete Manager(s) (for Owner)
 * Removes manager(s) and cleans up all references
 * Accepts single managerId in params OR array of managerIds in body
 */
const deleteOwnerManager = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Only owners can delete managers"));
    }

    // Get manager IDs - support both single (from params) and multiple (from body)
    let managerIds = [];

    if (req.params.managerId) {
      // Single manager from URL params
      managerIds = [req.params.managerId];
    } else if (req.body.managerIds && Array.isArray(req.body.managerIds)) {
      // Array of managers from body
      managerIds = req.body.managerIds;
    } else if (req.body.managerId) {
      // Single manager from body
      managerIds = [req.body.managerId];
    }

    if (managerIds.length === 0) {
      return res.status(400).json(ApiResponse.error("Manager ID(s) required"));
    }

    // Validate all IDs
    const invalidIds = managerIds.filter(id => !mongoose.Types.ObjectId.isValid(id));
    if (invalidIds.length > 0) {
      return res.status(400).json(ApiResponse.error("Invalid manager ID(s)", { invalidIds }));
    }

    // Verify all managers belong to this owner
    const managers = await Manager.find({ _id: { $in: managerIds }, owner: user._id });
    const foundIds = managers.map(m => m._id.toString());
    const notFoundIds = managerIds.filter(id => !foundIds.includes(id.toString()));

    if (notFoundIds.length > 0) {
      return res.status(404).json(
        ApiResponse.error("Some managers not found or not linked to you", { notFoundIds })
      );
    }

    // 1. Unassign all flats from these managers
    const unassignedFlats = await FlatModel.updateMany(
      { manager: { $in: managerIds } },
      { $set: { manager: null } }
    );

    // 2. Remove managers from all buildings
    await BuildingModel.updateMany(
      { managers: { $in: managerIds } },
      { $pullAll: { managers: managerIds } }
    );

    // 3. Remove from Owner's managers array
    await Owner.findByIdAndUpdate(user._id, {
      $pullAll: { managers: managerIds }
    });

    // 4. Delete all the manager records
    const deleteResult = await Manager.deleteMany({ _id: { $in: managerIds } });

    return res.status(200).json(
      ApiResponse.success(
        {
          deletedCount: deleteResult.deletedCount,
          deletedManagerIds: managerIds,
          unassignedFlatsCount: unassignedFlats.modifiedCount,
        },
        `${deleteResult.deletedCount} manager(s) deleted successfully`
      )
    );
  } catch (error) {
    console.error("❌ Error deleting manager(s):", error);
    return res.status(500).json(ApiResponse.error("Failed to delete manager(s)", error.message));
  }
});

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
  getManagerDetailsById,
  editOwnerManager,
  deleteOwnerManager,
  unassignProperty,
  getallflatbybuilding,
  gettenantsbyowner,
  getassignesdflats,
  getOwnerDashboard,
  getOwnerNotificationSettings,
  toggleOwnerNotification,
  gettotalflats,
  getOccupiedflats,
  getTotalflatrents,
  getOwnerReceivedflatrents,
  getOwnernotpaidflatrents,
  getOwnerBuildingsWithManagers,
  getFlatsForManagerAssignment,
  getLatePayments,
  getOnTimePayments,
  getLastMonthBalance,
  getMyCreatedTenants,
};