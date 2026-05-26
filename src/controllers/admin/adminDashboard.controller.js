import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import Services from "../../models/Services.js";
import { User } from "../../models/users/User.model.js";
import { LandSell } from "../../models/landsell.model.js";
import { BuildingSale } from "../../models/PropertySale.model.js";
import Building from "../../models/Building.model.js";
import Flat from "../../models/Flat.model.js";
import { Owner } from "../../models/users/Owner.model.js";
import rentModel from "../../models/rent.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import { Manager } from "../../models/users/Manager.model.js";
import Rent from "../../models/rent.model.js";
import Service from "../../models/Services.js";
import Payment from "../../models/payment.model.js";


const formatPrice = (price) => {
  if (!price) return "₹ 0";

  if (price >= 10000000) return `₹ ${(price / 10000000).toFixed(2)} Cr`;
  if (price >= 100000) return `₹ ${(price / 100000).toFixed(2)} Lakh`;
  if (price >= 1000) return `₹ ${(price / 1000).toFixed(2)} K`;

  return `₹ ${price}`;
};

const calcDaysAgo = (date) => {
  if (!date) return null;

  const now = Date.now();
  const past = new Date(date).getTime();
  const diffMs = now - past;

  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const diffHours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const diffMinutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

  if (diffDays > 0) {
    // Example: "Updated 2 days ago" or "Updated 1 day 4 hours ago"
    if (diffHours > 0) {
      return `Updated ${diffDays} day${diffDays > 1 ? "s" : ""} ${diffHours} hour${diffHours > 1 ? "s" : ""} ago`;
    }
    return `Updated ${diffDays} day${diffDays > 1 ? "s" : ""} ago`;
  }

  if (diffHours > 0) {
    return `Updated ${diffHours} hour${diffHours > 1 ? "s" : ""} ago`;
  }

  if (diffMinutes > 0) {
    return `Updated ${diffMinutes} minute${diffMinutes > 1 ? "s" : ""} ago`;
  }

  return "Updated just now";
};

const furnishingLabel = (f) => {
  if (!f) return "Unfurnished";
  if (f === "Semi-Furnished") return "Semi Furnished";
  if (f === "Fully-Furnished") return "Fully Furnished";
  return f;
};

// DETERMINE BHK TYPE USING flatType + bedroomCount
const getBHKCategory = (flat) => {
  // 1 RK (separate type)
  if (flat.flatType === "1RK") return "1 RK";

  // Specific BHK types (1 BHK, 2 BHK, ..., 10 BHK) - extract from flatType string
  const bhkMatch = flat.flatType?.match(/^(\d+)\s*BHK$/i);
  if (bhkMatch) {
    return `${bhkMatch[1]} BHK`;
  }

  // Custom BHK type (uses layoutDetails for bedroomCount)
  if (flat.flatType === "BHK") {
    const count = flat?.layoutDetails?.bedroomCount || 1;
    return `${count} BHK`;
  }

  // Flat type (uses layoutDetails for bedroomCount)
  if (flat.flatType === "Flat") {
    const count = flat?.layoutDetails?.bedroomCount || 1;
    return `${count} BHK`;
  }

  // Not valid for BHK chart (Warehouse, Hospital, Office, etc.)
  return null;
};

// CALCULATE OCCUPANCY BY BHK (Dynamic categories)
const calculateOccupancyByBHK = (flats) => {
  const result = {};

  // Initialize with common types
  ["1 RK", "1 BHK", "2 BHK", "3 BHK", "4 BHK"].forEach(type => {
    result[type] = { total: 0, occupied: 0 };
  });

  flats.forEach(flat => {
    const type = getBHKCategory(flat);
    if (!type) return;

    // Dynamically add new BHK types (5 BHK, 6 BHK, 7 BHK, etc.)
    if (!result[type]) {
      result[type] = { total: 0, occupied: 0 };
    }

    result[type].total++;

    if (!flat.isAvailable) {
      result[type].occupied++;
    }
  });

  // Sort by BHK number and return
  return Object.entries(result)
    .sort((a, b) => {
      // Extract number from "1 RK", "1 BHK", "2 BHK", etc.
      const getNum = (str) => {
        const match = str.match(/^(\d+)/);
        return match ? parseInt(match[1]) : 0;
      };
      return getNum(a[0]) - getNum(b[0]);
    })
    .map(([type, data]) => ({
      type,
      total: data.total,
      occupied: data.occupied
    }));
};

const adminDashboard = asyncHandler(async (req, res) => {
  try {
    // TOTAL COUNTS
    const [totalOwners, totalManagers, totalTenants, buildings, flats] =
      await Promise.all([
        User.countDocuments({ role: "Owner" }),
        User.countDocuments({ role: "Manager" }),
        User.countDocuments({ role: "Tenant" }),
        Building.find().lean(),
        Flat.find().lean()  // Use lean() for plain JS objects
      ]);

    const totalBuildings = buildings.length;
    const totalFlats = flats.length;

    // DEBUG: Log flat types distribution
    const flatTypeDistribution = {};
    flats.forEach(f => {
      flatTypeDistribution[f.flatType] = (flatTypeDistribution[f.flatType] || 0) + 1;
    });
    console.log("📊 Flat Type Distribution:", flatTypeDistribution);

    // OCCUPANCY - check both isAvailable and tenant field
    const occupiedFlats = flats.filter(f => !f.isAvailable || f.tenant !== null).length;
    const vacantFlats = flats.filter(f => f.isAvailable && f.tenant === null).length;

    const occupiedPercent =
      totalFlats === 0 ? 0 : ((occupiedFlats / totalFlats) * 100).toFixed(1);

    const vacantPercent =
      totalFlats === 0 ? 0 : ((vacantFlats / totalFlats) * 100).toFixed(1);

    // BHK OCCUPANCY (NEW LOGIC)
    const occupancyByBHK = calculateOccupancyByBHK(flats);

    // RECENT OWNERS
    const recentOwners = await User.find({ role: "Owner" })
      .select("fullName phone createdAt rehotraID")
      .sort({ createdAt: -1 })
      .limit(10);

    const recentlyAddedOwners = recentOwners.map(o => ({
      name: o.fullName,
      phone: o.phone,
      rehotraID: o.rehotraID,
      addedAgo: calcDaysAgo(o.createdAt)
    }));

    return res.json(
      ApiResponse.success(
        {
          counts: {
            totalOwners,
            totalManagers,
            totalTenants,
            totalBuildings,
            totalFlats,
          },

          overallOccupancy: {
            occupiedPercent,
            vacantPercent,
          },

          occupancyByBHK,

          recentlyAddedOwners,
        },
        "Admin dashboard fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Dashboard Error:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch admin dashboard", error.message));
  }
});

const getToletFlatDetailsForAdmin = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType?.toLowerCase();
    const { flatId } = req.params;

    // ✅ Allow access for both Admin and Tenant
    if (!user || (userType !== "admin" && userType !== "tenant")) {
      return res.status(403).json(ApiResponse.error("Access denied. Only admins and tenants can view tolet flat details."));
    }

    if (!mongoose.Types.ObjectId.isValid(flatId)) {
      return res.status(400).json(ApiResponse.error("Invalid flat ID"));
    }

    // Find flat - only check if it's available (empty) now i comment it 
    const flat = await Flat.findOne({
      _id: flatId,
      //  isAvailable: true 
    })
      .populate({
        path: "building",
        populate: {
          path: "owner",
          select: "fullName phone email profilePhoto rehotraID"
        }
      })
      .populate("owner", "fullName phone email profilePhoto rehotraID")
      .lean();

    if (!flat) {
      return res.status(404).json(ApiResponse.error("Tolet flat not found"));
    }

    const sanitizeObject = (obj = {}) => {
      if (!obj || typeof obj !== "object") return {};
      const sanitized = {};
      Object.entries(obj).forEach(([key, value]) => {
        if (value === null || value === undefined) {
          sanitized[key] = "";
        } else if (Array.isArray(value)) {
          sanitized[key] = value.map((item) =>
            typeof item === "object" ? sanitizeObject(item) : item ?? ""
          );
        } else if (typeof value === "object") {
          sanitized[key] = sanitizeObject(value);
        } else {
          sanitized[key] = value;
        }
      });
      return sanitized;
    };

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    const building = flat.building;
    const owner = building?.owner || flat.owner;

    const fittings = {
      flatType: flat.flatType,
      parkingSlots: Number(flat.parking) || 0,
      furnished: flat.fullyFurnished
        ? "Fully Furnished"
        : flat.semiFurnished
          ? "Semi Furnished"
          : "Unfurnished",
      smartLock: flat.security?.smartlock ? "Enabled" : "Disabled",
      fans: Number(flat.appliances?.ceilingFan) || 0,
      lights: Number(flat.appliances?.light) || 0,
      airConditioners:
        Number(flat.appliances?.splitAC) ||
        Number(flat.appliances?.windowAC) ||
        Number(flat.appliances?.airCooler) ||
        0,
      curtains: Number(flat.decorations?.curtains) || 0,
      tables: Number(flat.furnitureItems?.table) || 0,
      beds:
        Number(flat.furnitureItems?.doubleBed) ||
        Number(flat.furnitureItems?.singleBed) ||
        0,
      dustbins: Number(flat.other?.dustbin) || 0,
      shoeRacks: Number(flat.other?.shoeRack) || 0,
      smartTV: flat.entertainment?.smarttv ? "Included" : "Not Included",
    };

    const flatInfo = {
      flatId: flat._id,
      flatNumber: safe(flat.flatNumber),
      floorLabel: safe(flat.floorLabel),
      flatType: safe(flat.flatType),
      areaInSqFt: Number(flat.areaInSqFt) || 0,
      rent: Number(flat.rent) || 0,
      securityDeposit: Number(flat.securityDeposit) || 0,
      maintenanceCharges: Number(flat.maintenanceCharges) || 0,
      membersAllowed: Number(flat.membersAllowed) || 0,
      rentNegotiable: Boolean(flat.rentNegotiable),
      isAvailable: Boolean(flat.isAvailable),
      tolet: Boolean(flat.tolet),
      flatImage: safe(flat.flatImage),
    };

    const buildingInfo = {
      buildingId: building?._id,
      buildingName: safe(building?.buildingName),
      address: safe(building?.buildingAddress),
      city: safe(building?.buildingCity),
      state: safe(building?.buildingState),
      pincode: safe(building?.buildingPinCode),
      buildingImage: safe(building?.buildingImage),
    };

    const ownerInfo = owner
      ? {
        ownerId: owner._id,
        fullName: safe(owner.fullName),
        phone: safe(owner.phone),
        email: safe(owner.email),
        profilePhoto: safe(owner.profilePhoto),
        rehotraID: safe(owner.rehotraID),
      }
      : {
        ownerId: "",
        fullName: "",
        phone: "",
        email: "",
        profilePhoto: "",
        rehotraID: "",
      };

    const preferences = flat.preferences || {};

    const response = {
      basic: flatInfo,
      building: buildingInfo,
      owner: ownerInfo,
      fittings,
      layout: sanitizeObject(flat.layoutDetails),
      preferences: {
        membersAllowed: Number(flat.membersAllowed) || 0,
        religion: sanitizeObject(preferences.religion),
        maritalStatus: sanitizeObject(preferences.maritalStatus),
        food: sanitizeObject(preferences.food),
      },
      amenities: {
        appliances: sanitizeObject(flat.appliances),
        electronics: sanitizeObject(flat.electronnics),
        kitchenAppliances: sanitizeObject(flat.kitchenAppliances),
        entertainment: sanitizeObject(flat.entertainment),
        furnitureItems: sanitizeObject(flat.furnitureItems),
        decorations: sanitizeObject(flat.decorations),
        security: sanitizeObject(flat.security),
        other: sanitizeObject(flat.other),
        fitments: sanitizeObject(flat.fitments),
      },
      parking: sanitizeObject(flat.parking),
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Tolet flat details fetched successfully"));
  } catch (error) {
    console.error("❌ Error fetching tolet flat details for admin:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tolet flat details", error.message));
  }
});

