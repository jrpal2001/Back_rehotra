import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Manager } from "../../models/users/Manager.model.js";
import BuildingModel from "../../models/Building.model.js";
import FlatModel from "../../models/Flat.model.js";
import { User } from "../../models/users/User.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import Rent from "../../models/rent.model.js";
import Payment from "../../models/payment.model.js";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// const managerLogin = asyncHandler(async (req, res) => {
// });
const managerProfile = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view this profile."));
    }

    const manager = await Manager.findById(user._id)
      .populate("owner", "fullName phone email")
      .populate("managedBuildings", "buildingName buildingCity totalFlats propertyDirection")
      .populate("managedFlats", "flatNumber floorLabel isAvailable")
      .populate({
        path: "assignedProperties.building",
        select: "buildingName buildingCity buildingAddress totalFlats propertyDirection"
      })
      .populate({
        path: "assignedProperties.flats",
        select: "flatNumber floorLabel isAvailable"
      })
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    // ⭐ Convert all nullable fields → ""
    manager.profilePhoto = manager.profilePhoto || "";
    manager.idProof = manager.idProof || "";
    manager.addressProof = manager.addressProof || "";
    manager.panCard = manager.panCard || "";
    manager.dateOfBirth = manager.dateOfBirth ? manager.dateOfBirth : "";
    manager.religion = manager.religion || "";

    // ⭐ NEW → Add education & occupation
    manager.education = manager.education || "";
    manager.occupation = manager.occupation || "";

    // ⭐ FIX: BANK DETAILS EMPTY VALUES
    manager.bankDetails = {
      bankName: manager.bankDetails?.bankName || "",
      accountNumber: manager.bankDetails?.accountNumber || "",
      ifscCode: manager.bankDetails?.ifscCode || "",
      accountHolderName: manager.bankDetails?.accountHolderName || "",
      upiId: manager.bankDetails?.upiId || "",
      signature: manager.bankDetails?.signature || "",
    };

    return res.status(200).json(
      ApiResponse.success(manager, "Manager profile fetched successfully")
    );

  } catch (error) {
    console.error("❌ Error fetching manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager profile", error.message));
  }
});


//Edit Manager Profile (by ID)

const managerEditProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Manager" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can edit only your profile."));
    }

    // ✅ Handle file uploads (all document types)
    if (req.s3Uploads) {
      // Handle direct file fields
      if (req.s3Uploads.profilePhoto) {
        req.body.profilePhoto = Array.isArray(req.s3Uploads.profilePhoto)
          ? req.s3Uploads.profilePhoto[0].url
          : req.s3Uploads.profilePhoto.url;
      }

      if (req.s3Uploads.panCard) {
        req.body.panCard = Array.isArray(req.s3Uploads.panCard)
          ? req.s3Uploads.panCard[0].url
          : req.s3Uploads.panCard.url;
      }

      if (req.s3Uploads.idProof) {
        req.body.idProof = Array.isArray(req.s3Uploads.idProof)
          ? req.s3Uploads.idProof[0].url
          : req.s3Uploads.idProof.url;
      }

      if (req.s3Uploads.addressProof) {
        req.body.addressProof = Array.isArray(req.s3Uploads.addressProof)
          ? req.s3Uploads.addressProof[0].url
          : req.s3Uploads.addressProof.url;
      }

      // Handle nested bankDetails.signature file upload
      if (req.s3Uploads.bankDetails?.signature) {
        if (!req.body.bankDetails) req.body.bankDetails = {};
        req.body.bankDetails.signature = Array.isArray(req.s3Uploads.bankDetails.signature)
          ? req.s3Uploads.bankDetails.signature[0].url
          : req.s3Uploads.bankDetails.signature.url;
      }
    }

    // ✅ Parse bankDetails from form-data (handles bracket notation like bankDetails[bankName])
    const bankDetailKeys = ["bankName", "accountNumber", "ifscCode", "accountHolderName", "upiId"];
    const bankDetailsFromBrackets = {};

    for (const key of bankDetailKeys) {
      const bracketKey = `bankDetails[${key}]`;
      if (req.body[bracketKey]) {
        bankDetailsFromBrackets[key] = req.body[bracketKey];
        delete req.body[bracketKey]; // Clean up flat keys
      }
    }

    if (Object.keys(bankDetailsFromBrackets).length > 0) {
      req.body.bankDetails = {
        ...(req.body.bankDetails || {}),
        ...bankDetailsFromBrackets,
      };
    }

    // ✅ Update manager data
    const updatedManager = await Manager.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    })
      .select("-refreshToken")
      .lean();

    if (!updatedManager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success(updatedManager, "Manager profile updated successfully"));

  } catch (error) {
    console.error("❌ Error updating manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update manager profile", error.message));
  }
});

