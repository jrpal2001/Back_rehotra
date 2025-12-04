import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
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
      .populate("managedBuildings", "buildingName buildingCity totalFlats")
      .populate("managedFlats", "flatNumber floorLabel isAvailable")
      .populate({
        path: "assignedProperties.building",
        select: "buildingName buildingCity buildingAddress totalFlats"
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

      // Handle nested bankDetails.signature
      if (req.s3Uploads.bankDetails?.signature) {
        if (!req.body.bankDetails) req.body.bankDetails = {};
        req.body.bankDetails.signature = Array.isArray(req.s3Uploads.bankDetails.signature)
          ? req.s3Uploads.bankDetails.signature[0].url
          : req.s3Uploads.bankDetails.signature.url;
      }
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
  // 3️⃣ Flat Statistics (Manager Only)
  // ================================
  const flats = await FlatModel.find({
    owner: ownerId,
    _id: { $in: managedFlatIds },
  }).select("isAvailable");

  const totalFlats = flats.length;
  const occupiedFlats = flats.filter((f) => !f.isAvailable).length;
  const emptyFlats = totalFlats - occupiedFlats;

  const occupancyPercent =
    totalFlats > 0 ? Math.round((occupiedFlats / totalFlats) * 100) : 0;

  // ================================
  // 4️⃣ Rent Stats (Current Month)
  // ================================
  const rents = await Rent.find({
    owner: ownerId,
    flat: { $in: managedFlatIds },
    month: monthName,
    year: yearInt,
  }).select(
    "totalPayable totalPaid remainingBalance rentDueDate lastPaymentDate"
  );

  const currentMonthTotalRent = rents.reduce(
    (s, r) => s + (r.totalPayable || 0),
    0
  );

  const currentMonthReceivedRent = rents.reduce(
    (s, r) => s + (r.totalPaid || 0),
    0
  );

  const currentMonthRemainingRent = rents.reduce(
    (s, r) => s + (r.remainingBalance || 0),
    0
  );

  const receivedPercent =
    currentMonthTotalRent > 0
      ? Math.round(
          (currentMonthReceivedRent / currentMonthTotalRent) * 100
        )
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
    flat: { $in: managedFlatIds },
    month: lastMonthName,
    year: lastMonthYear,
  }).select("remainingBalance totalPayable");

  const lastMonthRemainingRent = lastMonthRents.reduce(
    (s, r) => s + (r.remainingBalance || 0),
    0
  );

  const lastMonthTotalRent = lastMonthRents.reduce(
    (s, r) => s + (r.totalPayable || 0),
    0
  );

  const lastMonthPercent =
    lastMonthTotalRent > 0
      ? Math.round(
          (lastMonthRemainingRent / lastMonthTotalRent) * 100
        )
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
      },
      currentMonthReceivedRent: {
        amount: currentMonthReceivedRent,
        percent: receivedPercent,
      },
      currentMonthRemainingRent: {
        amount: currentMonthRemainingRent,
        percent:
          currentMonthTotalRent > 0
            ? Math.round(
                (currentMonthRemainingRent / currentMonthTotalRent) * 100
              )
            : 0,
      },
      lastMonthRemainingRent: {
        amount: lastMonthRemainingRent,
        percent: lastMonthPercent,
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
    const { search = "", page = 1, limit = 10 } = req.query;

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
        select: "_id fullName",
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
        .select("tenant rentDueDate flat")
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
          }
        : {
            tenantId: "",
            tenantName: "",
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
        status: isOccupied ? "Occupied" : "Vacant",
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(flat.floorLabel),
        building: buildingInfo,
        tenant: tenantInfo,
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Assigned flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const getOccupiedmanagerflats = asyncHandler(async(req,res)=>{
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10 } = req.query;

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
        tenant: {
          tenantId: flat.tenant?._id || "",
          tenantName: safe(flat.tenant?.fullName),
        },
        rent: {
          dueDate: safe(rentInfo?.rentDueDate),
          amount: safe(rentInfo?.totalPayable, 0),
          paymentStatus: safe(rentInfo?.paymentStatus),
        },
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Manager occupied flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager occupied flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch occupied flats", error.message));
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
};