const verifyServiceProvider = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { isVerified } = req.body; // expected: true/false

  // Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid service ID");
  }

  // Validate input
  if (typeof isVerified !== "boolean") {
    throw new ApiError(400, "isVerified must be true or false");
  }

  // Find and update
  const updatedService = await Services.findByIdAndUpdate(
    id,
    { isVerified },
    { new: true }
  ).lean();

  if (!updatedService) {
    throw new ApiError(404, "Service provider not found");
  }

  // ⭐ Remove unwanted image fields from API response
  delete updatedService.profileImage;
  delete updatedService.idProof;
  delete updatedService.addressProof;
  delete updatedService.panCard;
  delete updatedService.licenseNumberImage;

  return res.status(200).json(
    ApiResponse.success(
      updatedService,
      `Service provider has been ${isVerified ? "verified" : "unverified"} successfully`
    )
  );
});

const blockUnblockUser = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { isBlocked } = req.body; // expected true or false

  // Validate ID
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid user ID");
  }

  // Validate input
  if (typeof isBlocked !== "boolean") {
    throw new ApiError(400, "isBlocked must be true or false");
  }

  const updatedUser = await User.findByIdAndUpdate(
    id,
    { isBlocked },
    { new: true }
  );

  if (!updatedUser) {
    throw new ApiError(404, "User not found");
  }

  return res.status(200).json(
    ApiResponse.success(
      `User has been ${isBlocked ? "blocked" : "unblocked"} successfully`,
      updatedUser
    )
  );
});

const getAllOwnersForAdmin = asyncHandler(async (req, res) => {
  try {
    const {
      search = "",
      page = 1,
      limit = 10,
      isBlocked,
    } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    let matchStage = { role: "Owner" };

    if (isBlocked === "true") {
      matchStage.isBlocked = true;
    } else if (isBlocked === "false") {
      matchStage.isBlocked = false;
    }

    if (searchTrimmed) {
      matchStage.$or = [
        { rehotraID: { $regex: searchTrimmed, $options: "i" } },
        { fullName: { $regex: searchTrimmed, $options: "i" } },
        { phone: { $regex: searchTrimmed, $options: "i" } },
      ];
    }

    const pipeline = [
      { $match: matchStage },

      // Join Buildings
      {
        $lookup: {
          from: "buildings",
          localField: "_id",
          foreignField: "owner",
          as: "buildings",
        },
      },

      // Extract building names
      {
        $addFields: {
          buildingNames: {
            $map: {
              input: "$buildings",
              as: "b",
              in: "$$b.buildingName",
            },
          },
        },
      },

      // Pick required fields
      {
        $project: {
          _id: 1,
          rehotraID: 1,
          fullName: 1,
          phone: 1,
          isBlocked: 1,
          buildingNames: 1,
          createdAt: 1,
          profilePhoto: 1, // ✅ FIXED: Correct field name
        },
      },

      // Sort by latest
      { $sort: { createdAt: -1 } },

      // Pagination
      { $skip: (currentPage - 1) * perPage },
      { $limit: perPage },
    ];

    const owners = await User.aggregate(pipeline);

    const totalPipeline = [{ $match: matchStage }, { $count: "total" }];
    const totalResult = await User.aggregate(totalPipeline);
    const total = totalResult[0]?.total || 0;

    return res.status(200).json(
      ApiResponse.success(owners, "Owners fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
      })
    );
  } catch (error) {
    console.error("❌ Error in getAllOwnersForAdmin:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch owners", error.message));
  }
});

const getAllManagersForAdmin = asyncHandler(async (req, res) => {
  try {
    const {
      search = "",
      page = 1,
      limit = 10,
      isBlocked,
    } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // 🔍 MATCH MANAGER + SEARCH
    let matchStage = {
      role: "Manager",
    };

    if (isBlocked === "true") {
      matchStage.isBlocked = true;
    } else if (isBlocked === "false") {
      matchStage.isBlocked = false;
    }

    if (searchTrimmed) {
      matchStage.$or = [
        { rehotraID: { $regex: searchTrimmed, $options: "i" } },
        { fullName: { $regex: searchTrimmed, $options: "i" } },
        { phone: { $regex: searchTrimmed, $options: "i" } },
      ];
    }

    // AGGREGATION PIPELINE
    const pipeline = [
      { $match: matchStage },

      // Join Owner details
      {
        $lookup: {
          from: "users",
          localField: "owner",
          foreignField: "_id",
          as: "ownerData",
        },
      },
      {
        $addFields: {
          ownerName: { $arrayElemAt: ["$ownerData.fullName", 0] },
        },
      },

      // Join Buildings assigned to manager
      {
        $lookup: {
          from: "buildings",
          localField: "managedBuildings",
          foreignField: "_id",
          as: "assignedBuildings",
        },
      },
      {
        $addFields: {
          assignedBuildingNames: {
            $map: {
              input: "$assignedBuildings",
              as: "b",
              in: "$$b.buildingName",
            },
          },
        },
      },

      // FINAL FIELDS TO RETURN
      {
        $project: {
          _id: 1,
          rehotraID: 1,
          fullName: 1,
          phone: 1,
          ownerName: 1,
          assignedBuildingNames: 1,
          isBlocked: 1,
          createdAt: 1,

          // ⭐ ADDED
          profilePhoto: 1,
        },
      },

      { $sort: { createdAt: -1 } },

      // Pagination
      { $skip: (currentPage - 1) * perPage },
      { $limit: perPage },
    ];

    const managers = await User.aggregate(pipeline);

    // COUNT TOTAL
    const totalPipeline = [
      { $match: matchStage },
      { $count: "total" },
    ];

    const totalResult = await User.aggregate(totalPipeline);
    const total = totalResult[0]?.total || 0;

    return res.status(200).json(
      ApiResponse.success(
        managers,
        "Managers fetched successfully",
        {
          page: currentPage,
          limit: perPage,
          total,
          totalPages: Math.ceil(total / perPage),
        }
      )
    );

  } catch (error) {
    console.error("❌ Error in getAllManagersForAdmin:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch managers", error.message));
  }
});