//
// 🗑️ 3️⃣ Delete Manager Profile (by ID)
//
const managerDeleteProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Manager" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can delete only your profile."));
    }

    const deletedManager = await Manager.findByIdAndDelete(id);

    if (!deletedManager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success("Manager profile deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete manager profile", error.message));
  }
});

const getManagerResponsibilities = asyncHandler(async (req, res) => {
  const responsibilities =
    Object.keys(Manager.schema.obj.responsibilities);

  return res.status(200).json(
    ApiResponse.success(
      { responsibilities },
      "Responsibilities fetched successfully"
    )
  );
});

const getManagerDashboard = asyncHandler(async (req, res) => {
  const user = req.user;
  const userType = req.userType?.toLowerCase();

  // ================================
  // 1️⃣ Access Validation
  // ================================
  if (!user || userType !== "manager") {
    throw new ApiError(403, "Only managers can access this dashboard");
  }

  const manager = await Manager.findById(user._id).lean();

  if (!manager) {
    throw new ApiError(404, "Manager not found");
  }

  const ownerId = manager.owner;
  const managedBuildingIds = manager.managedBuildings || [];
  const managedFlatIds = manager.managedFlats || [];

  // ================================
  // 2️⃣ Handle Month & Year
  // ================================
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
      const lower = month.toLowerCase();
      monthName =
        MONTH_NAMES.find((m) => m.toLowerCase() === lower) ||
        MONTH_NAMES[now.getMonth()];
    }
  }

  // ================================
  // 3️⃣ Flat Statistics (Manager Only - filtered by period)
  // ================================
  // Calculate the end of the requested month to filter flats that existed by that time
  const monthIndex = MONTH_NAMES.indexOf(monthName);
  const periodEndDate = new Date(yearInt, monthIndex + 1, 0, 23, 59, 59, 999); // Last day of requested month

  const flats = await FlatModel.find({
    owner: ownerId,
    _id: { $in: managedFlatIds },
    createdAt: { $lte: periodEndDate } // Only flats created before or during the requested period
  }).select("_id isAvailable createdAt");

  const totalFlats = flats.length;
  const occupiedFlats = flats.filter((f) => !f.isAvailable).length;
  const emptyFlats = totalFlats - occupiedFlats;

  const occupancyPercent =
    totalFlats > 0 ? Math.round((occupiedFlats / totalFlats) * 100) : 0;

  // Get IDs of currently occupied managed flats
  const occupiedManagedFlatIds = flats.filter((f) => !f.isAvailable).map((f) => f._id);
  const allManagedFlatIds = flats.map((f) => f._id);

  // ================================
  // 4️⃣ Rent Stats (Current Month)
  // ================================
  // Fetch ALL rents for this month (for received/payment stats)
  const allMonthlyRents = await Rent.find({
    owner: ownerId,
    flat: { $in: allManagedFlatIds },
    month: monthName,
    year: yearInt,
    $or: [
      { status: "Active" },
      { status: { $exists: false } },
    ],
  }).select(
    "flat totalPayable totalPaid remainingBalance rentDueDate lastPaymentDate status expenses tenant"
  ).populate("tenant", "conditions");

  // Active rents only (for Total Rent - what's currently owed)
  // Active rents only (for Remaining Rent calculation)
  const activeRents = allMonthlyRents.filter(
    (r) => r.status === "Active" || !r.status
  );

  // Total rent includes ALL rents (Active + Cancelled) to show full month activity
  const currentMonthTotalRent = allMonthlyRents.reduce((s, r) => {
    const paymentMode = r.tenant?.conditions?.paymentMode || "Postpaid";
    const isDue = new Date() >= new Date(r.rentDueDate);
    const amount = (paymentMode === "Postpaid" && !isDue) ? (r.expenses || 0) : (r.totalPayable || 0);
    return s + amount;
  }, 0);

  // Received rent is from ALL rents (including cancelled with payments)
  const currentMonthReceivedRent = allMonthlyRents.reduce(
    (s, r) => s + (r.totalPaid || 0),
    0
  );

  // Remaining rent is from Active rents only (what's still owed)
  const currentMonthRemainingRent = activeRents.reduce((s, r) => {
    const paymentMode = r.tenant?.conditions?.paymentMode || "Postpaid";
    const isDue = new Date() >= new Date(r.rentDueDate);
    const remaining = (paymentMode === "Postpaid" && !isDue)
      ? Math.max(0, (r.expenses || 0) - (r.totalPaid || 0))
      : (r.remainingBalance || 0);
    return s + remaining;
  }, 0);

  // Count UNIQUE flats for each category (not rent records)
  const uniqueFlatIds = [...new Set(allMonthlyRents.map(r => r.flat?.toString()))];
  const totalRentFlats = uniqueFlatIds.length;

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
      ? Math.min(100, Math.round(
        (currentMonthReceivedRent / currentMonthTotalRent) * 100
      ))
      : 0;

  // ================================
  // 5️⃣ Last Month Remaining Rent
  // ================================
  let lastMonthDate = new Date(yearInt, MONTH_NAMES.indexOf(monthName), 1);
  lastMonthDate.setMonth(lastMonthDate.getMonth() - 1);

  const lastMonthName = MONTH_NAMES[lastMonthDate.getMonth()];
  const lastMonthYear = lastMonthDate.getFullYear();

  const lastMonthRents = await Rent.find({
    owner: ownerId,
    // flat: { $in: occupiedManagedFlatIds }, // REMOVED: Should include ALL rents for last month
    month: lastMonthName,
    year: lastMonthYear,
    $or: [
      { status: "Active" },
      { status: { $exists: false } },
    ],
  }).select("flat remainingBalance totalPayable status");

  const lastMonthRemainingRent = lastMonthRents.reduce(
    (s, r) => s + (r.remainingBalance || 0),
    0
  );

  const lastMonthTotalRent = lastMonthRents.reduce(
    (s, r) => s + (r.totalPayable || 0),
    0
  );

  // Count UNIQUE flats with remaining balance from last month
  const lastMonthRemainingFlatIds = [...new Set(
    lastMonthRents.filter(r => (r.remainingBalance || 0) > 0).map(r => r.flat?.toString())
  )];
  const lastMonthRemainingFlats = lastMonthRemainingFlatIds.length;

  const lastMonthPercent =
    lastMonthTotalRent > 0
      ? Math.round(
        (lastMonthRemainingRent / lastMonthTotalRent) * 100
      )
      : 0;

  // ================================
  // 5.1️⃣ On-time vs Late payments (count UNIQUE FLATS, not rent records)
  // ================================
  const onTimeFlatIds = new Set();
  const lateFlatIds = new Set();
  let onTimeAmount = 0;
  let lateAmount = 0;

  const paidRents = allMonthlyRents.filter((r) => r.totalPaid > 0 && r.lastPaymentDate);

  paidRents.forEach((r) => {
    const flatIdStr = r.flat?.toString();
    if (r.lastPaymentDate <= r.rentDueDate) {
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

  // ================================
  // 6️⃣ Prepare Dashboard Response
  // ================================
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
        percent: 100,
        flats: totalRentFlats,
      },
      currentMonthReceivedRent: {
        amount: currentMonthReceivedRent,
        percent: receivedPercent,
        flats: receivedRentFlats,
      },
      currentMonthRemainingRent: {
        amount: currentMonthRemainingRent,
        percent:
          currentMonthTotalRent > 0
            ? Math.round(
              (currentMonthRemainingRent / currentMonthTotalRent) * 100
            )
            : 0,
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
        flats: onTimeCount,
      },
      late: {
        count: lateCount,
        amount: lateAmount,
        percent: latePercent,
        flats: lateCount,
      },
    },
  };

  return res.json(
    ApiResponse.success(
      dashboard,
      "Manager dashboard fetched successfully"
    )
  );
});

