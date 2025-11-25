import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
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

  // BHK Type (using bedroomCount)
  if (flat.flatType === "BHK") {
    const count = flat?.layoutDetails?.bedroomCount || 0;

    if (count === 1) return "1 BHK";
    if (count === 2) return "2 BHK";
    if (count === 3) return "3 BHK";
    return "4 BHK"; // 4 or more
  }

  // Not valid for BHK chart
  return null;
};

// CALCULATE OCCUPANCY BY BHK
const calculateOccupancyByBHK = (flats) => {
  const result = {
    "1 RK": { total: 0, occupied: 0 },
    "1 BHK": { total: 0, occupied: 0 },
    "2 BHK": { total: 0, occupied: 0 },
    "3 BHK": { total: 0, occupied: 0 },
    "4 BHK": { total: 0, occupied: 0 },
  };

  flats.forEach(flat => {
    const type = getBHKCategory(flat);
    if (!type) return;

    result[type].total++;

    if (!flat.isAvailable) {
      result[type].occupied++;
    }
  });

  return Object.entries(result).map(([type, data]) => ({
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
        Building.find(),
        Flat.find()
      ]);

    const totalBuildings = buildings.length;
    const totalFlats = flats.length;

    // OCCUPANCY
    const occupiedFlats = flats.filter(f => !f.isAvailable).length;
    const vacantFlats = totalFlats - occupiedFlats;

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
  );

  if (!updatedService) {
    throw new ApiError(404, "Service provider not found");
  }

  return res.status(200).json(
    ApiResponse.success(
      `Service provider has been ${isVerified ? "verified" : "unverified"} successfully`,
      updatedService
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
    } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // ===============================
    // 🔍 1️⃣ Search Match Stage
    // ===============================
    let matchStage = {
      role: "Owner",
    };

    if (searchTrimmed) {
      matchStage.$or = [
        { rehotraID: { $regex: searchTrimmed, $options: "i" } },
        { fullName: { $regex: searchTrimmed, $options: "i" } },
        { phone: { $regex: searchTrimmed, $options: "i" } },
      ];
    }

    // ===============================
    // 📌 2️⃣ Aggregation Pipeline
    // ===============================
    const pipeline = [
      {
        $match: matchStage,
      },

      // Join Buildings created by this Owner
      {
        $lookup: {
          from: "buildings",
          localField: "_id",
          foreignField: "owner",
          as: "buildings",
        },
      },

      // Format building names array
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

      // Pick only required fields
      {
        $project: {
          _id: 1,
          rehotraID: 1,
          fullName: 1,
          phone: 1,
          isBlocked: 1,
          buildingNames: 1,
          createdAt: 1,
        },
      },

      // Sort (Newest first)
      {
        $sort: { createdAt: -1 },
      },

      // Pagination
      { $skip: (currentPage - 1) * perPage },
      { $limit: perPage },
    ];

    // Run aggregated results
    const owners = await User.aggregate(pipeline);

    // ===============================
    // 📌 Count Total For Pagination
    // ===============================
    const totalPipeline = [
      { $match: matchStage },
      { $count: "total" },
    ];
    const totalResult = await User.aggregate(totalPipeline);
    const total = totalResult[0]?.total || 0;

    return res.status(200).json(
      ApiResponse.success(
        owners,
        "Owners fetched successfully",
        {
          page: currentPage,
          limit: perPage,
          total,
          totalPages: Math.ceil(total / perPage),
        }
      )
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
    } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // ===============================
    // 🔍 1️⃣ Search Match Stage
    // ===============================
    let matchStage = {
      role: "Manager",
    };

    if (searchTrimmed) {
      matchStage.$or = [
        { rehotraID: { $regex: searchTrimmed, $options: "i" } },
        { fullName: { $regex: searchTrimmed, $options: "i" } },
        { phone: { $regex: searchTrimmed, $options: "i" } },
      ];
    }

    // ===============================
    // 2️⃣ Aggregation Pipeline
    // ===============================
    const pipeline = [
      { $match: matchStage },

      // Join Owner Data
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

      // Fields for final output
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
        },
      },

      { $sort: { createdAt: -1 } },

      // Pagination
      { $skip: (currentPage - 1) * perPage },
      { $limit: perPage },
    ];

    const managers = await User.aggregate(pipeline);

    // ===============================
    // 📌 Count Total For Pagination
    // ===============================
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
    const {
      search = "",
      page = 1,
      limit = 10,
    } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // ===============================
    // 🔍 1️⃣ MATCH TENANTS + SEARCH
    // ===============================
    let matchStage = {
      role: "Tenant",
    };

    if (searchTrimmed) {
      matchStage.$or = [
        { rehotraID: { $regex: searchTrimmed, $options: "i" } },
        { fullName: { $regex: searchTrimmed, $options: "i" } },
        { phone: { $regex: searchTrimmed, $options: "i" } },
      ];
    }

    const pipeline = [
      { $match: matchStage },

      // ===============================
      // 2️⃣ LOOKUP OWNER
      // ===============================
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

      // ===============================
      // 3️⃣ LOOKUP MANAGER
      // ===============================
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

      // ===============================
      // 4️⃣ LOOKUP FLAT INFO (flatNumber + building)
      // ===============================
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

      // ===============================
      // 5️⃣ LOOKUP BUILDING NAME
      // ===============================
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

      // ===============================
      // 6️⃣ SEARCH inside building / flat too
      // ===============================
      ...(searchTrimmed
        ? [
            {
              $match: {
                $or: [
                  { buildingName: { $regex: searchTrimmed, $options: "i" } },
                  { flatNumber: { $regex: searchTrimmed, $options: "i" } },
                  { ownerName: { $regex: searchTrimmed, $options: "i" } },
                  { managerName: { $regex: searchTrimmed, $options: "i" } },
                ],
              },
            },
          ]
        : []),

      // ===============================
      // 7️⃣ FINAL FIELDS
      // ===============================
      {
        $project: {
          _id: 1,
          rehotraID: 1,
          fullName: 1,
          phone: 1,
          ownerName: 1,
          managerName: 1,
          buildingName: 1,
          flatNumber: 1,
          moveInDate: "$conditions.moveInDate",
          isBlocked: 1,
          createdAt: 1,
        },
      },

      // ===============================
      // 8️⃣ SORT (newest first)
      // ===============================
      { $sort: { createdAt: -1 } },

      // ===============================
      // 9️⃣ PAGINATION
      // ===============================
      { $skip: (currentPage - 1) * perPage },
      { $limit: perPage },
    ];

    const tenants = await User.aggregate(pipeline);

    // ===============================
    // 🔢 COUNT TOTAL
    // ===============================
    const totalPipeline = [
      { $match: matchStage },
      { $count: "total" },
    ];
    const totalRes = await User.aggregate(totalPipeline);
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
    console.log("❌ Error getAllTenantsForAdmin:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});

const getAllServiceProviders = asyncHandler(async (req, res) => {
  try {
    const { search = "", page = 1, limit = 10 } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // MATCH stage
    let matchStage = {};

    if (searchTrimmed) {
      matchStage.$or = [
        { fullName: { $regex: searchTrimmed, $options: "i" } },
        { phoneNumber: { $regex: searchTrimmed, $options: "i" } },
        { serviceProvided: { $regex: searchTrimmed, $options: "i" } },
        {
          isVerified:
            searchTrimmed.toLowerCase() === "verified"
              ? true
              : searchTrimmed.toLowerCase() === "not verified"
              ? false
              : undefined,
        },
      ];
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
    const { search = "", page = 1, limit = 10 } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    let landSearch = {};
    let buildingSearch = {};

    if (searchTrimmed) {
      landSearch = {
        $or: [
          { propertyName: { $regex: searchTrimmed, $options: "i" } },
          { address: { $regex: searchTrimmed, $options: "i" } },
          { city: { $regex: searchTrimmed, $options: "i" } },
        ],
      };

      buildingSearch = {
        $or: [
          { buildingName: { $regex: searchTrimmed, $options: "i" } },
          { address: { $regex: searchTrimmed, $options: "i" } },
          { city: { $regex: searchTrimmed, $options: "i" } },
        ],
      };
    }

    // ================================ LAND ================================
    const lands = await LandSell.aggregate([
      { $match: landSearch },
      {
        $project: {
          type: 1,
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
      { $match: buildingSearch },
      {
        $project: {
          type: 1,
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
        type: "land",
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
        type: "building",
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

    // 2️⃣ Fetch buildings
    const buildings = await Building.find({ owner: ownerId }).lean();
    const totalBuildings = buildings.length;

    // 3️⃣ Fetch flats from all buildings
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

    // 6️⃣ Rent Analytics → Current Month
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

    // FINAL RESPONSE
    return res.status(200).json(
      ApiResponse.success(
        {
          ownerProfile: {
            name: owner.fullName,
            email: owner.email,
            phone: owner.phone,
            dob: owner.dob,
            gender: owner.gender,
            religion: owner.religion,
            profession: owner.profession,
            education: owner.education,
            address: owner.address,
            profileImage: owner.profileImage,
            dateJoined: owner.createdAt,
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
          leaseEndDate: lastTenant?.moveOutDate || "N/A",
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
    const assignedBuildings = await Building.find({ manager: managerId })
      .select("buildingName address");

    // Assigned Flats Only
    const flats = await Flat.find({ manager: managerId });

    const totalFlats = flats.length;
    const occupiedFlats = flats.filter(f => !f.isAvailable).length;
    const emptyFlats = flats.filter(f => f.isAvailable).length;
    const totalTenants = flats.filter(f => f.tenant !== null).length;

    // Helper to convert null → empty string
    const safe = (v) => (v ? v : "");

    return res.json(
      ApiResponse.success(
        {
          profile: {
            fullName: safe(manager.fullName),
            rehotraID: safe(manager.rehotraID),
            email: safe(manager.email),
            phone: safe(manager.phone),

            // ⭐ FIXED IMAGE (correct model field)
            profileImage: safe(manager.profilePhoto),

            gender: safe(manager.gender),

            // ⭐ FIXED DOB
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
    const manager = await Manager.findById(managerId).select("_id owner");
    if (!manager) {
      return res
        .status(404)
        .json(ApiResponse.error("Manager not found"));
    }

    // Pagination
    let page = parseInt(req.query.page) || 1;
    let limit = parseInt(req.query.limit) || 10;
    let skip = (page - 1) * limit;

    // Search
    let search = req.query.search || "";
    let searchFilter = search
      ? { buildingName: { $regex: search, $options: "i" } }
      : {};

    // Fetch assigned buildings
    const buildingsQuery = {
      manager: managerId,
      ...searchFilter
    };

    const total = await Building.countDocuments(buildingsQuery);

    const buildings = await Building.find(buildingsQuery)
      .select("buildingName address totalFlats occupiedFlats emptyFlats buildingImage")
      .skip(skip)
      .limit(limit);

    // Format Response
    const buildingList = buildings.map(b => {
      const total = b.totalFlats || 0;
      const occupied = b.occupiedFlats || 0;
      const empty = b.emptyFlats || 0;

      return {
        buildingId: b._id,
        name: b.buildingName,
        address: b.address,
        image: b.buildingImage || "",
        totalUnits: total,
        occupiedUnits: occupied,
        emptyUnits: empty,
        occupiedPercent: total ? ((occupied / total) * 100).toFixed(1) : "0",
        emptyPercent: total ? ((empty / total) * 100).toFixed(1) : "0"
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

    // 1️⃣ Check manager exists
    const manager = await Manager.findById(managerId);
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    // 2️⃣ Validate building is assigned
    const isAssigned = manager.assignedProperties.some(
      (p) => p.building?.toString() === buildingId
    );

    if (!isAssigned) {
      return res
        .status(403)
        .json(ApiResponse.error("Building is not assigned to this manager"));
    }

    // 3️⃣ Get building + owner details
    const building = await Building.findById(buildingId)
      .select(
        "buildingName address buildingImage amenities parkingFacilities waterSupply electricityBackup securityFeatures owner"
      )
      .populate("owner", "fullName phone email rehotraID profilePhoto")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // 4️⃣ Assigned flats for this building
    const assignedEntry = manager.assignedProperties.find(
      (p) => p.building?.toString() === buildingId
    );

    const assignedFlatIds = assignedEntry ? assignedEntry.flats : [];

    // 5️⃣ Fetch ONLY assigned flats
    const flats = await Flat.find({ _id: { $in: assignedFlatIds } })
      .select(
        "flatNumber floorNumber floorLabel tenant isAvailable previousTenants rent"
      )
      .populate("tenant", "fullName phone email leaseEndDate")
      .lean();

    // 6️⃣ Group flats by floor
    const floors = {};

    flats.forEach((flat) => {
      const floorName = flat.floorLabel || `Floor ${flat.floorNumber}`;

      if (!floors[floorName]) floors[floorName] = [];

      floors[floorName].push({
        flatId: flat._id,
        flatNumber: flat.flatNumber,
        status: flat.isAvailable ? "Empty" : "Active",
        tenantName: flat.tenant ? flat.tenant.fullName : "",
        tenantPhone: flat.tenant ? flat.tenant.phone : "",
        tenantEmail: flat.tenant ? flat.tenant.email : "",
        leaseEndDate: flat.tenant ? flat.tenant.leaseEndDate : "",
        previousTenant:
          flat.isAvailable && flat.previousTenants.length > 0
            ? flat.previousTenants[flat.previousTenants.length - 1].tenant
            : "",
      });
    });

    // 7️⃣ BUILD RESPONSE
    return res.json(
      ApiResponse.success(
        {
          building: {
            name: building.buildingName,
            address: building.address,
            image: building.buildingImage || "",
            amenities: building.amenities || [],
            parking: building.parkingFacilities || [],
            waterSupply: building.waterSupply || "",
            electricityBackup: building.electricityBackup || "",
            security: building.securityFeatures || [],
          },

          owner: building.owner
            ? {
                ownerName: building.owner.fullName || "",
                ownerRehotraID: building.owner.rehotraID || "",
                ownerPhone: building.owner.phone || "",
                ownerEmail: building.owner.email || "",
                ownerProfilePhoto: building.owner.profilePhoto || "",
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
      .json(
        ApiResponse.error("Failed to fetch building assigned to manager", error.message)
      );
  }
});




export const adminDashboardController = {
  adminDashboard,
  verifyServiceProvider,
  blockUnblockUser,
  getAllOwnersForAdmin,
  getAllManagersForAdmin,
  getAllTenantsForAdmin,
  getAllServiceProviders,
  getAllSellPropertiesForAdmin,
  getOwnerBuildings,
  getOwnerProfile,
  getBuildingDetailsForAdmin,
  getManagerProfileForAdmin,
  getAssignedBuildingsForManager,
  getBuildingDetailsForManagerAdmin,
};