const getAllTenantsForAdmin = asyncHandler(async (req, res) => {
  try {
    const { search = "", page = 1, limit = 10, isBlocked } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // Base match
    let baseMatch = { role: "Tenant" };

    if (isBlocked === "true") {
      baseMatch.isBlocked = true;
    } else if (isBlocked === "false") {
      baseMatch.isBlocked = false;
    }

    const pipeline = [
      { $match: baseMatch },

      // OWNER
      {
        $lookup: {
          from: "users",
          localField: "owner",
          foreignField: "_id",
          as: "ownerData",
        },
      },
      {
        $addFields: {
          ownerName: { $arrayElemAt: ["$ownerData.fullName", 0] },
        },
      },

      // MANAGER
      {
        $lookup: {
          from: "users",
          localField: "manager",
          foreignField: "_id",
          as: "managerData",
        },
      },
      {
        $addFields: {
          managerName: { $arrayElemAt: ["$managerData.fullName", 0] },
        },
      },

      // FLAT
      {
        $lookup: {
          from: "flats",
          localField: "flat",
          foreignField: "_id",
          as: "flatData",
        },
      },
      {
        $addFields: {
          flatNumber: { $arrayElemAt: ["$flatData.flatNumber", 0] },
          buildingId: { $arrayElemAt: ["$flatData.building", 0] },
        },
      },

      // BUILDING
      {
        $lookup: {
          from: "buildings",
          localField: "buildingId",
          foreignField: "_id",
          as: "buildingData",
        },
      },
      {
        $addFields: {
          buildingName: { $arrayElemAt: ["$buildingData.buildingName", 0] },
        },
      },

      // Add moveInDate + rentStartDate + rentDueDay (NO dueDate calculation)
      {
        $addFields: {
          moveInDate: "$conditions.moveInDate",
          rentStartDate: "$conditions.rentStartDate",
          rentDueDay: "$rentDueDay",
        },
      },
    ];

    // 🔍 UNIFIED SEARCH FILTER
    if (searchTrimmed) {
      pipeline.push({
        $match: {
          $or: [
            { rehotraID: { $regex: searchTrimmed, $options: "i" } },
            { fullName: { $regex: searchTrimmed, $options: "i" } },
            { phone: { $regex: searchTrimmed, $options: "i" } },
            { ownerName: { $regex: searchTrimmed, $options: "i" } },
            { managerName: { $regex: searchTrimmed, $options: "i" } },
            { buildingName: { $regex: searchTrimmed, $options: "i" } },
            { flatNumber: { $regex: searchTrimmed, $options: "i" } },
          ],
        },
      });
    }

    // PROJECT
    pipeline.push({
      $project: {
        _id: 1,
        rehotraID: 1,
        fullName: 1,
        phone: 1,
        ownerName: 1,
        managerName: 1,
        buildingName: 1,
        flatNumber: 1,
        createdAt: 1,
        isBlocked: 1,
        profilePhoto: 1,

        // Required fields
        moveInDate: 1,
        rentStartDate: 1,
        rentDueDay: 1,
      },
    });

    pipeline.push({ $sort: { createdAt: -1 } });
    pipeline.push({ $skip: (currentPage - 1) * perPage });
    pipeline.push({ $limit: perPage });

    const tenants = await User.aggregate(pipeline);

    // COUNT PIPELINE
    const countPipeline = [
      { $match: baseMatch },

      {
        $lookup: {
          from: "users",
          localField: "owner",
          foreignField: "_id",
          as: "ownerData",
        },
      },
      {
        $addFields: {
          ownerName: { $arrayElemAt: ["$ownerData.fullName", 0] },
        },
      },

      {
        $lookup: {
          from: "flats",
          localField: "flat",
          foreignField: "_id",
          as: "flatData",
        },
      },
      {
        $addFields: {
          flatNumber: { $arrayElemAt: ["$flatData.flatNumber", 0] },
        },
      },

      {
        $lookup: {
          from: "buildings",
          localField: "flatData.building",
          foreignField: "_id",
          as: "buildingData",
        },
      },
      {
        $addFields: {
          buildingName: { $arrayElemAt: ["$buildingData.buildingName", 0] },
        },
      },
    ];

    if (searchTrimmed) {
      countPipeline.push({
        $match: {
          $or: [
            { rehotraID: { $regex: searchTrimmed, $options: "i" } },
            { fullName: { $regex: searchTrimmed, $options: "i" } },
            { phone: { $regex: searchTrimmed, $options: "i" } },
            { ownerName: { $regex: searchTrimmed, $options: "i" } },
            { buildingName: { $regex: searchTrimmed, $options: "i" } },
            { flatNumber: { $regex: searchTrimmed, $options: "i" } },
          ],
        },
      });
    }

    countPipeline.push({ $count: "total" });

    const totalRes = await User.aggregate(countPipeline);
    const total = totalRes[0]?.total || 0;

    return res.json(
      ApiResponse.success(tenants, "Tenants fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
      })
    );
  } catch (error) {
    console.log("❌ Error:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});

const getAllServiceProviders = asyncHandler(async (req, res) => {
  try {
    const {
      search = "",
      page = 1,
      limit = 10,
      serviceProvided,
      isVerified,
    } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();
    const filters = [];

    if (serviceProvided?.trim()) {
      filters.push({ serviceProvided: serviceProvided.trim() });
    }

    if (typeof isVerified !== "undefined" && isVerified !== "") {
      const normalized = isVerified.toString().toLowerCase();
      if (["true", "false"].includes(normalized)) {
        filters.push({ isVerified: normalized === "true" });
      }
    }

    if (searchTrimmed) {
      const lowerSearch = searchTrimmed.toLowerCase();
      const orConditions = [
        { fullName: { $regex: searchTrimmed, $options: "i" } },
        { phoneNumber: { $regex: searchTrimmed, $options: "i" } },
        { serviceProvided: { $regex: searchTrimmed, $options: "i" } },
      ];

      if (["verified", "not verified"].includes(lowerSearch)) {
        orConditions.push({ isVerified: lowerSearch === "verified" });
      }

      filters.push({ $or: orConditions });
    }

    let matchStage = {};
    if (filters.length === 1) {
      matchStage = filters[0];
    } else if (filters.length > 1) {
      matchStage = { $and: filters };
    }

    const pipeline = [
      { $match: matchStage },

      {
        $project: {
          _id: 1,
          fullName: 1,
          phoneNumber: 1,
          serviceProvided: 1,
          isVerified: 1,
          profileImage: 1,
          createdAt: 1,
        },
      },

      // Sort latest
      { $sort: { createdAt: -1 } },

      // Pagination
      { $skip: (currentPage - 1) * perPage },
      { $limit: perPage },
    ];

    const serviceProviders = await Services.aggregate(pipeline);

    // Count total
    const totalCount = await Services.countDocuments(matchStage);

    return res.json(
      ApiResponse.success(
        serviceProviders,
        "Service providers fetched successfully",
        {
          page: currentPage,
          limit: perPage,
          total: totalCount,
          totalPages: Math.ceil(totalCount / perPage),
        }
      )
    );
  } catch (error) {
    console.error("❌ Error getAllServiceProviders:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch services", error.message));
  }
});

const getAllSellPropertiesForAdmin = asyncHandler(async (req, res) => {
  try {
    const { search = "", page = 1, limit = 10, propertyType, timeRange } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    const landFilters = [];
    const buildingFilters = [];

    if (propertyType?.trim()) {
      const typeFilter = propertyType.trim();
      landFilters.push({ propertyType: typeFilter });
      buildingFilters.push({ propertyType: typeFilter });
    }

    if (timeRange?.trim()) {
      const normalizedRange = timeRange.trim().toLowerCase();
      const now = new Date();
      let fromDate = null;

      switch (normalizedRange) {
        case "1day":
        case "1-day":
        case "day":
        case "24h":
          fromDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
          break;
        case "1week":
        case "1-week":
        case "week":
        case "7d":
        case "7days":
          fromDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case "1month":
        case "1-month":
        case "month":
        case "30d":
        case "30days":
          fromDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          break;
        default:
          break;
      }

      if (fromDate) {
        const dateFilter = { lastUpdated: { $gte: fromDate } };
        landFilters.push(dateFilter);
        buildingFilters.push(dateFilter);
      }
    }

    if (searchTrimmed) {
      landFilters.push({
        $or: [
          { propertyName: { $regex: searchTrimmed, $options: "i" } },
          { address: { $regex: searchTrimmed, $options: "i" } },
          { city: { $regex: searchTrimmed, $options: "i" } },
        ],
      });

      buildingFilters.push({
        $or: [
          { buildingName: { $regex: searchTrimmed, $options: "i" } },
          { address: { $regex: searchTrimmed, $options: "i" } },
          { city: { $regex: searchTrimmed, $options: "i" } },
        ],
      });
    }

    const landMatch =
      landFilters.length === 0
        ? {}
        : landFilters.length === 1
          ? landFilters[0]
          : { $and: landFilters };

    const buildingMatch =
      buildingFilters.length === 0
        ? {}
        : buildingFilters.length === 1
          ? buildingFilters[0]
          : { $and: buildingFilters };

    // ================================ LAND ================================
    const lands = await LandSell.aggregate([
      { $match: landMatch },
      {
        $project: {
          _id: 1,     // ⭐ ADDED
          type: 1,
          propertyType: 1,
          propertyName: 1,
          address: 1,
          city: 1,
          totalAreaSqft: 1,
          totalPrice: 1,
          propertyImages: 1,
          lastUpdated: 1,
          listedDate: 1,
        },
      },
    ]);

    // ================================ BUILDINGS ================================
    const buildings = await BuildingSale.aggregate([
      { $match: buildingMatch },
      {
        $project: {
          _id: 1,     // ⭐ ADDED
          type: 1,
          propertyType: 1,
          buildingName: 1,
          address: 1,
          city: 1,
          totalFloors: 1,
          floorWiseFlats: 1,
          expectedPrice: 1,
          furnishing: 1,
          propertyImages: 1,
          listedDate: 1,
          lastUpdated: 1,
        },
      },
    ]);

    // ================================ MERGE DATA ================================
    let combined = [
      // LAND
      ...lands.map((l) => ({
        id: l._id,      // ⭐ ADDED
        type: "land",
        propertyType: l.propertyType || null,
        title: l.propertyName,
        address: `${l.address}, ${l.city}`,
        price: l.totalPrice,
        formattedPrice: formatPrice(l.totalPrice),
        area: l.totalAreaSqft,
        images: l.propertyImages,
        daysAgo: calcDaysAgo(l.lastUpdated),
        lastUpdated: l.lastUpdated,
        listedDate: l.listedDate,
      })),

      // BUILDINGS
      ...buildings.map((b) => ({
        id: b._id,      // ⭐ ADDED
        type: "building",
        propertyType: b.propertyType || null,
        title: b.buildingName,
        address: `${b.address}, ${b.city}`,
        totalFloors: b.totalFloors,
        totalUnits: b.floorWiseFlats?.reduce((sum, f) => sum + f.flatsCount, 0) || 0,
        price: b.expectedPrice,
        formattedPrice: formatPrice(b.expectedPrice),
        furnishing: furnishingLabel(b.furnishing),
        images: b.propertyImages,
        daysAgo: calcDaysAgo(b.lastUpdated),
        lastUpdated: b.lastUpdated,
        listedDate: b.listedDate,
      })),
    ];

    // SORT BY LATEST
    combined.sort((a, b) => new Date(b.lastUpdated) - new Date(a.lastUpdated));

    // PAGINATION
    const total = combined.length;
    const totalPages = Math.ceil(total / perPage);

    combined = combined.slice((currentPage - 1) * perPage, currentPage * perPage);

    return res.json(
      ApiResponse.success(combined, "Sell properties fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages,
      })
    );
  } catch (error) {
    console.error("❌ Error getAllSellPropertiesForAdmin:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch properties", error.message));
  }
});