const getManagerTotalFlats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view their flats"));
    }

    const managerRecord = await Manager.findById(user._id).select("owner").lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { manager: user._id };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Flats should NOT be filtered by date - we always show current assigned flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: managerRecord.owner,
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

    const rentMap = new Map();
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
      const rentInfo = rentMap.get(flat.tenant?._id?.toString() || "");

      const tenantInfo = isOccupied
        ? {
          tenantId: flat.tenant?._id || "",
          tenantName: safe(flat.tenant?.fullName),
          rentDueDate: safe(rentInfo?.rentDueDate, ""),
          assignedDate: flat.tenant?.conditions?.moveInDate || flat.tenant?.leaseStart || rentInfo?.rentStartDate || null,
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

      // ✅ Added rent details object
      const rentDetails = isOccupied && rentInfo
        ? {
          totalPayable: safe(rentInfo.totalPayable, 0),
          totalPaid: safe(rentInfo.totalPaid, 0),
          remainingBalance: safe(rentInfo.remainingBalance, 0),
          paymentStatus: safe(rentInfo.paymentStatus, "Pending"),
          month: safe(rentInfo.month, ""),
          year: safe(rentInfo.year, ""),
          rentDueDate: safe(rentInfo.rentDueDate, ""),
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

      const buildingInfo = flat.building
        ? {
          buildingId: flat.building._id,
          buildingName: safe(flat.building.buildingName),
        }
        : {
          buildingId: "",
          buildingName: "",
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
        rent: rentDetails,  // ✅ Added rent details
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Assigned flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const getOccupiedmanagerflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view occupied flats"));
    }

    const managerRecord = await Manager.findById(user._id).select("owner").lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { manager: user._id, isAvailable: false };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Occupied flats should NOT be filtered by date - we always show current occupied flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: managerRecord.owner,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      const tenantMatches = await Tenant.find({
        owner: managerRecord.owner,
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
        select: "_id buildingName floors owner",
        populate: {
          path: "owner",
          select: "_id fullName",
        },
      })
      .populate({
        path: "tenant",
        select: "_id fullName phone conditions leaseStart leaseEnd rentAmount totalMembers",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    const flatIds = flats.map((flat) => flat._id);

    const rentRecords = await Rent.find({ flat: { $in: flatIds } })
      .sort({ createdAt: -1 })
      .select("flat rentDueDate totalPayable totalPaid remainingBalance paymentStatus month year rentStartDate")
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
        flatStatus: "Occupied",
        paymentMode: safe(flat.tenant?.conditions?.paymentMode, "Postpaid"), // ✅ Prepaid/Postpaid
        ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat.floorLabel),
        floorId: floorMeta?._id || "",
        // ✅ Additional flat details
        flatDetails: {
          areaInSqFt: safe(flat.areaInSqFt, 0),
          rentAmount: safe(flat.rent, 0),
          securityDeposit: safe(flat.securityDeposit, 0),
          maintenanceCharges: safe(flat.maintenanceCharges, 0),
          membersAllowed: safe(flat.membersAllowed, 1),
          flatImages: flat.flatImage || [],
        },
        building: {
          buildingId: flat.building?._id || "",
          buildingName: safe(flat.building?.buildingName),
        },
        owner: {
          ownerId: flat.building?.owner?._id || "",
          ownerName: safe(flat.building?.owner?.fullName),
        },
        tenant: {
          tenantId: flat.tenant?._id || "",
          tenantName: safe(flat.tenant?.fullName),
          tenantPhone: safe(flat.tenant?.phone),
          leaseStart: safe(flat.tenant?.leaseStart),
          leaseEnd: safe(flat.tenant?.leaseEnd),
          rentAmount: safe(flat.tenant?.rentAmount, 0),
          totalMembers: safe(flat.tenant?.totalMembers, 1),
        },
        rent: {
          dueDate: safe(rentInfo?.rentDueDate),
          amount: safe(rentInfo?.totalPayable, 0),
          totalPaid: safe(rentInfo?.totalPaid, 0),
          remainingBalance: safe(rentInfo?.remainingBalance, 0),
          paymentStatus: safe(rentInfo?.paymentStatus),
          month: safe(rentInfo?.month),
          year: safe(rentInfo?.year, 0),
          lastPaymentDate: safe(rentInfo?.lastPaymentDate),
        },
        assignedDate: flat.tenant?.conditions?.moveInDate || flat.tenant?.leaseStart || rentInfo?.rentStartDate || null,
        unassignedDate: null, // Occupied flats don't have unassigned date
        status: "Active"
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Manager occupied flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager occupied flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch occupied flats", error.message));
  }
});

const getManagerEmptyflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view empty flats"));
    }

    const managerRecord = await Manager.findById(user._id)
      .select("owner managedFlats assignedProperties")
      .lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    // Get all assigned flat IDs from both managedFlats and assignedProperties
    const assignedFlatIds = new Set();

    // From managedFlats array
    if (managerRecord.managedFlats?.length) {
      managerRecord.managedFlats.forEach((id) => assignedFlatIds.add(id.toString()));
    }

    // From assignedProperties array
    if (managerRecord.assignedProperties?.length) {
      managerRecord.assignedProperties.forEach((prop) => {
        if (prop.flats?.length) {
          prop.flats.forEach((id) => assignedFlatIds.add(id.toString()));
        }
      });
    }

    const assignedFlatObjectIds = Array.from(assignedFlatIds).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    if (assignedFlatObjectIds.length === 0) {
      return res.status(200).json(
        ApiResponse.success([], "No assigned flats found", {
          page: 1,
          limit: parseInt(limit, 10) || 10,
          total: 0,
          totalPages: 0,
        })
      );
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    // Filter: only assigned flats that are available (empty)
    const filter = { _id: { $in: assignedFlatObjectIds }, isAvailable: true };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Empty flats should NOT be filtered by date - we always show current empty flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: managerRecord.owner,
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
        select: "_id buildingName floors owner",
        populate: {
          path: "owner",
          select: "_id fullName",
        },
      })
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    // Helper to get BHK label
    const getBhkLabel = (flat) => {
      if (flat.flatType === "1RK") return "1 RK";
      if (flat.flatType === "BHK") {
        const count = flat?.layoutDetails?.bedroomCount || 1;
        return `${count} BHK`;
      }
      return flat.flatType || "";
    };

    const list = flats.map((flat) => {
      const floorMeta = flat.building?.floors?.find(
        (floor) => floor.floorNumber === flat.floorNumber
      );

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: getBhkLabel(flat),
        ...(flat.flatType === "BHK" && { layoutDetails: flat.layoutDetails || null }),
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat.floorLabel),
        floorId: floorMeta?._id || "",
        building: {
          buildingId: flat.building?._id || "",
          buildingName: safe(flat.building?.buildingName),
        },
        owner: {
          ownerId: flat.building?.owner?._id || "",
          ownerName: safe(flat.building?.owner?.fullName),
        },
        status: "Vacant",
        tolet: Boolean(flat.tolet),
        rent: safe(flat.rent, 0),
        createdAt: flat.createdAt,
        updatedAt: flat.updatedAt,
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Manager empty flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager empty flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch empty flats", error.message));
  }
});

