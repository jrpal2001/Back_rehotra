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
import PgBill from "../../pg/model/PgBill.model.js";
import PgPayment from "../../pg/model/PgPayment.model.js";
import LeaseAmountPayment from "../../lease/LeaseAmountPayment.model.js";
import PgBuilding from "../../pg/model/PgBuilding.model.js";
import PgBed from "../../pg/model/PgBed.model.js";
import PgRoom from "../../pg/model/PgRoom.model.js";
import moment from "moment-timezone";
import { LeaseAgreement } from "../../lease/LeaseAgreement.model.js";
import { MaintenancePayment } from "../../lease/LeasePayment.model.js";
import pgToletService from "../../pg/services/pgTolet.service.js";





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
    const [
      totalOwners,
      totalManagers,
      totalTenants,
      buildings,
      flats,
      pgBuildings,
      pgRooms,
      pgBeds
    ] = await Promise.all([
      User.countDocuments({ role: "Owner" }),
      User.countDocuments({ role: "Manager" }),
      User.countDocuments({ role: "Tenant" }),
      Building.find().lean(),
      Flat.find().lean(),
      PgBuilding.find().lean(),
      PgRoom.find().lean(),
      PgBed.find().lean()
    ]);

    const totalBuildings = buildings.length;
    const totalFlats = flats.length;
    const totalPgBuildings = pgBuildings.length;
    const totalPgRooms = pgRooms.length;
    const totalPgBeds = pgBeds.length;

    // PG Bed status breakdown
    const totalOccupiedPgBeds = pgBeds.filter(b => b.status === "Occupied").length;
    const totalVacantPgBeds = totalPgBeds - totalOccupiedPgBeds;
    // Rent vs Lease Flat breakdown
    const rentFlats = flats.filter(f => f.usageType === "Rent");
    const leaseFlats = flats.filter(f => f.usageType === "Lease");
    const totalRentFlats = rentFlats.length;
    const totalOccupiedRentFlats = rentFlats.filter(f => !f.isAvailable || f.tenant !== null).length;
    const totalVacantRentFlats = totalRentFlats - totalOccupiedRentFlats;
    const totalLeaseFlats = leaseFlats.length;
    const totalOccupiedLeaseFlats = leaseFlats.filter(f => !f.isAvailable || f.tenant !== null).length;
    const totalVacantLeaseFlats = totalLeaseFlats - totalOccupiedLeaseFlats;
    // Count buildings having Rent vs Lease flats
    const rentBuildingIds = new Set(rentFlats.map(f => f.building.toString()));
    const totalRentBuildings = rentBuildingIds.size;
    const leaseBuildingIds = new Set(leaseFlats.map(f => f.building.toString()));
    const totalLeaseBuildings = leaseBuildingIds.size;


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
            totalBuildings: totalBuildings + totalPgBuildings,
            totalFlats,
            totalPgBuildings,
            totalPgRooms,
            totalPgBeds,
            pg: {
              buildings: totalPgBuildings,
              rooms: totalPgRooms,
              beds: totalPgBeds,
              occupiedBeds: totalOccupiedPgBeds,
              vacantBeds: totalVacantPgBeds,
            },
            rent: {
              buildings: totalRentBuildings,
              flats: totalRentFlats,
              occupiedFlats: totalOccupiedRentFlats,
              vacantFlats: totalVacantRentFlats,
            },
            lease: {
              buildings: totalLeaseBuildings,
              flats: totalLeaseFlats,
              occupiedFlats: totalOccupiedLeaseFlats,
              vacantFlats: totalVacantLeaseFlats,
            }
          },

          overallOccupancy: {
            occupiedPercent,
            vacantPercent,
            pg: {
              occupiedPercent: totalPgBeds === 0 ? "0.0" : ((totalOccupiedPgBeds / totalPgBeds) * 100).toFixed(1),
              vacantPercent: totalPgBeds === 0 ? "0.0" : ((totalVacantPgBeds / totalPgBeds) * 100).toFixed(1),
            },
            rent: {
              occupiedPercent: totalRentFlats === 0 ? "0.0" : ((totalOccupiedRentFlats / totalRentFlats) * 100).toFixed(1),
              vacantPercent: totalRentFlats === 0 ? "0.0" : ((totalVacantRentFlats / totalRentFlats) * 100).toFixed(1),
            },
            lease: {
              occupiedPercent: totalLeaseFlats === 0 ? "0.0" : ((totalOccupiedLeaseFlats / totalLeaseFlats) * 100).toFixed(1),
              vacantPercent: totalLeaseFlats === 0 ? "0.0" : ((totalVacantLeaseFlats / totalLeaseFlats) * 100).toFixed(1),
            }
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
      leaseAmount: Number(flat.leaseAmount) || 0,
      leaseMaintenanceAmount: Number(flat.leaseMaintenanceAmount) || 0,
      usageType: safe(flat.usageType, "Rent"),
      isLease: flat.usageType === "Lease",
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

      // Join Buildings (Rent/Lease)
      {
        $lookup: {
          from: "buildings",
          localField: "_id",
          foreignField: "owner",
          as: "buildings",
        },
      },

      // Join PG Buildings
      {
        $lookup: {
          from: "pgbuildings",
          localField: "_id",
          foreignField: "owner",
          as: "pgBuildings",
        },
      },

      // Extract building names with type labels
      {
        $addFields: {
          regularBuildingNames: {
            $map: {
              input: "$buildings",
              as: "b",
              in: { $concat: ["$$b.buildingName", " (Rent/Lease)"] },
            },
          },
          pgBuildingNames: {
            $map: {
              input: "$pgBuildings",
              as: "pb",
              in: { $concat: ["$$pb.name", " (PG)"] },
            },
          },
        },
      },

      // Combine building names
      {
        $addFields: {
          buildingNames: {
            $concatArrays: [
              { $ifNull: ["$regularBuildingNames", []] },
              { $ifNull: ["$pgBuildingNames", []] },
            ],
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
      // Join PG Buildings assigned to manager
      {
        $lookup: {
          from: "pgbuildings",
          localField: "managedBuildings",
          foreignField: "_id",
          as: "assignedPgBuildings",
        },
      },
      {
        $addFields: {
          regularBuildingNames: {
            $map: {
              input: "$assignedBuildings",
              as: "b",
              in: { $concat: ["$$b.buildingName", " (Rent/Lease)"] },
            },
          },
          pgBuildingNames: {
            $map: {
              input: "$assignedPgBuildings",
              as: "pb",
              in: { $concat: ["$$pb.name", " (PG)"] },
            },
          },
        },
      },
      {
        $addFields: {
          assignedBuildingNames: {
            $concatArrays: [
              { $ifNull: ["$regularBuildingNames", []] },
              { $ifNull: ["$pgBuildingNames", []] },
            ],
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
    const { search = "", page = 1, limit = 10, isBlocked, type } = req.query;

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

    const lowerType = type?.toLowerCase();

    let includeRent = false;
    let includeLease = false;
    let includePg = false;

    if (lowerType === "pg") {
      includePg = true;
    } else if (lowerType === "rent") {
      includeRent = true;
    } else if (lowerType === "lease") {
      includeLease = true;
    } else {
      // Default: Rent, Lease, & PG
      includeRent = true;
      includeLease = true;
      includePg = true;
    }

    // Match conditions for sub-pipeline lookup
    let assignmentMatch = {
      $expr: { $eq: ["$tenant", "$$tenantId"] },
      status: "Active",
    };

    let leaseMatch = {
      $expr: { $eq: ["$tenant", "$$tenantId"] },
      status: "Active",
    };

    let checkInMatch = {
      $expr: { $eq: ["$tenant", "$$tenantId"] },
      status: "Active",
    };

    if (!includeRent) {
      assignmentMatch._id = null; // force empty
    }

    if (!includeLease) {
      leaseMatch._id = null; // force empty
    }

    if (!includePg) {
      checkInMatch._id = null; // force empty
    }

    const pipeline = [
      { $match: baseMatch },

      // 1. Lookup active Rent assignments
      {
        $lookup: {
          from: "assignments",
          let: { tenantId: "$_id" },
          pipeline: [
            { $match: assignmentMatch },
            {
              $lookup: {
                from: "flats",
                localField: "flat",
                foreignField: "_id",
                as: "flatData",
              },
            },
            { $unwind: "$flatData" },
            { $match: { "flatData.usageType": { $ne: "Lease" } } },
            {
              $lookup: {
                from: "buildings",
                localField: "building",
                foreignField: "_id",
                as: "buildingData",
              },
            },
            { $unwind: { path: "$buildingData", preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: "users",
                localField: "owner",
                foreignField: "_id",
                as: "ownerData",
              },
            },
            { $unwind: { path: "$ownerData", preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: "users",
                localField: "manager",
                foreignField: "_id",
                as: "managerData",
              },
            },
            { $unwind: { path: "$managerData", preserveNullAndEmptyArrays: true } },
          ],
          as: "assignments",
        },
      },

      // 2. Lookup active Lease agreements
      {
        $lookup: {
          from: "leaseagreements",
          let: { tenantId: "$_id" },
          pipeline: [
            { $match: leaseMatch },
            {
              $lookup: {
                from: "flats",
                localField: "flat",
                foreignField: "_id",
                as: "flatData",
              },
            },
            { $unwind: "$flatData" },
            {
              $lookup: {
                from: "buildings",
                localField: "building",
                foreignField: "_id",
                as: "buildingData",
              },
            },
            { $unwind: { path: "$buildingData", preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: "users",
                localField: "owner",
                foreignField: "_id",
                as: "ownerData",
              },
            },
            { $unwind: { path: "$ownerData", preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: "users",
                localField: "manager",
                foreignField: "_id",
                as: "managerData",
              },
            },
            { $unwind: { path: "$managerData", preserveNullAndEmptyArrays: true } },
          ],
          as: "leases",
        },
      },

      // 3. Lookup active PG check-ins
      {
        $lookup: {
          from: "pgcheckins",
          let: { tenantId: "$_id" },
          pipeline: [
            { $match: checkInMatch },
            {
              $lookup: {
                from: "pgbuildings",
                localField: "pgBuilding",
                foreignField: "_id",
                as: "buildingData",
              },
            },
            { $unwind: "$buildingData" },
            {
              $lookup: {
                from: "pgrooms",
                localField: "pgRoom",
                foreignField: "_id",
                as: "roomData",
              },
            },
            { $unwind: "$roomData" },
            {
              $lookup: {
                from: "pgbeds",
                localField: "pgBed",
                foreignField: "_id",
                as: "bedData",
              },
            },
            { $unwind: "$bedData" },
            {
              $lookup: {
                from: "users",
                localField: "buildingData.owner",
                foreignField: "_id",
                as: "ownerData",
              },
            },
            { $unwind: { path: "$ownerData", preserveNullAndEmptyArrays: true } },
            {
              $lookup: {
                from: "users",
                localField: "buildingData.manager",
                foreignField: "_id",
                as: "managerData",
              },
            },
            { $unwind: { path: "$managerData", preserveNullAndEmptyArrays: true } },
          ],
          as: "pgcheckins",
        },
      },

      // 5. Merge assignments, leases, and pg check-ins into tenancies array
      {
        $addFields: {
          tenancies: {
            $concatArrays: [
              {
                $map: {
                  input: "$assignments",
                  as: "a",
                  in: {
                    tenancyType: "Rent",
                    flatNumber: { $ifNull: ["$$a.flatData.flatNumber", ""] },
                    buildingName: { $ifNull: ["$$a.buildingData.buildingName", ""] },
                    ownerName: { $ifNull: ["$$a.ownerData.fullName", ""] },
                    managerName: { $ifNull: ["$$a.managerData.fullName", ""] },
                    moveInDate: "$$a.conditions.moveInDate",
                    rentStartDate: "$$a.conditions.rentStartDate",
                    rentDueDay: "$$a.conditions.paidDateForEveryMonth",
                  },
                },
              },
              {
                $map: {
                  input: "$leases",
                  as: "l",
                  in: {
                    tenancyType: "Lease",
                    flatNumber: { $ifNull: ["$$l.flatData.flatNumber", ""] },
                    buildingName: { $ifNull: ["$$l.buildingData.buildingName", ""] },
                    ownerName: { $ifNull: ["$$l.ownerData.fullName", ""] },
                    managerName: { $ifNull: ["$$l.managerData.fullName", ""] },
                    moveInDate: "$$l.leaseStartDate",
                    rentStartDate: "$$l.leaseStartDate",
                    rentDueDay: "$$l.terms.maintenanceDueDay",
                  },
                },
              },
              {
                $map: {
                  input: "$pgcheckins",
                  as: "p",
                  in: {
                    tenancyType: "PG",
                    flatNumber: {
                      $concat: [
                        "Room ",
                        { $ifNull: ["$$p.roomData.roomNumber", ""] },
                        " (Bed ",
                        { $ifNull: ["$$p.bedData.bedCode", ""] },
                        ")",
                      ],
                    },
                    buildingName: { $ifNull: ["$$p.buildingData.name", ""] },
                    ownerName: { $ifNull: ["$$p.ownerData.fullName", ""] },
                    managerName: { $ifNull: ["$$p.managerData.fullName", ""] },
                    moveInDate: "$$p.checkInDate",
                    rentStartDate: "$$p.checkInDate",
                    rentDueDay: "$$p.rentDueDay",
                  },
                },
              },
            ],
          },
        },
      },

      // 6. Add string fields for compatibility and search
      {
        $addFields: {
          flatNumber: {
            $reduce: {
              input: "$tenancies.flatNumber",
              initialValue: "",
              in: {
                $cond: {
                  if: { $eq: ["$$this", ""] },
                  then: "$$value",
                  else: {
                    $cond: {
                      if: { $eq: ["$$value", ""] },
                      then: "$$this",
                      else: { $concat: ["$$value", ", ", "$$this"] },
                    },
                  },
                },
              },
            },
          },
          buildingName: {
            $reduce: {
              input: "$tenancies.buildingName",
              initialValue: "",
              in: {
                $cond: {
                  if: { $eq: ["$$this", ""] },
                  then: "$$value",
                  else: {
                    $cond: {
                      if: { $eq: ["$$value", ""] },
                      then: "$$this",
                      else: { $concat: ["$$value", ", ", "$$this"] },
                    },
                  },
                },
              },
            },
          },
          ownerName: {
            $reduce: {
              input: "$tenancies.ownerName",
              initialValue: "",
              in: {
                $cond: {
                  if: { $eq: ["$$this", ""] },
                  then: "$$value",
                  else: {
                    $cond: {
                      if: { $eq: ["$$value", ""] },
                      then: "$$this",
                      else: { $concat: ["$$value", ", ", "$$this"] },
                    },
                  },
                },
              },
            },
          },
          managerName: {
            $reduce: {
              input: "$tenancies.managerName",
              initialValue: "",
              in: {
                $cond: {
                  if: { $eq: ["$$this", ""] },
                  then: "$$value",
                  else: {
                    $cond: {
                      if: { $eq: ["$$value", ""] },
                      then: "$$this",
                      else: { $concat: ["$$value", ", ", "$$this"] },
                    },
                  },
                },
              },
            },
          },
          moveInDate: { $arrayElemAt: ["$tenancies.moveInDate", 0] },
          rentStartDate: { $arrayElemAt: ["$tenancies.rentStartDate", 0] },
          rentDueDay: { $arrayElemAt: ["$tenancies.rentDueDay", 0] },
          tenancyType: {
            $reduce: {
              input: "$tenancies.tenancyType",
              initialValue: "",
              in: {
                $cond: {
                  if: { $eq: ["$$this", ""] },
                  then: "$$value",
                  else: {
                    $cond: {
                      if: { $eq: ["$$value", ""] },
                      then: "$$this",
                      else: { $concat: ["$$value", ", ", "$$this"] },
                    },
                  },
                },
              },
            },
          },
        },
      },
    ];

    // Conditionally filter only tenants with matching active tenancies
    // IF the user explicitly requested a specific type.
    // Otherwise, do not filter out empty tenants.
    if (lowerType === "rent" || lowerType === "lease" || lowerType === "pg") {
      pipeline.splice(4, 0, {
        $match: {
          $or: [
            { "assignments.0": { $exists: true } },
            { "leases.0": { $exists: true } },
            { "pgcheckins.0": { $exists: true } },
          ],
        },
      });
    }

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
    const projectStage = {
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
        moveInDate: 1,
        rentStartDate: 1,
        rentDueDay: 1,
        tenancyType: 1,
        tenancies: 1,
      },
    };

    // Construct Query Pipeline
    const queryPipeline = [...pipeline, projectStage];
    queryPipeline.push({ $sort: { createdAt: -1 } });
    queryPipeline.push({ $skip: (currentPage - 1) * perPage });
    queryPipeline.push({ $limit: perPage });

    const tenants = await User.aggregate(queryPipeline);

    // Construct Count Pipeline
    const countPipeline = [...pipeline];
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

    const currentPage = parseInt(page) || 1;
    const perPage = parseInt(limit) || 10;
    const skip = (currentPage - 1) * perPage;

    // 🔍 SEARCH FILTERS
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

    const pgSearchFilter = search
      ? {
        $or: [
          { name: { $regex: search, $options: "i" } },
          { buildingAddress: { $regex: search, $options: "i" } },
          { buildingCity: { $regex: search, $options: "i" } },
          { buildingState: { $regex: search, $options: "i" } },
        ],
      }
      : {};

    // 📌 Query regular and PG buildings (in parallel)
    const [buildings, pgBuildings] = await Promise.all([
      Building.find({ owner: ownerId, ...searchFilter }).lean(),
      PgBuilding.find({ owner: ownerId, ...pgSearchFilter }).lean()
    ]);

    // Fetch stats for regular buildings
    const regularBuildingIds = buildings.map((b) => b._id);
    const flats = regularBuildingIds.length > 0
      ? await Flat.find({ building: { $in: regularBuildingIds } }).lean()
      : [];

    // Fetch stats for PG buildings
    const pgBuildingIds = pgBuildings.map((pb) => pb._id);
    const pgRoomMap = new Map();
    const pgBedsMap = new Map();

    if (pgBuildingIds.length > 0) {
      const [rooms, beds] = await Promise.all([
        PgRoom.find({ pgBuilding: { $in: pgBuildingIds } }).lean(),
        PgBed.find({ pgBuilding: { $in: pgBuildingIds } }).lean(),
      ]);

      pgBuildingIds.forEach((pbId) => {
        const pbIdStr = pbId.toString();
        const buildingRooms = rooms.filter((r) => r.pgBuilding && r.pgBuilding.toString() === pbIdStr);
        const buildingBeds = beds.filter((b) => b.pgBuilding && b.pgBuilding.toString() === pbIdStr);
        pgRoomMap.set(pbIdStr, buildingRooms);
        pgBedsMap.set(pbIdStr, buildingBeds);
      });
    }

    // Format regular buildings
    const regularBuildingList = buildings.map((building) => {
      const buildingFlats = flats.filter(
        (f) => String(f.building) === String(building._id)
      );

      const totalUnits = buildingFlats.length;
      const occupiedUnits = buildingFlats.filter((f) => !f.isAvailable).length;
      const emptyUnits = totalUnits - occupiedUnits;

      const occupiedPercent = totalUnits ? ((occupiedUnits / totalUnits) * 100).toFixed(1) : "0";
      const emptyPercent = totalUnits ? ((emptyUnits / totalUnits) * 100).toFixed(1) : "0";

      // Determine building type (Rent, Lease, or Rent/Lease)
      const usageTypes = Array.from(new Set(buildingFlats.map(f => f.usageType).filter(Boolean)));
      let type = "Rent/Lease";
      if (usageTypes.length > 0) {
        if (usageTypes.includes("Rent") && usageTypes.includes("Lease")) {
          type = "Rent/Lease";
        } else if (usageTypes.includes("Rent")) {
          type = "Rent";
        } else if (usageTypes.includes("Lease")) {
          type = "Lease";
        }
      }

      return {
        buildingId: building._id,
        name: `${building.buildingName} (${type})`,
        address: `${building.buildingAddress}, ${building.buildingCity}, ${building.buildingState} - ${building.buildingPinCode}`,
        image: building.buildingImage?.[0] || building.buildingImage || "",
        totalUnits,
        occupiedUnits,
        emptyUnits,
        occupiedPercent,
        emptyPercent,
        type
      };
    });

    // Format PG buildings
    const pgBuildingList = pgBuildings.map((pb) => {
      const buildingKey = pb._id.toString();
      const rooms = pgRoomMap.get(buildingKey) || [];
      const beds = pgBedsMap.get(buildingKey) || [];

      const totalUnits = rooms.length;
      // Get the set of room IDs that have occupied beds
      const occupiedRoomIds = new Set(
        beds.filter(b => b.status === "Occupied" && b.pgRoom).map(b => b.pgRoom.toString())
      );
      const occupiedUnits = occupiedRoomIds.size;
      const emptyUnits = totalUnits - occupiedUnits;

      const totalBeds = beds.length;
      const occupiedBeds = beds.filter((b) => b.status === "Occupied").length;
      const emptyBeds = totalBeds - occupiedBeds;

      return {
        buildingId: pb._id,
        name: `${pb.name} (PG)`,
        address: `${pb.buildingAddress}, ${pb.buildingCity}, ${pb.buildingState} - ${pb.buildingPinCode}`,
        image: pb.pgImages?.[0] || pb.buildingLocationImage || "",
        totalUnits: totalUnits,
        occupiedUnits: occupiedUnits,
        emptyUnits: emptyUnits,
        occupiedRoomPercent: totalUnits ? ((occupiedUnits / totalUnits) * 100).toFixed(1) : "0",
        emptyRoomPercent: totalUnits ? ((emptyUnits / totalUnits) * 100).toFixed(1) : "0",
        totalBeds,
        occupiedBeds,
        emptyBeds,
        occupiedBedPercent: totalBeds ? ((occupiedBeds / totalBeds) * 100).toFixed(1) : "0",
        emptyBedPercent: totalBeds ? ((emptyBeds / totalBeds) * 100).toFixed(1) : "0",
        type: "PG"
      };
    });

    // Merge lists
    const combinedList = [...regularBuildingList, ...pgBuildingList];

    // Pagination
    const total = combinedList.length;
    const paginatedList = combinedList.slice(skip, skip + perPage);

    return res.status(200).json(
      ApiResponse.success(
        paginatedList,
        "Owner buildings fetched successfully",
        {
          total,
          page: currentPage,
          limit: perPage,
          totalPages: Math.ceil(total / perPage),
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
    const owner = await Owner.findById(ownerId)
      .select(
        "fullName email phone profilePhoto dateOfBirth rehotraID gender religion address createdAt occupation education"
      )
      .lean();
    if (!owner) {
      return res.status(404).json(ApiResponse.error("Owner not found"));
    }

    const type = (req.query.type || "rent").toLowerCase();

    let totalAssignedBuildings = 0;

    // For Rent/Lease
    let totalFlats = 0;
    let totalOccupiedFlats = 0;
    let totalEmptyFlats = 0;
    let totalTenants = 0;

    // For PG
    let totalRooms = 0;
    let totalOccupiedRooms = 0;
    let totalEmptyRooms = 0;
    let totalBeds = 0;
    let totalOccupiedBeds = 0;
    let totalEmptyBeds = 0;

    // Financial calculations
    const nowIST = moment().tz("Asia/Kolkata");
    const monthName = nowIST.format("MMMM"); // e.g. "June"
    const monthShort = nowIST.format("MMM"); // e.g. "Jun"
    const yearInt = nowIST.year();

    let totalAmount = 0;
    let amountReceived = 0;
    let amountBalance = 0;

    if (type === "pg") {
      const pgBuildings = await PgBuilding.find({ owner: ownerId }).select("_id");
      const pgBuildingIds = pgBuildings.map(b => b._id);
      totalAssignedBuildings = pgBuildingIds.length;

      if (totalAssignedBuildings > 0) {
        const rooms = await PgRoom.find({ pgBuilding: { $in: pgBuildingIds } }).select("_id");
        totalRooms = rooms.length;

        const beds = await PgBed.find({ pgBuilding: { $in: pgBuildingIds } }).select("pgRoom status");
        totalBeds = beds.length;
        totalOccupiedBeds = beds.filter(b => b.status === "Occupied").length;
        totalEmptyBeds = totalBeds - totalOccupiedBeds;
        totalTenants = totalOccupiedBeds;

        const occupiedRoomIds = new Set(
          beds.filter(b => b.status === "Occupied").map(b => b.pgRoom.toString())
        );
        totalOccupiedRooms = occupiedRoomIds.size;
        totalEmptyRooms = totalRooms - totalOccupiedRooms;

        // PG Financial Breakdown
        const pgBills = await PgBill.find({
          pgBuilding: { $in: pgBuildingIds },
          month: monthName,
          year: yearInt
        });
        for (const bill of pgBills) {
          totalAmount += bill.totalPayable || 0;
          amountReceived += bill.totalPaid || 0;
          const rem = (bill.totalPayable || 0) - (bill.totalPaid || 0);
          amountBalance += rem > 0 ? rem : 0;
        }
      }
    } else {
      // Assigned Buildings (Rent/Lease)
      const assignedBuildings = await Building.find({ owner: ownerId })
        .select("buildingName address");
      totalAssignedBuildings = assignedBuildings.length;
      const buildingIds = assignedBuildings.map(b => b._id);

      // Assigned Flats
      const flats = await Flat.find({ building: { $in: buildingIds } });
      totalFlats = flats.length;
      const occupiedFlats = flats.filter(f => !f.isAvailable || f.tenant !== null).length;
      const emptyFlats = flats.filter(f => f.isAvailable && f.tenant === null).length;
      totalOccupiedFlats = occupiedFlats;
      totalEmptyFlats = emptyFlats;
      totalTenants = flats.filter(f => f.tenant !== null).length;

      if (type === "lease") {
        // Lease Financial Breakdown
        const activeLeases = await LeaseAgreement.find({
          owner: ownerId,
          status: { $in: ["Active", "Pending Acceptance"] }
        }).select("_id");
        const leaseIds = activeLeases.map(l => l._id);
        if (leaseIds.length > 0) {
          const payments = await MaintenancePayment.find({
            leaseAgreement: { $in: leaseIds },
            month: monthShort,
            year: yearInt
          });
          for (const payment of payments) {
            totalAmount += payment.totalPayable || 0;
            amountReceived += payment.totalPaid || 0;
            amountBalance += payment.remainingBalance || 0;
          }
        }
      } else {
        // Rent Financial Breakdown
        const rents = await Rent.find({
          owner: ownerId,
          month: monthName,
          year: yearInt,
          status: "Active"
        });
        for (const rent of rents) {
          totalAmount += rent.totalPayable || 0;
          amountReceived += rent.totalPaid || 0;
          amountBalance += rent.remainingBalance || 0;
        }
      }
    }
    // Helper: Convert null → ""
    const safe = (v) => (v ? v : "");
    return res.status(200).json(
      ApiResponse.success(
        {
          profile: {
            fullName: safe(owner.fullName),
            rehotraID: safe(owner.rehotraID),
            email: safe(owner.email),
            phone: safe(owner.phone),
            profilePhoto: safe(owner.profilePhoto),
            gender: safe(owner.gender),
            dob: owner.dateOfBirth ? owner.dateOfBirth : "",
            religion: safe(owner.religion),
            address: safe(owner.address),
            profession: safe(owner.occupation),
            education: safe(owner.education),
            dateJoined: safe(owner.createdAt),
          },

          analytics: type === "pg"
            ? {
              totalAssignedBuildings,
              totalRooms,
              totalOccupiedRooms,
              totalEmptyRooms,
              totalBeds,
              totalOccupiedBeds,
              totalEmptyBeds,
              totalTenants,
            }
            : {
              totalAssignedBuildings,
              totalFlats,
              totalOccupiedFlats,
              totalEmptyFlats,
              occupiedFlats: totalOccupiedFlats,
              emptyFlats: totalEmptyFlats,
              totalTenants,
            },

          amountBreakdown: {
            totalAmount,
            amountReceived,
            amountBalance,
          },
        },
        "Owner profile fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Owner Profile Error:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch owner profile", error.message));
  }
});

const getBuildingDetailsForAdmin = asyncHandler(async (req, res) => {
  try {
    const { buildingId } = req.params;

    if (!buildingId) {
      return res.status(400).json(ApiResponse.error("Building ID is required"));
    }

    const floorPage = parseInt(req.query.floorPage) || 1;
    const floorLimit = parseInt(req.query.floorLimit) || 10;
    const unitPage = parseInt(req.query.unitPage || req.query.flatPage || req.query.roomPage) || 1;
    const unitLimit = parseInt(req.query.unitLimit || req.query.flatLimit || req.query.roomLimit) || 10;
    // SAFE helpers (no undefined ever)
    const safeArr = (v) => (Array.isArray(v) ? v : []);
    const safeStr = (v) => (v ? v : "");
    const getFloorLabel = (num) => {
      if (num === -1) return "Basement";
      if (num === 0) return "Ground Floor";
      const suffix =
        num % 10 === 1 && num !== 11
          ? "st"
          : num % 10 === 2 && num !== 12
            ? "nd"
            : num % 10 === 3 && num !== 13
              ? "rd"
              : "th";
      return `${num}${suffix} Floor`;
    };
    // 1️⃣ Try fetching PG building first
    const pgBuilding = await PgBuilding.findById(buildingId)
      .populate("owner", "fullName phone email rehotraID profilePhoto address")
      .populate("manager", "fullName phone email rehotraID profilePhoto address")
      .lean();
    if (pgBuilding) {
      // Fetch rooms and beds
      const rooms = await PgRoom.find({ pgBuilding: buildingId }).lean();
      const beds = await PgBed.find({ pgBuilding: buildingId })
        .populate("currentTenant", "fullName phone email")
        .lean();
      // Group rooms by floorNo
      const roomsByFloor = {};
      rooms.forEach((room) => {
        const floorNo = room.floorNo !== undefined && room.floorNo !== null ? room.floorNo : 0;
        if (!roomsByFloor[floorNo]) {
          roomsByFloor[floorNo] = [];
        }
        roomsByFloor[floorNo].push(room);
      });
      // Sort floor numbers numerically ascending
      const sortedFloorNos = Object.keys(roomsByFloor)
        .map(Number)
        .sort((a, b) => a - b);
      const totalFloors = sortedFloorNos.length;
      const floorSkip = (floorPage - 1) * floorLimit;
      const paginatedFloorNos = sortedFloorNos.slice(floorSkip, floorSkip + floorLimit);
      const floors = {};
      const floorUnitsCount = {};
      paginatedFloorNos.forEach((floorNo) => {
        const floorLabel = getFloorLabel(floorNo);
        const floorRooms = roomsByFloor[floorNo] || [];
        // Sort rooms naturally by roomNumber
        floorRooms.sort((a, b) => {
          const aNum = a.roomNumber || "";
          const bNum = b.roomNumber || "";
          return aNum.localeCompare(bNum, undefined, { numeric: true, sensitivity: 'base' });
        });
        floorUnitsCount[floorLabel] = floorRooms.length;
        // Paginate units
        const unitSkip = (unitPage - 1) * unitLimit;
        const paginatedRooms = floorRooms.slice(unitSkip, unitSkip + unitLimit);
        floors[floorLabel] = [];
        paginatedRooms.forEach((room) => {
          const roomBeds = beds.filter(
            (b) => b.pgRoom && b.pgRoom.toString() === room._id.toString()
          );
          const totalBeds = roomBeds.length;
          const occupiedBeds = roomBeds.filter((b) => b.status === "Occupied").length;
          const emptyBeds = totalBeds - occupiedBeds;
          const roomStatus = occupiedBeds > 0 ? "Active" : "Empty";
          const firstOccupiedBed = roomBeds.find((b) => b.status === "Occupied" && b.currentTenant);
          floors[floorLabel].push({
            roomId: room._id,
            roomNumber: room.roomNumber,
            status: roomStatus,
            sharingCapacity: room.sharingCapacity,
            roomType: room.roomType,
            bathroomType: room.bathroomType,
            baseRentPerBed: room.baseRentPerBed,
            securityDepositPerBed: room.securityDepositPerBed,
            tenantName: firstOccupiedBed ? firstOccupiedBed.currentTenant.fullName : "",
            tenantPhone: firstOccupiedBed ? firstOccupiedBed.currentTenant.phone : "",
            tenantEmail: firstOccupiedBed ? firstOccupiedBed.currentTenant.email : "",
            leaseEndDate: "",
            previousTenant: "",
            beds: roomBeds
              .filter((b) => b.status !== "Occupied")
              .map((b) => ({
                bedId: b._id,
                bedCode: b.bedCode,
                status: b.status,
                tenantName: b.currentTenant ? b.currentTenant.fullName : "",
                tenantPhone: b.currentTenant ? b.currentTenant.phone : "",
                tenantEmail: b.currentTenant ? b.currentTenant.email : "",
              })),
            totalBeds,
            occupiedBeds,
            emptyBeds,
          });
        });
      });
      return res.status(200).json(
        ApiResponse.success(
          {
            // getBuildingDetailsForManagerAdmin style
            building: {
              name: safeStr(pgBuilding.name),
              address: safeStr(pgBuilding.buildingAddress),
              image: safeStr(pgBuilding.pgImages?.[0] || pgBuilding.buildingLocationImage),
              amenities: safeArr(pgBuilding.commonAmenities?.map(a => a.name)),
              parking: [],
              security: safeArr(pgBuilding.rules),
              waterSupply: "",
              electricityBackup: "",
              genderType: safeStr(pgBuilding.genderType),
              foodAllowType: safeStr(pgBuilding.foodAllowType),
              caretaker: pgBuilding.caretaker || null,
              type: "PG"
            },
            owner: pgBuilding.owner
              ? {
                ownerName: safeStr(pgBuilding.owner.fullName),
                ownerRehotraID: safeStr(pgBuilding.owner.rehotraID),
                ownerPhone: safeStr(pgBuilding.owner.phone),
                ownerEmail: safeStr(pgBuilding.owner.email),
                ownerProfilePhoto: safeStr(pgBuilding.owner.profilePhoto),
                ownerAddress: safeStr(pgBuilding.owner.address),
              }
              : {
                ownerName: "",
                ownerRehotraID: "",
                ownerPhone: "",
                ownerEmail: "",
                ownerProfilePhoto: "",
                ownerAddress: "",
              },
            floors,
            pagination: {
              floors: {
                page: floorPage,
                limit: floorLimit,
                total: totalFloors,
                totalPages: Math.ceil(totalFloors / floorLimit),
              },
              units: {
                page: unitPage,
                limit: unitLimit,
                floorUnitsCount,
              }
            },
            // Original getBuildingDetailsForAdmin style (Backward compatibility)
            buildingInfo: {
              buildingName: pgBuilding.name,
              buildingImage: pgBuilding.pgImages,
              address: pgBuilding.buildingAddress,
              city: pgBuilding.buildingCity,
              state: pgBuilding.buildingState,
              pinCode: pgBuilding.buildingPinCode,
            },
            amenities: pgBuilding.commonAmenities?.map(a => a.name) || [],
            ownerInfo: pgBuilding.owner
              ? {
                name: pgBuilding.owner.fullName,
                phone: pgBuilding.owner.phone,
                email: pgBuilding.owner.email,
                profileImage: pgBuilding.owner.profilePhoto,
                address: pgBuilding.owner.address,
              }
              : null,
            managerInfo: pgBuilding.manager
              ? {
                name: pgBuilding.manager.fullName,
                phone: pgBuilding.manager.phone,
                email: pgBuilding.manager.email,
                profilePhoto: pgBuilding.manager.profilePhoto,
                address: pgBuilding.manager.address,
                rehotraID: pgBuilding.manager.rehotraID,
              }
              : null,
          },
          "Building details fetched successfully"
        )
      );
    }
    // 2️⃣ Fetch regular building
    const building = await Building.findById(buildingId)
      .populate("owner", "fullName phone email profilePhoto profileImage address rehotraID")
      .populate("managers", "fullName phone email profilePhoto address rehotraID")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Fetch flats (all flats for admin)
    const flats = await Flat.find({ building: buildingId })
      .populate("tenant", "fullName phone email leaseEndDate")
      .lean();
    // Determine building type (Rent, Lease, or Rent/Lease)
    const usageTypes = flats.map(f => f.usageType).filter(Boolean);
    const uniqueUsageTypes = [...new Set(usageTypes)];
    let type = "Rent/Lease";
    if (uniqueUsageTypes.length > 0) {
      if (uniqueUsageTypes.includes("Rent") && uniqueUsageTypes.includes("Lease")) {
        type = "Rent/Lease";
      } else if (uniqueUsageTypes.includes("Rent")) {
        type = "Rent";
      } else if (uniqueUsageTypes.includes("Lease")) {
        type = "Lease";
      }
    }

    // Group flats by floor
    const flatsByFloor = {};
    flats.forEach((flat) => {
      const floorNo = flat.floorNumber !== undefined && flat.floorNumber !== null ? flat.floorNumber : 0;
      if (!flatsByFloor[floorNo]) {
        flatsByFloor[floorNo] = [];
      }
      flatsByFloor[floorNo].push(flat);
    });
    // Sort floor numbers numerically ascending
    const sortedFloorNos = Object.keys(flatsByFloor)
      .map(Number)
      .sort((a, b) => a - b);
    const totalFloors = sortedFloorNos.length;
    const floorSkip = (floorPage - 1) * floorLimit;
    const paginatedFloorNos = sortedFloorNos.slice(floorSkip, floorSkip + floorLimit);
    const floors = {};
    const floorUnitsCount = {};

    paginatedFloorNos.forEach((floorNo) => {
      const floorFlats = flatsByFloor[floorNo] || [];

      // Sort flats naturally by flatNumber
      floorFlats.sort((a, b) => {
        const aNum = a.flatNumber || "";
        const bNum = b.flatNumber || "";
        return aNum.localeCompare(bNum, undefined, { numeric: true, sensitivity: 'base' });
      });

      // Derive floorLabel
      const firstFlat = floorFlats[0];
      const floorLabel = firstFlat?.floorLabel || getFloorLabel(floorNo);

      floorUnitsCount[floorLabel] = floorFlats.length;

      // Paginate units
      const unitSkip = (unitPage - 1) * unitLimit;
      const paginatedFlats = floorFlats.slice(unitSkip, unitSkip + unitLimit);

      floors[floorLabel] = [];
      paginatedFlats.forEach((flat) => {
        if (flat.isAvailable && flat.tenant === null) {
          let lastTenant = null;
          if (flat.previousTenants?.length > 0) {
            lastTenant = flat.previousTenants[flat.previousTenants.length - 1];
          }
          floors[floorLabel].push({
            flatId: flat._id,
            flatNo: flat.flatNumber,
            flatNumber: flat.flatNumber,
            status: "Empty",
            usageType: flat.usageType || "Rent",
            tenantName: lastTenant?.tenant?.fullName || lastTenant?.tenantName || "N/A",
            tenantPhone: lastTenant?.tenant?.phone || lastTenant?.tenantPhone || "N/A",
            tenantEmail: lastTenant?.tenant?.email || "N/A",
            leaseEndDate: lastTenant?.moveOutDate || lastTenant?.leaseEndDate || "N/A",
            previousTenant: lastTenant?.tenant || "",
          });
        } else {
          floors[floorLabel].push({
            flatId: flat._id,
            flatNo: flat.flatNumber,
            flatNumber: flat.flatNumber,
            status: "Active",
            usageType: flat.usageType || "Rent",
            tenantName: flat.tenant ? flat.tenant.fullName : "N/A",
            tenantPhone: flat.tenant ? flat.tenant.phone : "N/A",
            tenantEmail: flat.tenant ? flat.tenant.email : "N/A",
            leaseEndDate: flat.tenant ? (flat.tenant.leaseEndDate || "N/A") : "N/A",
            previousTenant: "",
          });
        }
      });
    });

    const originalAmenities = building.amenities
      ? Object.entries(building.amenities)
        .filter(([key, value]) => value === true)
        .map(([key]) => key)
      : [];

    return res.status(200).json(
      ApiResponse.success(
        {
          // getBuildingDetailsForManagerAdmin style
          building: {
            name: safeStr(building.buildingName),
            address: safeStr(building.buildingAddress),
            image: safeStr(building.buildingImage?.[0] || building.buildingImage || ""),
            amenities: originalAmenities,
            parking: building.parkingFacilities || [],
            security: building.securityFeatures || [],
            waterSupply: safeStr(building.waterSupply),
            electricityBackup: safeStr(building.electricityBackup),
            type: type
          },
          owner: building.owner
            ? {
              ownerName: safeStr(building.owner.fullName),
              ownerRehotraID: safeStr(building.owner.rehotraID),
              ownerPhone: safeStr(building.owner.phone),
              ownerEmail: safeStr(building.owner.email),
              ownerProfilePhoto: safeStr(building.owner.profilePhoto || building.owner.profileImage),
              ownerAddress: safeStr(building.owner.address),
            }
            : {
              ownerName: "",
              ownerRehotraID: "",
              ownerPhone: "",
              ownerEmail: "",
              ownerProfilePhoto: "",
              ownerAddress: "",
            },
          floors,
          pagination: {
            floors: {
              page: floorPage,
              limit: floorLimit,
              total: totalFloors,
              totalPages: Math.ceil(totalFloors / floorLimit),
            },
            units: {
              page: unitPage,
              limit: unitLimit,
              floorUnitsCount,
            }
          },

          buildingInfo: {
            buildingName: building.buildingName,
            buildingImage: building.buildingImage,
            address: building.buildingAddress,
            city: building.buildingCity,
            state: building.buildingState,
            pinCode: building.buildingPinCode,
          },

          amenities: originalAmenities,
          ownerInfo: building.owner
            ? {
              name: building.owner.fullName,
              phone: building.owner.phone,
              email: building.owner.email,
              profileImage: building.owner.profilePhoto || building.owner.profileImage,
              address: building.owner.address,
            }
            : null,
          managerInfo: building.managers?.length > 0 ? {
            name: building.managers[0].fullName,
            phone: building.managers[0].phone,
            email: building.managers[0].email,
            profilePhoto: building.managers[0].profilePhoto,
            address: building.managers[0].address,
            rehotraID: building.managers[0].rehotraID,
          } : null,
        },
        "Building details fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in getBuildingDetailsForAdmin:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch building details", error.message));
  }
});

const getManagerProfileForAdmin = asyncHandler(async (req, res) => {
  try {
    const { managerId } = req.params;

    // Fetch Manager Data (using Manager model directly to populate discriminator fields like owner)
    const manager = await Manager.findOne({ _id: managerId })
      .select(
        "fullName email phone profilePhoto dateOfBirth rehotraID gender religion address createdAt owner"
      )
      .populate("owner", "fullName email phone rehotraID");

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    const type = (req.query.type || "rent").toLowerCase();

    let totalAssignedBuildings = 0;

    // For Rent/Lease
    let totalFlats = 0;
    let totalOccupiedFlats = 0;
    let totalEmptyFlats = 0;
    let totalTenants = 0;

    // For PG
    let totalRooms = 0;
    let totalOccupiedRooms = 0;
    let totalEmptyRooms = 0;
    let totalBeds = 0;
    let totalOccupiedBeds = 0;
    let totalEmptyBeds = 0;

    // Financial calculations
    const nowIST = moment().tz("Asia/Kolkata");
    const monthName = nowIST.format("MMMM"); // e.g. "June"
    const monthShort = nowIST.format("MMM"); // e.g. "Jun"
    const yearInt = nowIST.year();

    let totalAmount = 0;
    let amountReceived = 0;
    let amountBalance = 0;

    if (type === "pg") {
      const pgBuildings = await PgBuilding.find({ manager: managerId }).select("_id");
      const pgBuildingIds = pgBuildings.map(b => b._id);
      totalAssignedBuildings = pgBuildingIds.length;

      if (totalAssignedBuildings > 0) {
        const rooms = await PgRoom.find({ pgBuilding: { $in: pgBuildingIds } }).select("_id");
        totalRooms = rooms.length;

        const beds = await PgBed.find({ pgBuilding: { $in: pgBuildingIds } }).select("pgRoom status");
        totalBeds = beds.length;
        totalOccupiedBeds = beds.filter(b => b.status === "Occupied").length;
        totalEmptyBeds = totalBeds - totalOccupiedBeds;
        totalTenants = totalOccupiedBeds;

        const occupiedRoomIds = new Set(
          beds.filter(b => b.status === "Occupied").map(b => b.pgRoom.toString())
        );
        totalOccupiedRooms = occupiedRoomIds.size;
        totalEmptyRooms = totalRooms - totalOccupiedRooms;

        // PG Financial Breakdown
        const pgBills = await PgBill.find({
          pgBuilding: { $in: pgBuildingIds },
          month: monthName,
          year: yearInt
        });
        for (const bill of pgBills) {
          totalAmount += bill.totalPayable || 0;
          amountReceived += bill.totalPaid || 0;
          const rem = (bill.totalPayable || 0) - (bill.totalPaid || 0);
          amountBalance += rem > 0 ? rem : 0;
        }
      }
    } else {
      // Assigned Buildings (Rent/Lease)
      const assignedBuildings = await Building.find({ managers: managerId })
        .select("buildingName address");
      totalAssignedBuildings = assignedBuildings.length;

      // Assigned Flats
      const flats = await Flat.find({ manager: managerId });
      totalFlats = flats.length;
      const occupiedFlats = flats.filter(f => !f.isAvailable || f.tenant !== null).length;
      const emptyFlats = flats.filter(f => f.isAvailable && f.tenant === null).length;
      totalOccupiedFlats = occupiedFlats;
      totalEmptyFlats = emptyFlats;
      totalTenants = flats.filter(f => f.tenant !== null).length;

      if (type === "lease") {
        // Lease Financial Breakdown
        const activeLeases = await LeaseAgreement.find({
          manager: managerId,
          status: { $in: ["Active", "Pending Acceptance"] }
        }).select("_id");
        const leaseIds = activeLeases.map(l => l._id);

        if (leaseIds.length > 0) {
          const payments = await MaintenancePayment.find({
            leaseAgreement: { $in: leaseIds },
            month: monthShort,
            year: yearInt
          });
          for (const payment of payments) {
            totalAmount += payment.totalPayable || 0;
            amountReceived += payment.totalPaid || 0;
            amountBalance += payment.remainingBalance || 0;
          }
        }
      } else {
        // Rent Financial Breakdown
        const rents = await Rent.find({
          manager: managerId,
          month: monthName,
          year: yearInt,
          status: "Active"
        });

        for (const rent of rents) {
          totalAmount += rent.totalPayable || 0;
          amountReceived += rent.totalPaid || 0;
          amountBalance += rent.remainingBalance || 0;
        }
      }
    }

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

          analytics: type === "pg"
            ? {
              totalAssignedBuildings,
              totalRooms,
              totalOccupiedRooms,
              totalEmptyRooms,
              totalBeds,
              totalOccupiedBeds,
              totalEmptyBeds,
              totalTenants,
            }
            : {
              totalAssignedBuildings,
              totalFlats,
              totalOccupiedFlats,
              totalEmptyFlats,
              occupiedFlats: totalOccupiedFlats,
              emptyFlats: totalEmptyFlats,
              totalTenants,
            },

          amountBreakdown: {
            totalAmount,
            amountReceived,
            amountBalance,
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
    const manager = await Manager.findById(managerId).select("_id owner assignedProperties managedBuildings");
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
    let pgSearchFilter = search
      ? { name: { $regex: search, $options: "i" } }
      : {};

    // Get building IDs from manager's assignedProperties
    const assignedBuildingIds = (manager.assignedProperties || [])
      .map(prop => prop.building)
      .filter(Boolean)
      .map(id => id.toString());

    console.log(`📊 Assigned building IDs from manager:`, assignedBuildingIds);

    // Query regular buildings (no skip/limit here to support unified pagination in-memory)
    const buildingsQuery = {
      _id: { $in: assignedBuildingIds },
      ...searchFilter
    };

    console.log(`📊 getAssignedBuildingsForManager: managerId=${managerId}`);
    console.log(`📊 Query by assignedProperties:`, JSON.stringify(buildingsQuery));

    const regularBuildings = await Building.find(buildingsQuery)
      .select("buildingName buildingAddress buildingCity buildingState buildingPinCode buildingImage")
      .lean();

    // Query PG buildings assigned to this manager
    const pgBuildings = await PgBuilding.find({
      $or: [
        { manager: managerId },
        { _id: { $in: manager.managedBuildings || [] } }
      ],
      ...pgSearchFilter
    })
      .select("name buildingAddress buildingCity buildingState buildingPinCode pgImages buildingLocationImage")
      .lean();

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
    const regularBuildingIds = regularBuildings.map((b) => b._id);
    const flatStatsMap = new Map();

    const regularBuildingObjectIds = regularBuildingIds.map((id) => new mongoose.Types.ObjectId(id));
    const assignedFlatObjectIds = Array.from(assignedFlatIdsSet).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    const flatMatchStage = assignedFlatObjectIds.length > 0
      ? {
        _id: { $in: assignedFlatObjectIds },
        building: { $in: regularBuildingObjectIds },
      }
      : {
        manager: new mongoose.Types.ObjectId(managerId),
        building: { $in: regularBuildingObjectIds },
      };

    if (regularBuildingIds.length > 0) {
      const stats = await Flat.aggregate([
        {
          $match: flatMatchStage,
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
            usageTypes: { $addToSet: "$usageType" }
          },
        },
      ]);

      stats.forEach((stat) => {
        flatStatsMap.set(stat._id.toString(), {
          total: stat.total || 0,
          occupied: stat.occupied || 0,
          empty: stat.empty || 0,
          usageTypes: stat.usageTypes || []
        });
      });
    }

    // Query rooms and beds for PG buildings
    const pgBuildingIds = pgBuildings.map((pb) => pb._id);
    const pgRoomMap = new Map();
    const pgBedsMap = new Map();

    if (pgBuildingIds.length > 0) {
      const [rooms, beds] = await Promise.all([
        PgRoom.find({ pgBuilding: { $in: pgBuildingIds } }).lean(),
        PgBed.find({ pgBuilding: { $in: pgBuildingIds } }).lean(),
      ]);

      pgBuildingIds.forEach((pbId) => {
        const pbIdStr = pbId.toString();
        const buildingRooms = rooms.filter((r) => r.pgBuilding && r.pgBuilding.toString() === pbIdStr);
        const buildingBeds = beds.filter((b) => b.pgBuilding && b.pgBuilding.toString() === pbIdStr);
        pgRoomMap.set(pbIdStr, buildingRooms);
        pgBedsMap.set(pbIdStr, buildingBeds);
      });
    }

    // Format regular buildings list
    const regularBuildingList = regularBuildings.map((b) => {
      const buildingKey = b._id.toString();
      const stats = flatStatsMap.get(buildingKey) || {
        total: 0,
        occupied: 0,
        empty: 0,
        usageTypes: []
      };

      const assignedSet = assignedFlatMap.get(buildingKey);
      const fallbackTotal = assignedSet ? assignedSet.size : 0;
      const total = stats.total > 0 ? stats.total : fallbackTotal;
      const occupied = total > 0 ? Math.min(stats.occupied || 0, total) : 0;
      const empty = total > 0
        ? Math.min(stats.empty || Math.max(total - occupied, 0), total - occupied)
        : 0;

      // Determine building type (Rent, Lease, or Rent/Lease)
      let type = "Rent/Lease";
      if (stats.usageTypes && stats.usageTypes.length > 0) {
        if (stats.usageTypes.includes("Rent") && stats.usageTypes.includes("Lease")) {
          type = "Rent/Lease";
        } else if (stats.usageTypes.includes("Rent")) {
          type = "Rent";
        } else if (stats.usageTypes.includes("Lease")) {
          type = "Lease";
        }
      }

      return {
        buildingId: b._id,
        name: `${b.buildingName} (${type})`,
        address: `${b.buildingAddress || ""}, ${b.buildingCity || ""}, ${b.buildingState || ""} - ${b.buildingPinCode || ""}`,
        image: b.buildingImage?.[0] || b.buildingImage || "",
        totalUnits: total,
        occupiedUnits: occupied,
        emptyUnits: empty,
        occupiedPercent: total ? ((occupied / total) * 100).toFixed(1) : "0",
        emptyPercent: total ? ((empty / total) * 100).toFixed(1) : "0",
        type: type
      };
    });

    // Format PG buildings list
    const pgBuildingList = pgBuildings.map((pb) => {
      const buildingKey = pb._id.toString();
      const rooms = pgRoomMap.get(buildingKey) || [];
      const beds = pgBedsMap.get(buildingKey) || [];

      const totalUnits = rooms.length;
      // Get the set of room IDs that have occupied beds
      const occupiedRoomIds = new Set(
        beds.filter(b => b.status === "Occupied" && b.pgRoom).map(b => b.pgRoom.toString())
      );
      const occupiedUnits = occupiedRoomIds.size;
      const emptyUnits = totalUnits - occupiedUnits;

      const totalBeds = beds.length;
      const occupiedBeds = beds.filter((b) => b.status === "Occupied").length;
      const emptyBeds = totalBeds - occupiedBeds;

      return {
        buildingId: pb._id,
        name: `${pb.name} (PG)`,
        address: `${pb.buildingAddress || ""}, ${pb.buildingCity || ""}, ${pb.pbbuildingState || pb.buildingState || ""} - ${pb.buildingPinCode || ""}`,
        image: pb.pgImages?.[0] || pb.buildingLocationImage || "",
        totalUnits: totalUnits,
        occupiedUnits: occupiedUnits,
        emptyUnits: emptyUnits,
        occupiedRoomPercent: totalUnits ? ((occupiedUnits / totalUnits) * 100).toFixed(1) : "0",
        emptyRoomPercent: totalUnits ? ((emptyUnits / totalUnits) * 100).toFixed(1) : "0",
        totalBeds,
        occupiedBeds,
        emptyBeds,
        occupiedBedPercent: totalBeds ? ((occupiedBeds / totalBeds) * 100).toFixed(1) : "0",
        emptyBedPercent: totalBeds ? ((emptyBeds / totalBeds) * 100).toFixed(1) : "0",
        type: "PG"
      };
    });

    // Merge regular and PG buildings
    const combinedList = [...regularBuildingList, ...pgBuildingList];

    // Pagination
    const total = combinedList.length;
    const buildingList = combinedList.slice(skip, skip + limit);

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

    const floorPage = parseInt(req.query.floorPage) || 1;
    const floorLimit = parseInt(req.query.floorLimit) || 10;
    const unitPage = parseInt(req.query.unitPage || req.query.flatPage || req.query.roomPage) || 1;
    const unitLimit = parseInt(req.query.unitLimit || req.query.flatLimit || req.query.roomLimit) || 10;

    // 1️⃣ Fetch manager
    const manager = await Manager.findById(managerId).lean();
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    // 2️⃣ Confirm building is assigned
    const assigned = manager.assignedProperties?.find(
      (p) => p.building?.toString() === buildingId
    );
    const isPgAssigned = manager.managedBuildings?.some(
      (id) => id.toString() === buildingId
    );

    if (!assigned && !isPgAssigned) {
      return res
        .status(403)
        .json(ApiResponse.error("Building is not assigned to this manager"));
    }

    // SAFE helpers (no undefined ever)
    const safeArr = (v) => (Array.isArray(v) ? v : []);
    const safeStr = (v) => (v ? v : "");

    const getFloorLabel = (num) => {
      if (num === -1) return "Basement";
      if (num === 0) return "Ground Floor";
      const suffix =
        num % 10 === 1 && num !== 11
          ? "st"
          : num % 10 === 2 && num !== 12
            ? "nd"
            : num % 10 === 3 && num !== 13
              ? "rd"
              : "th";
      return `${num}${suffix} Floor`;
    };

    // 3️⃣ Try fetching PG building first
    const pgBuilding = await PgBuilding.findById(buildingId)
      .populate("owner", "fullName phone email rehotraID profilePhoto address")
      .lean();

    if (pgBuilding) {
      // Fetch rooms and beds
      const rooms = await PgRoom.find({ pgBuilding: buildingId }).lean();
      const beds = await PgBed.find({ pgBuilding: buildingId })
        .populate("currentTenant", "fullName phone email")
        .lean();

      // Group rooms by floorNo
      const roomsByFloor = {};
      rooms.forEach((room) => {
        const floorNo = room.floorNo !== undefined && room.floorNo !== null ? room.floorNo : 0;
        if (!roomsByFloor[floorNo]) {
          roomsByFloor[floorNo] = [];
        }
        roomsByFloor[floorNo].push(room);
      });

      // Sort floor numbers numerically ascending
      const sortedFloorNos = Object.keys(roomsByFloor)
        .map(Number)
        .sort((a, b) => a - b);

      const totalFloors = sortedFloorNos.length;
      const floorSkip = (floorPage - 1) * floorLimit;
      const paginatedFloorNos = sortedFloorNos.slice(floorSkip, floorSkip + floorLimit);

      const floors = {};
      const floorUnitsCount = {};

      paginatedFloorNos.forEach((floorNo) => {
        const floorLabel = getFloorLabel(floorNo);
        const floorRooms = roomsByFloor[floorNo] || [];

        // Sort rooms naturally by roomNumber
        floorRooms.sort((a, b) => {
          const aNum = a.roomNumber || "";
          const bNum = b.roomNumber || "";
          return aNum.localeCompare(bNum, undefined, { numeric: true, sensitivity: 'base' });
        });

        floorUnitsCount[floorLabel] = floorRooms.length;

        // Paginate units
        const unitSkip = (unitPage - 1) * unitLimit;
        const paginatedRooms = floorRooms.slice(unitSkip, unitSkip + unitLimit);

        floors[floorLabel] = [];

        paginatedRooms.forEach((room) => {
          const roomBeds = beds.filter(
            (b) => b.pgRoom && b.pgRoom.toString() === room._id.toString()
          );

          const totalBeds = roomBeds.length;
          const occupiedBeds = roomBeds.filter((b) => b.status === "Occupied").length;
          const emptyBeds = totalBeds - occupiedBeds;
          const roomStatus = occupiedBeds > 0 ? "Active" : "Empty";
          const firstOccupiedBed = roomBeds.find((b) => b.status === "Occupied" && b.currentTenant);

          floors[floorLabel].push({
            roomId: room._id,
            roomNumber: room.roomNumber,
            status: roomStatus,
            sharingCapacity: room.sharingCapacity,
            roomType: room.roomType,
            bathroomType: room.bathroomType,
            baseRentPerBed: room.baseRentPerBed,
            securityDepositPerBed: room.securityDepositPerBed,

            tenantName: firstOccupiedBed ? firstOccupiedBed.currentTenant.fullName : "",
            tenantPhone: firstOccupiedBed ? firstOccupiedBed.currentTenant.phone : "",
            tenantEmail: firstOccupiedBed ? firstOccupiedBed.currentTenant.email : "",
            leaseEndDate: "",
            previousTenant: "",

            beds: roomBeds
              .filter((b) => b.status !== "Occupied")
              .map((b) => ({
                bedId: b._id,
                bedCode: b.bedCode,
                status: b.status,
                tenantName: b.currentTenant ? b.currentTenant.fullName : "",
                tenantPhone: b.currentTenant ? b.currentTenant.phone : "",
                tenantEmail: b.currentTenant ? b.currentTenant.email : "",
              })),
            totalBeds,
            occupiedBeds,
            emptyBeds,
          });
        });
      });

      return res.json(
        ApiResponse.success(
          {
            building: {
              name: safeStr(pgBuilding.name),
              address: safeStr(pgBuilding.buildingAddress),
              image: safeStr(pgBuilding.pgImages?.[0] || pgBuilding.buildingLocationImage),
              amenities: safeArr(pgBuilding.commonAmenities?.map(a => a.name)),
              parking: [],
              security: safeArr(pgBuilding.rules),
              waterSupply: "",
              electricityBackup: "",
              genderType: safeStr(pgBuilding.genderType),
              foodAllowType: safeStr(pgBuilding.foodAllowType),
              caretaker: pgBuilding.caretaker || null,
              type: "PG"
            },

            owner: pgBuilding.owner
              ? {
                ownerName: safeStr(pgBuilding.owner.fullName),
                ownerRehotraID: safeStr(pgBuilding.owner.rehotraID),
                ownerPhone: safeStr(pgBuilding.owner.phone),
                ownerEmail: safeStr(pgBuilding.owner.email),
                ownerProfilePhoto: safeStr(pgBuilding.owner.profilePhoto),
                ownerAddress: safeStr(pgBuilding.owner.address),
              }
              : {
                ownerName: "",
                ownerRehotraID: "",
                ownerPhone: "",
                ownerEmail: "",
                ownerProfilePhoto: "",
                ownerAddress: "",
              },

            floors,
            pagination: {
              floors: {
                page: floorPage,
                limit: floorLimit,
                total: totalFloors,
                totalPages: Math.ceil(totalFloors / floorLimit),
              },
              units: {
                page: unitPage,
                limit: unitLimit,
                floorUnitsCount,
              }
            }
          },
          "Building details fetched successfully"
        )
      );
    }

    // 4️⃣ Fetch regular building + owner
    const building = await Building.findById(buildingId)
      .select(
        "buildingName address buildingImage amenities parkingFacilities waterSupply electricityBackup securityFeatures owner"
      )
      .populate("owner", "fullName phone email rehotraID profilePhoto address")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // 5️⃣ Get ONLY assigned flats
    const assignedFlats = assigned ? (assigned.flats || []) : [];

    const flats = await Flat.find({ _id: { $in: assignedFlats } })
      .select("flatNumber floorNumber floorLabel tenant isAvailable previousTenants rent usageType")
      .populate("tenant", "fullName phone email leaseEndDate")
      .lean();

    // Determine building type (Rent, Lease, or Rent/Lease)
    const usageTypes = flats.map(f => f.usageType).filter(Boolean);
    const uniqueUsageTypes = [...new Set(usageTypes)];
    let type = "Rent/Lease";
    if (uniqueUsageTypes.length > 0) {
      if (uniqueUsageTypes.includes("Rent") && uniqueUsageTypes.includes("Lease")) {
        type = "Rent/Lease";
      } else if (uniqueUsageTypes.includes("Rent")) {
        type = "Rent";
      } else if (uniqueUsageTypes.includes("Lease")) {
        type = "Lease";
      }
    }

    // Group flats by floor
    const flatsByFloor = {};
    flats.forEach((flat) => {
      const floorNo = flat.floorNumber !== undefined && flat.floorNumber !== null ? flat.floorNumber : 0;
      if (!flatsByFloor[floorNo]) {
        flatsByFloor[floorNo] = [];
      }
      flatsByFloor[floorNo].push(flat);
    });

    // Sort floor numbers numerically ascending
    const sortedFloorNos = Object.keys(flatsByFloor)
      .map(Number)
      .sort((a, b) => a - b);

    const totalFloors = sortedFloorNos.length;
    const floorSkip = (floorPage - 1) * floorLimit;
    const paginatedFloorNos = sortedFloorNos.slice(floorSkip, floorSkip + floorLimit);

    const floors = {};
    const floorUnitsCount = {};

    paginatedFloorNos.forEach((floorNo) => {
      const floorFlats = flatsByFloor[floorNo] || [];

      // Sort flats naturally by flatNumber
      floorFlats.sort((a, b) => {
        const aNum = a.flatNumber || "";
        const bNum = b.flatNumber || "";
        return aNum.localeCompare(bNum, undefined, { numeric: true, sensitivity: 'base' });
      });

      // Derive floorLabel from first flat on this floor, or fallback
      const firstFlat = floorFlats[0];
      const floorLabel = firstFlat?.floorLabel || getFloorLabel(floorNo);

      floorUnitsCount[floorLabel] = floorFlats.length;

      // Paginate units
      const unitSkip = (unitPage - 1) * unitLimit;
      const paginatedFlats = floorFlats.slice(unitSkip, unitSkip + unitLimit);

      floors[floorLabel] = [];

      paginatedFlats.forEach((flat) => {
        floors[floorLabel].push({
          flatId: flat._id,
          flatNumber: flat.flatNumber,
          status: flat.isAvailable ? "Empty" : "Active",
          usageType: flat.usageType || "Rent",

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
            type: type
          },

          owner: building.owner
            ? {
              ownerName: safeStr(building.owner.fullName),
              ownerRehotraID: safeStr(building.owner.rehotraID),
              ownerPhone: safeStr(building.owner.phone),
              ownerEmail: safeStr(building.owner.email),
              ownerProfilePhoto: safeStr(building.owner.profilePhoto),
              ownerAddress: safeStr(building.owner.address),
            }
            : {
              ownerName: "",
              ownerRehotraID: "",
              ownerPhone: "",
              ownerEmail: "",
              ownerProfilePhoto: "",
              ownerAddress: "",
            },

          floors,
          pagination: {
            floors: {
              page: floorPage,
              limit: floorLimit,
              total: totalFloors,
              totalPages: Math.ceil(totalFloors / floorLimit),
            },
            units: {
              page: unitPage,
              limit: unitLimit,
              floorUnitsCount,
            }
          }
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

    // Fetch billing & payment history in parallel
    const [rentHistory, pgBills, pgPayments, leasePayments] = await Promise.all([
      Rent.find({ tenant: tenantId })
        .populate("payments", "transactionMode paidAmount date")
        .populate("flat", "flatNumber floorLabel usageType")
        .sort({ createdAt: -1 })
        .lean(),
      PgBill.find({ tenant: tenantId })
        .populate("pgRoom", "roomNumber")
        .sort({ createdAt: -1 })
        .lean(),
      PgPayment.find({ tenant: tenantId })
        .sort({ paymentDate: -1 })
        .lean(),
      LeaseAmountPayment.find({ tenant: tenantId })
        .populate("flat", "flatNumber")
        .sort({ paymentDate: -1 })
        .lean(),
    ]);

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

    // Map Rent History
    const rentMapped = (rentHistory || []).map((r) => {
      const sortedPayments = r.payments ? [...r.payments] : [];
      sortedPayments.sort((a, b) => new Date(a.date) - new Date(b.date));
      const lastPayment = sortedPayments.length > 0 ? sortedPayments[sortedPayments.length - 1] : null;

      return {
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
        transactionMode: lastPayment ? lastPayment.transactionMode : "",
        paidAmount: lastPayment ? lastPayment.paidAmount : 0,
        paidDate: lastPayment ? lastPayment.date : "",
        flatNumber: r.flat?.flatNumber || "",
        tenancyType: r.flat?.usageType || "Rent",
        sortDate: r.createdAt || new Date(0),
      };
    });

    // Map PG Bills
    const pgMapped = (pgBills || []).map((b) => {
      const billPayments = (pgPayments || []).filter(
        (p) => p.pgBill && p.pgBill.toString() === b._id.toString()
      );
      billPayments.sort((a, b) => new Date(a.paymentDate) - new Date(b.paymentDate));
      const lastPayment = billPayments.length > 0 ? billPayments[billPayments.length - 1] : null;

      const expenses =
        (b.foodCharges || 0) +
        (b.electricityCharges || 0) +
        (b.otherCharges || 0) +
        (b.expenseCharges || 0) -
        (b.discountAmount || 0);

      return {
        month: b.month || "",
        year: b.year || "",
        baseRent: b.baseRent || 0,
        previousBalance: b.previousBalance || 0,
        expenses: expenses,
        totalPayable: b.totalPayable || 0,
        totalPaid: b.totalPaid || 0,
        remainingBalance: Math.max(0, (b.totalPayable || 0) - (b.totalPaid || 0)),
        paymentStatus: b.status || "",
        rentDueDate: b.dueDate || "",
        lastPaymentDate: lastPayment ? lastPayment.paymentDate : "",
        transactionMode: lastPayment ? lastPayment.paymentMode : "",
        paidAmount: lastPayment ? lastPayment.amount : 0,
        paidDate: lastPayment ? lastPayment.paymentDate : "",
        flatNumber: b.pgRoom?.roomNumber ? `Room ${b.pgRoom.roomNumber}` : "",
        tenancyType: "PG",
        sortDate: b.createdAt || new Date(0),
      };
    });

    // Map Lease Amount Payments
    const monthNames = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ];

    const leaseMapped = (leasePayments || []).map((lp) => {
      const pDate = new Date(lp.paymentDate || lp.createdAt);
      const monthName = monthNames[pDate.getMonth()] || "";
      const yearVal = pDate.getFullYear() || 0;

      return {
        month: monthName,
        year: yearVal,
        baseRent: 0,
        previousBalance: 0,
        expenses: 0,
        totalPayable: 0,
        totalPaid: lp.amount || 0,
        remainingBalance: 0,
        paymentStatus: "Paid",
        rentDueDate: "",
        lastPaymentDate: lp.paymentDate || lp.createdAt,
        transactionMode: lp.paymentMethod || "",
        paidAmount: lp.amount || 0,
        paidDate: lp.paymentDate || lp.createdAt,
        flatNumber: lp.flat?.flatNumber || "",
        tenancyType: "Lease",
        sortDate: lp.paymentDate || lp.createdAt || new Date(0),
      };
    });

    // Parse query parameters for payments pagination
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 10;
    const skip = (page - 1) * limit;

    // Merge and sort by sortDate descending
    const allRentAndPayments = [...rentMapped, ...pgMapped, ...leaseMapped].sort(
      (a, b) => new Date(b.sortDate) - new Date(a.sortDate)
    );

    const total = allRentAndPayments.length;
    const totalPages = Math.ceil(total / limit);
    const rentAndPayments = allRentAndPayments.slice(skip, skip + limit);

    return res.status(200).json({
      success: true,
      message: "Tenant details fetched successfully",
      data: {
        tenantProfile,
        flatDetails,
        buildingDetails,
        rentAndPayments,
        pagination: {
          total,
          page,
          limit,
          totalPages,
        },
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
      .populate("owner", "fullName phone rehotraID")
      .populate("manager", "fullName phone rehotraID")
      .lean();

    if (!tenant) {
      return res.status(404).json({
        success: false,
        message: "Tenant not found",
      });
    }

    const Assignment = mongoose.model("Assignment");
    const LeaseAgreement = mongoose.model("LeaseAgreement");
    const PgCheckIn = mongoose.model("PgCheckIn");

    // Fetch active assignments, lease agreements, and pg check-ins only
    const [assignments, leases, pgcheckins] = await Promise.all([
      Assignment.find({ tenant: tenantId, status: "Active" })
        .populate({ path: "flat", populate: { path: "building", model: "Building" } })
        .populate("owner", "fullName phone rehotraID")
        .populate("manager", "fullName phone rehotraID")
        .lean(),
      LeaseAgreement.find({ tenant: tenantId, status: { $in: ["Active", "Pending Acceptance"] } })
        .populate({ path: "flat", populate: { path: "building", model: "Building" } })
        .populate("owner", "fullName phone rehotraID")
        .populate("manager", "fullName phone rehotraID")
        .lean(),
      PgCheckIn.find({ tenant: tenantId, status: "Active" })
        .populate({
          path: "pgBuilding",
          populate: [
            { path: "owner", select: "fullName phone rehotraID" },
            { path: "manager", select: "fullName phone rehotraID" }
          ]
        })
        .populate("pgRoom")
        .populate("pgBed")
        .lean()
    ]);

    const activeTenancies = [];

    // Helper: Map Assignment to tenancy data
    const mapAssignment = async (assignment) => {
      const flat = assignment.flat;
      const building = flat?.building;

      const latestRent = await Rent.findOne({ assignment: assignment._id })
        .sort({ createdAt: -1 })
        .lean();

      let paymentHistory = [];
      if (latestRent) {
        paymentHistory = await Payment.find({ rent: latestRent._id })
          .sort({ createdAt: -1 })
          .lean();
      }

      let familyOrRoommates = {};
      if (tenant.maritalStatus === "Bachelor") {
        let otherTenants = [];
        if (flat?._id) {
          otherTenants = await Tenant.find({
            flat: flat._id,
            _id: { $ne: tenantId },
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

      const startDate = assignment.conditions?.rentStartDate || assignment.leaseStart;

      return {
        tenancyType: "Rent",
        status: assignment.status,
        flatInfo: {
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
        },
        fittings: {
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
        },
        rentDetails: {
          rentAmount: assignment.rentAmount || latestRent?.baseRent || 0,
          nextPaymentDate: latestRent?.rentDueDate || null,
          totalPayable: latestRent?.totalPayable || 0,
          advanceAmount: assignment.securityDeposit?.totalDeposit || 0,
          oldRentalBalance: latestRent?.previousBalance || 0,
        },
        agreement: {
          startDate: startDate || null,
          nextAgreementDate: assignment.leaseEnd || null,
          monthsCompleted: startDate
            ? Math.max(0, Math.floor((Date.now() - new Date(startDate).getTime()) / (30 * 24 * 60 * 60 * 1000)))
            : 0,
          rentIncreaseRate: assignment.conditions?.rentIncreaseValue || 0,
          rentIncreaseType: assignment.conditions?.rentIncreaseType || "",
        },
        familyOrRoommates,
        paymentHistory,
        owner: assignment.owner || null,
        manager: assignment.manager || null,
      };
    };

    // Helper: Map Lease to tenancy data
    const mapLease = async (lease) => {
      const flat = lease.flat;
      const building = flat?.building;

      const latestRent = await Rent.findOne({ leaseAgreement: lease._id })
        .sort({ createdAt: -1 })
        .lean();

      let paymentHistory = [];
      if (lease._id) {
        paymentHistory = await Payment.find({ leaseAgreement: lease._id })
          .sort({ createdAt: -1 })
          .lean();
      }

      const familyOrRoommates = {
        type: "Family",
        totalMembers: lease.terms?.totalMembers || tenant.familyDetails?.length || 1,
        members: tenant.familyDetails?.map((m) => ({
          name: m.name || "",
          phone: m.phone || "",
          relation: m.relation || "",
        })) || [],
      };

      return {
        tenancyType: "Lease",
        status: lease.status,
        flatInfo: {
          flatImage: flat?.flatImage || [],
          flatNumber: flat?.flatNumber || "",
          flatType: flat?.flatType || "",
          floorLabel: flat?.floorLabel || "",
          areaInSqFt: flat?.areaInSqFt || 0,
          membersAllowed: flat?.membersAllowed || 1,
          rent: lease.terms?.maintenanceCharges || 0,
          securityDeposit: lease.leaseAmount || 0,
          maintenanceCharges: lease.terms?.maintenanceCharges || 0,
          layoutDetails: flat?.layoutDetails || {},
          buildingName: building?.buildingName || "",
          buildingImage: building?.buildingImage || "",
          address: building?.buildingAddress || "",
          city: building?.buildingCity || "",
          state: building?.buildingState || "",
          pincode: building?.buildingPinCode || "",
        },
        fittings: {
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
        },
        rentDetails: {
          rentAmount: lease.terms?.maintenanceCharges || 0,
          nextPaymentDate: lease.leaseEndDate || null,
          totalPayable: lease.leaseAmount || 0,
          advanceAmount: lease.leaseAmountPaid || 0,
          oldRentalBalance: lease.leaseAmountRemaining || 0,
        },
        agreement: {
          startDate: lease.leaseStartDate || null,
          nextAgreementDate: lease.leaseEndDate || null,
          monthsCompleted: lease.leaseStartDate
            ? Math.max(0, Math.floor((Date.now() - new Date(lease.leaseStartDate).getTime()) / (30 * 24 * 60 * 60 * 1000)))
            : 0,
          rentIncreaseRate: 0,
          rentIncreaseType: "",
        },
        familyOrRoommates,
        paymentHistory,
        owner: lease.owner || null,
        manager: lease.manager || null,
      };
    };

    // Helper: Map PG Check-in to tenancy data
    const mapPgCheckIn = async (checkIn) => {
      const pgBuilding = checkIn.pgBuilding;
      const room = checkIn.pgRoom;
      const bed = checkIn.pgBed;

      let paymentHistory = [];
      if (pgBuilding?._id) {
        paymentHistory = await Payment.find({ tenant: tenantId, pgBuilding: pgBuilding._id })
          .sort({ createdAt: -1 })
          .lean();
      }

      const familyOrRoommates = {
        type: "Bachelor",
        totalRoommates: 0,
        roommates: [],
      };

      return {
        tenancyType: "PG",
        status: checkIn.status,
        flatInfo: {
          flatImage: pgBuilding?.pgImages || [],
          flatNumber: room?.roomNumber ? `Room ${room.roomNumber}${bed?.bedCode ? ` (Bed ${bed.bedCode})` : ""}` : "",
          flatType: "PG",
          floorLabel: room?.roomNumber ? `Room ${room.roomNumber}` : "",
          areaInSqFt: 0,
          membersAllowed: 1,
          rent: checkIn.rentAmount || 0,
          securityDeposit: checkIn.securityDepositPaid || 0,
          maintenanceCharges: 0,
          layoutDetails: {},
          buildingName: pgBuilding?.name || "",
          buildingImage: pgBuilding?.pgImages?.[0] || "",
          address: pgBuilding?.buildingAddress || "",
          city: pgBuilding?.buildingCity || "",
          state: pgBuilding?.buildingState || "",
          pincode: pgBuilding?.buildingPinCode || "",
        },
        fittings: {
          flatType: "PG",
          parking: 0,
          furnished: true,
          smartLock: false,
          fans: 1,
          lights: 1,
          ac: 0,
          curtains: 0,
          tables: 0,
          beds: 1,
          dustbin: 1,
          shoeRack: 0,
          smartTV: false,
        },
        rentDetails: {
          rentAmount: checkIn.rentAmount || 0,
          nextPaymentDate: checkIn.expectedCheckOutDate || null,
          totalPayable: checkIn.rentAmount || 0,
          advanceAmount: checkIn.securityDepositPaid || 0,
          oldRentalBalance: 0,
        },
        agreement: {
          startDate: checkIn.checkInDate || null,
          nextAgreementDate: checkIn.expectedCheckOutDate || null,
          monthsCompleted: checkIn.checkInDate
            ? Math.max(0, Math.floor((Date.now() - new Date(checkIn.checkInDate).getTime()) / (30 * 24 * 60 * 60 * 1000)))
            : 0,
          rentIncreaseRate: 0,
          rentIncreaseType: "",
        },
        familyOrRoommates,
        paymentHistory,
        owner: pgBuilding?.owner || null,
        manager: pgBuilding?.manager || null,
      };
    };

    // Construct tenancy arrays
    for (const assignment of assignments) {
      const item = await mapAssignment(assignment);
      activeTenancies.push(item);
    }

    for (const lease of leases) {
      const item = await mapLease(lease);
      activeTenancies.push(item);
    }

    for (const checkIn of pgcheckins) {
      const item = await mapPgCheckIn(checkIn);
      activeTenancies.push(item);
    }

    // Default fallbacks for backward compatibility
    const emptyFlatInfo = {
      flatImage: [],
      flatNumber: "",
      flatType: "",
      floorLabel: "",
      areaInSqFt: 0,
      membersAllowed: 1,
      rent: 0,
      securityDeposit: 0,
      maintenanceCharges: 0,
      layoutDetails: {},
      buildingName: "",
      buildingImage: "",
      address: "",
      city: "",
      state: "",
      pincode: "",
    };

    const emptyFittings = {
      flatType: "",
      parking: 0,
      furnished: false,
      smartLock: false,
      fans: 0,
      lights: 0,
      ac: 0,
      curtains: 0,
      tables: 0,
      beds: 0,
      dustbin: 0,
      shoeRack: 0,
      smartTV: false,
    };

    const emptyRentDetails = {
      rentAmount: tenant.rentAmount || 0,
      nextPaymentDate: null,
      totalPayable: 0,
      advanceAmount: tenant.securityDeposit?.totalDeposit || 0,
      oldRentalBalance: 0,
    };

    const emptyAgreement = {
      startDate: tenant.conditions?.rentStartDate || tenant.leaseStart || null,
      nextAgreementDate: tenant.leaseEnd || null,
      monthsCompleted: 0,
      rentIncreaseRate: tenant.conditions?.rentIncreaseValue || 0,
      rentIncreaseType: tenant.conditions?.rentIncreaseType || "",
    };

    const emptyFamilyOrRoommates = tenant.maritalStatus === "Bachelor" ? {
      type: "Bachelor",
      totalRoommates: 0,
      roommates: [],
    } : {
      type: "Family",
      totalMembers: tenant.familyDetails?.length || 0,
      members: tenant.familyDetails?.map((m) => ({
        name: m.name || "",
        phone: m.phone || "",
        relation: m.relation || "",
      })) || [],
    };

    const emptyPaymentHistory = [];

    // Select primary tenancy for backward-compatibility
    let rootTenancy = null;
    if (activeTenancies.length > 0) {
      rootTenancy = activeTenancies[0];
    }

    const flatInfo = rootTenancy ? rootTenancy.flatInfo : emptyFlatInfo;
    const fittings = rootTenancy ? rootTenancy.fittings : emptyFittings;
    const rentDetails = rootTenancy ? rootTenancy.rentDetails : emptyRentDetails;
    const agreement = rootTenancy ? rootTenancy.agreement : emptyAgreement;
    const familyOrRoommates = rootTenancy ? rootTenancy.familyOrRoommates : emptyFamilyOrRoommates;
    const paymentHistory = rootTenancy ? rootTenancy.paymentHistory : emptyPaymentHistory;

    return res.status(200).json({
      success: true,
      message: "Tenant flat details fetched successfully",
      data: {
        activeTenancies,
        pastTenancies: [],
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
      .select("_id flatNumber flatType floorLabel floorNumber isAvailable tolet rent securityDeposit areaInSqFt layoutDetails flatImage createdAt updatedAt leaseAmount leaseMaintenanceAmount usageType")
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
      leaseAmount: flat.leaseAmount || 0,
      leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
      usageType: flat.usageType || "Rent",
      isLease: flat.usageType === "Lease",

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
    const { search = "", page = 1, limit = 10 } = req.query;

    const currentPage = parseInt(page) || 1;
    const perPage = parseInt(limit) || 10;
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    // 1️⃣ Fetch owners matching search first (if search present)
    let matchedOwnerIds = [];
    if (searchTrimmed) {
      const matchedOwners = await User.find({
        role: "Owner",
        $or: [
          { fullName: { $regex: searchTrimmed, $options: "i" } },
          { phone: { $regex: searchTrimmed, $options: "i" } },
        ]
      }).select("_id");
      matchedOwnerIds = matchedOwners.map(o => o._id);
    }
    // 2️⃣ Build queries for regular and PG buildings
    let regularBuildingsQuery = {};
    let pgBuildingsQuery = {};

    if (searchTrimmed) {
      const standardOr = [
        { buildingName: { $regex: searchTrimmed, $options: "i" } },
        { buildingAddress: { $regex: searchTrimmed, $options: "i" } },
        { buildingCity: { $regex: searchTrimmed, $options: "i" } },
      ];
      if (matchedOwnerIds.length > 0) {
        standardOr.push({ owner: { $in: matchedOwnerIds } });
      }
      regularBuildingsQuery.$or = standardOr;
      const pgOr = [
        { name: { $regex: searchTrimmed, $options: "i" } },
        { buildingAddress: { $regex: searchTrimmed, $options: "i" } },
        { buildingCity: { $regex: searchTrimmed, $options: "i" } },
      ];
      if (matchedOwnerIds.length > 0) {
        pgOr.push({ owner: { $in: matchedOwnerIds } });
      }
      pgBuildingsQuery.$or = pgOr;
    }

    // 3️⃣ Query Buildings (in parallel)
    const [buildings, pgBuildings] = await Promise.all([
      Building.find(regularBuildingsQuery)
        .populate("owner", "fullName phone")
        .lean(),
      PgBuilding.find(pgBuildingsQuery)
        .populate("owner", "fullName phone")
        .lean()
    ]);

    // 4️⃣ Fetch flats & PG rooms/beds
    const regularBuildingIds = buildings.map(b => b._id);
    const flats = regularBuildingIds.length > 0
      ? await Flat.find({ building: { $in: regularBuildingIds } }).lean()
      : [];

    const pgBuildingIds = pgBuildings.map(pb => pb._id);
    let pgRooms = [];
    let pgBeds = [];
    if (pgBuildingIds.length > 0) {
      [pgRooms, pgBeds] = await Promise.all([
        PgRoom.find({ pgBuilding: { $in: pgBuildingIds } }).lean(),
        PgBed.find({ pgBuilding: { $in: pgBuildingIds } }).lean(),
      ]);
    }

    // 5️⃣ Format regular buildings
    const formattedRegularBuildings = buildings.map((building) => {
      const buildingFlats = flats.filter(
        (f) => String(f.building) === String(building._id)
      );

      const totalUnits = buildingFlats.length;
      const occupiedUnits = buildingFlats.filter((f) => !f.isAvailable || f.tenant !== null).length;
      const emptyUnits = totalUnits - occupiedUnits;

      const occupiedPercent = totalUnits ? ((occupiedUnits / totalUnits) * 100).toFixed(1) : "0.0";


      // Determine building type (Rent, Lease, or Rent/Lease)
      const usageTypes = Array.from(new Set(buildingFlats.map(f => f.usageType).filter(Boolean)));
      let type = "Rent/Lease";
      if (usageTypes.length > 0) {
        if (usageTypes.includes("Rent") && usageTypes.includes("Lease")) {
          type = "Rent/Lease";
        } else if (usageTypes.includes("Rent")) {
          type = "Rent";
        } else if (usageTypes.includes("Lease")) {
          type = "Lease";
        }
      }
      return {
        buildingId: building._id,
        name: `${building.buildingName} (${type})`,
        address: building.buildingAddress
          ? `${building.buildingAddress}, ${building.buildingCity || ""}, ${building.buildingState || ""} - ${building.buildingPinCode || ""}`.replace(/,\s*,/g, ",").trim()
          : "",
        image: building.buildingImage?.[0] || building.buildingImage || "",
        totalUnits,
        occupiedUnits,
        emptyUnits,
        occupiedPercent,
        ownerName: building.owner?.fullName || "",
        ownerPhone: building.owner?.phone || "",
        type,
        createdAt: building.createdAt,
      };
    });

    // 6️⃣ Format PG buildings
    const formattedPgBuildings = pgBuildings.map((pb) => {
      const pbIdStr = pb._id.toString();
      const rooms = pgRooms.filter((r) => r.pgBuilding && r.pgBuilding.toString() === pbIdStr);
      const beds = pgBeds.filter((b) => b.pgBuilding && b.pgBuilding.toString() === pbIdStr);

      const totalUnits = rooms.length;
      const occupiedRoomIds = new Set(
        beds.filter(b => b.status === "Occupied" && b.pgRoom).map(b => b.pgRoom.toString())
      );
      const occupiedUnits = occupiedRoomIds.size;
      const emptyUnits = totalUnits - occupiedUnits;
      const totalBeds = beds.length;
      const occupiedBeds = beds.filter((b) => b.status === "Occupied").length;
      const emptyBeds = totalBeds - occupiedBeds;
      const occupiedPercent = totalUnits ? ((occupiedUnits / totalUnits) * 100).toFixed(1) : "0.0";
      const occupiedBedPercent = totalBeds ? ((occupiedBeds / totalBeds) * 100).toFixed(1) : "0.0";
      return {
        buildingId: pb._id,
        name: `${pb.name} (PG)`,
        address: pb.buildingAddress
          ? `${pb.buildingAddress}, ${pb.buildingCity || ""}, ${pb.buildingState || ""} - ${pb.buildingPinCode || ""}`.replace(/,\s*,/g, ",").trim()
          : "",
        image: pb.pgImages?.[0] || pb.buildingLocationImage || "",
        totalUnits,
        occupiedUnits,
        emptyUnits,
        occupiedPercent,
        totalBeds,
        occupiedBeds,
        emptyBeds,
        occupiedBedPercent,
        ownerName: pb.owner?.fullName || "",
        ownerPhone: pb.owner?.phone || "",
        type: "PG",
        createdAt: pb.createdAt,
      };
    });
    // 7️⃣ Merge, Sort and Paginate
    const combinedList = [...formattedRegularBuildings, ...formattedPgBuildings];
    combinedList.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const total = combinedList.length;
    const paginatedList = combinedList.slice(skip, skip + perPage);

    return res.status(200).json(
      ApiResponse.success(paginatedList, "All buildings fetched successfully", {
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

const getAdminOnlineBuildings = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const result = await pgToletService.getTenantOnlineBuildings(req.query);
  const total = result.length;
  const paginatedResult = result.slice((page - 1) * limit, page * limit);
  return res.status(200).json(
    ApiResponse.success(paginatedResult, "Online PG buildings fetched successfully.", {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    })
  );
});
const getAdminOnlineRooms = asyncHandler(async (req, res) => {
  const { buildingId } = req.params;
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const result = await pgToletService.getTenantOnlineRooms(buildingId);
  const total = result.length;
  const paginatedResult = result.slice((page - 1) * limit, page * limit);
  return res.status(200).json(
    ApiResponse.success(paginatedResult, "Online PG rooms fetched successfully.", {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    })
  );
});
const getAdminOnlineBeds = asyncHandler(async (req, res) => {
  const { roomId } = req.params;
  const result = await pgToletService.getTenantOnlineBeds(roomId);
  return res.status(200).json(ApiResponse.success(result, "Online PG beds fetched successfully."));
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
  getAdminOnlineBuildings,
  getAdminOnlineRooms,
  getAdminOnlineBeds,
};