/**
 * @desc    Get details of a single sell property (Land or Building) for Admin
 * @route   GET /api/admin/sell/details/:propertyId
 * @access  Admin only
 */
const getSellPropertyDetailsForAdmin = asyncHandler(async (req, res) => {


  try {
    const { propertyId } = req.params;

    if (!propertyId || !mongoose.Types.ObjectId.isValid(propertyId)) {
      return res.status(400).json(ApiResponse.error("Invalid property ID"));
    }

    // Try to find in LandSell first
    let property = await LandSell.findById(propertyId).lean();
    let propertyType = "land";

    if (!property) {
      // Try BuildingSale - data is stored directly, no populate needed
      property = await BuildingSale.findById(propertyId).lean();
      propertyType = "building";
    }

    if (!property) {
      return res.status(404).json(ApiResponse.error("Property not found"));
    }

    let responseData;


    if (propertyType === "land") {
      // Land type - return flat structure matching frontend LandPropertyDetails type
      responseData = {
        type: "land",
        _id: property._id,
        listedBy: property.listedBy,
        propertyName: property.propertyName || "Unnamed Land",
        propertyType: property.propertyType || "Land",
        address: property.address || "",
        city: property.city || "",
        state: property.state || "",
        pinCode: property.pinCode || "",
        location: property.location || "",
        propertyLength: property.propertyLength || 0,
        propertyWidth: property.propertyWidth || 0,
        totalAreaSqft: property.totalAreaSqft || 0,
        pricePerSqft: property.pricePerSqft || 0,
        totalPrice: property.totalPrice || 0,
        propertyDirection: property.propertyDirection || "",
        propertyImages: property.propertyImages || [],
        nearbyLandmarks: property.nearbyLandmarks || [],
        additionalDetails: property.additionalDetails || "",
        ownerName: property.ownerName || "",
        ownerPhone: property.ownerPhone || "",
        propertyStatus: property.propertyStatus || "Available",
        listedDate: property.listedDate,
        lastUpdated: property.lastUpdated || property.updatedAt,
      };
    } else {
      // Building type - return flat structure matching frontend BuildingPropertyDetails type
      responseData = {
        type: "building",
        _id: property._id,
        listedBy: property.listedBy,
        listedByRole: property.listedByRole || "Owner",
        buildingName: property.buildingName,
        totalFloors: property.totalFloors,
        floorWiseFlats: property.floorWiseFlats || [],
        address: property.address,
        city: property.city,
        state: property.state,
        pinCode: property.pinCode,
        location: property.location || "",
        carpetAreaSqft: property.carpetAreaSqft || 0,
        builtUpAreaSqft: property.builtUpAreaSqft || 0,
        propertyDirection: property.propertyDirection || "",
        expectedPrice: property.expectedPrice || 0,
        monthlyMaintenanceCharge: property.monthlyMaintenanceCharge || 0,
        furnishing: property.furnishing || "Unfurnished",
        propertyImages: property.propertyImages || [],
        nearbyLandmarks: property.nearbyLandmarks || [],
        amenities: property.amenities || {},
        ownerName: property.ownerName || "",
        ownerPhone: property.ownerPhone || "",
        propertyStatus: property.propertyStatus || "Available",
        listedDate: property.listedDate,
        lastUpdated: property.lastUpdated || property.updatedAt,
      };
    }

    return res.json(ApiResponse.success(responseData, "Property details fetched successfully"));

  } catch (error) {
    console.error("❌ Error getSellPropertyDetailsForAdmin:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch property details", error.message));
  }
});


const getOwnerBuildings = asyncHandler(async (req, res) => {
  try {
    const { ownerId } = req.params;
    const { page = 1, limit = 10, search = "" } = req.query;

    if (!ownerId || !mongoose.Types.ObjectId.isValid(ownerId)) {
      return res.status(400).json(ApiResponse.error("Valid owner ID is required"));
    }

    // 🔍 SEARCH FILTER
    const searchFilter = search
      ? {
        $or: [
          { buildingName: { $regex: search, $options: "i" } },
          { buildingAddress: { $regex: search, $options: "i" } },
          { buildingCity: { $regex: search, $options: "i" } },
          { buildingState: { $regex: search, $options: "i" } },
        ],
      }
      : {};

    const skip = (page - 1) * limit;

    // 📌 Query buildings
    const buildings = await Building.find({
      owner: ownerId,
      ...searchFilter,
    })
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const totalBuildingsCount = await Building.countDocuments({
      owner: ownerId,
      ...searchFilter,
    });

    if (buildings.length === 0) {
      return res.json(ApiResponse.success([], "No buildings found", {
        total: 0,
        page: Number(page),
        limit: Number(limit),
        totalPages: 0
      }));
    }

    const buildingIds = buildings.map((b) => b._id);

    // Fetch all flats in these buildings
    const flats = await Flat.find({ building: { $in: buildingIds } }).lean();

    // 🏗 Format building data
    const responseData = buildings.map((building) => {
      const buildingFlats = flats.filter(
        (f) => String(f.building) === String(building._id)
      );

      const totalUnits = buildingFlats.length;
      const occupiedUnits = buildingFlats.filter((f) => !f.isAvailable).length;
      const emptyUnits = totalUnits - occupiedUnits;

      const occupiedPercent =
        totalUnits === 0 ? 0 : Number(((occupiedUnits / totalUnits) * 100).toFixed(1));

      const emptyPercent =
        totalUnits === 0 ? 0 : Number(((emptyUnits / totalUnits) * 100).toFixed(1));

      return {
        buildingId: building._id,
        name: building.buildingName,
        address: `${building.buildingAddress}, ${building.buildingCity}, ${building.buildingState} - ${building.buildingPinCode}`,
        totalUnits,
        occupiedUnits,
        emptyUnits,
        occupiedPercent,
        emptyPercent,
        image: building.buildingImage || "",
      };
    });

    // ✅ RESPONSE WITH PAGINATION IN META
    return res.status(200).json(
      ApiResponse.success(
        responseData,
        "Owner buildings fetched successfully",
        {
          total: totalBuildingsCount,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(totalBuildingsCount / limit),
        }
      )
    );

  } catch (error) {
    console.error("❌ Error in getOwnerBuildings:", error);
    return res.status(500).json(ApiResponse.error(error.message));
  }
});

const getOwnerProfile = asyncHandler(async (req, res) => {
  try {
    const { ownerId } = req.params;

    if (!ownerId) {
      return res.status(400).json(ApiResponse.error("Owner ID is required"));
    }

    // 1️⃣ Fetch Owner
    const owner = await Owner.findById(ownerId).lean();
    if (!owner) {
      return res.status(404).json(ApiResponse.error("Owner not found"));
    }

    // Helper: Convert null → ""
    const safe = (v) => (v ? v : "");

    // 2️⃣ Fetch buildings
    const buildings = await Building.find({ owner: ownerId }).lean();
    const totalBuildings = buildings.length;

    // 3️⃣ Fetch flats from buildings
    const buildingIds = buildings.map((b) => b._id);
    const flats = await Flat.find({ building: { $in: buildingIds } }).lean();

    const totalFlats = flats.length;
    const totalOccupied = flats.filter((f) => !f.isAvailable).length;
    const totalEmpty = totalFlats - totalOccupied;

    // 4️⃣ Managers count
    const totalManagers = buildings.filter((b) => b.manager != null).length;

    // 5️⃣ Tenants count
    const totalTenants = await Tenant.countDocuments({
      building: { $in: buildingIds },
    });

    // 6️⃣ Rent Analytics: Current Month
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    const rentData = await rentModel.find({
      building: { $in: buildingIds },
      createdAt: { $gte: startOfMonth, $lte: endOfMonth },
    });

    const currentMonthTotalRent = rentData.reduce(
      (sum, r) => sum + (r.totalRentAmount || 0),
      0
    );

    const currentMonthRentReceived = rentData.reduce(
      (sum, r) => sum + (r.amountPaid || 0),
      0
    );

    const currentMonthRentBalance =
      currentMonthTotalRent - currentMonthRentReceived;

    // 7️⃣ FINAL RESPONSE
    return res.status(200).json(
      ApiResponse.success(
        {
          ownerProfile: {
            name: safe(owner.fullName),
            email: safe(owner.email),
            phone: safe(owner.phone),
            dob: owner.dateOfBirth ? owner.dateOfBirth : "",
            gender: safe(owner.gender),
            religion: safe(owner.religion),
            profession: safe(owner.occupation),
            education: safe(owner.education),
            address: safe(owner.address),

            // ⭐ FIXED → use profilePhoto
            profilePhoto: safe(owner.profilePhoto),

            dateJoined: safe(owner.createdAt),
          },

          buildingAnalytics: {
            totalBuildings,
            totalFlats,
            totalOccupied,
            totalEmpty,
            totalManagers,
            totalTenants,
          },

          rentAnalytics: {
            currentMonthTotalRent,
            currentMonthRentReceived,
            currentMonthRentBalance,
          },
        },
        "Owner profile fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Owner Profile Error:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Server error", error.message));
  }
});

