import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import Services from "../../models/Services.js";
import { User } from "../../models/users/User.model.js";
import { LandSell } from "../../models/landsell.model.js";
import { BuildingSale } from "../../models/PropertySale.model.js";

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

const adminDashboard = asyncHandler(async (req, res) => {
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



export const adminDashboardController = {
  adminDashboard,
  verifyServiceProvider,
  blockUnblockUser,
  getAllOwnersForAdmin,
  getAllManagersForAdmin,
  getAllTenantsForAdmin,
  getAllServiceProviders,
  getAllSellPropertiesForAdmin,
};