const getManagerTotalflatrents = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view flat rents"));
    }

    const managerRecord = await Manager.findById(user._id)
      .select("owner managedFlats assignedProperties")
      .lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    // Get all assigned flat IDs from both managedFlats and assignedProperties
    const assignedFlatIds = new Set();

    if (managerRecord.managedFlats?.length) {
      managerRecord.managedFlats.forEach((id) => assignedFlatIds.add(id.toString()));
    }

    if (managerRecord.assignedProperties?.length) {
      managerRecord.assignedProperties.forEach((prop) => {
        if (prop.flats?.length) {
          prop.flats.forEach((id) => assignedFlatIds.add(id.toString()));
        }
      });
    }

    const assignedFlatObjectIds = Array.from(assignedFlatIds).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    if (assignedFlatObjectIds.length === 0) {
      return res.status(200).json(
        ApiResponse.success([], "No assigned flats found", {
          page: 1,
          limit: parseInt(limit, 10) || 10,
          total: 0,
          totalPages: 0,
        })
      );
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

    // Get assigned flats - Original Logic (No isAvailable filter)
    const flatFilter = { _id: { $in: assignedFlatObjectIds } };
    const orConditions = [];

    if (searchTrimmed) {
      // Search by building name
      const buildingMatches = await BuildingModel.find({
        owner: managerRecord.owner,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      // Search by tenant name
      const tenantMatches = await Tenant.find({
        owner: managerRecord.owner,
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
      flatFilter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(flatFilter);

    const flats = await FlatModel.find(flatFilter)
      .populate({
        path: "building",
        select: "_id buildingName floors owner",
        populate: {
          path: "owner",
          select: "_id fullName",
        },
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart",
      })
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    const flatIds = flats.map((f) => f._id);

    // Get rent records for the selected month/year
    const rentRecords = await Rent.find({
      flat: { $in: flatIds },
      month: monthName,
      year: selectedYear,
      $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ],
    })
      .select("flat tenant totalPayable totalPaid remainingBalance paymentStatus rentDueDate rentStartDate expenses")
      .populate("tenant", "conditions")
      .lean();

    const rentMap = new Map();
    rentRecords.forEach((r) => {
      rentMap.set(r.flat.toString(), r);
    });

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    // Helper to get BHK label
    const getBhkLabel = (flat) => {
      if (flat.flatType === "1RK") return "1 RK";
      if (flat.flatType === "BHK") {
        const count = flat?.layoutDetails?.bedroomCount || 1;
        return `${count} BHK`;
      }
      return flat.flatType || "";
    };

    const list = flats.map((flat) => {
      const rentInfo = rentMap.get(flat._id.toString());
      const floorMeta = flat.building?.floors?.find(
        (floor) => floor.floorNumber === flat.floorNumber
      );

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: getBhkLabel(flat),
        ...(flat.flatType === "BHK" && { layoutDetails: flat.layoutDetails || null }),
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat.floorLabel),
        building: {
          buildingId: flat.building?._id || "",
          buildingName: safe(flat.building?.buildingName),
        },
        tenant: {
          tenantId: flat.tenant?._id || "",
          tenantName: safe(flat.tenant?.fullName),
        },
        manager: {
          managerId: user._id,
          managerName: safe(user.fullName),
        },
        owner: {
          ownerId: flat.building?.owner?._id || "",
          ownerName: safe(flat.building?.owner?.fullName),
        },
        rent: {
          totalPayable: ((rentInfo?.tenant?.conditions?.paymentMode === "Postpaid" && new Date() < new Date(rentInfo?.rentDueDate))
            ? (rentInfo?.expenses || 0) : (rentInfo?.totalPayable || 0)),

          totalPaid: rentInfo?.totalPaid || 0,

          remainingBalance: ((rentInfo?.tenant?.conditions?.paymentMode === "Postpaid" && new Date() < new Date(rentInfo?.rentDueDate))
            ? Math.max(0, (rentInfo?.expenses || 0) - (rentInfo?.totalPaid || 0))
            : (rentInfo?.remainingBalance || 0)),

          paymentStatus: rentInfo?.paymentStatus || "No Record",
          dueDate: rentInfo?.rentDueDate || null,
        },
        assignedDate: flat.tenant?.conditions?.moveInDate || flat.tenant?.leaseStart || rentInfo?.rentStartDate || null,
        unassignedDate: null,
        status: "Active",
        isPaid: rentInfo?.paymentStatus === "Paid",
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, `Flat rents for ${monthName} ${selectedYear} fetched successfully`, {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        selectedMonth: monthName,
        selectedYear,
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager flat rents:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flat rents", error.message));
  }
});

const getManagerReceivedflatrents = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view received rents"));
    }

    const managerRecord = await Manager.findById(user._id)
      .select("owner managedFlats assignedProperties")
      .lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    // Get all assigned flat IDs from both managedFlats and assignedProperties
    const assignedFlatIds = new Set();

    if (managerRecord.managedFlats?.length) {
      managerRecord.managedFlats.forEach((id) => assignedFlatIds.add(id.toString()));
    }

    if (managerRecord.assignedProperties?.length) {
      managerRecord.assignedProperties.forEach((prop) => {
        if (prop.flats?.length) {
          prop.flats.forEach((id) => assignedFlatIds.add(id.toString()));
        }
      });
    }

    const assignedFlatObjectIds = Array.from(assignedFlatIds).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    if (assignedFlatObjectIds.length === 0) {
      return res.status(200).json(
        ApiResponse.success([], "No assigned flats found", {
          page: 1,
          limit: parseInt(limit, 10) || 10,
          total: 0,
          totalPages: 0,
          totalReceivedAmount: 0,
        })
      );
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

    // Build rent filter - only rents with payments received for assigned flats
    const rentFilter = {
      flat: { $in: assignedFlatObjectIds },
      month: monthName,
      year: selectedYear,
      totalPaid: { $gt: 0 },
      $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ],
    };

    // For search, we need to get matching flat/tenant IDs first
    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: managerRecord.owner,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const tenantMatches = await Tenant.find({
        owner: managerRecord.owner,
        fullName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const flatMatches = await FlatModel.find({
        _id: { $in: assignedFlatObjectIds },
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

    const rentRecords = await Rent.find(rentFilter)
      .populate({
        path: "flat",
        select: "_id flatNumber flatType floorNumber floorLabel layoutDetails",
        populate: {
          path: "building",
          select: "_id buildingName floors owner",
          populate: {
            path: "owner",
            select: "_id fullName",
          },
        },
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart",
      })
      .sort({ lastPaymentDate: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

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
      const assignedDate = rent.tenant?.conditions?.moveInDate || rent.tenant?.leaseStart || rent.rentStartDate || null;
      const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;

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
        manager: {
          managerId: user._id, // Since this is manager dashboard
          managerName: safe(user.fullName),
        },
        owner: {
          ownerId: flat?.building?.owner?._id || "",
          ownerName: safe(flat?.building?.owner?.fullName),
        },
        tenant: {
          tenantId: rent.tenant?._id || "",
          tenantName: safe(rent.tenant?.fullName),
        },
        rent: {
          totalPayable: rent.totalPayable || 0,
          totalPaid: rent.totalPaid || 0,
          remainingBalance: rent.remainingBalance || 0,
          paymentStatus: rent.paymentStatus || "Pending",
          lastPaymentDate: rent.lastPaymentDate || null,
          dueDate: rent.rentDueDate || null,
        },
        assignedDate: assignedDate,
        unassignedDate: unassignedDate,
        status: rentStatus,
        receivedAmount: rent.totalPaid || 0,
        isPaid: rent.paymentStatus === "Paid",
      };
    });

    // Calculate total received amount for the month
    const totalReceived = rentRecords.reduce((sum, r) => sum + (r.totalPaid || 0), 0);

    return res.status(200).json(
      ApiResponse.success(list, `Received rents for ${monthName} ${selectedYear} fetched successfully`, {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        selectedMonth: monthName,
        selectedYear,
        totalReceivedAmount: totalReceived,
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager received rents:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch received rents", error.message));
  }
});

const getManagernotpaidflatrents = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view unpaid rents"));
    }

    const managerRecord = await Manager.findById(user._id)
      .select("owner managedFlats assignedProperties")
      .lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    // Get all assigned flat IDs from both managedFlats and assignedProperties
    const assignedFlatIds = new Set();

    if (managerRecord.managedFlats?.length) {
      managerRecord.managedFlats.forEach((id) => assignedFlatIds.add(id.toString()));
    }

    if (managerRecord.assignedProperties?.length) {
      managerRecord.assignedProperties.forEach((prop) => {
        if (prop.flats?.length) {
          prop.flats.forEach((id) => assignedFlatIds.add(id.toString()));
        }
      });
    }

    const assignedFlatObjectIds = Array.from(assignedFlatIds).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    if (assignedFlatObjectIds.length === 0) {
      return res.status(200).json(
        ApiResponse.success([], "No assigned flats found", {
          page: 1,
          limit: parseInt(limit, 10) || 10,
          total: 0,
          totalPages: 0,
          totalPendingAmount: 0,
        })
      );
    }

    // Get currently occupied flats from assigned flats - RESTORED ORIGINAL LOGIC
    const occupiedFlats = await FlatModel.find({
      _id: { $in: assignedFlatObjectIds },
      isAvailable: false,
    }).select("_id").lean();
    const occupiedFlatIds = occupiedFlats.map(f => f._id);

    if (occupiedFlatIds.length === 0) {
      return res.status(200).json(
        ApiResponse.success([], "No occupied flats found", {
          page: 1,
          limit: parseInt(limit, 10) || 10,
          total: 0,
          totalPages: 0,
          totalPendingAmount: 0,
        })
      );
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

    // Build rent filter - only rents with remaining balance (not fully paid) for occupied assigned flats
    const rentFilter = {
      flat: { $in: occupiedFlatIds }, // Use occupiedFlatIds
      month: monthName,
      year: selectedYear,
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
        owner: managerRecord.owner,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const tenantMatches = await Tenant.find({
        owner: managerRecord.owner,
        fullName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const flatMatches = await FlatModel.find({
        _id: { $in: occupiedFlatIds }, // Search in occupied flats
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

    // Calculate total pending amount from ALL matching records (not just current page)
    const allMatchingRents = await Rent.find(rentFilter).select("remainingBalance").lean();
    const totalPending = allMatchingRents.reduce((sum, r) => sum + (r.remainingBalance || 0), 0);

    const rentRecords = await Rent.find(rentFilter)
      .populate({
        path: "flat",
        select: "_id flatNumber flatType floorNumber floorLabel layoutDetails",
        populate: {
          path: "building",
          select: "_id buildingName floors owner",
          populate: {
            path: "owner",
            select: "_id fullName",
          },
        },
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart",
      })
      .sort({ rentDueDate: 1 })
      .skip(skip)
      .limit(perPage)
      .lean();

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
      // Apply Postpaid Logic
      const paymentMode = rent.tenant?.conditions?.paymentMode || "Postpaid";
      const isDue = new Date() >= new Date(rent.rentDueDate);
      const showTotalPayable = (paymentMode === "Postpaid" && !isDue) ? (rent.expenses || 0) : (rent.totalPayable || 0);
      const showRemainingBalance = (paymentMode === "Postpaid" && !isDue) ? Math.max(0, (rent.expenses || 0) - (rent.totalPaid || 0)) : (rent.remainingBalance || 0);

      const assignedDate = rent.tenant?.conditions?.moveInDate || rent.tenant?.leaseStart || rent.rentStartDate || null;
      const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;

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
        manager: {
          managerId: user._id,
          managerName: safe(user.fullName),
        },
        owner: {
          ownerId: flat?.building?.owner?._id || "",
          ownerName: safe(flat?.building?.owner?.fullName),
        },
        tenant: {
          tenantId: rent.tenant?._id || "",
          tenantName: safe(rent.tenant?.fullName),
        },
        rent: {
          totalPayable: showTotalPayable,
          totalPaid: rent.totalPaid || 0,
          remainingBalance: showRemainingBalance,
          paymentStatus: rent.paymentStatus || "Pending",
          dueDate: rent.rentDueDate || null,
        },
        assignedDate: assignedDate,
        unassignedDate: unassignedDate,
        status: rentStatus,
        pendingAmount: rent.remainingBalance || 0,
        isPaid: rent.paymentStatus === "Paid",
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, `Unpaid rents for ${monthName} ${selectedYear} fetched successfully`, {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        selectedMonth: monthName,
        selectedYear,
        totalPendingAmount: totalPending,
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager unpaid rents:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch unpaid rents", error.message));
  }
});

export const managerAuthController = {
  // managerLogin,
  managerProfile,
  managerEditProfile,
  managerDeleteProfile,
  getManagerResponsibilities,
  getManagerDashboard,
  getManagerTotalFlats,
  getOccupiedmanagerflats,
  getManagerEmptyflats,
  getManagerTotalflatrents,
  getManagerReceivedflatrents,
  getManagernotpaidflatrents
};