const getBuildingDetailsForAdmin = asyncHandler(async (req, res) => {
  try {
    const { buildingId } = req.params;

    if (!buildingId) {
      return res.status(400).json(ApiResponse.error("Building ID is required"));
    }

    // Fetch building
    const building = await Building.findById(buildingId)
      .populate("owner", "fullName phone email profileImage address")
      .populate("managers", "fullName phone email profilePhoto address rehotraID")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Fetch flats with previous tenants + current tenant
    const flats = await Flat.find({ building: buildingId })
      .populate({
        path: "tenant",
        select: "fullName phone leaseEndDate",
      })
      .populate({
        path: "previousTenants.tenant",
        select: "fullName phone",
      })
      .lean();

    // Group flats by floor
    const floors = {};

    flats.forEach((flat) => {
      const floorLabel = flat.floorLabel;

      if (!floors[floorLabel]) floors[floorLabel] = [];

      // 🔥 Occupied Flat
      if (!flat.isAvailable && flat.tenant) {
        floors[floorLabel].push({
          flatNo: flat.flatNumber,
          status: "Active",
          tenantName: flat.tenant.fullName,
          tenantPhone: flat.tenant.phone,
          leaseEndDate: flat.tenant.leaseEndDate || "N/A",
        });
      }

      // 🔥 Empty Flat — show previous tenant
      else {
        let lastTenant = null;

        if (flat.previousTenants?.length > 0) {
          lastTenant = flat.previousTenants[flat.previousTenants.length - 1];
        }

        floors[floorLabel].push({
          flatNo: flat.flatNumber,
          status: "Empty",
          tenantName: lastTenant?.tenant?.fullName || "N/A",
          tenantPhone: lastTenant?.tenant?.phone || "N/A",
          leaseEndDate: lastTenant?.moveOutDate || lastTenant?.leaseEndDate || "N/A",
        });
      }
    });

    // Extract amenities
    const amenities = building.amenities
      ? Object.entries(building.amenities)
        .filter(([key, value]) => value === true)
        .map(([key]) => key)
      : [];

    return res.status(200).json(
      ApiResponse.success(
        {
          buildingInfo: {
            buildingName: building.buildingName,
            buildingImage: building.buildingImage,
            address: building.buildingAddress,
            city: building.buildingCity,
            state: building.buildingState,
            pinCode: building.buildingPinCode,
          },

          amenities,

          ownerInfo: {
            name: building.owner?.fullName,
            phone: building.owner?.phone,
            email: building.owner?.email,
            profileImage: building.owner?.profileImage,
            address: building.owner?.address,
          },

          // Return first manager for API backward compatibility
          managerInfo: building.managers?.length > 0 ? {
            name: building.managers[0].fullName,
            phone: building.managers[0].phone,
            email: building.managers[0].email,
            profilePhoto: building.managers[0].profilePhoto,
            address: building.managers[0].address,
            rehotraID: building.managers[0].rehotraID,
          } : null,

          floors,
        },
        "Building details fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in getBuildingDetailsForAdmin:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Server error", error.message));
  }
});

const getManagerProfileForAdmin = asyncHandler(async (req, res) => {
  try {
    const { managerId } = req.params;

    // Fetch Manager Data
    const manager = await User.findOne({ _id: managerId, role: "Manager" })
      .select(
        "fullName email phone profilePhoto dateOfBirth rehotraID gender religion address createdAt owner"
      )
      .populate("owner", "fullName email phone rehotraID");

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    // Assigned Buildings
    const assignedBuildings = await Building.find({ managers: managerId })
      .select("buildingName address");

    // Assigned Flats
    const flats = await Flat.find({ manager: managerId });

    const totalFlats = flats.length;
    const occupiedFlats = flats.filter(f => !f.isAvailable || f.tenant !== null).length;
    const emptyFlats = flats.filter(f => f.isAvailable && f.tenant === null).length;
    const totalTenants = flats.filter(f => f.tenant !== null).length;

    // Convert null → ""
    const safe = (v) => (v ? v : "");

    return res.json(
      ApiResponse.success(
        {
          profile: {
            fullName: safe(manager.fullName),
            rehotraID: safe(manager.rehotraID),
            email: safe(manager.email),
            phone: safe(manager.phone),

            // ⭐ FIXED → your field is profilePhoto (not profileImage)
            profilePhoto: safe(manager.profilePhoto),

            gender: safe(manager.gender),
            dob: manager.dateOfBirth ? manager.dateOfBirth : "",
            religion: safe(manager.religion),
            address: safe(manager.address),
            dateJoined: safe(manager.createdAt),
          },

          ownerInfo: manager.owner
            ? {
              name: safe(manager.owner.fullName),
              phone: safe(manager.owner.phone),
              email: safe(manager.owner.email),
              rehotraID: safe(manager.owner.rehotraID),
            }
            : {
              name: "",
              phone: "",
              email: "",
              rehotraID: "",
            },

          analytics: {
            totalAssignedBuildings: assignedBuildings.length,
            totalFlats,
            totalOccupiedFlats: occupiedFlats,
            totalEmptyFlats: emptyFlats,
            totalTenants,
          },
        },
        "Manager profile fetched successfully"
      )
    );

  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager profile", error.message));
  }
});

const getAssignedBuildingsForManager = asyncHandler(async (req, res) => {
  try {
    const { managerId } = req.params;

    // Validate manager
    const manager = await Manager.findById(managerId).select("_id owner assignedProperties");
    if (!manager) {
      return res
        .status(404)
        .json(ApiResponse.error("Manager not found"));
    }

    console.log(`📊 Manager assignedProperties:`, JSON.stringify(manager.assignedProperties));

    // Pagination
    let page = parseInt(req.query.page) || 1;
    let limit = parseInt(req.query.limit) || 10;
    let skip = (page - 1) * limit;

    // Search
    let search = req.query.search || "";
    let searchFilter = search
      ? { buildingName: { $regex: search, $options: "i" } }
      : {};

    // Get building IDs from manager's assignedProperties
    const assignedBuildingIds = (manager.assignedProperties || [])
      .map(prop => prop.building)
      .filter(Boolean)
      .map(id => id.toString());

    console.log(`📊 Assigned building IDs from manager:`, assignedBuildingIds);

    // ✅ FIX: Query buildings by IDs from manager's assignedProperties (not Building.managers)
    const buildingsQuery = {
      _id: { $in: assignedBuildingIds },
      ...searchFilter
    };

    console.log(`📊 getAssignedBuildingsForManager: managerId=${managerId}`);
    console.log(`📊 Query by assignedProperties:`, JSON.stringify(buildingsQuery));

    const total = await Building.countDocuments(buildingsQuery);
    console.log(`📊 Total buildings found: ${total}`);

    const buildings = await Building.find(buildingsQuery)
      .select("buildingName address buildingImage")
      .skip(skip)
      .limit(limit);

    // Map of assigned flats per building from manager record
    const assignedFlatMap = new Map(); // buildingId -> Set(flatIds)
    const assignedFlatIdsSet = new Set();

    (manager.assignedProperties || []).forEach((prop) => {
      if (!prop.building) return;

      const buildingKey = prop.building.toString();
      const existingSet = assignedFlatMap.get(buildingKey) || new Set();

      (prop.flats || []).forEach((flatId) => {
        if (!flatId) return;
        const flatKey = flatId.toString();
        existingSet.add(flatKey);
        assignedFlatIdsSet.add(flatKey);
      });

      assignedFlatMap.set(buildingKey, existingSet);
    });

    // Gather assigned flat stats per building (only flats managed by this manager)
    const buildingIds = buildings.map((b) => b._id);
    const flatStatsMap = new Map();

    const buildingObjectIds = buildingIds.map((id) => new mongoose.Types.ObjectId(id));
    const assignedFlatObjectIds = Array.from(assignedFlatIdsSet).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    const matchStage = assignedFlatObjectIds.length > 0
      ? {
        _id: { $in: assignedFlatObjectIds },
        building: { $in: buildingObjectIds },
      }
      : {
        manager: new mongoose.Types.ObjectId(managerId),
        building: { $in: buildingObjectIds },
      };

    if (buildingIds.length > 0) {
      const stats = await Flat.aggregate([
        {
          $match: matchStage,
        },
        {
          $group: {
            _id: "$building",
            total: { $sum: 1 },
            occupied: {
              $sum: {
                $cond: [
                  { $or: [{ $eq: ["$isAvailable", false] }, { $ne: ["$tenant", null] }] },
                  1,
                  0
                ],
              },
            },
            empty: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ["$isAvailable", true] }, { $eq: ["$tenant", null] }] },
                  1,
                  0
                ],
              },
            },
          },
        },
      ]);

      stats.forEach((stat) => {
        flatStatsMap.set(stat._id.toString(), {
          total: stat.total || 0,
          occupied: stat.occupied || 0,
          empty: stat.empty || 0,
        });
      });
    }

    // Format Response
    const buildingList = buildings.map((b) => {
      const buildingKey = b._id.toString();
      const stats = flatStatsMap.get(buildingKey) || {
        total: 0,
        occupied: 0,
        empty: 0,
      };

      const assignedSet = assignedFlatMap.get(buildingKey);
      const fallbackTotal = assignedSet ? assignedSet.size : 0;
      const total = stats.total > 0 ? stats.total : fallbackTotal;
      const occupied = total > 0 ? Math.min(stats.occupied || 0, total) : 0;
      const empty = total > 0
        ? Math.min(stats.empty || Math.max(total - occupied, 0), total - occupied)
        : 0;

      return {
        buildingId: b._id,
        name: b.buildingName,
        address: b.address,
        image: b.buildingImage || "",
        totalUnits: total,
        occupiedUnits: occupied,
        emptyUnits: empty,
        occupiedPercent: total ? ((occupied / total) * 100).toFixed(1) : "0",
        emptyPercent: total ? ((empty / total) * 100).toFixed(1) : "0",
      };
    });

    return res.status(200).json(
      ApiResponse.success(
        buildingList,
        "Assigned buildings fetched successfully",
        {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        }
      )
    );

  } catch (error) {
    console.error("❌ Error fetching assigned buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch assigned buildings", error.message));
  }
});

const getBuildingDetailsForManagerAdmin = asyncHandler(async (req, res) => {
  try {
    const { managerId, buildingId } = req.params;

    // 1️⃣ Fetch manager
    const manager = await Manager.findById(managerId).lean();
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    // 2️⃣ Confirm building is assigned
    const assigned = manager.assignedProperties?.find(
      (p) => p.building?.toString() === buildingId
    );

    if (!assigned) {
      return res
        .status(403)
        .json(ApiResponse.error("Building is not assigned to this manager"));
    }

    // 3️⃣ Fetch building + owner
    const building = await Building.findById(buildingId)
      .select(
        "buildingName address buildingImage amenities parkingFacilities waterSupply electricityBackup securityFeatures owner"
      )
      .populate("owner", "fullName phone email rehotraID profilePhoto")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // SAFE helpers (no undefined ever)
    const safeArr = (v) => (Array.isArray(v) ? v : []);
    const safeStr = (v) => (v ? v : "");

    // 4️⃣ Get ONLY assigned flats
    const assignedFlats = assigned.flats || [];

    const flats = await Flat.find({ _id: { $in: assignedFlats } })
      .select("flatNumber floorNumber floorLabel tenant isAvailable previousTenants rent")
      .populate("tenant", "fullName phone email leaseEndDate")
      .lean();

    // 5️⃣ Group flats by floor
    const floors = {};

    flats.forEach((flat) => {
      const floorLabel = flat.floorLabel || `Floor ${flat.floorNumber}`;

      if (!floors[floorLabel]) floors[floorLabel] = [];

      floors[floorLabel].push({
        flatId: flat._id,
        flatNumber: flat.flatNumber,
        status: flat.isAvailable ? "Empty" : "Active",

        tenantName: flat.tenant ? flat.tenant.fullName : "",
        tenantPhone: flat.tenant ? flat.tenant.phone : "",
        tenantEmail: flat.tenant ? flat.tenant.email : "",
        leaseEndDate: flat.tenant ? flat.tenant.leaseEndDate : "",

        previousTenant:
          flat.isAvailable && flat.previousTenants?.length > 0
            ? flat.previousTenants[flat.previousTenants.length - 1].tenant
            : "",
      });
    });

    // 6️⃣ FINAL RESPONSE
    return res.json(
      ApiResponse.success(
        {
          building: {
            name: safeStr(building.buildingName),
            address: safeStr(building.address),
            image: safeStr(building.buildingImage),

            // SAFE ARRAYS
            amenities: safeArr(building.amenities),
            parking: safeArr(building.parkingFacilities),
            security: safeArr(building.securityFeatures),

            // SAFE STRINGS
            waterSupply: safeStr(building.waterSupply),
            electricityBackup: safeStr(building.electricityBackup),
          },

          owner: building.owner
            ? {
              ownerName: safeStr(building.owner.fullName),
              ownerRehotraID: safeStr(building.owner.rehotraID),
              ownerPhone: safeStr(building.owner.phone),
              ownerEmail: safeStr(building.owner.email),
              ownerProfilePhoto: safeStr(building.owner.profilePhoto),
            }
            : {
              ownerName: "",
              ownerRehotraID: "",
              ownerPhone: "",
              ownerEmail: "",
              ownerProfilePhoto: "",
            },

          floors,
        },
        "Building details fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch building assigned to manager", error.message));
  }
});

const getTenantInfoById = asyncHandler(async (req, res) => {
  try {
    const { tenantId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(tenantId)) {
      return res.status(400).json(ApiResponse.error("Invalid Tenant ID"));
    }

    // Fetch tenant with relations
    const tenant = await Tenant.findById(tenantId)
      .populate("owner", "fullName rehotraID phone")
      .populate("manager", "fullName rehotraID phone")
      .populate(
        "building",
        "buildingName buildingAddress buildingCity buildingState buildingPinCode propertyDirection"
      )
      .populate(
        "flat",
        "flatNumber flatType rent securityDeposit membersAllowed floorLabel"
      )
      .lean();

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    // Fetch Rent History
    const rentHistory = await Rent.find({ tenant: tenantId })
      .populate("payments", "transactionMode paidAmount date")
      .populate("flat", "flatNumber floorLabel")
      .sort({ createdAt: -1 })
      .lean();

    // -----------------------------------------
    // FORMAT RESPONSE
    // -----------------------------------------

    const tenantProfile = {
      name: tenant.fullName || "",
      profileImage: tenant.profilePhoto || "",
      tenantID: tenant.rehotraID || "",
      phoneNumber: tenant.phone || "",
      email: tenant.email || "",
      dob: tenant.dateOfBirth || "",
      gender: tenant.gender || "",
      religion: tenant.religion || "",
      education: tenant.education || "",
      occupation: tenant.occupation || "",
      workAddress: tenant.workAddress || "",
      maritalStatus: tenant.maritalStatus || "",
      address: tenant.address || "",
      moveInDate: tenant.conditions?.moveInDate || "",
      dateJoined: tenant.createdAt || "",
      addedBy: tenant.manager
        ? {
          name: tenant.manager.fullName || "",
          role: "Manager",
          rehotraId: tenant.manager.rehotraID || "",
        }
        : tenant.owner
          ? {
            name: tenant.owner.fullName || "",
            role: "Owner",
            rehotraId: tenant.owner.rehotraID || "",
          }
          : "",
    };

    const flatDetails = tenant.flat
      ? {
        flatNumber: tenant.flat.flatNumber || "",
        flatType: tenant.flat.flatType || "",
        rent: tenant.flat.rent || 0,
        securityDeposit: tenant.flat.securityDeposit || 0,
        membersAllowed: tenant.flat.membersAllowed || 0,
        floorLabel: tenant.flat.floorLabel || "",
      }
      : null;

    const buildingDetails = tenant.building
      ? {
        buildingName: tenant.building.buildingName || "",
        address: tenant.building.buildingAddress || "",
        city: tenant.building.buildingCity || "",
        state: tenant.building.buildingState || "",
        pincode: tenant.building.buildingPinCode || "",
      }
      : null;

    const rentAndPayments =
      rentHistory.map((r) => ({
        month: r.month || "",
        year: r.year || "",
        baseRent: r.baseRent || 0,
        previousBalance: r.previousBalance || 0,
        expenses: r.expenses || 0,
        totalPayable: r.totalPayable || 0,
        totalPaid: r.totalPaid || 0,
        remainingBalance: r.remainingBalance || 0,
        paymentStatus: r.paymentStatus || "",
        rentDueDate: r.rentDueDate || "",
        lastPaymentDate: r.lastPaymentDate || "",
        transactionMode:
          r.payments?.length > 0
            ? r.payments[r.payments.length - 1].transactionMode
            : "",
        paidAmount:
          r.payments?.length > 0
            ? r.payments[r.payments.length - 1].paidAmount
            : 0,
        paidDate:
          r.payments?.length > 0
            ? r.payments[r.payments.length - 1].date
            : "",
        flatNumber: r.flat?.flatNumber || "",
      })) || [];

    return res.status(200).json({
      success: true,
      message: "Tenant details fetched successfully",
      data: {
        tenantProfile,
        flatDetails,
        buildingDetails,
        rentAndPayments,
      },
    });
  } catch (err) {
    return res.status(500).json(ApiResponse.error(err.message));
  }
});

const getTenantFlatDetailsForAdmin = asyncHandler(async (req, res) => {
  try {
    const { tenantId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(tenantId)) {
      return res.status(400).json({ success: false, message: "Invalid tenant ID" });
    }

    const tenant = await Tenant.findById(tenantId)
      .populate({
        path: "flat",
        populate: {
          path: "building",
          model: "Building",
        },
      })
      .populate("owner", "fullName phone rehotraID")
      .populate("manager", "fullName phone rehotraID")
      .lean();

    if (!tenant) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    // Handle unassigned tenants (flat is null)
    const flat = tenant.flat;
    const building = flat?.building;

    const latestRent = await Rent.findOne({ tenant: tenantId })
      .sort({ createdAt: -1 })
      .lean();

    let paymentHistory = [];

    if (latestRent) {
      paymentHistory = await Payment.find({ rent: latestRent._id })
        .sort({ createdAt: -1 })
        .lean();
    }

    // ------------------------------------------
    // FIXED: FLAT INFO WITH CORRECT BUILDING FIELDS
    // Handle null flat for unassigned tenants
    // ------------------------------------------
    const flatInfo = {
      flatImage: flat?.flatImage || [],
      flatNumber: flat?.flatNumber || "",
      flatType: flat?.flatType || "",
      floorLabel: flat?.floorLabel || "",
      areaInSqFt: flat?.areaInSqFt || 0,
      membersAllowed: flat?.membersAllowed || 1,
      rent: flat?.rent || 0,
      securityDeposit: flat?.securityDeposit || 0,
      maintenanceCharges: flat?.maintenanceCharges || 0,
      layoutDetails: flat?.layoutDetails || {},
      buildingName: building?.buildingName || "",
      buildingImage: building?.buildingImage || "",
      address: building?.buildingAddress || "",
      city: building?.buildingCity || "",
      state: building?.buildingState || "",
      pincode: building?.buildingPinCode || "",
    };

    // ------------------------------------------
    // FITTINGS - Handle null flat for unassigned tenants
    // ------------------------------------------
    const fittings = {
      flatType: flat?.flatType || "",
      parking: flat?.parking || 0,
      furnished: flat?.fullyFurnished || false,
      smartLock: flat?.security?.smartlock || false,
      fans: flat?.appliances?.ceilingFan || 0,
      lights: flat?.appliances?.light || 0,
      ac: flat?.appliances?.splitAC || flat?.appliances?.windowAC || 0,
      curtains: flat?.decorations?.curtains || 0,
      tables: flat?.furnitureItems?.table || 0,
      beds: flat?.furnitureItems?.doubleBed || flat?.furnitureItems?.singleBed || 0,
      dustbin: flat?.other?.dustbin || 0,
      shoeRack: flat?.other?.shoeRack || 0,
      smartTV: flat?.entertainment?.smarttv || false,
    };

    const rentDetails = {
      rentAmount: latestRent?.baseRent || tenant.rentAmount || 0,
      nextPaymentDate: latestRent?.rentDueDate || null,
      totalPayable: latestRent?.totalPayable || 0,
      advanceAmount: tenant.securityDeposit?.totalDeposit || 0,
      oldRentalBalance: latestRent?.previousBalance || 0,
    };

    const agreement = {
      startDate: tenant.conditions?.rentStartDate || tenant.leaseStart || null,
      nextAgreementDate: tenant.leaseEnd || null,
      monthsCompleted:
        tenant.conditions?.rentStartDate
          ? Math.floor(
            (Date.now() -
              new Date(tenant.conditions?.rentStartDate).getTime()) /
            (30 * 24 * 60 * 60 * 1000)
          )
          : 0,
      rentIncreaseRate: tenant.conditions?.rentIncreaseValue || 0,
      rentIncreaseType: tenant.conditions?.rentIncreaseType,
    };

    // ------------------------------------------
    // FAMILY OR BACHELOR ROOMMATES
    // Handle null flat for unassigned tenants
    // ------------------------------------------
    let familyOrRoommates = {};

    if (tenant.maritalStatus === "Bachelor") {
      // Find other bachelor tenants in the same flat (only if flat exists)
      let otherTenants = [];
      if (flat?._id) {
        otherTenants = await Tenant.find({
          flat: flat._id,
          _id: { $ne: tenantId }, // exclude current tenant
        })
          .select("fullName phone email profilePhoto rehotraID")
          .lean();
      }

      familyOrRoommates = {
        type: "Bachelor",
        totalRoommates: otherTenants.length,
        roommates: otherTenants.map((t) => ({
          name: t.fullName || "",
          phone: t.phone || "",
          email: t.email || "",
          profilePhoto: t.profilePhoto || "",
          rehotraID: t.rehotraID || "",
        })),
      };
    } else {
      // Family members
      familyOrRoommates = {
        type: "Family",
        totalMembers: tenant.familyDetails?.length || 0,
        members: tenant.familyDetails?.map((m) => ({
          name: m.name || "",
          phone: m.phone || "",
          relation: m.relation || "",
        })) || [],
      };
    }

    return res.status(200).json({
      success: true,
      message: "Tenant flat details fetched successfully",
      data: {
        flatInfo,
        fittings,
        rentDetails,
        agreement,
        familyOrRoommates,
        paymentHistory,
      },
    });

  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

const getServiceProviderDetailsById = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).json({
        success: false,
        message: "Invalid service provider ID",
      });
    }

    const service = await Service.findById(id).lean();

    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Service Provider not found",
      });
    }

    // Format Working Hours
    const workingHoursFormatted = {};
    const daysOfWeek = [
      "Monday", "Tuesday", "Wednesday",
      "Thursday", "Friday", "Saturday", "Sunday"
    ];

    daysOfWeek.forEach((day) => {
      workingHoursFormatted[day] =
        service.workingHours?.days?.includes(day)
          ? `${service.workingHours.startTime} to ${service.workingHours.endTime}`
          : "N/A";
    });

    // ⭐ FINAL RESPONSE (Images filtered as requested)
    const response = {
      profile: {
        fullName: service.fullName,
        profileImage: service.profileImage || null,   // ONLY THIS
        phoneNumber: service.phoneNumber,
        dateOfBirth: service.dateOfBirth,
        gender: service.gender,
        religion: service.religion,
        isVerified: service.isVerified,
        dateJoined: service.createdAt,
        addedBy: null,  // no owner/manager relation
      },

      serviceDetails: {
        serviceProvided: service.serviceProvided,
        serviceType: service.serviceType,
        businessLicense: service.licenseNumber,
        licenseImage: service.licenseNumberImage || null, // ONLY THIS
        serviceRangeKm: service.serviceRangeKm,
        serviceAreaAvailability: service.serviceAreaAvailability,
      },

      charges: {
        chargeType: service.serviceCharges?.chargeType,
        price: service.serviceCharges?.price,
      },

      workingHours: workingHoursFormatted,
    };

    // ❌ NOT sending:
    // - addressProof
    // - idProof
    // - panCard

    return res.status(200).json({
      success: true,
      message: "Service provider details fetched successfully",
      data: response,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

const getAllToletFlatsForAdmin = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType?.toLowerCase();

    // Only Admin can access
    if (!user || userType !== "admin") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only admins can view all tolet flats."));
    }

    // Pagination and search
    const { search = "", page = 1, limit = 10, letter } = req.query;
    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // Build query for flats with isAvailable: true (empty flats)
    // NOTE: tolet: true requirement commented out to show ALL empty flats
    // let flatQuery = { tolet: true, isAvailable: true };
    let flatQuery = {
      isAvailable: true
      , tolet: true
    };
    const orConditions = [];

    // Alphabet letter filter (A-Z)
    if (letter?.trim()) {
      const letterChar = letter.trim()[0];
      if (/^[a-z]$/i.test(letterChar)) {
        const letterRegex = new RegExp(`^${letterChar}`, "i");
        const letterBuildings = await Building.find({
          buildingName: { $regex: letterRegex },
        }).select("_id");
        const letterBuildingIds = letterBuildings.map((b) => b._id);

        if (!letterBuildingIds.length) {
          return res.status(200).json(
            ApiResponse.success(
              [],
              "No tolet flats found",
              {
                page: currentPage,
                limit: perPage,
                total: 0,
                totalPages: 0,
              }
            )
          );
        }

        flatQuery.building = { $in: letterBuildingIds };
      }
    }

    // If search provided, search in building name or flat number
    if (searchTrimmed) {
      // First, find buildings matching the search
      const matchedBuildings = await Building.find({
        buildingName: { $regex: searchTrimmed, $options: "i" },
      }).select("_id");

      const buildingIds = matchedBuildings.map(b => b._id);

      // Search in either building name or flat number
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }
      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      flatQuery.$or = orConditions;
    }

    // Get total count for pagination
    const total = await Flat.countDocuments(flatQuery);
    const totalPages = Math.ceil(total / perPage);

    // Fetch flats with populated data
    const flats = await Flat.find(flatQuery)
      .populate({
        path: "building",
        select: "buildingName buildingImage buildingAddress buildingCity buildingState buildingPinCode propertyDirection createdAt updatedAt owner",
        populate: {
          path: "owner",
          select: "fullName phone email rehotraID"
        }
      })
      .populate("owner", "fullName phone email rehotraID")
      .populate("manager", "fullName phone email")
      .populate("tenant", "fullName phone email")
      .select("_id flatNumber flatType floorLabel floorNumber isAvailable tolet rent securityDeposit areaInSqFt layoutDetails flatImage createdAt updatedAt")
      .sort({ updatedAt: -1 })
      .skip((currentPage - 1) * perPage)
      .limit(perPage)
      .lean();

    // Format response
    const formattedFlats = flats.map(flat => ({
      // Flat details
      flatId: flat._id,
      flatNumber: flat.flatNumber,
      flatType: flat.flatType,
      floorLabel: flat.floorLabel,
      floorNumber: flat.floorNumber,
      isAvailable: flat.isAvailable,
      tolet: flat.tolet,
      rent: flat.rent,
      securityDeposit: flat.securityDeposit,
      areaInSqFt: flat.areaInSqFt,
      layoutDetails: flat.layoutDetails,
      flatImage: flat.flatImage,
      flatCreatedAt: flat.createdAt,
      flatUpdatedAt: flat.updatedAt,

      // Building details
      buildingId: flat.building?._id,
      buildingName: flat.building?.buildingName,
      buildingImage: flat.building?.buildingImage,
      buildingAddress: flat.building?.buildingAddress,
      buildingCity: flat.building?.buildingCity,
      buildingState: flat.building?.buildingState,
      buildingPinCode: flat.building?.buildingPinCode,
      buildingCreatedAt: flat.building?.createdAt,
      buildingUpdatedAt: flat.building?.updatedAt,

      // Owner details
      ownerId: flat.building?.owner?._id,
      ownerName: flat.building?.owner?.fullName,
      ownerPhone: flat.building?.owner?.phone,
      ownerEmail: flat.building?.owner?.email,
      ownerRehotraID: flat.building?.owner?.rehotraID,

      // Manager details (if any)
      managerId: flat.manager?._id,
      managerName: flat.manager?.fullName,
      managerPhone: flat.manager?.phone,
      managerEmail: flat.manager?.email,

      // Tenant details (if any)
      tenantId: flat.tenant?._id,
      tenantName: flat.tenant?.fullName,
      tenantPhone: flat.tenant?.phone,
      tenantEmail: flat.tenant?.email,
    }));

    return res.status(200).json(
      ApiResponse.success(
        formattedFlats,
        formattedFlats.length
          ? "All tolet flats fetched successfully"
          : "No tolet flats found",
        {
          page: currentPage,
          limit: perPage,
          total,
          totalPages,
        }
      )
    );
  } catch (error) {
    console.error("❌ Error fetching all tolet flats for admin:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tolet flats", error.message));
  }
});

const getAllBuildingsForAdmin = asyncHandler(async (req, res) => {
  try {
    const { search = "", page = 1, limit = 10, isOccupied } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    let matchStage = {};

    // Filter by occupied status if provided (optional)
    // You can add more filters here if needed

    if (searchTrimmed) {
      matchStage.$or = [
        { buildingName: { $regex: searchTrimmed, $options: "i" } },
        { buildingAddress: { $regex: searchTrimmed, $options: "i" } },
        { buildingCity: { $regex: searchTrimmed, $options: "i" } },
      ];
    }

    const pipeline = [
      { $match: matchStage },

      // Lookup Owner
      {
        $lookup: {
          from: "users",
          localField: "owner",
          foreignField: "_id",
          as: "ownerData",
        },
      },
      {
        $addFields: {
          ownerName: { $arrayElemAt: ["$ownerData.fullName", 0] },
          ownerPhone: { $arrayElemAt: ["$ownerData.phone", 0] },
        },
      },

      // Search by Owner Info as well
      ...(searchTrimmed
        ? [
          {
            $match: {
              $or: [
                { buildingName: { $regex: searchTrimmed, $options: "i" } },
                { buildingAddress: { $regex: searchTrimmed, $options: "i" } },
                { buildingCity: { $regex: searchTrimmed, $options: "i" } },
                { ownerName: { $regex: searchTrimmed, $options: "i" } },
                { ownerPhone: { $regex: searchTrimmed, $options: "i" } },
              ],
            },
          },
        ]
        : []),

      // Lookup Flats to calculate stats dynamically (optional, depends on if saved stats are reliable)
      {
        $lookup: {
          from: "flats",
          localField: "_id",
          foreignField: "building",
          as: "flats",
        },
      },
      {
        $addFields: {
          totalUnits: { $size: "$flats" },
          occupiedUnits: {
            $size: {
              $filter: {
                input: "$flats",
                as: "flat",
                cond: { $eq: ["$$flat.isAvailable", false] },
              },
            },
          },
          emptyUnits: {
            $size: {
              $filter: {
                input: "$flats",
                as: "flat",
                cond: { $eq: ["$$flat.isAvailable", true] },
              },
            },
          },
        },
      },
      {
        $addFields: {
          occupiedPercent: {
            $cond: {
              if: { $gt: ["$totalUnits", 0] },
              then: {
                $round: [{ $multiply: [{ $divide: ["$occupiedUnits", "$totalUnits"] }, 100] }, 1],
              },
              else: 0,
            },
          },
        },
      },

      // Project
      {
        $project: {
          _id: 1,
          buildingName: 1,
          buildingAddress: 1,
          buildingImage: 1,
          ownerName: 1,
          ownerPhone: 1,
          totalUnits: 1,
          occupiedUnits: 1,
          emptyUnits: 1,
          occupiedPercent: 1,
          createdAt: 1,
        },
      },

      { $sort: { createdAt: -1 } },
      { $skip: (currentPage - 1) * perPage },
      { $limit: perPage },
    ];

    const buildings = await Building.aggregate(pipeline);

    // Count Total
    // Note: Use a separate aggregation for count to be accurate with search
    const countPipeline = [
      { $match: matchStage },
      {
        $lookup: {
          from: "users",
          localField: "owner",
          foreignField: "_id",
          as: "ownerData",
        },
      },
      {
        $addFields: {
          ownerName: { $arrayElemAt: ["$ownerData.fullName", 0] },
          ownerPhone: { $arrayElemAt: ["$ownerData.phone", 0] },
        },
      },
      ...(searchTrimmed
        ? [
          {
            $match: {
              $or: [
                { buildingName: { $regex: searchTrimmed, $options: "i" } },
                { ownerName: { $regex: searchTrimmed, $options: "i" } },
                // Simplified search for count
              ],
            },
          },
        ]
        : []),
      { $count: "total" },
    ];

    const totalResult = await Building.aggregate(countPipeline);
    const total = totalResult[0]?.total || 0;

    // Transform for frontend consistency (matching BuildingRecordApi format mostly)
    const formattedBuildings = buildings.map((b) => ({
      buildingId: b._id,
      name: b.buildingName,
      address: b.buildingAddress,
      image: b.buildingImage || "",
      totalUnits: b.totalUnits,
      occupiedUnits: b.occupiedUnits,
      emptyUnits: b.emptyUnits,
      occupiedPercent: b.occupiedPercent,
      ownerName: b.ownerName, // Extra field helpful for admin
    }));

    return res.status(200).json(
      ApiResponse.success(formattedBuildings, "All buildings fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
      })
    );
  } catch (error) {
    console.error("❌ Error in getAllBuildingsForAdmin:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch buildings", error.message));
  }
});

/**
 * 🔧 Admin Utility: Repair Tenant RentHistory
 * Finds all tenants and populates their rentHistory and rentStatus from existing Rent records
 * This fixes historical data where rentHistory was not being updated
 */
const repairTenantRentHistory = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType?.toLowerCase();

    // Only Admin can access
    if (!user || userType !== "admin") {
      return res.status(403).json(ApiResponse.error("Access denied. Only admins can run data repair."));
    }

    // Find all rents grouped by tenant
    const allRents = await Rent.find({ status: "Active" })
      .select("_id tenant paymentStatus createdAt")
      .sort({ createdAt: -1 })
      .lean();

    // Group rents by tenant
    const rentsByTenant = {};
    for (const rent of allRents) {
      const tenantId = rent.tenant?.toString();
      if (!tenantId) continue;

      if (!rentsByTenant[tenantId]) {
        rentsByTenant[tenantId] = {
          rentIds: [],
          latestStatus: rent.paymentStatus || "Pending"
        };
      }
      rentsByTenant[tenantId].rentIds.push(rent._id);
    }

    // Update each tenant
    let updatedCount = 0;
    let skippedCount = 0;
    const results = [];

    for (const [tenantId, data] of Object.entries(rentsByTenant)) {
      try {
        const tenant = await Tenant.findById(tenantId);
        if (!tenant) {
          skippedCount++;
          continue;
        }

        // Update rentHistory and rentStatus
        await Tenant.findByIdAndUpdate(tenantId, {
          $set: {
            rentHistory: data.rentIds,  // Replace with all rent IDs
            rentStatus: data.latestStatus,  // Set to latest rent's status
          }
        });

        updatedCount++;
        results.push({
          tenantId,
          tenantName: tenant.fullName,
          rentCount: data.rentIds.length,
          rentStatus: data.latestStatus,
        });
      } catch (err) {
        console.error(`Failed to update tenant ${tenantId}:`, err.message);
        skippedCount++;
      }
    }

    console.log(`✅ Repaired ${updatedCount} tenants, skipped ${skippedCount}`);

    return res.status(200).json(
      ApiResponse.success({
        updatedCount,
        skippedCount,
        details: results,
      }, `Successfully repaired ${updatedCount} tenant(s) rentHistory`)
    );
  } catch (error) {
    console.error("❌ Error in repairTenantRentHistory:", error);
    return res.status(500).json(ApiResponse.error("Failed to repair tenant data", error.message));
  }
});

export const adminDashboardController = {
  adminDashboard,
  verifyServiceProvider,
  blockUnblockUser,
  getAllOwnersForAdmin,
  getAllManagersForAdmin,
  getAllTenantsForAdmin,
  getOwnerProfile,
  getOwnerBuildings,
  getAssignedBuildingsForManager,
  getBuildingDetailsForManagerAdmin,
  getAllServiceProviders,
  getServiceProviderDetailsById,
  getAllSellPropertiesForAdmin,
  getSellPropertyDetailsForAdmin,
  getManagerProfileForAdmin,
  getTenantInfoById,
  getTenantFlatDetailsForAdmin,
  getBuildingDetailsForAdmin,
  getAllToletFlatsForAdmin,
  getToletFlatDetailsForAdmin,
  getAllBuildingsForAdmin,
  repairTenantRentHistory,
};